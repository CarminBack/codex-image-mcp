#!/usr/bin/env node
/**
 * codex-image-mcp — Zero-dependency MCP server for OpenAI-compatible image generation & editing.
 *
 * Automatically reuses the active Codex CLI relay (`~/.codex/config.toml` + `~/.codex/auth.json`)
 * when IMAGE_GEN_API_KEY / IMAGE_GEN_BASE_URL are not explicitly set.
 *
 * Environment variables (all optional if Codex is already configured):
 *   IMAGE_GEN_BASE_URL   - Relay base URL (e.g. https://token2-api.mewinyou.shop or .../v1)
 *   IMAGE_GEN_API_KEY    - API key (falls back to OPENAI_API_KEY / TOKEN2_API_KEY / Codex auth.json)
 *   IMAGE_GEN_MODEL      - Default image model (default: gpt-image-2.5)
 *   IMAGE_GEN_OUTPUT_DIR - Output directory (default: ~/output/imagegen)
 *   IMAGE_GEN_TIMEOUT_MS - Request timeout in ms (default: 115000)
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import readline from "node:readline";

const SERVER_INFO = {
  name: "codex-image-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";
const DEFAULT_MODEL = process.env.IMAGE_GEN_MODEL || "gpt-image-2.5";
const DEFAULT_OUTPUT_DIR =
  process.env.IMAGE_GEN_OUTPUT_DIR || path.join(os.homedir(), "output", "imagegen");
const DEFAULT_TIMEOUT_MS = Number(process.env.IMAGE_GEN_TIMEOUT_MS || 115000);

// ---------- Minimal Codex config & credential discovery ----------

function getCodexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
}

function parseCodexProvider(configText) {
  let activeProvider = null;
  const providers = {};
  let currentSection = null;

  for (const rawLine of configText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;

    const secMatch = line.match(/^\[(.+)\]$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"/);
    if (!kvMatch) continue;
    const [, key, val] = kvMatch;

    if (!currentSection && key === "model_provider") {
      activeProvider = val;
    } else if (currentSection && currentSection.startsWith("model_providers.")) {
      const name = currentSection.slice("model_providers.".length).replace(/^["']|["']$/g, "");
      providers[name] ||= {};
      providers[name][key] = val;
    }
  }

  return activeProvider ? providers[activeProvider] || null : null;
}

function normalizeV1Base(rawUrl) {
  const cleaned = rawUrl.replace(/\/+$/, "");
  return cleaned.endsWith("/v1") ? cleaned : `${cleaned}/v1`;
}

function resolveConnection() {
  const codexHome = getCodexHome();
  let provider = null;
  try {
    const cfg = fs.readFileSync(path.join(codexHome, "config.toml"), "utf8");
    provider = parseCodexProvider(cfg);
  } catch {
    // Ignore if ~/.codex/config.toml does not exist
  }

  const rawBase =
    process.env.IMAGE_GEN_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    provider?.base_url ||
    "";

  if (!rawBase) {
    throw new Error(
      "No base URL found. Set IMAGE_GEN_BASE_URL or configure model_providers.<provider>.base_url in ~/.codex/config.toml."
    );
  }

  let apiKey = process.env.IMAGE_GEN_API_KEY || "";

  if (!apiKey && provider?.experimental_bearer_token) {
    apiKey = provider.experimental_bearer_token;
  }

  if (!apiKey && provider?.env_key && process.env[provider.env_key]) {
    apiKey = process.env[provider.env_key];
  }

  if (!apiKey) {
    try {
      const auth = JSON.parse(fs.readFileSync(path.join(codexHome, "auth.json"), "utf8"));
      if (auth?.OPENAI_API_KEY) {
        apiKey = auth.OPENAI_API_KEY;
      }
    } catch {
      // Ignore if auth.json does not exist
    }
  }

  if (!apiKey) {
    apiKey =
      process.env.TOKENPUSH_API_KEY ||
      process.env.TOKEN2_API_KEY ||
      process.env.OPENAI_API_KEY ||
      "";
  }

  if (!apiKey) {
    throw new Error(
      "No API key found. Set IMAGE_GEN_API_KEY or configure OPENAI_API_KEY in ~/.codex/auth.json."
    );
  }

  return {
    baseUrl: normalizeV1Base(rawBase),
    apiKey,
  };
}

// ---------- Image magic-byte detection & file helpers ----------

function detectImageFormat(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: ".png", mimeType: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: ".jpg", mimeType: "image/jpeg" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: ".webp", mimeType: "image/webp" };
  }
  return null;
}

function expandHome(filePath) {
  if (filePath.startsWith("~/")) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

function resolveOutputPath(requestedPath, ext) {
  if (requestedPath) {
    const abs = path.resolve(expandHome(requestedPath));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    if (fs.existsSync(abs)) {
      const parsed = path.parse(abs);
      const suffix = crypto.randomBytes(3).toString("hex");
      return path.join(parsed.dir, `${parsed.name}-${suffix}${parsed.ext || ext}`);
    }
    return abs;
  }
  fs.mkdirSync(DEFAULT_OUTPUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(3).toString("hex");
  return path.join(DEFAULT_OUTPUT_DIR, `img-${stamp}-${rand}${ext}`);
}

async function extractImageBuffer(item) {
  if (item?.b64_json) {
    return Buffer.from(item.b64_json, "base64");
  }
  if (item?.url) {
    const u = new URL(item.url);
    if (u.protocol !== "https:") {
      throw new Error("Refusing to download non-HTTPS image URL.");
    }
    const resp = await fetch(item.url, {
      signal: AbortSignal.timeout(60000),
      redirect: "follow",
    });
    if (!resp.ok) {
      throw new Error(`Failed to download image URL (HTTP ${resp.status}).`);
    }
    return Buffer.from(await resp.arrayBuffer());
  }
  throw new Error("API response contained neither b64_json nor url.");
}

// ---------- Tool implementations ----------

async function handleGenerateImage(args) {
  const prompt = typeof args?.prompt === "string" ? args.prompt.trim() : "";
  if (!prompt) {
    throw new Error("`prompt` is required.");
  }

  const { baseUrl, apiKey } = resolveConnection();
  const model = (typeof args.model === "string" && args.model.trim()) || DEFAULT_MODEL;

  const payload = { model, prompt, n: 1 };
  if (typeof args.size === "string" && args.size.trim()) payload.size = args.size.trim();
  if (typeof args.quality === "string" && args.quality.trim()) payload.quality = args.quality.trim();

  const resp = await fetch(`${baseUrl}/images/generations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    redirect: "error",
  });

  if (!resp.ok) {
    const errText = (await resp.text()).slice(0, 300);
    throw new Error(`Image generation failed (HTTP ${resp.status}): ${errText}`);
  }

  const data = await resp.json();
  const first = data?.data?.[0];
  if (!first) {
    throw new Error("Image API returned empty data array.");
  }

  const buf = await extractImageBuffer(first);
  const fmt = detectImageFormat(buf);
  if (!fmt) {
    throw new Error("Downloaded bytes are not a valid PNG, JPEG, or WebP image.");
  }

  const outPath = resolveOutputPath(args.output_path, fmt.ext);
  fs.writeFileSync(outPath, buf, { flag: "wx" });

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            path: outPath,
            model,
            mime_type: fmt.mimeType,
            bytes: buf.length,
            revised_prompt: first.revised_prompt || undefined,
            note: "Image generated and saved. Call view_image with `path` to display it to the user.",
          },
          null,
          2
        ),
      },
    ],
  };
}

async function handleEditImage(args) {
  const prompt = typeof args?.prompt === "string" ? args.prompt.trim() : "";
  const imagePath = typeof args?.image_path === "string" ? args.image_path.trim() : "";
  if (!prompt || !imagePath) {
    throw new Error("Both `prompt` and `image_path` are required.");
  }

  const absInput = path.resolve(expandHome(imagePath));
  const inputBuf = fs.readFileSync(absInput);
  const inputFmt = detectImageFormat(inputBuf);
  if (!inputFmt) {
    throw new Error("Input file is not a valid PNG, JPEG, or WebP image.");
  }

  const { baseUrl, apiKey } = resolveConnection();
  const model = (typeof args.model === "string" && args.model.trim()) || DEFAULT_MODEL;

  const form = new FormData();
  form.append("model", model);
  form.append("prompt", prompt);
  form.append("image", new Blob([inputBuf], { type: inputFmt.mimeType }), path.basename(absInput));
  if (typeof args.size === "string" && args.size.trim()) form.append("size", args.size.trim());

  const resp = await fetch(`${baseUrl}/images/edits`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    },
    body: form,
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    redirect: "error",
  });

  if (!resp.ok) {
    const errText = (await resp.text()).slice(0, 300);
    throw new Error(`Image edit failed (HTTP ${resp.status}): ${errText}`);
  }

  const data = await resp.json();
  const first = data?.data?.[0];
  if (!first) {
    throw new Error("Image edit API returned empty data array.");
  }

  const buf = await extractImageBuffer(first);
  const fmt = detectImageFormat(buf);
  if (!fmt) {
    throw new Error("Edited bytes are not a valid PNG, JPEG, or WebP image.");
  }

  const outPath = resolveOutputPath(args.output_path, fmt.ext);
  fs.writeFileSync(outPath, buf, { flag: "wx" });

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            path: outPath,
            model,
            mime_type: fmt.mimeType,
            bytes: buf.length,
            note: "Edited image saved. Call view_image with `path` to display it to the user.",
          },
          null,
          2
        ),
      },
    ],
  };
}

async function handleListImageModels() {
  const { baseUrl, apiKey } = resolveConnection();
  const resp = await fetch(`${baseUrl}/models`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (!resp.ok) {
    throw new Error(`Failed to list models (HTTP ${resp.status}).`);
  }
  const data = await resp.json();
  const all = (data?.data || []).map((m) => m.id).filter(Boolean);
  const imageModels = all.filter((id) => /image|flux|imagen|dall|jimeng|mj|midjourney/i.test(id));
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            default_model: DEFAULT_MODEL,
            image_models: imageModels,
          },
          null,
          2
        ),
      },
    ],
  };
}

// ---------- MCP JSON-RPC 2.0 stdio transport ----------

const TOOLS = [
  {
    name: "generate_image",
    description:
      "Generate an image from a text prompt using the configured OpenAI-compatible relay (/v1/images/generations). Saves the image locally and returns its file path so you can display it with view_image.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Detailed description of the image to generate.",
        },
        model: {
          type: "string",
          description: `Optional image model override (default: ${DEFAULT_MODEL}).`,
        },
        size: {
          type: "string",
          description: "Optional image size, e.g. 1024x1024, 1536x1024, 1024x1536, or auto.",
        },
        quality: {
          type: "string",
          description: "Optional quality level, e.g. low, medium, high, or auto.",
        },
        output_path: {
          type: "string",
          description: "Optional destination file path (.png/.jpg/.webp).",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "edit_image",
    description:
      "Edit an existing local image with a text prompt via /v1/images/edits. Saves the edited image locally and returns its file path.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Instructions for how to edit the image.",
        },
        image_path: {
          type: "string",
          description: "Absolute or ~/ path to the source image (PNG/JPEG/WebP).",
        },
        model: {
          type: "string",
          description: `Optional image model override (default: ${DEFAULT_MODEL}).`,
        },
        size: {
          type: "string",
          description: "Optional output image size.",
        },
        output_path: {
          type: "string",
          description: "Optional destination file path.",
        },
      },
      required: ["prompt", "image_path"],
    },
  },
  {
    name: "list_image_models",
    description: "List available image generation models exposed by the configured relay.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

async function handleRequest(req) {
  const { id, method, params } = req;

  if (method === "initialize") {
    return send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
  }

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  if (method === "ping") {
    return send({ jsonrpc: "2.0", id, result: {} });
  }

  if (method === "tools/list") {
    return send({
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    });
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      let result;
      if (toolName === "generate_image") {
        result = await handleGenerateImage(args);
      } else if (toolName === "edit_image") {
        result = await handleEditImage(args);
      } else if (toolName === "list_image_models") {
        result = await handleListImageModels();
      } else {
        throw new Error(`Unknown tool: ${toolName}`);
      }
      return send({ jsonrpc: "2.0", id, result });
    } catch (err) {
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err?.message || String(err) }],
        },
      });
    }
  }

  if (id !== undefined) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }
  handleRequest(msg).catch((err) => {
    if (msg?.id !== undefined) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: err?.message || "Internal error" },
      });
    }
  });
});

#!/usr/bin/env bash
set -euo pipefail

DIR="${HOME}/.codex/mcp/codex-image-mcp"
SCRIPT="${DIR}/server.mjs"
CFG="${HOME}/.codex/config.toml"
URL="https://qw.mewinyou.asia/codex-image-mcp/server.mjs"

mkdir -p "${DIR}"
echo "Downloading codex-image-mcp..."
curl -fsSL "${URL}" -o "${SCRIPT}"
chmod +x "${SCRIPT}"

if command -v codex >/dev/null 2>&1; then
  codex mcp add image_gen -- node "${SCRIPT}" >/dev/null 2>&1 || true
fi

if [ ! -f "${CFG}" ] || ! grep -q '^\[mcp_servers\.image_gen\]' "${CFG}"; then
  mkdir -p "$(dirname "${CFG}")"
  printf '\n[mcp_servers.image_gen]\ncommand = "node"\nargs = ["%s"]\n' "${SCRIPT}" >> "${CFG}"
  echo "Added [mcp_servers.image_gen] to ${CFG}"
else
  echo "[mcp_servers.image_gen] configured in ${CFG}"
fi

if command -v node >/dev/null 2>&1; then
  echo "Detected Node.js: $(node -v)"
else
  echo "Warning: Node.js not found in PATH. Please install Node.js >= 18."
fi

echo "Done! Restart Codex to use image_gen."

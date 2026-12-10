# codex-image-mcp

零依赖、跨平台（macOS / Linux / Windows，只需 Node.js >= 18）的 Codex CLI 生图 MCP Server。

## 特性
- **自动复用 Codex 中转配置**：无需重复填 Key，默认自动读取 `~/.codex/config.toml` 的当前 `model_provider` 地址和 `~/.codex/auth.json` 的 `OPENAI_API_KEY`。
- **支持任意 OpenAI 兼容生图接口**：`/v1/images/generations`、`/v1/images/edits`、`/v1/models`。
- **提供 3 个 MCP 工具**：
  - `generate_image`：文生图并保存到本地，返回路径供 Codex 的 `view_image` 直接展示。
  - `edit_image`：基于本地图片进行图生图/修图。
  - `list_image_models`：查询当前中转可用的图片模型列表。

## 其他用户快速接入方式

### 方式 A：单文件安装（最简单，无需 npm 发包）
将 `server.mjs` 放到本地任意目录（例如 `~/.codex/mcp/codex-image-mcp/server.mjs`），执行一条命令即可接入 Codex：

```bash
codex mcp add image_gen -- node ~/.codex/mcp/codex-image-mcp/server.mjs
```

或在 `~/.codex/config.toml` 中加入：

```toml
[mcp_servers.image_gen]
command = "node"
args = ["/绝对路径/server.mjs"]
```

### 方式 B：如果你把 `server.mjs` 放到公网静态链接或 GitHub
其他用户只需两行命令：

```bash
mkdir -p ~/.codex/mcp/codex-image-mcp
curl -fsSL https://你的域名或GitHubRaw地址/server.mjs -o ~/.codex/mcp/codex-image-mcp/server.mjs
codex mcp add image_gen -- node ~/.codex/mcp/codex-image-mcp/server.mjs
```

### 方式 C：发布到 npm（一行 `npx` 安装）
在当前目录执行 `npm publish` 后，其他用户只需：

```bash
codex mcp add image_gen -- npx -y codex-image-mcp
```

## 可选环境变量
如果不想复用 Codex 的默认配置，可在 `[mcp_servers.image_gen.env]` 中覆盖：
- `IMAGE_GEN_MODEL`：默认生图模型（默认 `gpt-image-2.5`）
- `IMAGE_GEN_BASE_URL`：单独指定生图接口地址
- `IMAGE_GEN_API_KEY`：单独指定生图 API Key
- `IMAGE_GEN_OUTPUT_DIR`：图片保存目录（默认 `~/output/imagegen`）
- `IMAGE_GEN_TIMEOUT_MS`：请求超时毫秒数（默认 `115000`）

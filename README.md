# codex-image-mcp

零依赖、跨平台（macOS / Linux / Windows，只需 Node.js >= 18）的 Codex CLI 生图 MCP Server。

## 特性
- **自动复用 Codex 中转配置**：无需重复填 Key，默认自动按 Codex 自身优先级读取 `~/.codex/config.toml`（`base_url`、`experimental_bearer_token`、`env_key`）和 `~/.codex/auth.json`（`OPENAI_API_KEY`）。
- **支持任意 OpenAI 兼容生图接口**：`/v1/images/generations`、`/v1/images/edits`、`/v1/models`。
- **提供 3 个 MCP 工具**：
  - `generate_image`：文生图并保存到本地，返回路径供 Codex 的 `view_image` 直接展示。
  - `edit_image`：基于本地图片进行图生图/修图。
  - `list_image_models`：查询当前中转可用的图片模型列表。

---

## 一键接入 Codex CLI

### macOS / Linux（国内直连，推荐）
```bash
mkdir -p ~/.codex/mcp/codex-image-mcp && \
curl -fsSL https://qw.mewinyou.asia/codex-image-mcp/server.mjs -o ~/.codex/mcp/codex-image-mcp/server.mjs && \
codex mcp add image_gen -- node ~/.codex/mcp/codex-image-mcp/server.mjs
```

### macOS / Linux（GitHub Raw 备用）
```bash
mkdir -p ~/.codex/mcp/codex-image-mcp && \
curl -fsSL https://raw.githubusercontent.com/CarminBack/codex-image-mcp/main/server.mjs -o ~/.codex/mcp/codex-image-mcp/server.mjs && \
codex mcp add image_gen -- node ~/.codex/mcp/codex-image-mcp/server.mjs
```

### Windows（PowerShell，无需 `codex` 命令在 PATH 中）
```powershell
$d = "$env:USERPROFILE\.codex\mcp\codex-image-mcp"
New-Item -ItemType Directory -Force $d | Out-Null
Invoke-WebRequest -UseBasicParsing -Uri "https://qw.mewinyou.asia/codex-image-mcp/server.mjs" -OutFile "$d\server.mjs"
$cfg = "$env:USERPROFILE\.codex\config.toml"
$p = ("$d\server.mjs" -replace '\\','/')
if (!(Test-Path $cfg) -or !(Select-String -Path $cfg -Pattern '^\[mcp_servers\.image_gen\]' -Quiet)) {
  Add-Content -Path $cfg -Encoding UTF8 -Value "`r`n[mcp_servers.image_gen]`r`ncommand = `"node`"`r`nargs = [`"$p`"]"
}
Write-Host "OK: $d\server.mjs"
```

安装完成后重启 Codex，直接对话说「画一张……」即可自动调用 `image_gen` 生成并展示图片。

---

## 可选环境变量
如果不想复用 Codex 的默认中转配置，可在 `~/.codex/config.toml` 的 `[mcp_servers.image_gen.env]` 中覆盖：
- `IMAGE_GEN_MODEL`：默认生图模型（默认 `gpt-image-2.5`）
- `IMAGE_GEN_BASE_URL`：单独指定生图接口地址
- `IMAGE_GEN_API_KEY`：单独指定生图 API Key
- `IMAGE_GEN_OUTPUT_DIR`：图片保存目录（默认 `~/output/imagegen`）
- `IMAGE_GEN_TIMEOUT_MS`：请求超时毫秒数（默认 `115000`）

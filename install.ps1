$ErrorActionPreference = "Stop"

$dir = Join-Path $env:USERPROFILE ".codex\mcp\codex-image-mcp"
$scriptPath = Join-Path $dir "server.mjs"
$cfgPath = Join-Path $env:USERPROFILE ".codex\config.toml"
$url = "https://qw.mewinyou.asia/codex-image-mcp/server.mjs"

New-Item -ItemType Directory -Force -Path $dir | Out-Null
Write-Host "Downloading codex-image-mcp..."
Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $scriptPath

$tomlScriptPath = $scriptPath -replace '\\', '/'
$sectionPattern = '^\[mcp_servers\.image_gen\]'

if (!(Test-Path $cfgPath)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $cfgPath) | Out-Null
    Set-Content -Path $cfgPath -Encoding UTF8 -Value "[mcp_servers.image_gen]`r`ncommand = `"node`"`r`nargs = [`"$tomlScriptPath`"]"
    Write-Host "Created $cfgPath with [mcp_servers.image_gen]"
} elseif (!(Select-String -Path $cfgPath -Pattern $sectionPattern -Quiet)) {
    Add-Content -Path $cfgPath -Encoding UTF8 -Value "`r`n[mcp_servers.image_gen]`r`ncommand = `"node`"`r`nargs = [`"$tomlScriptPath`"]"
    Write-Host "Added [mcp_servers.image_gen] to $cfgPath"
} else {
    Write-Host "[mcp_servers.image_gen] already exists in $cfgPath (kept as-is)"
}

if (Get-Command node -ErrorAction SilentlyContinue) {
    $nodeVer = (& node -v)
    Write-Host "Detected Node.js: $nodeVer"
} else {
    Write-Warning "Node.js not found in PATH. Please install Node.js >= 18 from https://nodejs.org/"
}

Write-Host "Done! Restart Codex to use image_gen." -ForegroundColor Green

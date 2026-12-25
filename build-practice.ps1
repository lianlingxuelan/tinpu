#requires -Version 7.0
# Optional portable preview. Build only from shipped frontend assets and the practice module.
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    $js = (& npm.cmd exec --yes --package=esbuild@0.25.12 -- esbuild web/standalone.js --bundle --format=esm --external:node:module --minify) -join "`n"
    if ($LASTEXITCODE -ne 0 -or !$js -or $js -match '</script') { throw 'Cannot inline practice script.' }
    $hash = [Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($js)))
    $css = (Get-Content -LiteralPath 'web/app.css','web/practice.css','web/follow.css' -Raw -Encoding utf8) -join "`n"
    $icon = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'web/icon.svg')))
    $html = @"
<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-$hash' 'wasm-unsafe-eval'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'">
<title>听谱 · 小提琴练习室</title><style>$css</style></head>
<body class="practicing"><header><div class="bar">
<div class="logo"><img src="data:image/svg+xml;base64,$icon" alt="">听谱</div><span>小提琴练习室</span><span class="grow"></span><button class="quiet" id="jumpTune">调音与跟练 ↓</button>
</div></header><main><div id="practice"></div></main><script type="module">$js</script></body></html>
"@
    $dir = Join-Path $PSScriptRoot 'dist/v0.7'
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $file = Join-Path $dir '听谱练习室.html'
    Set-Content -LiteralPath $file -Value $html -Encoding utf8NoBOM
    Write-Output $file
} finally {
    Pop-Location
}

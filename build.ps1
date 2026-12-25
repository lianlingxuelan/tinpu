# Build the portable directory with the selected Python. Only the directory
# dist/v0.7/TingPu is managed by PyInstaller. Store user files outside this folder.
param(
    [string]$Python = 'python',
    [switch]$WebOnly,
    [switch]$Reuse06
)
$ErrorActionPreference = 'Stop'
$work = Join-Path $PSScriptRoot 'build-tools\pack07'
$dist = Join-Path $PSScriptRoot 'dist/v0.7'
$target = Join-Path $dist 'TingPu'
$exe = Join-Path $target 'TingPu.exe'
if ((Test-Path -LiteralPath $target) -and !(Test-Path -LiteralPath $exe) -and (Get-ChildItem -LiteralPath $target -Force)) {
    throw "Refusing to replace an unrelated directory: $target"
}
if ($WebOnly -and !(Test-Path -LiteralPath $exe)) { throw 'Run the full build first.' }
$compat = Join-Path $target 'engine-0.6.txt'
if ($WebOnly -and (Test-Path -LiteralPath $compat)) { $Reuse06 = $true }

function Update-TingPuWeb {
    $internal = Join-Path $target '_internal'
    # The 0.6 HTTP server accepts only the original asset names. Bundle new
    # practice modules locally while preserving its original route restrictions.
    if ($Reuse06) {
        if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Use PowerShell 7 for -Reuse06.' }
        $bundle = & npm.cmd exec --yes --package=esbuild@0.25.12 -- esbuild web/app.js --bundle --format=esm '--external:/vendor/*.mjs' '--external:/study.js'
        if ($LASTEXITCODE -ne 0 -or !$bundle) { throw 'Cannot bundle frontend.' }
    }
    if ($Reuse06) {
        $web = Join-Path $internal 'web'
        foreach ($asset in 'vendor','demo.wav','icon.svg','study.css','study.js','study-music.js','study-staff.js','compare.css','compare.js','score-import.js') {
            Copy-Item -LiteralPath (Join-Path 'web' $asset) -Destination $web -Recurse -Force
        }
        $bundle | Set-Content -LiteralPath (Join-Path $web 'app.js') -Encoding utf8NoBOM
        $index = (Get-Content -LiteralPath 'web/index.html' -Raw).Replace('<link rel="stylesheet" href="/practice.css">','').Replace('<link rel="stylesheet" href="/follow.css">','')
        Set-Content -LiteralPath (Join-Path $web 'index.html') -Value $index -Encoding utf8NoBOM
        Get-Content -LiteralPath 'web/app.css','web/practice.css','web/follow.css' -Raw | Set-Content -LiteralPath (Join-Path $web 'app.css') -Encoding utf8NoBOM
        '0.6 engine with 0.7 launcher and frontend' | Set-Content -LiteralPath $compat
    } else {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'web') -Destination $internal -Recurse -Force
    }
}
New-Item -ItemType Directory -Path $work -Force | Out-Null
$before = @($env:TEMP,$env:TMP,$env:PYINSTALLER_CONFIG_DIR)
Push-Location -LiteralPath $PSScriptRoot
try {
    if ($WebOnly) {
        Update-TingPuWeb
        return
    }
    if ($Reuse06) {
        $old = Join-Path $PSScriptRoot 'dist/v0.6/TingPu'
        $engine = Join-Path $old 'TingPu.exe'
        if (!(Test-Path -LiteralPath $engine)) { throw 'Missing local 0.6 package.' }
        if (Test-Path -LiteralPath $target) {
            if ((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash -LiteralPath $engine).Hash) {
                throw 'Cannot replace an unrelated engine with the 0.6 package.'
            }
        } else {
            New-Item -ItemType Directory -Path $dist -Force | Out-Null
            Copy-Item -LiteralPath $old -Destination $target -Recurse
        }
        Update-TingPuWeb
    } else {
        $env:TEMP = $work
        $env:TMP = $work
        $env:PYINSTALLER_CONFIG_DIR = $work
        & $Python -m PyInstaller --noconfirm --distpath $dist --workpath $work app.spec
        if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed with exit code $LASTEXITCODE" }
    }
    if (!(Test-Path -LiteralPath $exe)) { throw 'TingPu.exe not found after build.' }
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $launcher = Join-Path $target 'TingPuLauncher.exe'
    & $compiler /nologo /codepage:65001 /target:winexe /platform:x64 /win32icon:app.ico "/out:$launcher" Launcher.cs
    if ($LASTEXITCODE -ne 0) { throw 'Launcher build failed' }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.txt') -Destination $target -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'licenses') -Destination $target -Recurse -Force
    Write-Output $launcher
} finally {
    Pop-Location
    $env:TEMP,$env:TMP,$env:PYINSTALLER_CONFIG_DIR = $before
}

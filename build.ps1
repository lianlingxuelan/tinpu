# Build the portable directory with the selected Python. Only the directory
# dist/v0.6/TingPu is managed by PyInstaller. Store user files outside this folder.
param(
    [string]$Python = 'python',
    [switch]$WebOnly
)
$ErrorActionPreference = 'Stop'
$work = Join-Path $PSScriptRoot 'build-tools\pack06'
$dist = Join-Path $PSScriptRoot 'dist/v0.6'
$target = Join-Path $dist 'TingPu'
$exe = Join-Path $target 'TingPu.exe'
if ((Test-Path -LiteralPath $target) -and !(Test-Path -LiteralPath $exe) -and (Get-ChildItem -LiteralPath $target -Force)) {
    throw "Refusing to replace an unrelated directory: $target"
}
if ($WebOnly) {
    if (!(Test-Path -LiteralPath $exe)) { throw 'Run the full build first.' }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'web') -Destination (Join-Path $target '_internal') -Recurse -Force
    return
}
New-Item -ItemType Directory -Path $work -Force | Out-Null
$before = @($env:TEMP,$env:TMP,$env:PYINSTALLER_CONFIG_DIR)
Push-Location -LiteralPath $PSScriptRoot
try {
    $env:TEMP = $work
    $env:TMP = $work
    $env:PYINSTALLER_CONFIG_DIR = $work
    & $Python -m PyInstaller --noconfirm --distpath $dist --workpath $work app.spec
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed with exit code $LASTEXITCODE" }
    if (!(Test-Path -LiteralPath $exe)) { throw 'TingPu.exe not found after build.' }
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $launcher = Join-Path $target 'TingPuLauncher.exe'
    & $compiler /nologo /target:winexe /platform:x64 /win32icon:app.ico "/out:$launcher" Launcher.cs
    if ($LASTEXITCODE -ne 0) { throw 'Launcher build failed' }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.txt') -Destination $target -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'licenses') -Destination $target -Recurse -Force
    Write-Output $launcher
} finally {
    Pop-Location
    $env:TEMP,$env:TMP,$env:PYINSTALLER_CONFIG_DIR = $before
}

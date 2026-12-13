param(
    [switch]$FrameworkDependent,
    [string]$ReleaseRepo = ""
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$ProjPath = Join-Path $RepoRoot 'desktop\MaxTek.Desktop\MaxTek.Desktop.csproj'
$DistDir = Join-Path $RepoRoot 'dist'

if ([string]::IsNullOrWhiteSpace($ReleaseRepo)) {
    try {
        $remoteUrl = (git -C $RepoRoot remote get-url origin 2>$null)
        if ($remoteUrl -match 'github\.com[:/]([^/]+/[^/.]+?)(?:\.git)?$') {
            $ReleaseRepo = $matches[1]
        }
    } catch {}
}

Write-Host "==> [1/3] Generating Neon Red MaxTek Windows .ico icon..." -ForegroundColor Red
node (Join-Path $RepoRoot 'scripts\generate-icon.js')

Write-Host "==> [2/3] Publishing standalone single-file MaxTek.exe (win-x64)..." -ForegroundColor Red
if (-not [string]::IsNullOrWhiteSpace($ReleaseRepo)) {
    Write-Host "    Embedding GitHub Releases feed: $ReleaseRepo" -ForegroundColor DarkGray
}
if (Test-Path $DistDir) {
    Remove-Item -Path $DistDir -Recurse -Force
}
New-Item -ItemType Directory -Path $DistDir | Out-Null

$scFlag = if ($FrameworkDependent) { 'false' } else { 'true' }

dotnet publish $ProjPath `
    -c Release `
    -r win-x64 `
    --self-contained $scFlag `
    -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:EnableCompressionInSingleFile=true `
    -p:DebugType=none `
    -p:DebugSymbols=false `
    "-p:MaxTekReleaseRepo=$ReleaseRepo" `
    -o $DistDir

if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish failed with exit code $LASTEXITCODE"
}

Write-Host "==> [3/3] Cleaning build XML docs..." -ForegroundColor Red
Get-ChildItem -Path $DistDir -Filter '*.xml' -ErrorAction SilentlyContinue | Remove-Item -Force

$ExePath = Join-Path $DistDir 'MaxTek.exe'
$SizeMb = [Math]::Round((Get-Item $ExePath).Length / 1MB, 2)
Write-Host ""
Write-Host "Standalone build succeeded!" -ForegroundColor Green
Write-Host "  Executable: $ExePath ($SizeMb MB)" -ForegroundColor Green
Write-Host "  Zero external files or Node.js required — drop MaxTek.exe anywhere and double-click!" -ForegroundColor Gray

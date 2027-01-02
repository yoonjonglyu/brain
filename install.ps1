# ==============================================================================
# Brain Agent — Unified Windows PowerShell Installer
# Usage:
#   irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex
#   or from Git main: $env:BRAIN_INSTALL_FROM='git'; irm ... | iex
#   or custom drive:  .\install.ps1 -BrainHome "E:\.brain"
#   or env override:  $env:BRAIN_HOME='E:\.brain'; irm ... | iex
# ==============================================================================

param(
    [string]$BrainHome = '',
    [string]$BrainDataDir = '',
    [string]$BrainWorkspace = '',
    [switch]$NonInteractive
)

$ErrorActionPreference = 'Stop'
$NpmPackage = 'ryuis-brain'
$GitRepoUrl = 'https://github.com/yoonjonglyu/brain.git'

$scriptDir = $PSScriptRoot
if (-not $scriptDir) {
    $scriptDir = (Get-Location).Path
}

$bannerVersion = ''
function Get-BrainPackageRoot([string]$Root) {
    foreach ($candidate in @((Join-Path $Root 'harness/brain'), $Root)) {
        $manifest = Join-Path $candidate 'package.json'
        if (Test-Path -LiteralPath $manifest) {
            try {
                if ((Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).name -eq 'ryuis-brain') { return $candidate }
            } catch {}
        }
    }
    return $null
}
$localPackageRoot = Get-BrainPackageRoot $scriptDir
$localPkgJson = if ($localPackageRoot) { Join-Path $localPackageRoot 'package.json' } else { '' }
if ($localPkgJson -and (Test-Path -LiteralPath $localPkgJson)) {
    try {
        $pkgObj = Get-Content $localPkgJson -Raw | ConvertFrom-Json
        if ($pkgObj.version) { $bannerVersion = "v$($pkgObj.version) " }
    } catch {}
}

Write-Host ""
Write-Host "  ____             _          _                    _   " -ForegroundColor Cyan
Write-Host " | __ ) _ __ __ _ (_)_ __    / \   __ _  ___ _ __ | |_ " -ForegroundColor Cyan
Write-Host " |  _ \| '__/ _` || | '_ \  / _ \ / _` |/ _ \ '_ \| __|" -ForegroundColor Cyan
Write-Host " | |_) | | | (_| || | | | |/ ___ \ (_| |  __/ | | | |_ " -ForegroundColor Cyan
Write-Host " |____/|_|  \__,_|/_|_| |_/_/   \_\__, |\___|_| |_|\__|" -ForegroundColor Cyan
Write-Host "                                  |___/                " -ForegroundColor Cyan
Write-Host "🚀 Brain Agent Harness ${bannerVersion}Windows Installer`n" -ForegroundColor Green

# 1. Check Node.js (minVersion loaded from config/runtime-deps.json when available)
$minNodeVersion = '22.12.0'
if ($localPackageRoot) {
    $depsManifest = Join-Path $localPackageRoot 'config/runtime-deps.json'
    if (Test-Path -LiteralPath $depsManifest) {
        try {
            $depsObj = Get-Content -LiteralPath $depsManifest -Raw | ConvertFrom-Json
            if ($depsObj.core.node.minVersion) { $minNodeVersion = [string]$depsObj.core.node.minVersion }
        } catch {}
    }
}
$reqParts = $minNodeVersion.Split('.')
$reqMajor = [int]$reqParts[0]
$reqMinor = if ($reqParts.Length -gt 1) { [int]$reqParts[1] } else { 0 }

Write-Host "🔍 [1/5] Checking Node.js environment (>= v$minNodeVersion)..."
try {
    $nodeVer = (node -v).TrimStart('v')
    $parts = $nodeVer.Split('.')
    $major = [int]$parts[0]
    $minor = [int]$parts[1]
    if ($major -lt $reqMajor -or ($major -eq $reqMajor -and $minor -lt $reqMinor)) {
        Write-Host "❌ Node.js v$nodeVer detected. Node.js >= $minNodeVersion is required." -ForegroundColor Red
        Write-Host "Please download Node.js $minNodeVersion+ from https://nodejs.org/"
        exit 1
    }
    Write-Host "  ✅ Node.js v$nodeVer detected." -ForegroundColor Green
} catch {
    Write-Host "❌ Node.js is not installed or not in PATH." -ForegroundColor Red
    Write-Host "Please install Node.js $minNodeVersion or higher from https://nodejs.org/"
    exit 1
}

# 2. Check Package Manager
Write-Host "📦 [2/5] Detecting package manager..."
$pkgMgr = "npm"
if (Get-Command pnpm -ErrorAction SilentlyContinue) {
    $pkgMgr = "pnpm"
}
Write-Host "  ✅ Using package manager: $pkgMgr" -ForegroundColor Green

# 3. Installation
function Install-BrainSource([string]$SourceRoot) {
    $packageRoot = Get-BrainPackageRoot $SourceRoot
    if (-not $packageRoot) { throw "No ryuis-brain package found at $SourceRoot" }
    $isWorkspace = $packageRoot -ne $SourceRoot
    Write-Host "  Installing Brain from local source: $packageRoot"
    Write-Host "  Stop a live gateway first if native addon files are locked." -ForegroundColor DarkGray
    Push-Location $SourceRoot
    try {
        & $pkgMgr install
        if ($LASTEXITCODE -ne 0) { throw "$pkgMgr install failed (exit $LASTEXITCODE)" }
        & $pkgMgr run build
        if ($LASTEXITCODE -ne 0) { throw "$pkgMgr build failed (exit $LASTEXITCODE)" }
        if ($isWorkspace) { npm link --workspace=ryuis-brain } else { npm link }
        if ($LASTEXITCODE -ne 0) {
            Write-Host "  Retrying npm link with --ignore-scripts (reusing built native addons)..." -ForegroundColor Yellow
            if ($isWorkspace) { npm link --workspace=ryuis-brain --ignore-scripts --no-audit --no-fund } else { npm link --ignore-scripts --no-audit --no-fund }
            if ($LASTEXITCODE -ne 0) { throw "npm link failed (exit $LASTEXITCODE)" }
        }
    } finally { Pop-Location }
}

function Install-BrainFromGit {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git is required for source installation.' }
    $sourceRoot = if ($env:BRAIN_SOURCE_DIR) { [System.IO.Path]::GetFullPath($env:BRAIN_SOURCE_DIR) } else {
        Join-Path $env:USERPROFILE '.brain-source/brain'
    }
    if (Test-Path -LiteralPath $sourceRoot) { throw "Source checkout already exists at $sourceRoot. Run install.ps1 from that checkout; it will not be overwritten." }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $sourceRoot) | Out-Null
    git clone -- $GitRepoUrl $sourceRoot
    if ($LASTEXITCODE -ne 0) { throw 'Git clone failed; no global install attempted.' }
    Install-BrainSource $sourceRoot
}

Write-Host "[3/5] Installing Brain Agent globally..."
if ($localPackageRoot) {
    Install-BrainSource $scriptDir
} elseif ($env:BRAIN_INSTALL_FROM -eq 'git') {
    Install-BrainFromGit
} else {
    npm install -g "$NpmPackage@latest"
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  npm registry install failed. Falling back to retained Git source..." -ForegroundColor Yellow
        Install-BrainFromGit
    }
}

# 4. Configure Storage Paths (Optional custom drive/home)
Write-Host "💾 [4/5] Configuring Brain home & storage paths..."
$defaultHome = Join-Path $env:USERPROFILE '.brain'
$effectiveHome = if ($BrainHome) { $BrainHome } elseif ($env:BRAIN_HOME) { $env:BRAIN_HOME } else { '' }
$isInteractive = (-not $NonInteractive) -and [Environment]::UserInteractive -and (-not [Console]::IsInputRedirected)

if (-not $effectiveHome -and $isInteractive) {
    $homePrompt = Read-Host "  Brain home directory (default: $defaultHome, Enter to keep)"
    if ($homePrompt -and $homePrompt.Trim()) {
        $effectiveHome = $homePrompt.Trim()
    }
}

if ($effectiveHome) {
    $resolvedHome = [System.IO.Path]::GetFullPath($effectiveHome)
    New-Item -ItemType Directory -Force -Path $resolvedHome | Out-Null
    [Environment]::SetEnvironmentVariable('BRAIN_HOME', $resolvedHome, 'User')
    $env:BRAIN_HOME = $resolvedHome
    Write-Host "  ✅ BRAIN_HOME set to '$resolvedHome' (User env var)." -ForegroundColor Green
} else {
    Write-Host "  ✅ Using default BRAIN_HOME: $defaultHome" -ForegroundColor Green
}

$effectiveDataDir = if ($BrainDataDir) { $BrainDataDir } elseif ($env:BRAIN_DATA_DIR) { $env:BRAIN_DATA_DIR } else { '' }
if ($effectiveDataDir) {
    $resolvedData = [System.IO.Path]::GetFullPath($effectiveDataDir)
    New-Item -ItemType Directory -Force -Path $resolvedData | Out-Null
    [Environment]::SetEnvironmentVariable('BRAIN_DATA_DIR', $resolvedData, 'User')
    $env:BRAIN_DATA_DIR = $resolvedData
    Write-Host "  ✅ BRAIN_DATA_DIR set to '$resolvedData' (User env var)." -ForegroundColor Green
}

$effectiveWorkspace = if ($BrainWorkspace) { $BrainWorkspace } elseif ($env:BRAIN_WORKSPACE) { $env:BRAIN_WORKSPACE } else { '' }
if ($effectiveWorkspace) {
    $resolvedWs = [System.IO.Path]::GetFullPath($effectiveWorkspace)
    New-Item -ItemType Directory -Force -Path $resolvedWs | Out-Null
    [Environment]::SetEnvironmentVariable('BRAIN_WORKSPACE', $resolvedWs, 'User')
    $env:BRAIN_WORKSPACE = $resolvedWs
    Write-Host "  ✅ BRAIN_WORKSPACE set to '$resolvedWs' (User env var)." -ForegroundColor Green
}

# 5. Verify & Run Diagnostics
Write-Host "🩺 [5/5] Verifying installation & running diagnostics..."
$brainBin = 'brain'
try {
    brain doctor
} catch {
    $brainBin = 'brain.cmd'
    Write-Host "  ℹ️ PowerShell execution policy blocked 'brain.ps1'. Using 'brain.cmd' instead." -ForegroundColor Yellow
    try {
        brain.cmd doctor
    } catch {
        Write-Host "  ⚠️ Could not run 'brain doctor' directly. Check your PATH." -ForegroundColor Yellow
    }
}

$targetHome = if ($env:BRAIN_HOME) { $env:BRAIN_HOME } else { $defaultHome }
$targetEnvFile = Join-Path $targetHome '.env'
# Best-effort optional edge-tts install when Python 3 is available
try {
    $pyCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($pyCmd) {
        & python -c "import edge_tts" 2>$null
        if ($LASTEXITCODE -ne 0) {
            Write-Host "  ℹ️ Installing optional neural TTS package (edge-tts>=6.1.0)..." -ForegroundColor Cyan
            & python -m pip install --quiet "edge-tts>=6.1.0" 2>$null
        }
    }
} catch {
    # Optional dependency — never fail installation
}
if ($isInteractive -and (-not (Test-Path -LiteralPath $targetEnvFile))) {
    $runWizard = Read-Host "`n🧙 No .env detected yet at '$targetEnvFile'. Run onboarding wizard now ($brainBin init)? (Y/n)"
    if (-not $runWizard -or $runWizard.Trim().ToLower() -eq 'y' -or $runWizard.Trim().ToLower() -eq 'yes') {
        & $brainBin init
    }
}

Write-Host "`n================================================================" -ForegroundColor Green
Write-Host "🎉 Brain Agent installation complete!" -ForegroundColor Green
if ($brainBin -eq 'brain.cmd') {
    Write-Host "  ℹ️ Tip: On Windows PowerShell with AllSigned/Restricted policy, invoke 'brain.cmd'." -ForegroundColor DarkYellow
}
Write-Host "Quick Start Commands:" -ForegroundColor Cyan
Write-Host "  • $brainBin init                - Interactive onboarding wizard (API keys, model, STT, gateway)" -ForegroundColor Yellow
Write-Host "  • $brainBin                     - Start interactive terminal REPL" -ForegroundColor Yellow
Write-Host "  • $brainBin `"<prompt>`"           - One-shot autonomous execution" -ForegroundColor Yellow
Write-Host "  • $brainBin doctor              - System environment & API diagnostics" -ForegroundColor Yellow
Write-Host "  • $brainBin serve 3199          - Start Unified API + Web Cockpit on port 3199" -ForegroundColor Yellow
Write-Host "  • $brainBin api                 - Start standalone composable API server" -ForegroundColor Yellow
Write-Host "  • $brainBin cockpit             - Start standalone Web Cockpit UI" -ForegroundColor Yellow
Write-Host "  • $brainBin live                - Launch Live Control Studio (Gemini Live)" -ForegroundColor Yellow
Write-Host "  • $brainBin yongyeon            - Launch Yongyeon 3D Sanctuary (http://127.0.0.1:3299)" -ForegroundColor Yellow
Write-Host "  • $brainBin gateway setup       - Configure Telegram / Slack / Discord gateway" -ForegroundColor Yellow
Write-Host "  • $brainBin gateway start       - Run 24/7 autonomous gateway daemon" -ForegroundColor Yellow
Write-Host "  • $brainBin gateway startup     - Register windowless Windows logon task" -ForegroundColor Yellow
Write-Host "  • $brainBin backup create       - Create single .tar.gz backup (.env excluded)" -ForegroundColor Yellow
Write-Host "  • $brainBin update check        - Check for updates & safely sync ~/.brain" -ForegroundColor Yellow
Write-Host "  • $brainBin uninstall           - Stop gateway (preserves ~/.brain by default)" -ForegroundColor Yellow
Write-Host "================================================================`n" -ForegroundColor Green

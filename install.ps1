# ==============================================================================
# Brain Agent — Unified Windows PowerShell Installer
# Usage:
#   irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex
#   or from Git main: $env:BRAIN_INSTALL_FROM='git'; irm ... | iex
#   or locally: .\install.ps1
# ==============================================================================

$ErrorActionPreference = 'Stop'
$NpmPackage = 'ryuis-brain'
$GitRepoUrl = 'git+https://github.com/yoonjonglyu/brain.git'

$scriptDir = $PSScriptRoot
if (-not $scriptDir) {
    $scriptDir = (Get-Location).Path
}

$bannerVersion = ''
$localPkgJson = Join-Path $scriptDir 'package.json'
if (Test-Path $localPkgJson) {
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

# 1. Check Node.js (>= 22.12.0)
Write-Host "🔍 [1/4] Checking Node.js environment..."
try {
    $nodeVer = (node -v).TrimStart('v')
    $parts = $nodeVer.Split('.')
    $major = [int]$parts[0]
    $minor = [int]$parts[1]
    if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 12)) {
        Write-Host "❌ Node.js v$nodeVer detected. Node.js >= 22.12.0 is required." -ForegroundColor Red
        Write-Host "Please download Node.js 22.12+ from https://nodejs.org/"
        exit 1
    }
    Write-Host "  ✅ Node.js v$nodeVer detected." -ForegroundColor Green
} catch {
    Write-Host "❌ Node.js is not installed or not in PATH." -ForegroundColor Red
    Write-Host "Please install Node.js 22.12 or higher from https://nodejs.org/"
    exit 1
}

# 2. Check Package Manager
Write-Host "📦 [2/4] Detecting package manager..."
$pkgMgr = "npm"
if (Get-Command pnpm -ErrorAction SilentlyContinue) {
    $pkgMgr = "pnpm"
}
Write-Host "  ✅ Using package manager: $pkgMgr" -ForegroundColor Green

# 3. Installation
Write-Host "⚙️  [3/4] Installing Brain Agent globally..."
if (Test-Path $localPkgJson) {
    Write-Host "  📁 Installing from local repository ($scriptDir)..."
    Write-Host "  💡 Tip: If a live Brain gateway is running, stop it first ('brain gateway stop') to avoid native addon locks." -ForegroundColor DarkGray
    Push-Location $scriptDir
    try {
        & $pkgMgr install
        if ($LASTEXITCODE -ne 0) { throw "$pkgMgr install failed (exit $LASTEXITCODE)" }
        & $pkgMgr run build
        if ($LASTEXITCODE -ne 0) { throw "$pkgMgr run build failed (exit $LASTEXITCODE)" }
        npm link
        if ($LASTEXITCODE -ne 0) { throw "npm link failed (exit $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
} elseif ($env:BRAIN_INSTALL_FROM -eq 'git') {
    Write-Host "  🌐 Installing from Git repository ($GitRepoUrl)..."
    npm install -g $GitRepoUrl
    if ($LASTEXITCODE -ne 0) { throw "npm install -g $GitRepoUrl failed" }
} else {
    Write-Host "  🌐 Installing '$NpmPackage@latest' from npm registry..."
    npm install -g "$NpmPackage@latest"
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  ⚠️ npm registry install failed. Falling back to Git repository..." -ForegroundColor Yellow
        npm install -g $GitRepoUrl
        if ($LASTEXITCODE -ne 0) { throw "Fallback Git install failed" }
    }
}

# 4. Verify & Run Diagnostics
Write-Host "🩺 [4/4] Verifying installation & running diagnostics..."
try {
    brain doctor
} catch {
    Write-Host "  ⚠️ Could not run 'brain doctor' directly. Check your PATH." -ForegroundColor Yellow
}

Write-Host "`n================================================================" -ForegroundColor Green
Write-Host "🎉 Brain Agent installation complete!" -ForegroundColor Green
Write-Host "Quick Start Commands:" -ForegroundColor Cyan
Write-Host "  • brain                     - Start interactive terminal REPL" -ForegroundColor Yellow
Write-Host "  • brain `"<prompt>`"           - One-shot autonomous execution" -ForegroundColor Yellow
Write-Host "  • brain setup               - Interactive setup wizard" -ForegroundColor Yellow
Write-Host "  • brain doctor              - System environment & API diagnostics" -ForegroundColor Yellow
Write-Host "  • brain serve 3199          - Start Web Cockpit on port 3199" -ForegroundColor Yellow
Write-Host "  • brain gateway setup       - Configure Telegram / Slack / Discord gateway" -ForegroundColor Yellow
Write-Host "  • brain gateway start       - Run 24/7 autonomous gateway daemon" -ForegroundColor Yellow
Write-Host "  • brain gateway startup     - Register windowless Windows logon task" -ForegroundColor Yellow
Write-Host "  • brain backup create       - Create single .tar.gz backup (.env excluded)" -ForegroundColor Yellow
Write-Host "  • brain update check        - Check for updates & safely sync ~/.brain" -ForegroundColor Yellow
Write-Host "  • brain uninstall           - Stop gateway (preserves ~/.brain by default)" -ForegroundColor Yellow
Write-Host "================================================================`n" -ForegroundColor Green

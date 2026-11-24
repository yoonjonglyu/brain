# ==============================================================================
# Brain Agent — Unified Windows PowerShell Installer
# Usage:
#   irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex
#   or locally: .\install.ps1
# ==============================================================================

$ErrorActionPreference = 'Stop'

Write-Host ""
Write-Host "  ____             _          _                    _   " -ForegroundColor Cyan
Write-Host " | __ ) _ __ __ _ (_)_ __    / \   __ _  ___ _ __ | |_ " -ForegroundColor Cyan
Write-Host " |  _ \| '__/ _` || | '_ \  / _ \ / _` |/ _ \ '_ \| __|" -ForegroundColor Cyan
Write-Host " | |_) | | | (_| || | | | |/ ___ \ (_| |  __/ | | | |_ " -ForegroundColor Cyan
Write-Host " |____/|_|  \__,_|/_|_| |_/_/   \_\__, |\___|_| |_|\__|" -ForegroundColor Cyan
Write-Host "                                  |___/                " -ForegroundColor Cyan
Write-Host "🚀 Brain Agent Harness v2.0.5 Windows Installer`n" -ForegroundColor Green

# 1. Check Node.js
Write-Host "🔍 [1/4] Checking Node.js environment..."
try {
    $nodeVer = (node -v).TrimStart('v')
    $major = [int]($nodeVer.Split('.')[0])
    if ($major -lt 22) {
        Write-Host "❌ Node.js v$nodeVer detected. Node.js >= 22.12.0 is required." -ForegroundColor Red
        Write-Host "Please download Node.js 22+ from https://nodejs.org/"
        exit 1
    }
    Write-Host "  ✅ Node.js v$nodeVer detected." -ForegroundColor Green
} catch {
    Write-Host "❌ Node.js is not installed or not in PATH." -ForegroundColor Red
    Write-Host "Please install Node.js 22 or higher from https://nodejs.org/"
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
$scriptDir = $PSScriptRoot
if (-not $scriptDir) {
    $scriptDir = (Get-Location).Path
}

if (Test-Path (Join-Path $scriptDir "package.json")) {
    Write-Host "  📁 Installing from local repository ($scriptDir)..."
    Push-Location $scriptDir
    try {
        & $pkgMgr install
        & $pkgMgr run build
        npm link
    } finally {
        Pop-Location
    }
} else {
    Write-Host "  🌐 Installing from Git repository..."
    npm install -g git+https://github.com/yoonjonglyu/brain.git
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
Write-Host "  • brain serve 3000          - Start Web UI dashboard on port 3000" -ForegroundColor Yellow
Write-Host "  • brain gateway start       - Run 24/7 autonomous Telegram gateway" -ForegroundColor Yellow
Write-Host "================================================================`n" -ForegroundColor Green


#!/usr/bin/env bash
# ==============================================================================
# Brain Agent — Unified Cross-Platform Installer (Linux / macOS / WSL)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.sh | bash
#   or locally: ./install.sh
# ==============================================================================

set -e

COLOR_RESET="\033[0m"
COLOR_CYAN="\033[1;36m"
COLOR_GREEN="\033[1;32m"
COLOR_YELLOW="\033[1;33m"
COLOR_RED="\033[1;31m"

echo -e "${COLOR_CYAN}"
cat << 'EOF'
  ____             _          _                    _   
 | __ ) _ __ __ _ (_)_ __    / \   __ _  ___ _ __ | |_ 
 |  _ \| '__/ _` || | '_ \  / _ \ / _` |/ _ \ '_ \| __|
 | |_) | | | (_| || | | | |/ ___ \ (_| |  __/ | | | |_ 
 |____/|_|  \__,_|/_|_| |_/_/   \_\__, |\___|_| |_|\__|
                                  |___/                
EOF
echo -e "🚀 Brain Agent Harness v2.0.5 Global Installer${COLOR_RESET}\n"

# 1. Check Node.js runtime
echo -e "🔍 [1/4] Checking Node.js environment..."
if ! command -v node >/dev/null 2>&1; then
    echo -e "${COLOR_RED}❌ Node.js is not installed.${COLOR_RESET}"
    echo "Please install Node.js 22 or higher via:"
    echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs"
    echo "  or using nvm: nvm install 22 && nvm use 22"
    exit 1
fi

NODE_VERSION=$(node -v | cut -d'v' -f2)
NODE_MAJOR=$(echo "$NODE_VERSION" | cut -d'.' -f1)

if [ "$NODE_MAJOR" -lt 22 ]; then
    echo -e "${COLOR_RED}❌ Node.js $NODE_VERSION detected. Node.js >= 22.12.0 is required.${COLOR_RESET}"
    echo "Please upgrade Node.js and run this script again."
    exit 1
fi
echo -e "${COLOR_GREEN}  ✅ Node.js v$NODE_VERSION detected.${COLOR_RESET}"

# 2. Check Package Manager
echo -e "📦 [2/4] Detecting package manager..."
if command -v pnpm >/dev/null 2>&1; then
    PKG_MGR="pnpm"
elif command -v npm >/dev/null 2>&1; then
    PKG_MGR="npm"
else
    echo -e "${COLOR_RED}❌ Neither pnpm nor npm found.${COLOR_RESET}"
    exit 1
fi
echo -e "${COLOR_GREEN}  ✅ Using package manager: $PKG_MGR${COLOR_RESET}"

# 3. Installation
echo -e "⚙️  [3/4] Installing Brain Agent globally..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd)"

if [ -f "$SCRIPT_DIR/package.json" ]; then
    echo "  📁 Installing from local repository ($SCRIPT_DIR)..."
    cd "$SCRIPT_DIR"
    $PKG_MGR install
    $PKG_MGR run build
    npm link
else
    echo "  🌐 Installing from Git repository..."
    npm install -g git+https://github.com/yoonjonglyu/brain.git
fi

# 4. Initialize ~/.brain and run diagnostics
echo -e "🩺 [4/4] Verifying installation & running diagnostics..."
if command -v brain >/dev/null 2>&1; then
    echo -e "${COLOR_GREEN}  ✅ 'brain' binary registered in PATH successfully!${COLOR_RESET}\n"
    brain doctor || true
else
    echo -e "${COLOR_YELLOW}  ⚠️ 'brain' binary was linked, but may not be in PATH.${COLOR_RESET}"
    echo "  Make sure npm global bin is in your PATH: export PATH=\"\$(npm config get prefix)/bin:\$PATH\""
fi

echo -e "\n${COLOR_GREEN}================================================================${COLOR_RESET}"
echo -e "${COLOR_GREEN}🎉 Brain Agent installation complete!${COLOR_RESET}"
echo -e "${COLOR_CYAN}Quick Start Commands:${COLOR_RESET}"
echo -e "  • ${COLOR_YELLOW}brain${COLOR_RESET}                     - Start interactive terminal REPL"
echo -e "  • ${COLOR_YELLOW}brain \"<prompt>\"${COLOR_RESET}           - One-shot autonomous execution"
echo -e "  • ${COLOR_YELLOW}brain setup${COLOR_RESET}               - Interactive setup wizard (API keys & models)"
echo -e "  • ${COLOR_YELLOW}brain doctor${COLOR_RESET}              - System environment & API diagnostics"
echo -e "  • ${COLOR_YELLOW}brain serve 3199${COLOR_RESET}          - Start Web UI dashboard on port 3199"
echo -e "  • ${COLOR_YELLOW}brain gateway start${COLOR_RESET}       - Run 24/7 autonomous Telegram gateway"
echo -e "${COLOR_GREEN}================================================================${COLOR_RESET}\n"


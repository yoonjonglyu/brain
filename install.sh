#!/usr/bin/env bash
# ==============================================================================
# Brain Agent — Unified Cross-Platform Installer (Linux / macOS / WSL)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.sh | bash
#   or from Git main: BRAIN_INSTALL_FROM=git curl -fsSL ... | bash
#   or custom path:   ./install.sh --brain-home /data/.brain
#   or env override:  BRAIN_HOME=/data/.brain curl -fsSL ... | bash
# ==============================================================================

set -e

BRAIN_HOME_ARG="${BRAIN_HOME:-}"
BRAIN_DATA_DIR_ARG="${BRAIN_DATA_DIR:-}"
BRAIN_WORKSPACE_ARG="${BRAIN_WORKSPACE:-}"
NON_INTERACTIVE=0

while [ $# -gt 0 ]; do
    case "$1" in
        --brain-home)
            BRAIN_HOME_ARG="$2"; shift 2 ;;
        --brain-data-dir)
            BRAIN_DATA_DIR_ARG="$2"; shift 2 ;;
        --brain-workspace)
            BRAIN_WORKSPACE_ARG="$2"; shift 2 ;;
        --non-interactive|-y)
            NON_INTERACTIVE=1; shift ;;
        *)
            shift ;;
    esac
done

COLOR_RESET="\033[0m"
COLOR_CYAN="\033[1;36m"
COLOR_GREEN="\033[1;32m"
COLOR_YELLOW="\033[1;33m"
COLOR_RED="\033[1;31m"

NPM_PACKAGE="ryuis-brain"
GIT_REPO_URL="git+https://github.com/yoonjonglyu/brain.git"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" >/dev/null 2>&1 && pwd)"

BANNER_VERSION=""
if [ -f "$SCRIPT_DIR/package.json" ] && command -v node >/dev/null 2>&1; then
    BANNER_VERSION="v$(node -p "require('$SCRIPT_DIR/package.json').version" 2>/dev/null || echo '')"
fi

echo -e "${COLOR_CYAN}"
cat << 'EOF'
  ____             _          _                    _   
 | __ ) _ __ __ _ (_)_ __    / \   __ _  ___ _ __ | |_ 
 |  _ \| '__/ _` || | '_ \  / _ \ / _` |/ _ \ '_ \| __|
 | |_) | | | (_| || | | | |/ ___ \ (_| |  __/ | | | |_ 
 |____/|_|  \__,_|/_|_| |_/_/   \_\__, |\___|_| |_|\__|
                                  |___/                
EOF
if [ -n "$BANNER_VERSION" ] && [ "$BANNER_VERSION" != "v" ]; then
    echo -e "🚀 Brain Agent Harness ${BANNER_VERSION} Global Installer${COLOR_RESET}\n"
else
    echo -e "🚀 Brain Agent Harness Global Installer${COLOR_RESET}\n"
fi

# 1. Check Node.js runtime (>= 22.12.0)
echo -e "🔍 [1/5] Checking Node.js environment..."
if ! command -v node >/dev/null 2>&1; then
    echo -e "${COLOR_RED}❌ Node.js is not installed.${COLOR_RESET}"
    echo "Please install Node.js >= 22.12.0 via:"
    echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs"
    echo "  or using nvm: nvm install 22 && nvm use 22"
    exit 1
fi

NODE_VERSION=$(node -v | cut -d'v' -f2)
NODE_MAJOR=$(echo "$NODE_VERSION" | cut -d'.' -f1)
NODE_MINOR=$(echo "$NODE_VERSION" | cut -d'.' -f2)

if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
    echo -e "${COLOR_RED}❌ Node.js $NODE_VERSION detected. Node.js >= 22.12.0 is required.${COLOR_RESET}"
    echo "Please upgrade Node.js and run this script again."
    exit 1
fi
echo -e "${COLOR_GREEN}  ✅ Node.js v$NODE_VERSION detected.${COLOR_RESET}"

# 2. Check Package Manager
echo -e "📦 [2/5] Detecting package manager..."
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
echo -e "⚙️  [3/5] Installing Brain Agent globally..."
if [ -f "$SCRIPT_DIR/package.json" ]; then
    echo "  📁 Installing from local repository ($SCRIPT_DIR)..."
    cd "$SCRIPT_DIR"
    $PKG_MGR install
    $PKG_MGR run build
    npm link
elif [ "${BRAIN_INSTALL_FROM:-npm}" = "git" ]; then
    echo "  🌐 Installing from Git repository ($GIT_REPO_URL)..."
    npm install -g "$GIT_REPO_URL"
else
    echo "  🌐 Installing '$NPM_PACKAGE@latest' from npm registry..."
    if ! npm install -g "${NPM_PACKAGE}@latest"; then
        echo -e "${COLOR_YELLOW}  ⚠️ npm registry install failed. Falling back to Git repository...${COLOR_RESET}"
        npm install -g "$GIT_REPO_URL"
    fi
fi

# 4. Configure Storage Paths (Optional custom drive/mount)
echo -e "💾 [4/5] Configuring Brain home & storage paths..."
DEFAULT_HOME="$HOME/.brain"
if [ -z "$BRAIN_HOME_ARG" ] && [ "$NON_INTERACTIVE" -eq 0 ] && [ -t 0 ]; then
    read -r -p "  Brain home directory (default: $DEFAULT_HOME, Enter to keep): " HOME_INPUT || true
    if [ -n "$HOME_INPUT" ]; then
        BRAIN_HOME_ARG="$HOME_INPUT"
    fi
fi

persist_shell_env() {
    local key="$1"
    local val="$2"
    local rc_file=""
    if [ -n "${ZSH_VERSION:-}" ] || [ "${SHELL:-}" = "/bin/zsh" ] || [ -f "$HOME/.zshrc" ]; then
        rc_file="$HOME/.zshrc"
    elif [ -f "$HOME/.bashrc" ]; then
        rc_file="$HOME/.bashrc"
    else
        rc_file="$HOME/.profile"
    fi
    touch "$rc_file"
    if grep -q "^export ${key}=" "$rc_file" 2>/dev/null; then
        local tmp_rc="${rc_file}.brain.tmp"
        grep -v "^export ${key}=" "$rc_file" > "$tmp_rc" || true
        mv "$tmp_rc" "$rc_file"
    fi
    printf '\nexport %s="%s"\n' "$key" "$val" >> "$rc_file"
    echo -e "${COLOR_GREEN}  ✅ ${key}='${val}' exported & saved to ${rc_file}${COLOR_RESET}"
}

if [ -n "$BRAIN_HOME_ARG" ]; then
    mkdir -p "$BRAIN_HOME_ARG"
    RESOLVED_HOME="$(cd "$BRAIN_HOME_ARG" && pwd)"
    export BRAIN_HOME="$RESOLVED_HOME"
    persist_shell_env "BRAIN_HOME" "$RESOLVED_HOME"
else
    echo -e "${COLOR_GREEN}  ✅ Using default BRAIN_HOME: $DEFAULT_HOME${COLOR_RESET}"
fi

if [ -n "$BRAIN_DATA_DIR_ARG" ]; then
    mkdir -p "$BRAIN_DATA_DIR_ARG"
    RESOLVED_DATA="$(cd "$BRAIN_DATA_DIR_ARG" && pwd)"
    export BRAIN_DATA_DIR="$RESOLVED_DATA"
    persist_shell_env "BRAIN_DATA_DIR" "$RESOLVED_DATA"
fi

if [ -n "$BRAIN_WORKSPACE_ARG" ]; then
    mkdir -p "$BRAIN_WORKSPACE_ARG"
    RESOLVED_WS="$(cd "$BRAIN_WORKSPACE_ARG" && pwd)"
    export BRAIN_WORKSPACE="$RESOLVED_WS"
    persist_shell_env "BRAIN_WORKSPACE" "$RESOLVED_WS"
fi

# 5. Initialize ~/.brain and run diagnostics
echo -e "🩺 [5/5] Verifying installation & running diagnostics..."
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
echo -e "  • ${COLOR_YELLOW}brain serve 3199${COLOR_RESET}          - Start Web Cockpit on port 3199"
echo -e "  • ${COLOR_YELLOW}brain gateway setup${COLOR_RESET}       - Configure Telegram / Slack / Discord gateway"
echo -e "  • ${COLOR_YELLOW}brain gateway start${COLOR_RESET}       - Run 24/7 autonomous gateway daemon"
echo -e "  • ${COLOR_YELLOW}brain backup create${COLOR_RESET}       - Create single .tar.gz backup (.env excluded)"
echo -e "  • ${COLOR_YELLOW}brain update check${COLOR_RESET}        - Check for updates & safely sync ~/.brain"
echo -e "  • ${COLOR_YELLOW}brain uninstall${COLOR_RESET}           - Stop gateway (preserves ~/.brain by default)"
echo -e "${COLOR_GREEN}================================================================${COLOR_RESET}\n"

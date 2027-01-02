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
GIT_REPO_URL="https://github.com/yoonjonglyu/brain.git"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" >/dev/null 2>&1 && pwd)"

brain_package_root() {
    local root="$1" candidate
    for candidate in "$root/harness/brain" "$root"; do
        if [ -f "$candidate/package.json" ] && command -v node >/dev/null 2>&1 && [ "$(node -p 'require(process.argv[1]).name' "$candidate/package.json" 2>/dev/null)" = "$NPM_PACKAGE" ]; then
            printf '%s\n' "$candidate"
            return 0
        fi
    done
    return 1
}
LOCAL_PACKAGE_ROOT="$(brain_package_root "$SCRIPT_DIR" || true)"
BANNER_VERSION=""
if [ -n "$LOCAL_PACKAGE_ROOT" ]; then
    BANNER_VERSION="v$(node -p 'require(process.argv[1]).version' "$LOCAL_PACKAGE_ROOT/package.json" 2>/dev/null || echo '')"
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

# 1. Check Node.js runtime (minVersion loaded from config/runtime-deps.json when available)
MIN_NODE_VERSION="22.12.0"
if [ -n "$LOCAL_PACKAGE_ROOT" ] && [ -f "$LOCAL_PACKAGE_ROOT/config/runtime-deps.json" ] && command -v node >/dev/null 2>&1; then
    MANIFEST_NODE_VER="$(node -p 'try { require(process.argv[1]).core.node.minVersion || "" } catch { "" }' "$LOCAL_PACKAGE_ROOT/config/runtime-deps.json" 2>/dev/null || true)"
    if [ -n "$MANIFEST_NODE_VER" ]; then
        MIN_NODE_VERSION="$MANIFEST_NODE_VER"
    fi
fi
REQ_NODE_MAJOR=$(echo "$MIN_NODE_VERSION" | cut -d'.' -f1)
REQ_NODE_MINOR=$(echo "$MIN_NODE_VERSION" | cut -d'.' -f2)

echo -e "🔍 [1/5] Checking Node.js environment (>= v${MIN_NODE_VERSION})..."
if ! command -v node >/dev/null 2>&1; then
    echo -e "${COLOR_RED}❌ Node.js is not installed.${COLOR_RESET}"
    echo "Please install Node.js >= ${MIN_NODE_VERSION} via:"
    echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs"
    echo "  or using nvm: nvm install 22 && nvm use 22"
    exit 1
fi

NODE_VERSION=$(node -v | cut -d'v' -f2)
NODE_MAJOR=$(echo "$NODE_VERSION" | cut -d'.' -f1)
NODE_MINOR=$(echo "$NODE_VERSION" | cut -d'.' -f2)

if [ "$NODE_MAJOR" -lt "$REQ_NODE_MAJOR" ] || { [ "$NODE_MAJOR" -eq "$REQ_NODE_MAJOR" ] && [ "$NODE_MINOR" -lt "$REQ_NODE_MINOR" ]; }; then
    echo -e "${COLOR_RED}❌ Node.js $NODE_VERSION detected. Node.js >= ${MIN_NODE_VERSION} is required.${COLOR_RESET}"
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
install_brain_source() {
    local root="$1" package_root
    package_root="$(brain_package_root "$root")" || { echo "No ryuis-brain package found at $root"; return 1; }
    echo "Installing Brain from local source: $package_root"
    (
        cd "$root"
        "$PKG_MGR" install
        "$PKG_MGR" run build
        if [ "$package_root" != "$root" ]; then
            npm link --workspace=ryuis-brain
        else
            npm link
        fi
    )
}
install_brain_from_git() {
    command -v git >/dev/null 2>&1 || { echo 'Git is required for source installation.'; return 1; }
    local source_root="${BRAIN_SOURCE_DIR:-$HOME/.brain-source/brain}"
    if [ -e "$source_root" ]; then
        echo "Source checkout exists at $source_root. Run install.sh from that checkout; it will not be overwritten."
        return 1
    fi
    mkdir -p "$(dirname "$source_root")"
    git clone -- "$GIT_REPO_URL" "$source_root"
    install_brain_source "$(cd "$source_root" && pwd)"
}
echo "[3/5] Installing Brain Agent globally..."
if [ -n "$LOCAL_PACKAGE_ROOT" ]; then
    install_brain_source "$SCRIPT_DIR"
elif [ "${BRAIN_INSTALL_FROM:-npm}" = "git" ]; then
    install_brain_from_git
else
    if ! npm install -g "${NPM_PACKAGE}@latest"; then
        echo "npm registry install failed. Falling back to retained Git source..."
        install_brain_from_git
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

# Best-effort optional edge-tts install when Python 3 is available
if command -v python3 >/dev/null 2>&1; then
    if ! python3 -c "import edge_tts" >/dev/null 2>&1; then
        echo -e "${COLOR_CYAN}  ℹ️ Installing optional neural TTS package (edge-tts>=6.1.0)...${COLOR_RESET}"
        python3 -m pip install --quiet "edge-tts>=6.1.0" >/dev/null 2>&1 || true
    fi
fi

# 5. Initialize ~/.brain and run diagnostics
echo -e "🩺 [5/5] Verifying installation & running diagnostics..."
if command -v brain >/dev/null 2>&1; then
    echo -e "${COLOR_GREEN}  ✅ 'brain' binary registered in PATH successfully!${COLOR_RESET}\n"
    brain doctor || true
    TARGET_HOME="${BRAIN_HOME:-$DEFAULT_HOME}"
    if [ "$NON_INTERACTIVE" -eq 0 ] && [ -t 0 ] && [ ! -f "$TARGET_HOME/.env" ]; then
        read -r -p "🧙 No .env detected yet at '${TARGET_HOME}/.env'. Run onboarding wizard now (brain init)? (Y/n): " RUN_WIZ || true
        case "${RUN_WIZ:-Y}" in
            [Yy]*|"") brain init || true ;;
        esac
    fi
else
    echo -e "${COLOR_YELLOW}  ⚠️ 'brain' binary was linked, but may not be in PATH.${COLOR_RESET}"
    echo "  Make sure npm global bin is in your PATH: export PATH=\"\$(npm config get prefix)/bin:\$PATH\""
fi

echo -e "\n${COLOR_GREEN}================================================================${COLOR_RESET}"
echo -e "${COLOR_GREEN}🎉 Brain Agent installation complete!${COLOR_RESET}"
echo -e "${COLOR_CYAN}Quick Start Commands:${COLOR_RESET}"
echo -e "  • ${COLOR_YELLOW}brain init${COLOR_RESET}                - Interactive onboarding wizard (API keys, model, STT, gateway)"
echo -e "  • ${COLOR_YELLOW}brain${COLOR_RESET}                     - Start interactive terminal REPL"
echo -e "  • ${COLOR_YELLOW}brain \"<prompt>\"${COLOR_RESET}           - One-shot autonomous execution"
echo -e "  • ${COLOR_YELLOW}brain setup${COLOR_RESET}               - Interactive setup wizard"
echo -e "  • ${COLOR_YELLOW}brain doctor${COLOR_RESET}              - System environment & API diagnostics"
echo -e "  • ${COLOR_YELLOW}brain serve 3199${COLOR_RESET}          - Start Unified API + Web Cockpit on port 3199"
echo -e "  • ${COLOR_YELLOW}brain api${COLOR_RESET}                 - Start standalone composable API server"
echo -e "  • ${COLOR_YELLOW}brain cockpit${COLOR_RESET}             - Start standalone Web Cockpit UI"
echo -e "  • ${COLOR_YELLOW}brain live${COLOR_RESET}                - Launch Live Control Studio (Gemini Live)"
echo -e "  • ${COLOR_YELLOW}brain yongyeon${COLOR_RESET}            - Launch Yongyeon 3D Sanctuary (http://127.0.0.1:3299)"
echo -e "  • ${COLOR_YELLOW}brain gateway setup${COLOR_RESET}       - Configure Telegram / Slack / Discord gateway"
echo -e "  • ${COLOR_YELLOW}brain gateway start${COLOR_RESET}       - Run 24/7 autonomous gateway daemon"
echo -e "  • ${COLOR_YELLOW}brain backup create${COLOR_RESET}       - Create single .tar.gz backup (.env excluded)"
echo -e "  • ${COLOR_YELLOW}brain update check${COLOR_RESET}        - Check for updates & safely sync ~/.brain"
echo -e "  • ${COLOR_YELLOW}brain uninstall${COLOR_RESET}           - Stop gateway (preserves ~/.brain by default)"
echo -e "${COLOR_GREEN}================================================================${COLOR_RESET}\n"

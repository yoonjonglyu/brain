# Getting Started with Brain (v2.1.0)

> **Language**: [ English | [한국어](./GETTING_STARTED.ko.md) ] · [Core Rules](../harness/brain/docs/CORE_RULES.md) · [Visual Architecture Atlas](../harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md) · [Docs Hub](./README.md)

**Brain** is a **local-first, biomimetic Personal AGI harness** built for precision, sovereignty, and long-horizon reliability. This guide walks you from a clean machine to an active terminal agent, optional web cockpit, 24/7 messenger gateway, local open-source voice STT, and the Yongyeon 3D sanctuary.

---

## 1. Prerequisites & Installation

All core and optional runtime version requirements are defined in a single manifest ([`harness/brain/config/runtime-deps.json`](../harness/brain/config/runtime-deps.json)) and verified automatically by `brain doctor` and `brain update apply`:

| Tier | Runtime / Package | Min Version | Used By |
| :--- | :--- | :--- | :--- |
| **Core** | **Node.js** + npm | `>= 22.12.0` | Brain CLI, Gateway, Web Cockpit, Yongyeon server |
| **Core (Git mode)** | **Git** | `>= 2.30.0` | Source installs, `brain update apply`, `git-insights` |
| **Optional** | **Python 3** (`python` / `py -3` / `python3`) | `>= 3.9.0` (`3.12+` rec.) | Python sandbox & syntax check, Yongyeon VRM/TTS, GNM sidecar |
| **Optional** | **`pillow`**, **`edge-tts`** | `>= 10.0.0`, `>= 6.1.0` | Yongyeon CC0 VRM avatar forge & Neural KO/EN TTS |
| **Optional** | **`uv`** / Local STT `.venv` | `>= 0.4.0` | GNM Perception webcam sidecar / offline Whisper STT |

### Option A — Global npm install (Recommended)

```sh
npm install -g ryuis-brain@2.1.0
```

### Option B — Unified installer (supports custom drive/home)

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex
# Custom data drive example:
.\install.ps1 -BrainHome "E:\.brain"
```

**macOS / Linux / WSL:**
```sh
curl -fsSL https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.sh | bash
# Custom home example:
./install.sh --brain-home /data/.brain
```

> **Windows PowerShell tip (`AllSigned` / `Restricted` policy):**  
> If running `brain` fails with a script-signing error on `brain.ps1`, invoke **`brain.cmd`** instead (for example `brain.cmd doctor`, `brain.cmd init`).

### Option C — From a local source checkout

```sh
pnpm install --frozen-lockfile
pnpm run build
npm link --workspace=ryuis-brain   # If native rebuild fails on Windows without VS Build Tools, add --ignore-scripts
```

---

## 2. Two-Minute Onboarding Wizard

Launch the interactive setup wizard:

```sh
brain init        # (also works as: brain setup | brain env wizard)
```

The wizard guides you through 5 steps:

1. **Language (`system.locale`)**: Choose Korean (`ko`) or English (`en`).
2. **AI Model Providers**: Configure one or multiple keys (OpenRouter, OpenAI, Anthropic, Google Gemini/Gemma 4, NVIDIA NIM) for automatic fallback — or choose **Ollama Local** with zero API key.
3. **Model Pipeline & Approval Mode**:
   - Auto-matched 3-stage pipeline (`Planner -> Worker -> Verifier`), single default model, or offline Ollama.
   - HITL safety mode: `manual` (safest), `auto` (balanced default), or `turbo` (fast; critical deletes/downloads still require confirmation).
4. **24/7 Messaging Gateways (Optional)**: Configure Telegram, Slack (Socket Mode), or Discord and run an instant live connection check.
5. **Local Voice STT, Storage Paths & Port**: Auto-detects an existing `<BRAIN_HOME>/tools/stt/stt_cli.py`, shows `BRAIN_HOME`/`BRAIN_DATA_DIR`/`BRAIN_WORKSPACE`, and sets your Web Cockpit port (`3199` default).

Verify your setup:

```sh
brain doctor
```

---

## 3. Everyday Interfaces

| Interface | Command | Default URL / Notes |
| --- | --- | --- |
| **Terminal REPL** | `brain` | Interactive session with slash commands (`/help`, `/status`, `/model`, `/profile`, `/compact`) |
| **One-shot Task** | `brain "summarize this repo"` | Executes once and exits cleanly |
| **Project-scoped** | `brain -C /path/to/project` | Runs anchored to that workspace root |
| **Web Cockpit** | `brain serve 3199` | `http://127.0.0.1:3199` (Mission Control, RSI Console, Dolls, Memory Hub, Profile Studio) |
| **24/7 Gateway** | `brain gateway setup` then `brain gateway start` | Telegram / Slack / Discord daemon |
| **Windows Auto-Start** | `brain gateway startup` | Registers windowless logon task (`BrainHarnessGatewayInteractive`) |
| **Yongyeon 3D Sanctuary** | `brain yongyeon` | `http://127.0.0.1:3299` (Three.js ink-wash sanctuary + Aria VRM + world model) |

> **Local-first data boundary:** Brain keeps your sessions, memories, SQLite databases, and logs inside `BRAIN_HOME` (`~/.brain` by default). Cloud model providers, remote MCP servers, and messaging gateways only transmit data externally when configured and used.

### First 5 Minutes: Try These Right Away

```sh
# 1. Inspect a codebase with deterministic tools
brain -C /path/to/project "Inspect this repository and summarize its architecture"

# 2. Inside interactive REPL (`brain`), check live Nociception fatigue & Proprioception host telemetry
/status

# 3. Switch profiles or mount the optional single-harness identity (Aria)
/profile list
/doll init Aria

# 4. Launch the Mission Control Web Cockpit or Yongyeon 3D Sanctuary
brain serve 3199
brain yongyeon
```

---

## 4. Voice STT (Local Open-Source or Cloud Fallback)

Brain handles Telegram voice notes (`.ogg`/`.opus`), audio files, and local microphone capture with the following priority:

1. **Local open-source STT (`BRAIN_STT_CMD`)** — zero API cost, fast, private.
2. **Google Gemini Audio** (`gemini-3.5-flash-lite` -> `gemini-3.8-flash` automatic 404 fallback).
3. **OpenAI Whisper API** (`whisper-1` via `OPENAI_API_KEY`).
4. **Groq Whisper API** (`whisper-large-v3-turbo` via `GROQ_API_KEY`).

### Recommended local STT stack (`sherpa-onnx` + `SenseVoiceSmall int8` + `Silero VAD`)

- Use the multilingual base archive **`sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17`** (do **not** use the Cantonese-only `2025-09-09` fine-tune for Korean/English).
- Pair with `silero_vad.onnx` for long-audio segmentation and microphone auto-stop.
- Point `BRAIN_STT_CMD` in `<BRAIN_HOME>/.env` to your wrapper script:
  ```env
  BRAIN_STT_CMD=/path/to/.venv/bin/python /path/to/stt_cli.py
  ```
- Brain invokes `<BRAIN_STT_CMD> --file <path> --language ko-KR` for audio attachments and `<BRAIN_STT_CMD> --timeout <sec> --language ko-KR` for microphone capture, enforcing UTF-8 (`PYTHONUTF8=1`) on Windows.

---

## 5. Extending Brain

- **MCP Servers**: Browse presets with `/mcp catalog`, install via `/mcp install <preset>`, or add custom HTTP/stdio endpoints with `/mcp add`.
- **Official Plugins**: 10 bundled official plugins (including `code-graph`, `markdown-vault`, `git-insights`, `sqlite-explorer`, and `yongyeon-bridge`).
- **Profiles & Dolls**: Switch work/persona profiles via `/profile` or Web Cockpit Profile Studio. Mount the optional single-harness identity **Aria (`dolls.db`)** via `/doll` or `#/dolls`.
- **Official Product Website**: Interactive Asharyu-designed site & docs hub is live at **[archive.ryuislabs.com/brain](https://archive.ryuislabs.com/brain/)** (source: [`apps/website`](../apps/website), design system: [docs.ryuislabs.com](https://docs.ryuislabs.com/)).

---

## 6. Operations, Backup & Troubleshooting

```sh
brain backup create     # Single .tar.gz archive (.env excluded for safety)
brain update check      # Inspect upstream updates safely
brain update sync       # Sync ~/.brain templates without losing user data
brain uninstall         # Stop gateway & unlink CLI (preserves ~/.brain by default)
```

| Symptom | Cause | Fix |
| --- | --- | --- |
| `brain.ps1 cannot be loaded` on Windows | PowerShell `AllSigned` / `Restricted` policy | Run `brain.cmd` instead of `brain` |
| `npm install -g` fails on `better-sqlite3` | Missing VS C++ Build Tools on Windows | Install from source and link with `npm link --ignore-scripts` |
| Telegram voice returns HTTP 404 | Outdated `gemini-2.5-flash` audio model | Update to latest build (`gemini-3.5-flash-lite` -> `gemini-3.8-flash`) or configure local `BRAIN_STT_CMD` |
| Web Cockpit shows 401 on API calls | Protected API requires bearer token | Authenticate with the token printed by `brain serve` |
| Gateway changes not applied after `.env` edit | Running daemon cached old env | Restart gateway via `brain gateway restart` (or task scheduler restart) |

---

## 7. Next Steps & Deeper Reading

- **[Core Engineering Rules (`CORE_RULES.md`)](../harness/brain/docs/CORE_RULES.md)** — Understand the 6 design principles behind Brain (*Precision over speed, Two-Zone boundaries, Membrane-first integrity*).
- **[Biomimetic Visual Architecture Atlas](../harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md)** — Explore the 1:1 human body & 17-region brain maps, turn signal flow, and Kernel IoC DAG.
- **[Gateway Operations Guide](../harness/brain/docs/GATEWAY_OPERATIONS.md)** — Run Brain 24/7 on Telegram, Slack, and Discord with HITL approval.
- **[MCP Integration Guide](../harness/brain/docs/MCP.md)** — Connect external Model Context Protocol tools, resources, and prompts.

<div align="center">
  <img src="harness/brain/assets/dolls/aria-logo.png" alt="Brain × Aria — Azure Dragon Emblem" width="144" />
  <h1>Brain</h1>
  <p><strong>A local-first, self-hosted AI agent harness for developers and personal assistants.</strong></p>
</div>

Brain connects language models to tools, persistent memory, a terminal, an optional web cockpit, messaging channels, local open-source voice STT, and the optional **Yongyeon (龍淵)** 3D sanctuary.

[![CI](https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml/badge.svg)](https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml)
[**npm**](https://www.npmjs.com/package/ryuis-brain) |
[**v2.0.11 release**](https://github.com/yoonjonglyu/brain/releases/tag/v2.0.11) |
[**Getting Started**](docs/GETTING_STARTED.md) |
[**시작 가이드 (KR)**](docs/GETTING_STARTED.ko.md) |
[**Official Website**](https://archive.ryuislabs.com/brain/) |
[**GPL-3.0-or-later**](LICENSE)

## Why Brain?

- **One execution runtime:** local project work, structured tool calls, persistent sessions, and human-in-the-loop approval controls (`manual` / `auto` / `turbo`).
- **Provider choice:** configured cloud models (OpenRouter, OpenAI, Anthropic, Gemini/Gemma 4, NVIDIA NIM) or local Ollama — with multi-key fallback and adaptive 3-stage routing.
- **Voice-ready & extensible:** local open-source STT (`sherpa-onnx` + `SenseVoiceSmall int8` + `Silero VAD` via `BRAIN_STT_CMD`) with cloud fallback, MCP tools/resources/prompts, a plugin SDK, and 10 bundled official plugins (including `yongyeon-bridge`).
- **Optional interfaces:** terminal REPL, Web Cockpit (`brain serve 3199`), 24/7 Telegram/Slack/Discord gateway, the Doll runtime (`Aria`), and the **Yongyeon** 3D sanctuary (`brain yongyeon`).
- **Local-first data:** state stays inside `BRAIN_HOME` (`~/.brain` by default). Cloud providers, remote MCP servers, and messaging integrations only send data externally when configured and used.

## Quick start

Requires **Node.js 22.12+** and npm.

```sh
npm install -g ryuis-brain@2.0.11
brain init        # Bilingual interactive wizard (providers, approval mode, gateway, STT, paths)
brain doctor      # Verify environment, API keys, and gateway health
brain             # Launch interactive terminal REPL
```

On Windows PowerShell environments with `AllSigned`/`Restricted` execution policy, invoke **`brain.cmd`** instead of `brain`.

Read the full step-by-step guides:
- **[Getting Started (EN)](docs/GETTING_STARTED.md)** · **[시작 가이드 (KO)](docs/GETTING_STARTED.ko.md)**
- **[Gateway operations](harness/brain/docs/GATEWAY_OPERATIONS.md)** · **[한국어](harness/brain/docs/GATEWAY_OPERATIONS.ko.md)**
- **[MCP guide](harness/brain/docs/MCP.md)** · **[Architecture](harness/brain/BRAIN.md)** · **[Core design specification](harness/brain/docs/CORE_ARCHITECTURE.md)** · **[Changelog](harness/brain/CHANGELOG.md)**

The development branch also contains the new typed internal protocol boundary and Aria Live Studio; see the Unreleased changelog. The npm installation above still refers to the released version.

## Workspace structure

Brain is organized as a modular monorepo while keeping the public npm distribution at [`ryuis-brain`](https://www.npmjs.com/package/ryuis-brain).

| Group | Purpose |
| --- | --- |
| [harness/brain](harness/brain/README.md) | Core 6-layer pure-DAG harness, CLI, gateway, web cockpit, built-in tools & runtime |
| [apps/website](apps/website/README.md) | Official Brain product & docs website built with `asharyu-design-react` |
| [apps/yongyeon](apps/yongyeon/README.md) | **Yongyeon (龍淵)** — 1st-person 3D ink-wash sanctuary & deterministic world model for Aria |
| [plugins](plugins/README.md) | Independently versioned extension packages (SDK + 10 bundled official plugins) |
| [docs](docs/README.md) | Getting-started guides, workspace architecture, and design specs |

Launch the optional apps from the workspace root:

```sh
pnpm run website:dev      # Official product website (Asharyu React)
npm run yongyeon:serve    # Yongyeon 3D sanctuary (http://127.0.0.1:3299)
# or from a global npm install:
brain yongyeon
```

## Local development

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run test:all
pnpm run test:plugins
pnpm run test:yongyeon
pnpm run build
pnpm run test:smoke
pnpm run eval
```

For source installation use [install.sh](install.sh) or [install.ps1](install.ps1). Please report bugs or ideas on [GitHub Issues](https://github.com/yoonjonglyu/brain/issues) (without API keys or private logs).

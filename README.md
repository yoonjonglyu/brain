<div align="center">
  <img src="harness/brain/assets/dolls/aria-logo.png" alt="Brain × Aria — Azure Dragon Emblem" width="144" />
  <h1>Brain</h1>
  <p><strong>A local-first, self-hosted AI agent harness for developers and personal assistants.</strong></p>
</div>

Brain connects language models to tools, persistent memory, a terminal, an optional web cockpit, messaging channels, and the optional **Yongyeon (龍淵)** 3D sanctuary.

[![CI](https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml/badge.svg)](https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml)
[**npm**](https://www.npmjs.com/package/ryuis-brain) |
[**v2.0.10 release**](https://github.com/yoonjonglyu/brain/releases/tag/v2.0.10) |
[**GPL-3.0-or-later**](LICENSE) |
[**Korean README**](harness/brain/README.ko.md)

## Why Brain?

- **One execution runtime:** local project work, structured tool calls, persistent sessions, and human-in-the-loop approval controls.
- **Provider choice:** use configured cloud models (including OpenAI, Gemini and Anthropic) or a local Ollama installation; adaptive routing and fallback support different task demands.
- **Extensible:** MCP tools, resources and prompts, a plugin SDK, and ten bundled official plugins (including `yongyeon-bridge`).
- **Optional interfaces:** CLI, web cockpit, Telegram/Slack/Discord gateway, and the Doll runtime for persistent intentions and scheduled routines.
- **Local data:** the harness runs on your own machine and retains its local state. Cloud providers, remote MCP servers, and messaging integrations may send data outside that machine when configured and used.

## Quick start

Requires Node.js **22.12+** and npm. Install the tested v2.0.10 release:

```sh
npm install -g ryuis-brain@2.0.10
brain init
brain doctor
brain
```

The setup wizard lets you configure a model provider; Brain does not include model weights or API keys. For a specific project, run `brain -C /path/to/project`. The optional web cockpit can be started explicitly with `brain serve 3199`; gateway HTTP API and cockpit features are disabled by default.

Read the [full setup guide](harness/brain/README.md#-quick-start), [gateway operations](harness/brain/docs/GATEWAY_OPERATIONS.md), and [MCP guide](harness/brain/docs/MCP.md). Please use [GitHub Issues](https://github.com/yoonjonglyu/brain/issues) for reproducible bugs or feature suggestions. Include the Brain version, OS, and steps to reproduce, without API keys or private logs.

Brain is under active development. The release is covered by [CI](https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml), but model behavior and computer-use results still depend on the configured provider and local environment.

## Workspace structure

Brain is a local-first autonomous agent harness and plugin ecosystem. The existing public npm distribution remains [`ryuis-brain`](https://www.npmjs.com/package/ryuis-brain).

| Group | Purpose |
| --- | --- |
| [harness/brain](harness/brain/README.md) | Complete harness, CLI, gateway, web cockpit, built-in tools and runtime |
| [plugins](plugins/README.md) | Independently versioned extension packages (12 packages including SDK and `yongyeon-bridge`) |
| [apps](apps/README.md) | [Yongyeon (`apps/yongyeon`)](apps/yongyeon/README.md) — First-person 3D ink-wash sanctuary & deterministic world model for Aria |
| [docs](docs/README.md) | Workspace, migration, and [Yongyeon architecture](docs/YONGYEON_ARCHITECTURE.md) guidance |

To launch the playable Yongyeon sanctuary (global npm install or workspace root):

```sh
brain yongyeon            # Global npm install (bundled in ryuis-brain)
npm run yongyeon:serve    # From workspace source checkout
# Open http://127.0.0.1:3299
```

## Local development

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run test:all
pnpm run build
pnpm run test:smoke
```

For standalone npm installation: `npm install -g ryuis-brain`. For a source checkout use [install.sh](install.sh) or [install.ps1](install.ps1); these link the harness package, not the private workspace root. Persistent Brain home/data are not moved by this repository migration.

- [Full Brain README](harness/brain/README.md) / [Korean README](harness/brain/README.ko.md)
- [Gateway operations](harness/brain/docs/GATEWAY_OPERATIONS.md) / [한국어](harness/brain/docs/GATEWAY_OPERATIONS.ko.md)
- [Architecture](harness/brain/BRAIN.md) / [Changelog](harness/brain/CHANGELOG.md)
- [MCP setup and operations](harness/brain/docs/MCP.md) / [Interface and response languages](harness/brain/docs/I18N.md)
- [Adaptive context policy proposal](harness/brain/docs/ADAPTIVE_CONTEXT_POLICY.md)

Each plugin publishes independently. The workspace root npm package is marked private; publish the standalone harness or individual plugins instead.

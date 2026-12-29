# Brain Companion Applications

Optional web and 3D applications built around the core `harness/brain` Personal AGI runtime.

| App | Stack & Highlights | Local Launch |
| :--- | :--- | :--- |
| **[`apps/cockpit`](cockpit/README.md)** | **Web Cockpit (`@ryuis-brain/cockpit`)** — Zero-build dark-glassmorphic Mission Control SPA (17 classic JS modules, EN/KO i18n, Doll view, Host Resource Monitor, Remote Desktop). Zero core imports; communicates purely over `/v1/*` HTTP/SSE. Embedded in `brain serve` via `dist/bundled-apps/cockpit/` or run standalone with `/v1/*` reverse proxy. | `pnpm run cockpit:serve` (`:3198`) or `brain serve` |
| **[`apps/api`](api/README.md)** | **Unified API (`@ryuis-brain/api`)** — Composable HTTP/SSE/WebSocket API & optional multi-tenant SaaS backend consuming `ryuis-brain/runtime` in-process (zero 2-hop HTTP). Supports presets (`local`, `yongyeon`, `openai`, `saas`, `all`), `-name` exclusions, lazy SaaS DB init, separate port mounts (`--mount=saas:3100`), dynamic extra endpoints (`--extra-endpoint`), and `GET /v1/endpoints`. | `pnpm run api:serve` (`:3199`) or `brain serve` |
| **[`apps/live-control`](live-control/README.md)** | **Live Control (`@ryuis-brain/live-control`)** — Standalone real-time multimodal audio + camera/screen streaming service (Gemini Live WebSocket bridge, frame-diff `ScreenStreamer`, `LiveSafetyGate`, `OverlayBridge`, emergency kill-switch, and Live Studio web UI). | `pnpm run live-control:serve` (`:3200`) |
| **[`apps/website`](website/README.md)** | **Official Product Website & Docs Hub** — Vite + React 19 + TypeScript with **`asharyu-design-react`** & **`asharyu-design-token`** (Yin-Yang light/dark themes, Wu Xing semantic palette, interactive runtime diagram, biomimetic visual atlas & 6 core rules, Yongyeon 3D stage & 7-state Aria Doll sticker showcase, setup command configurator, and bilingual KO/EN docs hub). | `pnpm run website:dev` (`:4173`) |
| **[`apps/yongyeon`](yongyeon/README.md)** | **Yongyeon (龍淵)** — First-person 3D East Asian ink-wash sanctuary (Three.js r187) set inside misty black obsidian cliffs with a glowing jade-green dragon pond, embodied companion UI, **Aria Live Studio** (`/live`), deep read-only Brain DOLL mirror (`dolls.db`), SQLite event store (`node:sqlite`), and What-if rollout sandbox. | `npm run yongyeon:serve` or `brain yongyeon` (`:3299`) |

The existing CLI, gateway, and web cockpit remain part of the complete [`harness/brain`](../harness/brain/README.md) distribution.

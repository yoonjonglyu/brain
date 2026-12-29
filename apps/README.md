# Brain Companion Applications

Optional web and 3D applications built around the core `harness/brain` Personal AGI runtime.

| App | Stack & Highlights | Local Launch |
| :--- | :--- | :--- |
| **[`apps/cockpit`](cockpit/README.md)** | **Web Cockpit (`@ryuis-brain/cockpit`)** — Zero-build dark-glassmorphic Mission Control SPA (17 classic JS modules, EN/KO i18n, Doll view, Host Resource Monitor, Remote Desktop). Zero core imports; communicates purely over `/v1/*` HTTP/SSE. Embedded in `brain serve` via `dist/bundled-apps/cockpit/` or run standalone with `/v1/*` reverse proxy. | `pnpm run cockpit:serve` (`:3198`) or `brain serve` |
| **[`apps/agent-backend`](agent-backend/README.md)** | **Agent Backend (`@ryuis-brain/agent-backend`)** — Standalone multi-tenant AI Agent Backend with API keys (`bk_live_...`), rate limiting, SQLite WAL async job queue (`tenants.db`, `agent_jobs.db`, `traces.db`), Langfuse/OTel tracing, and RFC 6455 WebSocket gateway (`/v1/agent/ws`). Delegates execution over HTTP to `harness/brain`. | `pnpm run agent-backend:serve` (`:3100`) |
| **[`apps/live-control`](live-control/README.md)** | **Live Control (`@ryuis-brain/live-control`)** — Standalone real-time multimodal audio + camera/screen streaming service (Gemini Live WebSocket bridge, frame-diff `ScreenStreamer`, `LiveSafetyGate`, `OverlayBridge`, emergency kill-switch, and Live Studio web UI). | `pnpm run live-control:serve` (`:3200`) |
| **[`apps/website`](website/README.md)** | **Official Product Website & Docs Hub** — Vite + React 19 + TypeScript with **`asharyu-design-react`** & **`asharyu-design-token`** (Yin-Yang light/dark themes, Wu Xing semantic palette, interactive runtime diagram, biomimetic visual atlas & 6 core rules, Yongyeon 3D stage & 7-state Aria Doll sticker showcase, setup command configurator, and bilingual KO/EN docs hub). | `pnpm run website:dev` (`:4173`) |
| **[`apps/yongyeon`](yongyeon/README.md)** | **Yongyeon (龍淵)** — First-person 3D East Asian ink-wash sanctuary (Three.js r187) set inside misty black obsidian cliffs with a glowing jade-green dragon pond, embodied companion UI, **Aria Live Studio** (`/live`), deep read-only Brain DOLL mirror (`dolls.db`), SQLite event store (`node:sqlite`), and What-if rollout sandbox. | `npm run yongyeon:serve` or `brain yongyeon` (`:3299`) |

The existing CLI, gateway, and web cockpit remain part of the complete [`harness/brain`](../harness/brain/README.md) distribution.

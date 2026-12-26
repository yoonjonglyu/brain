# Brain Companion Applications

Optional web and 3D applications built around the core `harness/brain` Personal AGI runtime.

| App | Stack & Highlights | Local Launch |
| :--- | :--- | :--- |
| **[`apps/website`](website/README.md)** | **Official Product Website & Docs Hub** — Vite + React 19 + TypeScript with **`asharyu-design-react`** & **`asharyu-design-token`** (Yin-Yang light/dark themes, Wu Xing semantic palette, interactive runtime diagram, biomimetic visual atlas & 6 core rules, Yongyeon 3D stage & 7-state Aria Doll sticker showcase, setup command configurator, and bilingual KO/EN docs hub). | `pnpm run website:dev` (`:4173`) |
| **[`apps/yongyeon`](yongyeon/README.md)** | **Yongyeon (龍淵)** — First-person 3D East Asian ink-wash sanctuary (Three.js r187) set inside misty black obsidian cliffs with a glowing jade-green dragon pond, embodied companion UI, **Aria Live Studio** (`/live`), deep read-only Brain DOLL mirror (`dolls.db`), SQLite event store (`node:sqlite`), and What-if rollout sandbox. | `npm run yongyeon:serve` or `brain yongyeon` (`:3299`) |

The existing CLI, gateway, and web cockpit remain part of the complete [`harness/brain`](../harness/brain/README.md) distribution.

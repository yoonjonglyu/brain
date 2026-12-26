# Brain Plugins (`plugins/`)

Independently versioned extension packages for the **Brain** Personal AGI harness. Each extension has its own package name, version, tests, and release lifecycle. The harness does not automatically activate workspace plugins — only install or load trusted plugins explicitly.

## Core SDK & Fixture

| Package | Role |
| :--- | :--- |
| **[`sdk`](sdk/README.md)** | Small independent public-facing plugin helpers and typed contracts |
| **[`example`](example/README.md)** | Private smoke fixture and reference example (not published) |

## 10 Official Bundled Plugins

| Plugin | Focus | Capabilities |
| :--- | :--- | :--- |
| **[`code-graph`](code-graph/README.md)** | Static Analysis | Zero-dependency read-only CodeGraph (symbol search, dependency traversal, blast-radius impact analysis, call graphs, cycle detection, Graphviz DOT export) |
| **[`markdown-vault`](markdown-vault/README.md)** | Knowledge Vault | Zero-dependency read-only Markdown/Obsidian vault analyzer (wikilinks, backlinks, frontmatter tags, orphan notes, broken links) |
| **[`rss-briefing`](rss-briefing/README.md)** | News & Feeds | Zero-dependency RSS 2.0 / Atom parser and multi-feed briefing aggregator |
| **[`env-doctor`](env-doctor/README.md)** | Diagnostics | Zero-dependency local environment doctor (secret-safe `.env` audit, TCP port checks, runtime/lockfile validation) |
| **[`sqlite-explorer`](sqlite-explorer/README.md)** | Databases | Read-only SQLite explorer using Node 22 built-in `node:sqlite` (schema inspection, WAL size ratio, safe `SELECT` queries) |
| **[`git-insights`](git-insights/README.md)** | Git Analytics | Zero-dependency Git history analytics (churn hotspots, co-change coupling, conventional release note drafts) |
| **[`api-inspector`](api-inspector/README.md)** | HTTP / REST | Zero-dependency HTTP/REST smoke tester, latency profiler, and JSON schema inferencer |
| **[`clipboard-tools`](clipboard-tools/README.md)** | Desktop Utility | OS-native clipboard read/write utilities with automatic API key and Bearer token masking |
| **[`data-table`](data-table/README.md)** | Structured Data | Zero-dependency CSV/TSV/JSONL table parser, summary preview, and group-by aggregator |
| **[`yongyeon-bridge`](yongyeon-bridge/README.md)** | 3D World Bridge | Optional Brain agent/DOLL bridge toolset (`yongyeon_world`) connecting to the Yongyeon (龍淵) 3D sanctuary & world model |

## Easy Installation in Brain

Inside Brain CLI, Web Cockpit, or messengers:
- `/plugin catalog` — View all 10 official bundled plugins and their install/load status.
- `/plugin install <name>` — Install a self-contained copy into `~/.brain/plugins/<name>/` and load it immediately (e.g. `/plugin install markdown-vault` or `/plugin install yongyeon-bridge`).
- `/plugin install all` — Install and load all 10 official bundled plugins at once.
- `/plugin uninstall <name>` — Unload and remove an installed plugin.
- REST API: `GET /v1/plugins/catalog` and `POST /v1/plugins/install` (`{ "name": "<name|all>" }`).

Keep the harness's existing plugin loader and permission validation authoritative. Build and publish only the intended plugin package; the workspace root is private.

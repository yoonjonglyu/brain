# Brain plugins

Each extension has its own package name, version, tests and release lifecycle. The harness does not automatically activate workspace plugins. Only install or load trusted plugins explicitly.

- [sdk](sdk/README.md): small independent public-facing plugin helpers/contracts.
- [example](example/README.md): private smoke fixture and example (not published).
- [code-graph](code-graph/README.md): zero-dependency read-only static CodeGraph plugin (symbol search, dependency traversal, blast-radius impact analysis, call graphs, cycle detection, and Graphviz DOT export).
- [markdown-vault](markdown-vault/README.md): zero-dependency read-only Markdown/Obsidian vault analyzer (wikilinks, backlinks, frontmatter tags, orphan notes, and broken links).
- [rss-briefing](rss-briefing/README.md): zero-dependency RSS 2.0 / Atom parser and multi-feed briefing aggregator.
- [env-doctor](env-doctor/README.md): zero-dependency local environment doctor (secret-safe `.env` audit, TCP port checks, and runtime/lockfile validation).
- [sqlite-explorer](sqlite-explorer/README.md): read-only SQLite explorer using Node 22 built-in `node:sqlite` (schema inspection, WAL size ratio, safe `SELECT` queries).
- [git-insights](git-insights/README.md): zero-dependency Git history analytics (churn hotspots, co-change coupling, and conventional release note drafts).
- [api-inspector](api-inspector/README.md): zero-dependency HTTP/REST smoke tester, latency profiler, and JSON schema inferencer.
- [clipboard-tools](clipboard-tools/README.md): OS-native clipboard read/write utilities with automatic API key and Bearer token masking.
- [data-table](data-table/README.md): zero-dependency CSV/TSV/JSONL table parser, summary preview, and group-by aggregator.
- [yongyeon-bridge](yongyeon-bridge/README.md): optional Brain agent/DOLL bridge toolset (`yongyeon_world`) connecting to the Yongyeon (龍淵) 3D sanctuary & world model.

## Easy Installation in Brain

Inside Brain CLI, Web Cockpit, or messengers:
- `/plugin catalog` — View all 10 official bundled plugins and their install/load status.
- `/plugin install <name>` — Install a self-contained copy into `~/.brain/plugins/<name>/` and load it immediately (e.g. `/plugin install markdown-vault` or `/plugin install yongyeon-bridge`).
- `/plugin install all` — Install and load all 10 official bundled plugins at once.
- `/plugin uninstall <name>` — Unload and remove an installed plugin.
- REST API: `GET /v1/plugins/catalog` and `POST /v1/plugins/install` (`{ "name": "<name|all>" }`).

Keep the harness's existing plugin loader and permission validation authoritative. Build and publish only the intended plugin package; the workspace root is private.

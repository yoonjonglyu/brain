# Brain workspace

Brain is a local-first autonomous agent harness and plugin ecosystem. The existing public npm distribution remains [`ryuis-brain`](https://www.npmjs.com/package/ryuis-brain).

| Group | Purpose |
| --- | --- |
| [harness/brain](harness/brain/README.md) | Complete harness, CLI, gateway, web cockpit, built-in tools and runtime |
| [plugins](plugins/README.md) | Independently versioned extension packages and plugin SDK |
| [apps](apps/README.md) | Future applications built on the harness (no additional apps yet) |
| [docs](docs/README.md) | Workspace and migration guidance |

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

Each plugin publishes independently. The workspace root is private; do not publish it.

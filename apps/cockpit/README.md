# `@ryuis-brain/cockpit`

Zero-build **Brain Mission Control Web Cockpit** SPA extracted from `harness/brain/src/server/web/`. Contains zero direct imports into `harness/brain` and communicates exclusively over `/v1/*` HTTP and SSE endpoints.

## Modes

1. **Embedded via `brain serve` (default UX)**: `harness/brain` stages this app into `dist/bundled-apps/cockpit/` during build and serves `public/` directly from `BrainServer` (prefers live `apps/cockpit/public/` in dev).
2. **Standalone server**: Run `pnpm run cockpit:serve` (`:3198`) to serve static assets locally and reverse-proxy `/v1/*` (including SSE streams) to a running `harness/brain` daemon (`BRAIN_API_URL`, default `http://127.0.0.1:3000`).

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `COCKPIT_PORT` | `3198` | Standalone HTTP listening port |
| `COCKPIT_HOST` | `127.0.0.1` | Bind host |
| `BRAIN_API_URL` | `http://127.0.0.1:3000` | Upstream `harness/brain` REST/SSE daemon URL |

## Commands

```bash
pnpm --filter @ryuis-brain/cockpit run serve
pnpm --filter @ryuis-brain/cockpit run test
```

## Action Deck (unreleased)

The Action Deck view reads the same local API handler and action catalog as the CLI. Action registration and approval are explicit operations. See [Action Deck](../../harness/brain/docs/ACTION_DECK_ARCHITECTURE.md).

# @ryuis-brain/api

Unified, composable HTTP/SSE/WebSocket API app for Brain (`v2.2.1`). Consolidates the local REST API, OpenAI-compatible facade, Cockpit backend routes, and optional multi-tenant SaaS backend (`tenants.db`, `agent_jobs.db`, `traces.db`, RFC 6455 WebSocket) into **one** standalone package consuming `ryuis-brain/runtime` in-process (zero 2-hop HTTP overhead).

## Endpoint Composition

### Presets
- `local` (default): `openai, assistant, sessions, memory, system, webhooks, desktop, dashboard, rsi, deck, dolls` — **SaaS databases are never opened**.
- `yongyeon`: `system, sessions, dashboard, dolls`
- `openai`: `system, openai`
- `saas`: `system, saas`
- `all`: all built-in endpoint groups including `saas`

Use `-name` exclusions to trim any preset (e.g. `--endpoints=local,-desktop,-rsi`).

### Separate Port Listeners ("따로 열기")
Mount any preset or endpoint group on its own listener (same process, shared runtime):
```bash
pnpm --filter @ryuis-brain/api run serve -- --mount=saas:3100 --mount=openai:3101
# or via env:
BRAIN_API_MOUNTS=saas:3100,openai:127.0.0.1:3101 pnpm --filter @ryuis-brain/api run serve
```

### Dynamic Additional Endpoints ("추가로 열기")
Load custom ESM endpoint plugins at startup or register at runtime via `server.registerEndpoint(group)`:
```bash
pnpm --filter @ryuis-brain/api run serve -- --extra-endpoint=./my-endpoint.js
# or via env:
BRAIN_API_EXTRA_ENDPOINTS=./a.js,./b.js pnpm --filter @ryuis-brain/api run serve
```

### Introspection
- `GET /v1/health` (public): includes `enabledEndpoints`, `saasEnabled`, and `separateListeners`.
- `GET /v1/endpoints` (token-protected): lists every registered endpoint group, enabled state, prefixes, and active separate listeners.

The deck group mounts the authenticated local Action Deck API; it is absent from SaaS-only and OpenAI-only presets. See [Action Deck routes](../../harness/brain/docs/ACTION_DECK_ARCHITECTURE.md).

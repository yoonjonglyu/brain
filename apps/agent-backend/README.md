# `@ryuis-brain/agent-backend`

Standalone multi-tenant AI Agent Backend extracted from `harness/brain`. Provides durable asynchronous job queuing, tenant API key management (`bk_live_...`), Langfuse/OTel-compatible distributed tracing, and an RFC 6455 WebSocket gateway — delegating actual agent execution over HTTP to a running `harness/brain` server.

## Endpoints

| Route | Method | Description |
| :--- | :--- | :--- |
| `/v1/health` | `GET` | Health status (`{ status: 'healthy', service: 'agent-backend', version: '2.1.1', agentBackend: 'ready' }`) |
| `/v1/agent/status` | `GET` | Tenant quota summary and queued/running/awaiting job counts |
| `/v1/agent/jobs` | `POST` / `GET` | Submit or list tenant-isolated async agent jobs |
| `/v1/agent/jobs/:id` | `GET` | Inspect a single job |
| `/v1/agent/jobs/:id/events` | `GET` | SSE stream of real-time job lifecycle events |
| `/v1/agent/jobs/:id/cancel` | `POST` | Cancel a queued or running job |
| `/v1/agent/jobs/:id/approve` | `POST` | Approve a HITL interrupt and resume execution |
| `/v1/agent/jobs/:id/reject` | `POST` | Reject a HITL interrupt and cancel the job |
| `/v1/agent/tenants` | `GET` / `POST` | Admin tenant listing & creation |
| `/v1/agent/tenants/:id/keys` | `POST` | Admin API key issuance (`bk_live_...`) |
| `/v1/agent/traces` | `GET` | List traces scoped to tenant |
| `/v1/agent/traces/:id` | `GET` | Get trace (supports `?format=langfuse`) |
| `/v1/agent/ws` | `WS` | Zero-dependency RFC 6455 WebSocket gateway (2MB frame DoS guard) |

## Storage

SQLite WAL databases (created under `BRAIN_AGENT_BACKEND_DATA_DIR`, `$BRAIN_DATA_DIR/backend`, or `~/.brain/data/backend`):

- `tenants.db` (`tenants`, `api_keys`)
- `agent_jobs.db` (`agent_jobs`)
- `traces.db` (`traces`)

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `AGENT_BACKEND_PORT` | `3100` | HTTP + WebSocket listening port |
| `AGENT_BACKEND_HOST` | `127.0.0.1` | Bind host |
| `BRAIN_API_URL` | `http://127.0.0.1:3000` | Upstream `harness/brain` REST server URL for job execution |
| `BRAIN_SERVER_TOKEN` | `~/.brain/server.token` | Admin token shared with upstream `harness/brain` |
| `BRAIN_AGENT_BACKEND_DATA_DIR` | `~/.brain/data/backend` | Directory for SQLite databases |
| `BRAIN_REQUIRE_AUTH` | `false` | Force Bearer/API-key auth even in local/test modes |
| `BRAIN_FORCE_AUTH` | `false` | Force auth checks during tests |
| `BRAIN_CORS_ORIGIN` | _(empty)_ | Comma-separated extra allowed CORS origins |
| `AGENT_BACKEND_MAX_CONCURRENT` | `5` | Max concurrent worker jobs |
| `AGENT_BACKEND_POLL_MS` | `2000` | Queue polling interval in ms |

## Commands

```bash
pnpm --filter @ryuis-brain/agent-backend run serve
pnpm --filter @ryuis-brain/agent-backend run typecheck
pnpm --filter @ryuis-brain/agent-backend run test
```

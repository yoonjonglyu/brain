# `@ryuis-brain/live-control`

Standalone real-time multimodal audio + camera/screen Live Control service extracted from `harness/brain`. Bridges browser/client streams with the Gemini Live WebSocket API, applies change-triggered frame diffing, safety-gated tool checks, overlay annotations, and an emergency kill-switch.

## Prototype boundaries

Run Live Studio as its own loopback service. The standard Brain API and Cockpit do not host this bridge. The browser waits for its own ready session before enabling media. Each capture request still requires an explicit user action. A new text turn or interruption stops scheduled output. A failed upload, broken event stream, invalid audio format or readiness timeout closes the session and releases local resources. Reconnecting starts a fresh session without restoring permissions or replaying the previous turn.

The bridge rejects disallowed browser origins and closes the upstream transport when the last SSE listener disconnects. Origin checks do not authenticate clients. The standalone HTTP service has no per-user ownership or role check for listing sessions, media, deletion or the global kill switch. Keep it isolated from untrusted clients. Desktop tool orchestration and overlays remain separate prototypes.

## Endpoints

| Route | Method | Description |
| :--- | :--- | :--- |
| `/v1/health` | `GET` | Health status (`{ status: 'healthy', service: 'live-control', version: '2.2.2' }`) |
| `/v1/live/sessions` | `GET` / `POST` | List or start bidirectional Gemini Live streaming sessions |
| `/v1/live/sessions/:id/stream` | `GET` | SSE event stream (`ready`, `audio`, `text`, `transcript`, `interrupted`, `turnComplete`, `closed`) |
| `/v1/live/sessions/:id/media` | `POST` | Push PCM audio chunk, JPEG video frame, or text/barge-in turn |
| `/v1/live/sessions/:id` | `DELETE` | Stop and close a live session |
| `/v1/live/kill-switch` | `POST` | Immediately trigger emergency kill-switch across all active sessions/hooks |
| `/` & `/live-stream.js` | `GET` | Standalone Live Studio web UI |

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `LIVE_CONTROL_PORT` | `3200` | HTTP + SSE listening port |
| `LIVE_CONTROL_HOST` | `127.0.0.1` | Bind host |
| `GEMINI_API_KEY` | _(required for live WS)_ | Google Gemini API key (or `GOOGLE_API_KEY`) |
| `BRAIN_LIVE_MODEL` | `models/gemini-2.5-flash-native-audio-preview` | Default Gemini Live model ID |
| `BRAIN_CORS_ORIGIN` | _(empty)_ | Comma-separated extra allowed CORS origins |

## Commands

```bash
pnpm --filter @ryuis-brain/live-control run serve
pnpm --filter @ryuis-brain/live-control run typecheck
pnpm --filter @ryuis-brain/live-control run test
```

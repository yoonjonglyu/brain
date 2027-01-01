# @ryuis-brain/gateway

Standalone 24/7 Messenger & IPC Gateway Daemon for Brain (`v2.2.1`). Consumes `ryuis-brain/runtime` in-process (zero HTTP overhead) and handles:

- **Telegram** (Bot API polling, safe HTML formatting, WebP SD stickers, voice/audio replies, HITL inline keyboards)
- **Slack** (Socket Mode, Block Kit Doll cards, external voice/audio uploads, emoji reactions, thread isolation)
- **Discord** (Gateway WS v10, Rich Embeds, voice/audio replies, presence updates, chunked replies)
- **IPC Control Pipe** (singleton daemon lock, status/shutdown commands)
- **Media Attachments & Companion Hooks** (abortable scratch downloads, per-channel `inboundStt` / `outboundVoiceReply` policy, image extraction, delegates STT/video to `ryuis-brain/runtime` `media-transcriber`)
- **Optional Embedded HTTP API / Cockpit** (default both `false` — messenger bots only; dynamically mounts `@ryuis-brain/api` when enabled)

## Usage

```bash
pnpm --filter @ryuis-brain/gateway run serve
# or via harness/brain daemon launcher:
pnpm run gateway:start
pnpm run gateway:status
pnpm run gateway:stop
```

## Command catalog and Action Deck

Telegram and Discord menus project the live opt-in registry. Slack uses its configured slash command entrypoint. Registered Action Deck buttons use scoped actor bindings and opaque callback tickets; menu visibility is not authorization. See [Command registry](../../harness/brain/docs/COMMAND_REGISTRY.md) and [Action Deck](../../harness/brain/docs/ACTION_DECK_ARCHITECTURE.md).

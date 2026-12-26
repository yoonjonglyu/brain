# MCP client operations

Brain loads external MCP servers into the dynamic tool registry over stdio or HTTP. The curated 12-preset catalog is a convenience, not a guarantee that third-party packages are installed, trusted, or compatible. Inspect the preset and permissions before connecting.

> **Plugin vs. MCP boundary**: Use **Plugins** (`plugins/*`, `/plugin`) for in-process zero-dependency local extensions that need slash commands, tool middleware, or direct kernel hooks. Use **MCP** (`/mcp`) for out-of-process standard protocol servers (external SaaS, multi-language runtimes, process/env isolation) — both register into the same unified tool registry for the model.

## Quick start / 빠른 시작

메신저나 CLI에서 `/mcp catalog`로 프리셋을 확인하고, 서버의 권한과 필요 환경 변수를 검토한 뒤 `/mcp install <preset> --no-connect`로 연결 없이 등록할 수 있습니다. 설정 완료 후 `/mcp reload <name>`으로 접속하고 `/mcp tools <name>` 및 `/mcp ping <name>`으로 진단합니다.

## Setup

- `/mcp catalog`: list available presets and environment dependencies.
- `/mcp install <preset> [extra-args...] [--name <alias>] [--no-connect]`: save a preset; omit auto-connect with `--no-connect`.
- `/mcp add <name> <http-url | command> [args...]`: register and connect a custom server.
- `/mcp list`, `/mcp tools <name>`, `/mcp ping <name>`: inspect servers, registered tools, and health (including limited stderr diagnostics).
- `/mcp reload [name]`, `/mcp enable <name>`, `/mcp disable <name>`, `/mcp remove <name>`: manage connections and saved configuration.
- `/mcp env <name> <key> <value-or-template>`: updates that server’s configured environment map and reconnects when enabled; HTTP authorization headers are configured separately. Prefer a literal reference such as `${ENV_VAR}` rather than typing a real secret into chat, shell history, or configuration.

The production configuration is `mcp.json` in the Brain user home (`BRAIN_HOME` / `~/.brain`), including source-checkout runs. Tests can use an isolated runtime Brain directory or explicit config path. Reference secrets via the environment of the running Brain process; env/header interpolation supports `${VAR}` and `${VAR:-default}`. Do not commit credentials. Stdio servers run as child processes with the host user's permissions: restrict filesystem roots and server access. HTTP server credentials are passed through configured headers; do not put secrets in URLs.

```json
{
  "mcpServers": {
    "docs": {
      "transport": "http",
      "url": "https://example.invalid/mcp",
      "headers": { "Authorization": "Bearer ${DOCS_TOKEN}" },
      "allowTools": ["search_*", "read_*"],
      "denyTools": ["*delete*"],
      "timeoutMs": 20000,
      "enabled": true
    }
  }
}
```

Filters apply to advertised tools; resource/prompt bridge operations are separate. Tool names and arguments keep their protocol identifiers. The runtime risk classification and approval pipeline still apply; a registered server is not a blanket approval to execute every action. The resources and prompts remain untrusted inputs.

## Transport details and limits

MCP tools are registered as dynamic modules and participate in natural-name auto-routing via `extractDynamicToolTokens()` (for example, `mcp_github` matches `github` without requiring the `mcp_` prefix). The initial `initialize` handshake defaults to `60s` for stdio servers (covering cold `npx`/`uvx` downloads) and `30s` for HTTP servers, overridable per server via `"initTimeoutMs"`; regular tool calls default to `20s` (`"timeoutMs"`). Advertised resources/prompts add `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, and `mcp_get_prompt`. Notifications delivered on the active transport can refresh discovery. HTTP tracks session IDs and reads JSON or SSE POST responses by JSON-RPC request ID; no persistent GET SSE subscription, OAuth discovery, or universal server compatibility is claimed. Cancellation passes AbortSignal into requests and sends a best-effort cancellation notification; it cannot undo remote side effects. Custom servers must be verified using their own sandbox and credentials.

At `10e6408`, 9/9 focused integration cases passed. At `3447aa1`, the entire 91-suite harness passed. Regression suites use simulated MCP endpoints and fixtures; they cover preset configuration, filters, session IDs, stream response correlation, notifications, cancellation, dynamic tool registration and resource/prompt operations. No third-party server or paid model calls were used in these checks.

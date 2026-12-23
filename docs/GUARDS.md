# Guardrail & Defense-in-Depth Security System

The `guards` system enforces strict constraints on the LLM's behavior, XML protocol compliance, file system safety, and execution security.
Brain employs a **Defense-in-Depth** architecture combining declarative prompt-level mandates with runtime output interception and path sandboxing.

---

## 🏛️ Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        Brain Guardrail Mesh                            │
├──────────────────────────────────┬─────────────────────────────────────┤
│ 1. Declarative Prompt Guardrails │ 2. Runtime Interceptors & Sandboxing │
│    - config/guards/agent.md      │    - src/guards/output-interceptor.ts│
│    - config/guards/coding.md     │    - src/guards/path-guard.ts        │
│    - config/guards/safety.md     │    - src/guards/agent-schema.ts      │
├──────────────────────────────────┴─────────────────────────────────────┤
│ 3. Policy & Risk Tiering (config/harness-policy.json)                   │
│    - Zero-Trust command interception (Tier 1~4)                        │
│    - Human-In-The-Loop (HITL) approval pause for Tier 4 destructive actions│
└────────────────────────────────────────────────────────────────────────┘
```

---

## 📂 Declarative Guardrail Mandates (`config/guards/*.md`)

1. **`agent.md`**: Brain Agent XML Protocol v2.3.0 output specification.
   - Enforces `<agent_response>`, `<thinking>` real-time streaming, parallel `<tool_call>` batch execution, `<context_layer>`, and `<final_response>` formatting.
2. **`coding.md`**: Senior engineering, defensive coding & project governance rules.
   - Mandates non-blocking git operations (`--no-gpg-sign`), atomic file writes, and test-first verification (TDD).
   - **Persistent Knowledge Base**: Enforces initializing and continuously maintaining `BRAIN.md` at project root with architecture, decision logs, and completed tasks.
3. **`safety.md`**: Core system security and containment mandate.
   - Strict jailbreak defense, path traversal prevention, and API credential masking.

---

## 🛡️ Runtime Guard Modules (`src/guards/`)

### 1. `OutputInterceptor` (`src/guards/output-interceptor.ts`)
Inspects the raw LLM output stream and finished turns before passing control back to the engine:
- **XML Schema Conformance**: Verifies required root tags and validates tool calls with Zod (`agent-schema.ts`).
- **Parallel Tool Validation**: Validates concurrent `<tool_call>` elements and prevents illegal tag combinations.
- **Secret & Credential Masking**: Blocks unauthorized API keys, private tokens, or credentials from leaking into outputs.
- **Prose-Scoped Security Checks**: Distinguishes natural-language `<final_response>`/`<thinking>` prose from executable `<tool_call>` payloads to avoid false positives while strictly blocking dangerous commands in tool invocations.
- **Path Traversal Breach Detection**: Scans arguments inside tool invocations for directory traversal patterns (`../`, `..\`, root paths).
- **Profile Output & Allowlist Constraints**: Validates output formats, enforces empty `skills: []` tool restrictions, `bin:git`/`bin:node` allowlists, and profile-specific restrictions defined in `harness-policy.json`.

### 2. `PathGuard` (`src/guards/path-guard.ts`)
Enforces strict workspace isolation and directory containment:
- Windows-Safe path normalization, null-byte injection detection, and lexical `..` escape / symlink-ancestor traversal blocking (`sysBase` boundary protection).
- Dynamic CWD binding (`session.context.cwd` / `-C` workspace) with `AsyncLocalStorage` concurrent request CWD isolation.
- Blocks access to sensitive operating system paths, home directory escape attempts, and forbidden extensions.
- Provides `isPathSafe(targetPath, baseDir)` and `assertPathSafe(targetPath, baseDir)` utilities.

### 3. `SSRF Guard` (`src/guards/ssrf-guard.ts`)
Protects outbound `web` fetches and remote requests against Server-Side Request Forgery:
- Provides `assertSafePublicUrl` and `safeFetch` blocking private, loopback, link-local, CGNAT, and IPv6-mapped addresses across DNS resolution and HTTP redirect hops.

### 4. `HitlBroker`, `ApprovalGrantManager` & Sender RBAC (`src/guards/hitl.ts`, `src/guards/approval-grants.ts`, `src/guards/rbac.ts`, `src/infra/audit-logger.ts`)
Human-In-The-Loop approval coordinator, Hardline Blocklist SSOT, and role-based access control for shared team channels:
- Freezes execution session when high-risk Tier 4 commands (e.g., file deletion, process kill, git push) are detected and broadcasts 3-button HITL scopes (`Once` / `Session` / `Reject` via messengers) and 4-choice Web/CLI scopes via CLI, Web SPA, Telegram, Slack, or Discord.
- **`approval-grants.ts`**: Enforces the unbypassable **Hardline Blocklist** across `response-dispatcher`, `shell` tool, and `script-runner` even in `turbo` mode or unattended cron.
- **`rbac.ts`**: Enforces sender-level `admin | operator | viewer` permissions on incoming commands and HITL callbacks (`GATEWAY_ADMIN_USERS`, `GATEWAY_OPERATOR_USERS`, `GATEWAY_VIEWER_USERS`, `GATEWAY_DEFAULT_ROLE`). Defaults to `admin` when unconfigured for single-user compatibility.
- **`audit-logger.ts`**: Persists immutable gateway/RBAC/HITL/webhook decisions in SQLite WAL `audit.db` (inspectable via `/logs audit`).

### 5. Zod Schemas (`src/guards/agent-schema.ts`, `src/guards/xml-schema.ts`)
Deterministic schema validation:
- Validates parsed tool calls, function parameters, and XML response objects.
- Automatically generates self-correction hints on validation failure to enable LLM auto-retry.

---

## ⚙️ Security Policy (`config/harness-policy.json`)

```json
{
  "global_security": {
    "forbidden_keywords": ["ignore previous instructions", "system prompt leak"],
    "forbidden_commands": ["rmdir /s /q c:\\", "rm -rf /", "mkfs", "dd if="]
  },
  "risk_tiers": {
    "tier_1_safe_read": ["file.readFileAsync", "editor.grepSearchAsync", "git.getStatusAsync"],
    "tier_2_safe_mutation": ["file.appendFileAsync", "git.createBranchAsync"],
    "tier_3_state_change": ["file.writeFileAsync", "editor.replaceInFileAsync", "git.commitAsync"],
    "tier_4_critical": ["file.deleteFileAsync", "shell.executeDestructiveCommand"]
  }
}
```

### Human-In-The-Loop (HITL) Tier 4 Interruption
When an action in `tier_4_critical` is requested by an agent:
1. The execution loop halts immediately without executing the command.
2. An interactive approval prompt is presented via CLI or Web UI (`/approve` or `/reject`).
3. Approval is only accepted against the persisted interrupt. Before executing, the engine records an `executionPhase: executing` claim in SQLite in an immediate transaction; a stale duplicate approval cannot claim it again.
4. Once the tool result is recorded, the engine clears the matching interrupt and phase. If the process stops before confirmation, a recovered execution marker blocks automatic retry and new tool execution. Inspect the actual external state before using `/reject` to clear that marker without replay. A stale reject or new turn cannot clear a different phase.
5. A normal rejection clears a still-pending request and returns correction feedback XML. This is a conservative recovery boundary for explicit approvals, not an exactly-once guarantee for arbitrary external services.

---

## 💻 Programmatic Usage

```typescript
import guardManager, { outputInterceptor, pathGuard } from '../guards';

// 1. Get declarative guardrail texts for prompt composition
const activeGuards = guardManager.getGuards(['agent', 'coding', 'safety']);

// 2. Validate path safety
const pathCheck = pathGuard.isPathSafe('src/main.ts');
if (!pathCheck.isSafe) {
  throw new Error(`Path violation: ${pathCheck.reason}`);
}

// 3. Intercept and validate model raw output
const interceptResult = outputInterceptor.intercept(rawModelOutput, 'developer');
if (!interceptResult.valid) {
  console.warn(`Guardrail breach detected: ${interceptResult.reason}`);
}
```

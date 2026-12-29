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

### 2. `PathGuard` (`src/guards/path-guard.ts`, `src/guards/policies/path-policy.ts`)
Enforces strict workspace isolation and directory containment:
- Windows-Safe path normalization, null-byte injection detection, **UNC path** blocking, **NTFS Alternate Data Stream (ADS)** blocking, and lexical `..` escape / symlink-ancestor traversal blocking (`sysBase` boundary protection).
- Fails closed on `fs.realpathSync` errors when the target exists, and passes the resolved real path to registered `_writeGuards` (including `rsi-boundary.ts` Tier 0 immutability checks).
- Dynamic CWD binding (`session.context.cwd` / `-C` workspace) with `AsyncLocalStorage` concurrent request CWD isolation.
- Blocks access to sensitive operating system paths, credential vaults (`.ssh`, `.aws`, `.gnupg`, `.azure`, `.kube`, `.docker`, `.config/gh`, `.config/gcloud`), and Brain control-plane files (`server.token`, `mcp.json`, `approval_grants.json`, `desktop-policy.json`, `harness-policy.json`, `rsi-boundary.json`, `yongyeon.db*`, `PATHS.brain/plugins/**`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`).
- Directory scans (`grepSearchAsync`, `findFilesAsync`, `inspectDirectoryOverview`) skip symlinks and validate every entry with `isPathSafe()`.
- Provides `isPathSafe(targetPath, baseDir)` and `assertPathSafe(targetPath, baseDir)` utilities.

### 3. `SSRF Guard` (`src/guards/ssrf-guard.ts`) & `Secret Scrubber` (`src/infra/secret-scrubber.ts`)
Protects outbound requests and tool/log outputs:
- **`ssrf-guard.ts`**: Provides `assertSafePublicUrl` and `createSsrfSafeLookup()` blocking private, loopback, link-local, CGNAT, and 128-bit IPv6 special ranges (IPv4-mapped, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, discard `100::/64`, documentation `2001:db8::/32`) across DNS resolution and HTTP redirect hops. Wired into `web` tools, `skill-installer`, and HTTP MCP transports (`redirect: 'error'`).
- **`secret-scrubber.ts`**: Pure Layer-1 redaction utility (`scrubSecretsFromText`, `scrubSecretsDeep`, zero upward imports) wired into `ToolPipeline.runAfter`, `ObservabilityLogger._writeEntry`, `getClipboardAsync`, and `queryLogsAsync` while skipping binary `_visionImage` payloads.

### 4. `HitlBroker`, `ApprovalGrantManager`, `command-classifier.ts` & Sender RBAC (`src/guards/hitl.ts`, `src/guards/approval-grants.ts`, `src/guards/command-classifier.ts`, `src/guards/rbac.ts`, `src/infra/audit-logger.ts`)
Human-In-The-Loop approval coordinator, Hardline Blocklist SSOT, and role-based access control for shared team channels:
- Freezes execution session when high-risk Tier 4 actions (including `executeSnippetAsync`, `runScratchScriptAsync`, `runSkillScriptAsync`, `enqueueTaskAsync`, and `cron` register/update/trigger) are detected and broadcasts HITL scopes (`Once` / `Session` / `Reject` via messengers, 4-choice scopes via Web/CLI). **Default approval scope is `'once'`** across both `ApprovalGrantManager` and the Web UI.
- **`approval-grants.ts`**: Enforces the unbypassable **Hardline Blocklist** across `response-dispatcher`, `shell` tool, `sendTaskInputAsync`, and `script-runner` even in `turbo` mode or unattended cron. Unattended runs (`unattended`/`unattendedCron`) cannot auto-approve `critical` shell commands or `deleteFileAsync`/`deleteDirAsync`. Webhook tasks propagate `requireHitl: true`. Wildcard `bin:<exe>` pattern grants are restricted to `git`, and `deleteFileAsync:dir:` grants are disabled.
- **`command-classifier.ts`**: Splits unquoted single `&` (keeping fd redirections), matches all PowerShell `-e`..`-encodedcommand` abbreviations, treats `find -exec/-delete` and `npm`/`pnpm`/`cargo`/`go` exec/run/test as `mutating`, excludes `get-itemproperty` from read-only allowlists, and flags unrecognized shell wrappers as `critical`.
- **`rbac.ts`**: Enforces sender-level `admin | operator | viewer` permissions on incoming slash commands (including admin-only `/rsi`, `/cron`, `/task`, `/self`), HITL callbacks, and turn-scoped tool execution (`canExecuteTier(activeRole, riskTier)` via `turn-scope.ts`). Discord and Slack `isChannelAllowed()` fail closed when no allowed channels are configured.
- **`audit-logger.ts`**: Persists immutable gateway/RBAC/HITL/webhook decisions in SQLite WAL `audit.db` (inspectable via `/logs audit`).

### 5. Dynamic Identifier Hardening, Context-Aware Shell Policy & Opt-In Sandbox (`src/kernel/safe-identifiers.ts`, `src/guards/command-prefixes.ts`, `src/agent-tools/shell/index.ts`)
- **`safe-identifiers.ts`**: Zero-import Layer-0 identifier and dynamic-key defense blocking prototype pollution keys (`__proto__`, `constructor`, `prototype`, etc.) across `Registry<T>` (atomic validation prior to mutation), XML parser (`parseLooseJsonArgs` + KV fallback), Tool Registry & `outputInterceptor` lookups, Profile Loader (`SAFE_PROFILE_ID_RE`, `ROLE_ALIASES` own-property check), and `FactLedger`.
- **`command-prefixes.ts` + `command-classifier.ts`**: Extracts pure iterative prefix/wrapper stripping (`VAR=val`, `sudo`, `env`, `command`, `nohup`, `time`, `nice`, `ionice`, `stdbuf`, `timeout`, `xargs`, `&`, `.`) with per-stage Hardline re-checks, structured `sideEffects` taxonomy, CWD-change tracking, subshell/process-substitution escalation, hardened PowerShell `Where-Object` checks, and strict `git` subcommand classification. Shell approval grant signatures are workspace-scoped (`ws=<workspace>`), and broad `toolSig` grants are refused for `critical` commands.
- **Opt-In Shell Sandbox Routing (`src/agent-tools/shell/index.ts`)**: When `sandbox.enforceShell` is `true` or `BRAIN_SANDBOX_SHELL=true`, non-daemon `shell.executeCommandAsync` commands route through `sandboxManager.execute()` after Hardline, `OutputInterceptor`, and `PathGuard` checks.

### 6. Outbound Egress Guard & Harness Integrity Lockfile (`src/guards/egress-guard.ts`, `src/guards/integrity-lock.ts`)
- **`egress-guard.ts`**: Layer-2 outbound URL policy supporting `allow_public` (default) vs strict `allowlist` mode plus exact and wildcard (`*.example.com`) domain blocklists via `security.egress.{mode,allowedDomains,blockedDomains}` or `BRAIN_EGRESS_{MODE,ALLOWLIST,BLOCKLIST}`. Enforced in `guards/web-fetch.ts` (`fetchUrlContentAsync`) and `agent-tools/web/index.ts` (`downloadFileAsync`), returning HTTP `403` on block.
- **`integrity-lock.ts`**: Computes SHA-256 digests for core configs (`config/harness-policy.json`, `config/rsi-boundary.json`, `config/models.json`), `SKILL.md` files, and local plugins (`harness-integrity.lock.json`), and scans the active workspace root for risky repo-level auto-exec configs (`.vscode/tasks.json`, `.claude/settings.json`, `.cursor/mcp.json`, `.mcp.json`) as non-blocking warnings. Exposed via `/doctor --lock-integrity` and `/doctor --verify-integrity`, with opt-in `PluginLoader` blocking when `security.integrity.enforcePlugins: true`.

### 7. Scoped Short-Lived Agent Identity (`src/infra/agent-identity.ts`, `src/commands/identity.ts`)
- Stores only SHA-256 hashed `bid_` bearer tokens in SQLite WAL `agent_identities.db` with TTL expiration, `maxRiskTier`, optional `allowedSkills` / `allowedPaths` / `allowedDomains` scopes, and isolated per-identity revocation (`/identity issue|list|bind|unbind|revoke`, alias `/id`).
- Enforced in `ResponseDispatcher.handleToolCall()` when `session.context.agentIdentityId` is bound: unauthorized calls are blocked with `policyDecision='identity_denied'` and recorded with `actorId` in `tool_executions.db` and `audit.db`.

### 8. Zod Schemas (`src/guards/agent-schema.ts`, `src/guards/xml-schema.ts`)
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

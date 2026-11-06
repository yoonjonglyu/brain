# Security Policy

## Supported Versions

We actively maintain and provide security updates for the following versions of Brain:

| Version | Supported          |
| ------- | ------------------ |
| 2.4.x   | :white_check_mark: |
| 2.3.x   | :white_check_mark: |
| 2.0.x   | :white_check_mark: |
| < 2.0.0 | :x:                |

---

## Reporting a Vulnerability

The Brain team takes the security of our autonomous agent harness seriously. Since Brain is designed to execute local system tools (`shell`, `file`, `editor`, `git`) under strict guardrail supervision, we welcome vulnerability disclosures.

If you discover a security vulnerability, **please do NOT open a public GitHub issue**.

Instead, please report it via one of the following methods:

1. **GitHub Security Advisories (Preferred)**:
   - Go to the **Security** tab of the [Brain repository](https://github.com/yoonjonglyu/brain/security).
   - Click **"Report a vulnerability"** to submit a private draft advisory.

2. **Email Disclosure**:
   - Contact the maintainer directly via GitHub profile: [@yoonjonglyu](https://github.com/yoonjonglyu).

### What to Include in Your Report
- A description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions or a minimal Proof of Concept (PoC).
- Any affected components (e.g., `src/guards/path-guard.ts`, `src/agent-tools/shell/`, `src/guards/output-interceptor.ts`, `src/infra/paths.ts`).
- Suggested mitigations or patches, if known.

---

## Security Architecture & Defense-in-Depth

Brain is engineered with a strict multi-layered defense-in-depth security model:

### 1. Workspace & Path Traversal Guard (`src/guards/path-guard.ts`)
- **Hermes Dynamic CWD Sandbox**: Resolves and validates target paths against allowed workspace boundaries (`session.context.cwd` or `-C` workspace).
- **OS Boundary Isolation**: Explicitly blocks reads, writes, and modifications to sensitive operating system paths (e.g., `/etc`, `/var`, `C:\Windows`, `C:\Program Files`, `.ssh`, `.gnupg`, `.aws`, `.git/credentials`).
- **Symlink Jail**: Validates real paths using `fs.realpathSync` to detect and reject symlink traversal attacks.

### 2. Package Root vs. User Home State Isolation (`src/infra/paths.ts`)
- **Read-Only Installation Guard**: When installed globally via npm or in containers, `PACKAGE_ROOT` (`node_modules/brain`) is treated as immutable read-only infrastructure.
- **Home Anchoring**: All mutable state, including SQLite WAL databases, sessions, task queues, and logs, is strictly stored in the user's isolated home directory (`~/.brain/` or `%USERPROFILE%\.brain`).

### 3. Human-In-The-Loop (HITL) Security Tiering
- **Risk Classification**:
  - **Tier 1 (Safe Read)**: Read operations (`file.readFileAsync`, `git.getStatus`) executed immediately.
  - **Tier 2 (Safe Write)**: Idempotent local writes within workspace.
  - **Tier 3 (Network Ingress)**: Controlled web requests with sanitized headers.
  - **Tier 4 (Critical Mutation)**: Destructive commands (e.g., file deletion, database purge, process termination, unauthorized git push) automatically freeze the execution loop and mandate human cryptographic approval via CLI, Web SPA, or Telegram Gateway.

### 4. Process Tree Termination & Shell Polling Circuit Breaker
- **Tree-Kill Daemon**: Long-running or timed-out shell processes are terminated across the entire process tree using cross-platform PID group signals.
- **Polling Loop Breaker**: Subprocess polling routines include iteration caps to prevent CPU hogging and infinite loop starvation.

### 5. Plugin Manifest & Permission Isolation (`src/plugins/`)
- Dynamic plugin loaders inspect `brain-plugin.json` schemas, verifying declarations before granting access to the kernel event bus and container services.

### 6. Transparent Credential Redaction & Sanitization (`src/infra/config/`)
- All API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `NVIDIA_API_KEY`), tokens, and passwords in telemetry logs, doctor reports (`brain doctor`), and configuration dumps are automatically masked (`***`).
- Child process environments spawned by the virtual sandbox sanitize sensitive host environment variables unless explicitly whitelisted.

### 7. Multi-Tenant Cryptographic Authentication & Scopes (`src/server/agent-backend/tenant/`)
- **High-Entropy Keys**: API keys (`bk_live_...`) are generated using Node.js cryptographically secure pseudo-random generators (`crypto.randomBytes(24)`).
- **One-Way SHA-256 Storage**: Raw keys are shown only once upon generation. Database records (`tenants.db`) store only the SHA-256 hash, ensuring that full database compromise does not reveal user API tokens.
- **Sliding-Window Rate Limiting**: Per-tenant sliding window request tracking prevents brute-force authentication attempts and resource exhaustion (DoS).

### 8. Cloud & Ephemeral MicroVM Sandbox Isolation (`src/core/sandbox/drivers/cloud-driver.ts`)
- Multi-tenant tool executions (`shell`, `editor`, `file`) can be routed to isolated cloud sandboxes (E2B, Modal, Firecracker MicroVMs) via `BRAIN_CLOUD_SANDBOX_URL`, completely preventing cross-tenant data leakage or host kernel vulnerabilities.

---

## Response Timeline

- **Initial Response**: Within 48 hours of receipt.
- **Triage & Assessment**: Within 5 business days.
- **Fix & Public Advisory**: Coordinated release following validation of the patch.


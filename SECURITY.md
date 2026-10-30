# Security Policy

## Supported Versions

We actively maintain and provide security updates for the following versions of Brain:

| Version | Supported          |
| ------- | ------------------ |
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
- Any affected components (e.g., `src/guards/path-guard.ts`, `src/agent-tools/shell/`, `src/guards/output-interceptor.ts`).
- Suggested mitigations or patches, if known.

---

## Security Architecture & Boundaries

Brain is built with a defense-in-depth model:
- **Path Guard (`src/guards/path-guard.ts`)**: Prevents path traversal outside authorized boundaries and blocks OS system directory tampering.
- **HITL Security Tiering**: Tier 4 operations (destructive commands, file deletions) freeze the execution loop and mandate human cryptographic approval.
- **Secret Masking (`src/infra/config/`)**: All API keys, tokens, and passwords in logs and configuration dumps are automatically masked (`***`).

---

## Response Timeline

- **Initial Response**: Within 48 hours of receipt.
- **Triage & Assessment**: Within 5 business days.
- **Fix & Public Advisory**: Coordinated release following validation of the patch.


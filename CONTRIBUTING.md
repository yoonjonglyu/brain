# Contributing to Brain

> **Language**: [ English | [한국어](./CONTRIBUTING.ko.md) ]

Thank you for your interest in contributing to **Brain**!  
Brain is an enterprise-grade autonomous agent harness framework. We welcome contributions ranging from bug fixes, multi-language (i18n) translations, and documentation improvements to new agent tools and model adapters.

Please read this document before getting started.

---

## 📜 Code of Conduct

This project and everyone participating in it are governed by the [Brain Code of Conduct](./CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behavior to the project maintainers.

---

## 🛠️ Development Environment Setup

### 1. Prerequisites
- **Node.js**: v20.0.0 or higher (Active LTS)
- **pnpm**: v9.0.0 or higher (strongly recommended)
- **Git**

### 2. Fork and Clone
```bash
# 1. Fork the repository on GitHub
# 2. Clone your fork locally
git clone https://github.com/<your-username>/brain.git
cd brain

# 3. Add upstream remote
git remote add upstream https://github.com/yoonjonglyu/brain.git
```

### 3. Install Dependencies
```bash
pnpm install
```

### 4. Setup Environment
```bash
cp .env.example .env
# Edit .env with your API keys for testing
```

---

## 🏗️ Architectural Guidelines

To maintain code health and deterministic execution, all contributions must adhere to the following architectural rules:

1. **Pure TypeScript in `src/`**:
   - `src/` must contain only TypeScript source code (`.ts`) and web dashboard assets.
   - Do **NOT** place configuration JSONs, Markdown rules, or type definition folders directly in `src/`.

2. **Subsystem Isolation**:
   - **`config/`**: Place all declarative configuration files here (`harness-policy.json`, `models.json`, `profiles/*.json`, `guards/*.md`).
   - **`types/`**: All global `.d.ts` definitions reside in the root `types/` directory and are imported via `'types'`.
   - **`src/agent-tools/`**: Built-in atomic tools must keep their implementation (`index.ts`) co-located with their JSON schema (`skill.json`).

3. **No Hardcoded Relative Paths**:
   - Never use brittle deep relative paths like `path.resolve(__dirname, '../../../...')`.
   - Always import and use `PATHS` from [`src/infra/paths.ts`](file:///e:/withc/Documents/coding/brain/src/infra/paths.ts).

4. **Atomic & Windows-Safe File Operations**:
   - When persisting state, sessions, or configs, always use `writeJsonAtomic` and `readJson` from [`src/infra/fs-utils.ts`](file:///e:/withc/Documents/coding/brain/src/infra/fs-utils.ts) to prevent `EPERM` locks and race conditions.

5. **Security & Guardrail Integrity**:
   - Never bypass or disable Path Guard, Zero-Trust filters, or HITL Tier 4 approval requirements.

---

## 🧪 Testing & Verification

Every pull request must pass static type checking, pre-compiled distribution build, and the entire hermetic integration test suite:

```bash
# 1. Static TypeScript Check (Must pass with 0 errors)
pnpm run typecheck

# 2. Pre-Compiled Distribution Build
pnpm run build

# 3. Environment & Runtime Diagnostics
pnpm run doctor

# 4. All 34 Hermetic Integration Test Suites
pnpm run test:all
```

---

## 📝 Commit Conventions

We follow the [Conventional Commits](https://www.conventionalcommits.org/) specification:

- `feat:` A new feature or capability
- `fix:` A bug fix
- `refactor:` Code changes that neither fix a bug nor add a feature
- `test:` Adding or updating test suites
- `docs:` Documentation changes only
- `chore:` Build process, dependency updates, or auxiliary tool changes

### Commit Format
```text
<type>(<scope>): <short description>

[optional body explaining motivation and impact]
```

*Note: In environments where GPG signing is not configured locally, use `git commit --no-gpg-sign` to avoid commit hanging.*

---

## 🚀 Pull Request Process

1. Create a feature branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Make your changes adhering to the architectural rules.
3. Verify that all tests and type checks pass:
   ```bash
   pnpm run typecheck && pnpm run test:all
   ```
4. Commit your changes using Conventional Commit messages.
5. Push to your fork:
   ```bash
   git push origin feat/your-feature-name
   ```
6. Open a Pull Request against the `upstream/main` branch using our [PR Template](.github/PULL_REQUEST_TEMPLATE.md).

Thank you for helping make Brain better!


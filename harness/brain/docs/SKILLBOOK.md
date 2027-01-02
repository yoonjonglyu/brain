# Agent Tools & Skill Ecosystem Specification

Brain features a two-tiered capability system designed after Google Research's **Harness²** component framework (`c4` Skills, `c5` Tool Guidance) and the **Antigravity / Claude Agent Skill Standard**:

1. **Atomic Agent Tools (`src/agent-tools/`)**: Low-level, high-reliability atomic functions (file I/O, process execution, code search/patching, git operations, web browsing, system diagnostics).
2. **Standard Workflow Skills (`skills/`)**: Modular, declarative packages containing YAML frontmatter and comprehensive operational instructions (`SKILL.md`) dynamically mounted via JIT assembly.

---

## 🛠️ Layer 1: Atomic Built-in Tools (`src/agent-tools/`)

| Tool Name | Domain | Core Functions | Architectural Role & Reference |
|:---|:---:|:---|:---|
| **`file`** | File I/O | `inspectDirectoryOverview`, `readFileAsync`, `writeFileAsync`, `appendFileAsync`, `fileExistsAsync`, `deleteFileAsync`, `listFilesAsync` | Path-isolated safe file system operations & single-shot project overview |
| **`shell`** | OS / Process | `executeCommandAsync`, `executeCommand`, `getCwdAsync`, `setCwdAsync` | Background task execution, dynamic CWD binding, builds, unit testing & process-tree timeouts |
| **`editor`** | Code Patching | `grepSearchAsync`, `replaceInFileAsync`, `replaceLinesAsync`, `executeSnippetAsync` | **Hermes Agent Core**: Precision regex search, fuzzy indentation patching, line-based replacements, and syntax self-validation |
| **`git`** | Version Control | `getStatusAsync`, `commitAsync`, `getDiffAsync`, `getLogAsync`, `createBranchAsync` | **Harness² Checkpoint**: `--no-gpg-sign` non-blocking atomic commits, branching, diff auditing |
| **`web`** | Network / Search | `searchWebAsync`, `fetchUrlContentAsync`, `downloadFileAsync` | **Live Web Intel**: Live search, markdown web scraping, asset download |
| **`system`** | Runtime / Diagnostics | `getDiagnosticsAsync`, `checkPortAsync`, `checkDependenciesAsync` | **Substrate Diagnostics**: CPU, memory, OS, active ports, package.json integrity |
| **`memory`** | Long-Term Storage | `rememberAsync`, `recallAsync`, `forgetAsync`, `listAsync` | **Persistent Knowledge**: 사용자 선호도 및 프로젝트 제약조건 영구 저장/검색/삭제 |
| **`cron`** | Scheduler | `createJobAsync`, `listJobsAsync`, `pauseJobAsync`, `resumeJobAsync`, `deleteJobAsync` | **Cron Task Engine**: 주기적 자동 실행 및 시스템 유휴 시간 태스크 제어 |
| **`task`** | Queue / HITL | `submitTaskAsync`, `getTaskStatusAsync`, `cancelTaskAsync`, `getBriefingAsync` | **Secretary Queue**: 24/7 우선순위 비서 큐 및 브리핑 관리 |
| **`skill`** | Ecosystem | `listSkillsAsync`, `getSkillAsync`, `hydrateToolsAsync`, `installSkillAsync`, `uninstallSkillAsync` | **Skill Package Registry**: Antigravity/Claude SKILL.md 패키지 및 온디맨드 도구 동적 관리 |
| **`clarify`** | HITL | `askQuestionAsync` | **User Clarification**: 모호한 요구사항·비가역 결정의 구조화된 확인 요청 |
| **`self`** | Diagnostics / Self-Awareness | `inspectSelfAsync`, `getSelfCapabilitiesAsync`, `describeCapabilitiesAsync`, `readHarnessDocAsync`, `getSettingAsync`, `applySettingAsync`, `revertSettingAsync`, RSI proposal/diagnosis tools | **Live Self-Awareness & Safe Config**: 실시간 상태·음성/덱 역량 스냅샷(`voice`/`deck` 포함), 중첩 문서(`docs/methodology/*`, `docs/doll-bot/*`), 롤백 가능한 설정 제어 |
| **`voice`** | Voice I/O | `speakAsync`, `listenOnceAsync`, `transcribeAudioFileAsync`, `analyzeVideoFileAsync`, `synthesizeAudioFileAsync`, `getVoiceStatusAsync`, `triggerKillSwitchAsync` | **Unified Voice & Safety**: 로컬 우선 STT/TTS, 채널별 음성 준비 상태·capability 스냅샷, 비상 정지 킬스위치 |
| **`deck`** | Action Deck (Read-Only) | `listHandlersAsync`, `listActionsAsync`, `getActionAsync`, `listInvocationsAsync`, `getInvocationAsync`, `getDeckSummaryAsync` | **Read-Only Action Deck**: 설치된 핸들러·등록 액션·실행 원장 조회 전용 (초안 assist·등록·실행·바인딩·승인은 로컬 `brain deck` CLI/API 전용) |

### Co-Located Directory Structure
```text
src/agent-tools/
├── index.ts          # Automatic directory scanner & unified skillbook manager
├── [tool-name]/      # Standalone atomic tool folder
│   ├── index.ts      # Pure TypeScript implementation functions
│   └── skill.json    # JSON Schema parameter definitions and risk tier
```

---

## 📦 Layer 2: Standard Workflow Skills (`skills/`)

Workflow skills follow the standard `SKILL.md` packaging format. The [`SkillLoader`](../src/core/skills/skill-loader.ts) scans project and global skill roots:

```text
skills/
├── code-edit/          # SKILL.md for precise code modification
├── code-generation/    # SKILL.md for scaffolding new modules
├── code-review/        # SKILL.md for security and logic auditing
├── general-chat/       # SKILL.md for conversational guidance
├── git-workflow/       # SKILL.md for branching, commit format & PR rules
├── system-diagnostics/ # SKILL.md for environment and port troubleshooting
└── task-planner/       # SKILL.md for multi-step agile plan decomposition
```

### JIT Skill Mounting in Prompts
- Prompts automatically mount relevant active skills in `<active_skill>` when natural language query matches or `[skill:name]` tags are detected.
- Dormant atomic tools, inactive workflow skills, and memory domains are unified under `<pull_catalog>` (`<tools>`, `<skills>`, `<memory>`). Request a namespace or a canonical function through `skill.hydrateToolsAsync`, such as `web.searchWebAsync`. The result contains compact names/status; the mounted schema lives only in `<skill_library>`.
- Partial hydration is a prompt optimization, not a grant. Profile permissions and risk/path guards still apply at execution. Unused mounted tools expire after five unused user turns and do not reappear in subsequent iterations without fresh hydration.

---

## 🛡️ Risk Tiering & Security

Tool invocations are categorized into 4 risk tiers (`config/harness-policy.json`):
- **Tier 1 (Safe Read)**: `readFileAsync`, `grepSearchAsync`, `getStatusAsync`, `getDiagnosticsAsync`, `searchWebAsync` (unrestricted autonomous execution).
- **Tier 2 (Safe Mutation)**: `appendFileAsync`, `createBranchAsync` (append-only operations).
- **Tier 3 (State Change)**: `writeFileAsync`, `replaceInFileAsync`, `commitAsync`, `executeSnippetAsync` (automated audit trace logged).
- **Tier 4 (Critical Action)**: `deleteFileAsync`, destructive terminal commands (triggers interactive HITL approval pause).

---

## 🧪 Testing & Verification

All atomic tools and workflow skills are continuously verified:
```bash
# Verify atomic agent tools and Hermes editor patcher
pnpm exec tsx tests/e2e/hermes-e2e.test.ts

# Verify skill ecosystem, YAML parsing & JIT prompt assembly
pnpm exec tsx tests/skills/skill-ecosystem.test.ts

# Verify skill package remote downloader & installer
pnpm exec tsx tests/skills/skill-installer.test.ts
```

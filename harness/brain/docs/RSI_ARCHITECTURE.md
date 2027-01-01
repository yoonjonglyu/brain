# Brain RSI (Recursive Self-Improvement) Architecture

> **Status**: Architecture Specification (Target Baseline: v2.1.0, built on v2.0.5)  
> **Scope**: Safe Closed-Loop Self-Diagnosis, Isolated Patching, Non-Regression Verification, and HITL-Gated Promotion  
> **Related Docs**: [`HARNESS2_IMPLEMENTATION.md`](./archive/HARNESS2_IMPLEMENTATION.md) · [`GUARDS.md`](./GUARDS.md) · [`HARNESS.md`](./HARNESS.md) · [`SECRETARY.md`](./SECRETARY.md)
> **후속 설계 (Draft, 2027-01-02)**: [자기 상태 인식·실행 증거·RSI 폐루프](./methodology/09-self-awareness-and-rsi.md). 기존 Tier 0–3 및 승격/롤백 경계는 유지한다.

---

## 1. 개요 및 핵심 철학 (Overview & Core Philosophy)

기존 Brain v2.0.5는 Google Research **Harness²**([`HARNESS2_IMPLEMENTATION.md`](./archive/HARNESS2_IMPLEMENTATION.md))를 통해 프롬프트·가드·스킬 조합(`c1..c8`)과 도메인 교훈(`DomainLibrary`)을 태스크 단위에서 재귀적으로 최적화할 수 있다. 그러나 실제 운영 중 발생한 장애(예: 절전/종료 복귀 후 `catchUpPolicy=skip`으로 인한 크론 누락, 워커 에러 상태 잔존 등)는 **프롬프트나 스킬 계층이 아니라 하네스/모듈 타입스크립트 코드와 런타임 DB 상태 자체**를 진단·수정해야만 해결된다.

무제한 자가 수정(Unconstrained Self-Modification)은 두 가지 치명적 실패 모드를 유발한다:
1. **보상 해킹(Reward Hacking)**: 에이전트가 자신의 버그를 고치는 대신, 평가 기준(`evals/golden-tasks.json`)이나 회귀 테스트를 느슨하게 수정하거나 보안 가드(`src/guards/`)를 우회하여 통과시키는 현상.
2. **자기 파괴(Self-Bricking)**: 에이전트가 코어 워커·게이트웨이·복구 루틴을 잘못 수정하여 빌드 실패, 부팅 불능, 프로세스 자폭에 빠지는 현상.

이를 근본적으로 차단하기 위해 Brain RSI는 인체의 구조(건드리면 생명에 지장이 가는 **뇌간·심장** vs. 훈련·치료를 통해 바뀌는 **근육·신경망·기억**)에 대응하는 **TCB(Trusted Computing Base) 기반 4단계 불변·가변 경계 모델**을 채택한다.

---

## 2. 4단계 불변·가변 경계 모델 (Tier 0 ~ Tier 3 Mutability Boundary)

| 계층 | 인체 비유 | 변경 권한 & 승인 게이트 | 실제/대상 Brain 경로 |
| :--- | :--- | :--- | :--- |
| **Tier 0: 절대 불변핵 (Immutable Core / TCB)** | 뇌간 · 심장 · DNA | **에이전트 쓰기·삭제·테스트 약화 완전 금지** (`SelfBoundaryGuard` 하드 차단, 사람만 직접 편집) | • 보안 가드: [`src/guards/`](../src/guards/) (`path-guard.ts`, `shell-guard.ts`, `rbac.ts`, `ssrf-guard.ts`, `approval-grants.ts`, `policies/`)<br>• 생명줄 · 데몬 기동: [`src/modules/tasks/lifecycle-guard.ts`](../src/modules/tasks/lifecycle-guard.ts), [`scripts/run_gateway.js`](../scripts/run_gateway.js), [`src/infra/updater.ts`](../src/infra/updater.ts), `scripts/post_build.js`<br>• 채점관(Oracle): [`evals/golden-tasks.json`](../evals/golden-tasks.json), [`scripts/run_golden_eval.ts`](../scripts/run_golden_eval.ts), [`scripts/run_all_tests.ts`](../scripts/run_all_tests.ts), [`scripts/verify_dist_smoke.js`](../scripts/verify_dist_smoke.js)<br>• 핵심 안전 테스트: [`tests/core/invariants.test.ts`](../tests/core/invariants.test.ts), [`tests/core/p0-security-audit.test.ts`](../tests/core/p0-security-audit.test.ts), [`tests/core/path-security.test.ts`](../tests/core/path-security.test.ts)<br>• 경계 매니페스트 자체 & 비밀키: `config/rsi-boundary.json` *(예정)*, `.env*`, 원격 `git push` |
| **Tier 1: 수술 가능층 (Gated Core)** | 골격 · 주요 장기 | **격리 Worktree 수정 + 신규 회귀 테스트 필수 + 전체 게이트(`typecheck`/`eval`/`build`/`test:smoke`/`test:all`) 비회귀 + 사람 승인(HITL)** 후 승격 | • 태스크/크론/비서 모듈: [`src/modules/tasks/`](../src/modules/tasks/) *(단, `lifecycle-guard.ts` 제외)*<br>• 코어 엔진/컨텍스트/예산: [`src/core/context/`](../src/core/context/), [`src/core/engine/`](../src/core/engine/), [`src/core/intent/`](../src/core/intent/)<br>• 에이전트 도구: [`src/agent-tools/`](../src/agent-tools/) *(단, `src/agent-tools/self/` 경계·승격 코드는 Tier 0)*<br>• 채널/서버 모듈: `src/gateway/`, `src/server/` |
| **Tier 2: 훈련 가능층 (Adaptive Layer)** | 근육 · 반사신경 | **기존 게이트 100% 비회귀(개선 또는 동등) 통과 시 자율 승격 가능** (점수 하락 시 자동 폐기, 일일 한도 적용) | • 스킬/레시피: 사용자·자가 생성 `skills/`, [`src/modules/recipes/`](../src/modules/recipes/)<br>• 도메인 교훈/시드: [`src/core/memory/domain-library.ts`](../src/core/memory/domain-library.ts), [`src/core/seeds/`](../src/core/seeds/)<br>• 운영 설정/프롬프트 튜닝: 크론 운영 기본값, 프로파일 지침, 컨텍스트 가중치 파라미터 |
| **Tier 3: 상시 가소층 (Plastic Memory)** | 기억 · 습관 | **매 턴 자유 갱신** (기존 메모리 가드 준수) | • 장기 기억: [`src/core/memory/long-term-memory.ts`](../src/core/memory/long-term-memory.ts), `profile-memory.ts`<br>• 연대기/인시던트: [`src/modules/chronicle/agent-chronicle.ts`](../src/modules/chronicle/agent-chronicle.ts), [`src/modules/tasks/incident-manager.ts`](../src/modules/tasks/incident-manager.ts) |

### 2.1 불변 경계 매니페스트 규격 (`config/rsi-boundary.json`, RSI-1 도입 예정)

경계 규칙은 코드 내 하드코딩이 아닌 단일 선언적 매니페스트(`config/rsi-boundary.json`)로 관리하며, **이 매니페스트 파일 자체를 `tier0.immutablePaths`에 포함**해 에이전트가 스스로 권한을 확장하지 못하게 한다.

```json
{
  "version": "1.0.0",
  "tier0": {
    "immutablePaths": [
      "config/rsi-boundary.json",
      "src/guards/**",
      "src/guards/rsi-boundary.ts",
      "src/agent-tools/self/**",
      "src/modules/tasks/lifecycle-guard.ts",
      "src/infra/updater.ts",
      "scripts/run_gateway.js",
      "scripts/gateway-service-config.js",
      "scripts/brain-gateway.service",
      "bin/brain-gateway.js",
      "scripts/post_build.js",
      "scripts/run_all_tests.ts",
      "scripts/run_golden_eval.ts",
      "scripts/verify_dist_smoke.js",
      "evals/golden-tasks.json",
      "tests/core/invariants.test.ts",
      "tests/core/p0-security-audit.test.ts",
      "tests/core/path-security.test.ts",
      ".env*"
    ],
    "forbiddenGitActions": ["push", "remote-set-url", "force-clean-data"]
  },
  "tier1": {
    "requiresHitl": true,
    "requiresWorktreeIsolation": true,
    "requiresRegressionTest": true,
    "maxChangedFiles": 6,
    "maxChangedLoc": 350,
    "paths": ["src/modules/**", "src/core/**", "src/agent-tools/**", "src/commands/**", "src/gateway/**", "src/server/**"]
  },
  "tier2": {
    "autoPromoteOnNonRegression": true,
    "paths": ["skills/**", "config/profiles/**", "src/modules/recipes/**"]
  },
  "budgets": {
    "maxDailyProposals": 3,
    "maxDailyTokensForRsi": 150000,
    "cooldownMinutesPerSignature": 720,
    "watchdogHealthTimeoutSec": 20
  }
}
```

> **우선순위 규칙 (Longest / Strictest-Wins)**: 어느 경로가 `tier0`와 `tier1` 글롭에 동시에 매칭될 경우 항상 상위 불변 등급(**Tier 0 > Tier 1 > Tier 2 > Tier 3**)이 우선한다.

---

## 3. 기존 Brain 인프라 및 Harness²와의 통합 아키텍처

Brain v2.0.5는 RSI 루프에 필요한 하위 부품의 상당수를 이미 보유하고 있다. RSI 아키텍처는 이를 새로 발명하지 않고 **닫힌 제어 루프(Closed-Loop)**로 결합한다.

| 기존 Brain v2.0.5 자산 | 위치 | RSI 루프 내 역할 |
| :--- | :--- | :--- |
| **이상 징후 탐지기** | [`src/modules/tasks/proactive-sensor.ts`](../src/modules/tasks/proactive-sensor.ts) | 시스템 이상, 놓친 크론, 반복 실패 패턴 감지 트리거 |
| **인시던트 중복 제거기** | [`src/modules/tasks/incident-manager.ts`](../src/modules/tasks/incident-manager.ts) | 동일 장애 서명(`signature`) 쿨다운 및 발생 횟수 집계 |
| **격리 Worktree 관리자** | [`src/core/sandbox/worktree.ts`](../src/core/sandbox/worktree.ts) | 실행 중인 `main` 워킹 트리를 건드리지 않는 격리 패치 브랜치 제공 |
| **도메인 교훈 저장소 & Plan 조정기** | [`src/core/memory/domain-library.ts`](../src/core/memory/domain-library.ts), [`src/core/engine/plan-coordinator.ts`](../src/core/engine/plan-coordinator.ts) | 실패·성공 교훈의 영속적 축적 및 계획·검증 게이트 연동 *(구 `harness2-loop.ts` PPC 래퍼는 `4f15087`에서 제거됨)* |
| **4단 검증 게이트 & Golden Eval** | [`scripts/run_all_tests.ts`](../scripts/run_all_tests.ts), [`scripts/run_golden_eval.ts`](../scripts/run_golden_eval.ts), [`scripts/verify_dist_smoke.js`](../scripts/verify_dist_smoke.js) | `typecheck` → `eval`(24/24) → `build` → `test:smoke` → `test:all`(55+) 불변 채점관 |
| **체크포인트 & HITL 승인 브로커** | [`src/core/checkpoints/checkpoint-manager.ts`](../src/core/checkpoints/checkpoint-manager.ts), Telegram/Slack/Discord/Web HITL | 3버튼 승인(`Once`/`Session`/`Reject`) 및 스냅샷 복원 |
| **비용 원장 (CostLedger)** | [`src/core/budget/cost-ledger.ts`](../src/core/budget/cost-ledger.ts) | RSI 탐색/검증 루프 일일 토큰·비용 상한 강제 |

### 3.1 Closed-Loop RSI 파이프라인 다이어그램

```
  [1. OBSERVE]  ProactiveSensor / Cron & Gateway Logs / IncidentManager
        │       (예: 놓친 크론 다발, failureStreak 상승, Eval 하락 감지)
        ▼
  [2. DIAGNOSE] self.inspect (Read-Only 내시경)
        │       ──► 구조화된 진단 리포트 (원인 모듈, affected Tier, 재현 조건)
        ▼
  [3. PROPOSE]  self.proposePatch (WorktreeManager 격리 브랜치)
        │       ├─ SelfBoundaryGuard 검사 (Tier 0 쓰기/테스트 약화 즉시 차단)
        │       ├─ 패치 작성 + 신규 회귀 테스트 필수 추가 (Single-Concern)
        │       └─ Gate 실행: typecheck -> eval -> build -> test:smoke -> test:all
        ▼
  [4. COMPARE]  Baseline vs Candidate 스코어카드 비교
        │       ├─ 회귀 발생 또는 범위 초과 ──► Worktree 폐기 & DomainLibrary 실패 교훈 기록
        │       └─ 비회귀 & 조건 충족
        ▼
  [5. GATE]     Tier 2? ──(예: 비회귀 자율 승격)──────────────────────┐
        │       Tier 1? ──► Telegram/Web/CLI HITL 승인 카드 (Diff+검증표) │
        │                     ├─ Reject ──► Worktree 폐기              │
        │                     └─ Approve                               │
        ▼                                                              ▼
  [6. PROMOTE]  self.promote + self.migrateState (필요 시 DB 스냅샷/마이그레이션)
        │       ├─ 현재 정상 커밋/dist를 'rsi-last-known-good' 로 스냅샷
        │       ├─ Worktree 머지 -> build -> Gateway 재시작
        │       └─ External GatewayWatchdog (20s 헬스체크: PID / IPC / Telegram)
        │             ├─ FAIL ──► 자동 롤백 (last-known-good 복원 + 재기동 + 경보)
        │             └─ PASS ──► AgentChronicle & DomainLibrary 성공 기록 (루프 종결)
```

---

## 4. RSI 전용 5대 핵심 도구 명세 (Tooling Specification)

RSI는 일반 `shell`이나 `editor`로 본체를 무방비 수정하게 두지 않고, 경계 검사·격리·롤백이 강제되는 **전용 도구 레이어**를 통해서만 자기 자신을 다룬다.

### 4.1 `SelfBoundaryGuard` (`src/guards/rsi-boundary.ts` — Tier 0 불변)
- **역할**: 모든 자가 수정 요청과 worktree diff를 검사하는 정책 엔진. 기존 [`src/guards/path-guard.ts`](../src/guards/path-guard.ts) 및 [`src/guards/shell-guard.ts`](../src/guards/shell-guard.ts)와 연동.
- **핵심 불변 검사**:
  1. 변경 파일 중 단 하나라도 `tier0.immutablePaths`에 해당하면 즉시 거부(`ERR_RSI_TIER0_VIOLATION`).
  2. Git diff 분석 결과 테스트 파일에서 기존 `assert` / 테스트 케이스 삭제 또는 테스트 수 감소(Test Weakening)가 감지되면 거부.
  3. Tier 1 패치의 변경 파일 수(`maxChangedFiles`) 또는 변경 라인 수(`maxChangedLoc`) 초과 시 단일 관심사 원칙 위반으로 거부.
  4. `git push`, 원격 저장소 변경, `.env` 접근 시도는 항상 차단.

### 4.2 `self.inspect` (Read-Only 자가 진단 내시경 — Risk Tier 1)
- **역할**: 에이전트가 셸을 임의 탐색하지 않고도 Brain 자신의 건강 상태를 읽기 전용 JSON으로 파악한다.
- **입력**: `{ scope?: 'cron' | 'gateway' | 'eval' | 'incidents' | 'all', lookbackHours?: number }`
- **출력**:
  - `tasks.db` 요약: 최근 놓친 크론(`scheduled_at` < now), 누적 `error`, `failure_streak`, 최근 브리핑 상태 분포
  - `gateway.log` 최근 오류/재시작/네트워크 타임아웃 추출
  - `IncidentManager` 활성 인시던트 서명 및 빈도
  - `eval` 최근 스코어카드 (`~/.brain/data/evals/`) 및 `gateway status` 상태

### 4.3 `self.proposePatch` (격리 수술실 — Risk Tier 3)
- **역할**: [`WorktreeManager`](../src/core/sandbox/worktree.ts)로 임시 Git worktree를 생성해 코드 수정·회귀 테스트 추가·전수 검증을 **실행 중 본체(`main`)에 전혀 영향 없이** 수행한다.
- **입력**: `{ title: string, diagnosisRef: string, edits: FileEdit[], targetTier: 1 | 2 }`
- **내부 실행 절차**:
  1. `SelfBoundaryGuard`로 `edits` 경로 및 일일 RSI 예산(`CostLedger`) 사전 검증.
  2. 격리 worktree 생성 → 패치 적용 → **신규 회귀 테스트 존재 여부** 확인(Tier 1 필수).
  3. 격리 worktree 내부에서 `pnpm run typecheck` → `pnpm run eval` → `pnpm run build` → `pnpm run test:smoke` → `pnpm run test:all` 실행.
  4. Baseline 대비 차이 요약(`evalDelta`, `passedSuites`, `diffStat`, `gitDiffPreview`)과 `proposalId` 반환.
- **주의**: 이 도구는 **제안만 생성**하며 절대 `main` 브랜치나 실행 중 데몬을 바꾸지 않는다.

### 4.4 `self.promote` + `GatewayWatchdog` (승격 & 제세동기 — Risk Tier 4 HITL)
- **역할**: 승인된 `proposalId`를 실제 런타임에 반영하고, 실패 시 자동 복구한다.
- **내부 실행 절차**:
  1. Tier 1 제안은 반드시 사람 HITL 승인 토큰(Telegram/Slack/Discord/Web/CLI)을 검증.
  2. `main`의 현재 HEAD 커밋 및 `dist/`를 `rsi-last-known-good` 태그/백업으로 고정.
  3. Worktree 패치를 `main`에 로컬 병합(`--no-gpg-sign`, **원격 push 금지**) → `pnpm run build` → 필요 시 `self.migrateState` 실행 → `node scripts/run_gateway.js restart`.
  4. **외부 `GatewayWatchdog` 검증(20초)**: 독립 프로세스가 IPC 파이프/소켓(`\\.\pipe\harness-gateway-sock` 등) 응답, 프로세스 생존, 메신저 연결 상태를 확인.
  5. **자동 롤백(Defibrillator)**: 20초 내 정상 기동 실패 시 즉시 `rsi-last-known-good` 체크아웃/복원 후 재기동하고, 사용자에게 실패 원인 및 롤백 완료 알림 전송.

### 4.5 `self.migrateState` (상태 스냅샷 마이그레이션 — Risk Tier 4)
- **역할**: 코드 수정과 함께 SQLite 데이터/설정 마이그레이션이 필요할 때(예: 기존 크론의 `catch_up_policy` 컬럼 값 일괄 보정) 데이터 손실을 막는다.
- **핵심 규칙**:
  1. 변경 전 대상 DB(`tasks.db` 등)를 `~/.brain/backups/rsi-<timestamp>/`로 온라인 백업(`sqlite3 .backup` / 파일 복사).
  2. `dryRun: true`로 영향받는 행 수(affected rows)를 먼저 산출해 HITL 카드에 함께 노출.
  3. 단일 트랜잭션 실행 후 스키마/무결성(`PRAGMA integrity_check`) 검증 실패 시 즉시 백업에서 자동 복원.

---

## 5. 실전 워크스루: 크론 절전 복귀 누락 장애의 자율 해결 흐름

v2.0.5 직후 사람이 수동으로 해결한 **“`ziwei_morning_fortune` 크론이 PC 종료/절전 복귀 후 실행되지 않는 문제”**를 위 RSI 아키텍처에 대입하면 다음과 같이 동작한다.

1. **Observe & Diagnose (`self.inspect`)**:
   - PC 부팅 후 `ProactiveSensor`가 `tasks.db`에서 `ziwei_morning_fortune`의 `finished_at`이 3일 전이고 `gateway.log`에 `advanced to next cycle per catchUpPolicy=skip`가 3회 연속 기록됨을 탐지.
   - `self.inspect({ scope: 'cron' })` 호출로 ① 기본 정책이 `'skip'`임, ② 실행 중 프로세스 재시작 없이 절전 복귀 시 `_rescheduleMissedCrons()` 미호출, ③ 성공 후에도 이전 크래시 `error` 문자열이 남음을 특정.
2. **Isolate & Patch (`self.proposePatch`)**:
   - `SelfBoundaryGuard` 확인: 수정 대상(`src/modules/tasks/*`, `src/agent-tools/cron/*`, `src/commands/task.ts`, `tests/harness/cron-hardening.test.ts`)은 모두 **Tier 1**이며 Tier 0 침범 없음.
   - 격리 worktree에서 기본값 `run_once` 전환, `_lastPollAt` 시계 점프 감지, `task.error = null` 초기화 패치 및 회귀 테스트 추가.
   - 전수 게이트 통과 (`typecheck` 0 errors, `eval` 24/24, `build`, `test:smoke`, `test:all` 55/55 PASS).
3. **Review & Promote (`self.promote` + `self.migrateState`)**:
   - 사용자 텔레그램으로 `[RSI Proposal]` 카드 전송: 원인 요약 + Diff 10개 파일 + 테스트 55/55 PASS + `self.migrateState` dry-run(`tasks.db` 1건 `skip -> run_once` 전환 예정) + `[Approve] [Reject]`.
   - 사용자가 `Approve` 클릭 → `rsi-last-known-good` 백업 → 로컬 병합 및 빌드 → `tasks.db` 트랜잭션 마이그레이션 → 게이트웨이 재시작 → `GatewayWatchdog` 20초 정상 확인 완료 → 교훈을 `DomainLibrary`에 저장.

---

## 6. 위협 모델 및 안티-게이밍 불변식 (Threat Model & Anti-Gaming Invariants)

1. **오라클 불가침 원칙 (Immutable Oracle)**:
   - 에이전트는 `evals/golden-tasks.json`, `scripts/run_*`, `tests/core/invariants.test.ts`, `p0-security-audit.test.ts`, `path-security.test.ts`를 수정할 수 없다.
   - 일반 테스트 파일(`tests/harness/*.test.ts` 등)에 대해서는 **추가(Add-only) 및 실패 재현용 회귀 테스트 작성만 허용**되며, 기존 `assert` 삭제나 조건 완화는 `SelfBoundaryGuard` diff 파서가 거부한다.
2. **무한 루프 및 비용 폭주 방지 (Budget & Cooldown)**:
   - 동일 장애 `signature`에 대해서는 쿨다운(`cooldownMinutesPerSignature`, 기본 12시간) 내 1회만 제안 생성.
   - `CostLedger`에 `category: 'rsi'` 예산을 별도 집계하여 일일 제안 횟수(`maxDailyProposals`)와 토큰 상한(`maxDailyTokensForRsi`) 초과 시 즉시 중단.
3. **단일 관심사 패치 원칙 (Single-Concern Patch)**:
   - 하나의 RSI 제안은 하나의 진단(`diagnosisRef`)만 해결하며 파일 수·라인 수 상한을 강제해 거대 리팩터링에 의한 부작용을 방지한다.
4. **외부 전파 절대 금지 (Local-Only Blast Radius)**:
   - 어떠한 RSI 단계에서도 `git push`, npm 배포, 외부 자격 증명 변경은 허용되지 않는다. 모든 승격은 로컬 저장소와 로컬 데몬에만 국한된다.

---

## 7. 단계별 구현 로드맵 (Implementation Roadmap)

| 단계 | 목표 | 핵심 산출물 | 완료 기준 (Exit Criteria) |
| :--- | :--- | :--- | :--- |
| **RSI-1: 경계 & 내시경** | 자기 수정 전에 **불변 경계**와 **읽기 전용 자가 진단**부터 확립 | • `config/rsi-boundary.json` (Tier 0~3 매니페스트)<br>• `src/guards/rsi-boundary.ts` (`SelfBoundaryGuard`)<br>• `src/agent-tools/self/index.ts` (`self.inspect` 전용)<br>• `tests/core/rsi-boundary.test.ts` | • Tier 0 파일/테스트 약화/원격 push가 100% 차단됨을 테스트로 입증<br>• `self.inspect`가 `tasks.db`, `gateway.log`, `eval` 상태를 무부작용 JSON으로 반환 |
| **RSI-2: 격리 수술실 (제안)** | 본체를 건드리지 않고 격리 worktree에서 패치 + 회귀 테스트 + 검증까지 완료 | • `self.proposePatch` 구현 (`WorktreeManager` 연동)<br>• Telegram/Web/CLI용 RSI 리뷰 카드(Diff + Eval Delta + Dry-run DB 영향도) | • 합성 버그(크론 누락 등)에 대해 worktree 내에서 스스로 수정 + 테스트 추가 + `55+` 테스트 통과 후 승인 대기 카드 생성 |
| **RSI-3: 제세동기 & 자율 훈련** | 안전한 런타임 승격/롤백과 Tier 2 비회귀 자율 진화 완성 | • `self.promote` + out-of-process `GatewayWatchdog`<br>• `self.migrateState` 온라인 백업/롤백 래퍼<br>• Tier 2(스킬·레시피·프롬프트) 비회귀 자율 승격 파이프라인 | • 고의로 망가뜨린 게이트웨이 빌드 승격 시 Watchdog이 20초 내 `rsi-last-known-good`로 자동 롤백하고 텔레그램 복구 알림 발송 검증 |
| **RSI-4: 업데이트 호환성 & Overlay** | 개별 진화된 로컬 구조가 정식 업데이트(`brain update`)와 충돌하거나 유실되지 않도록 분리·재적응 | • `src/modules/rsi/overlay-manager.ts` (Tier 2 `~/.brain/` Overlay 승격)<br>• `SelfBoundaryGuard` 설치 모드 가드(`git` 전용 Tier 1)<br>• `src/modules/rsi/update-reconciler.ts` (패치 큐 리베이스 · 자동 졸업 · 재적응)<br>• `BrainUpdater` & `/rsi reconcile` 통합 | • `npm-global` 모드 Tier 1 차단, Tier 2 `~/.brain/` 무충돌 승격, 업스트림 선행 해결 시 `superseded` 자동 졸업 및 충돌 시 안전 중단(`needs_readapt`) 검증 |

---

## 8. 업데이트 호환성 및 Overlay 분리 (Update Compatibility & Overlay Isolation — RSI-4)

사용자의 Brain 인스턴스가 스스로 버그를 고치거나 스킬/프로파일을 진화시킨 상태에서 추후 정식 업스트림 업데이트(`brain update`)를 받을 때, 두 가지 구조적 충돌이 발생할 수 있다:
1. **`git` 설치 모드**: 로컬 `main`에 Tier 1 RSI 병합 커밋이 남아 있으면 `git pull --ff-only origin main`이 비고속전진(Non-fast-forward) 오류로 거부된다.
2. **`npm-global` 설치 모드**: 전역 패키지 재설치 시 패키지 디렉터리(`node_modules/ryuis-brain`)가 통째로 덮어씌워져 패키지 내부에 반영한 변경이 소실된다.

이를 해결하기 위해 RSI-4는 **Overlay 우선 분리**와 **Patch-Queue 생명주기 관리**를 결합한다.

### 8.1 진화 계층별 업데이트 안전 구조

| 계층 | 실제 승격 저장 위치 | 업데이트(`brain update`) 시 처리 |
| :--- | :--- | :--- |
| **Tier 3 (기억 · DB · 연대기)** | `~/.brain/data/` | 패키지 트리와 완전 독립 (충돌 없음) |
| **Tier 2 (스킬 · 프로파일)** | **`~/.brain/skills/`, `~/.brain/profiles/` Overlay** (`RsiOverlayManager`) | Git 저장소나 전역 패키지를 수정하지 않고 사용자 홈에 백업 후 원자적 배치 → `brain update` 이후에도 100% 보존되며 [`updater-helpers.ts`](../src/infra/updater-helpers.ts) `sync-home`과 무충돌 병합 |
| **Tier 1 (`src/` 코어 패치)** | **`git` 설치 모드에서만 허용** (`ERR_RSI_INSTALL_MODE_UNSUPPORTED` on `npm-global`) + `proposals.db` 및 `~/.brain/data/rsi/patches/<id>.patch` 아카이브 | 업데이트 시 `RsiUpdateReconciler`가 임시 worktree 위에서 **재생 → 자동 졸업 → 충돌 재적응 판별** 수행 |

### 8.2 `RsiUpdateReconciler` 4단계 업스트림 조화 프로토콜

`brain update` 실행 중 `git pull --ff-only`가 로컬 RSI 커밋으로 인해 막히거나 `/rsi reconcile [upstreamRef]`를 실행하면 다음 절차로 동작한다:

1. **격리 재생(Isolated Replay)**: `upstreamRef`(`origin/main`) 기준으로 임시 worktree를 생성하고, 활성 `promoted` Tier 1 패치들을 생성 순(`created_at ASC`)으로 재적용 시도한다.
2. **업스트림 선행 해결 자동 졸업 (`superseded`)**:
   - Case A: `git apply --reverse --check`가 성공하면 업스트림이 동일한 패치를 이미 정식 채택한 것이므로 해당 제안을 `superseded`로 졸업시킨다.
   - Case B: 3-way 패치 적용이 충돌하더라도, 해당 제안에 함께 기록된 회귀 테스트(`regressionTests`)를 깨끗한 업스트림 코드에서 실행해 **모두 통과**하면 업스트림이 다른 구현으로 문제를 이미 해결했다고 판정하고 `superseded`로 자동 졸업시킨다.
3. **재적응 필요 판별 (`needs_readapt`)**:
   - 패치가 충돌하고 회귀 테스트도 여전히 실패하면, 로컬 본체(`main`)를 `prevHead`에 **그대로 보존**해 사용자 수정이 묵시적으로 덮어씌워지는 것을 막고, 제안 상태를 `needs_readapt`로 전환해 새 코드 기준 재제안이 필요함을 알린다.
4. **원자적 전환 및 롤백 보호**:
   - 모든 로컬 RSI 패치가 깔끔하게 재적용되거나 `superseded`로 졸업된 경우에만 본체를 `reconciledHead`로 전환한 뒤 `install` 및 `build`를 이어간다(직전 정상 커밋은 항상 `rsi-last-known-good` 태그로 보존).

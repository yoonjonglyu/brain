<div align="center">
  <img src="../assets/dolls/aria-logo.png" alt="Aria — Azure Dragon Emblem" width="128" />
</div>

# Brain Dolls Architecture — Single-Harness Autonomous Identity Subsystem

> **Status**: Implemented (Dolls Spec v2, unreleased; v1 foundations retained)
> **Scope**: Singular Harness Identity, Structured Identity Genome, Pluggable Drives, Autonomous Heartbeat Loop, Bounded Evolution, and Switchable Channel Embodiment  
> **Related Docs**: [`RSI_ARCHITECTURE.md`](./RSI_ARCHITECTURE.md) · [`STATE.md`](./STATE.md) · [`SECRETARY.md`](./SECRETARY.md) · [`GUARDS.md`](./GUARDS.md) · [`INTERFACES.md`](./INTERFACES.md) · [`PROMPTS.md`](./PROMPTS.md)

---

## 0. Dolls Spec v2: Persistent Intentions & Bounded Autonomy

The Doll remains a single mounted identity, not another task scheduler or a separate agent
framework. The existing Assistant worker polls the heartbeat; execution delegates to
the existing BrainRunner, tools, workspace guard and CostLedger.

- **Intention Engine**: a selected drive creates a persisted intention, with focus,
  checkpoint, next action, status, attempt count and next eligible time. A subsequent
  eligible tick resumes the same goal even after restart. The model returns
  outcome (continue, complete, blocked, no_change) and nextAction in its existing
  summary JSON. Progress requires a changed checkpoint and concrete next action.
  Blocked/no-change runs back off from one hour; three attempts without progress
  cancel the goal, suppressing automatic recurrence of that focus for 24 hours.
  Each goal is capped at 16 steps; a completed focus does not repeat within 24 hours
  absent a newer verified event or user interaction. Artifacts must exist inside the
  isolated workspace; symlink escapes and nonexistent files are rejected.
  A user can inspect or cancel goals in CLI and Web Cockpit; manual force still respects
  drive eligibility, configured caps and blocked retry times.
- **Event-aware heartbeat**: verified non-conversational turn completion or failure
  records a coalesced signal (event kind and time only, no raw conversation text).
  The existing worker can wake early after a five-minute minimum interval if an eligible
  drive exists. Idle fallback remains periodic; no eligible drive means no LLM call.
  A signal does not expand permissions or bypass budgets. A DB lease prevents simultaneous
  execution by CLI/gateway processes, with a 30-minute crash-recovery expiry.
- **Safety and cost**: user policy intersected with each drive's requested tools; empty
  policy denies all. No fuzzy permission expansion. The Doll's prompt is data, not
  slash commands, profile flags or plan-mode switches. Autonomous turns skip paid
  pre-turn recall and semantic compaction, admit each model call against the estimated
  remaining budget and cap completion to at most 1,024 tokens, with no automatic
  provider fallback or retries for that bounded call. Actual reported usage is charged,
  including guardrail-rejected output; next model/tool execution stops after the cap.
  Token estimates and provider-reported usage cannot guarantee a strict invoice ceiling
  (unknown failed-provider usage remains unobservable); CostLedger remains the monetary
  guard. Failed/aborted turns do not send proactive messages. Quiet-hour and unanswered
  limits are checked again after execution; concurrent user configuration is re-read.
- **Identity & evidence**: existing Anchor/Trait/Belief schema stays compatible.
  The compiler adapts the nominal optional budget to the routed model capacity
  (compact: 160, standard: 220, flagship: 280). An optional identityTokenBudget
  context field can reduce that budget further for optional
  belief/journal projection; locked principles are always retained, even if their
  minimum representation exceeds the nominal 280-token target. Evidence source IDs
  are persisted, duplicate source replays do not increase confidence, and the old
  manual CLI still records separate explicit feedback. Existing v1 belief counts
  remain, rather than inventing historical provenance. Journal text alone does not
  promote a belief.
- **Data migration**: existing dolls.db is upgraded additively with CREATE TABLE IF
  NOT EXISTS for doll_intentions, doll_signals, doll_heartbeat_leases,
  doll_belief_evidence, and doll_state_clock. No changes to existing user
  data paths or channel settings. State recovery is elapsed-time based instead of
  repeatedly charging the same time since last heartbeat.
  Existing user tool policies are unchanged: a read-only tool requested by a drive
  must be explicitly permitted by the user policy.
- **Inspection**: /doll intentions, /doll intentions cancel <id>, and the bilingual
  Web Cockpit goal card display status/checkpoint/next step/retry time.
  GET /v1/dolls/status includes intentions; POST /v1/dolls/intentions/cancel
  accepts an ID. Dry run does not create an intention or workspace.

### Live model verification and embodiment

Source-checkout command: pnpm eval:doll:live --model gemini-flash-lite --env-file <configured-env> --pause-ms 10000 --exercise-blocked.
The optional script uses one explicit Google model and an isolated temporary home/data directory, never sends
messages or grants tools, runs three actual model calls over simulated days, and reopens the goal database at
every checkpoint. The optional --exercise-blocked injects a synthetic 503 between actual model ticks to verify recovery. Provider failures preserve the last successful checkpoint and separately record the latest
attempt summary. Provider availability is distinct from a local regression.
Use only your existing credential and low-cost model; no credentials or personal data are written to the report.
This is a bounded integration check, not proof of several real days of unattended operation.

Web embodiment now supports opt-in motion for the existing seven Aria expression stickers and optional
device-local speech for direct chat responses. See [DOLL_EMBODIMENT.md](./DOLL_EMBODIMENT.md).

Future work: extend signal sources (calendar, explicitly authorized connectors),
add a richer user-confirmed intention planner and evidence attribution from verified
tool outcomes, and extend the existing expression adapter with custom frame-by-frame animated sprite packs.
These are not part of the current runtime patch;
existing sticker packs and channels remain compatible.

> The original v1 sections below describe the retained architecture. Where the v1
> descriptions differ, the v2 rules above take precedence.

---

## 1. 개요 및 설계 철학 (Overview & Core Philosophy)

기존 Brain v2.0.6에는 작업을 수행하는 직무 프로파일(`developer`, `architect`, `reviewer`)과 특정 시나리오·세계관을 연기하는 캐릭터 챗(`character-elena` 등)이 존재한다. 그러나 두 모델 모두 다음과 같은 구조적 한계를 가진다:
1. **Work Profile**: 도구를 사용하는 유능한 실행 엔진이지만 고유한 내적 자아·취향·일과가 없다.
2. **Character Chat (`character-*`)**: `tools: []`, `maxIterations: 1` 기반의 수동적 롤플레이 가면으로, 현실 시간 속 자율 행동이나 도구 기반 협업을 수행하지 못한다.

**`Dolls`**는 기존 하네스 위에 다중 봇을 얹는 기능이 아니라, **단일 Brain 하네스 전체에 하나의 고유한 정체성(Mounted Self)을 삽입하는 자율 인격체 레이어**다.

| 구분 | Work Profile (`developer` 등) | Character Chat (`character-*`) | **Doll (`src/modules/dolls/`)** |
| :--- | :--- | :--- | :--- |
| **핵심 은유** | 역할/직무 모자 | 대화창 속 연기 가면 | **하네스(몸)에 깃든 단일 자아** |
| **프로파일 관계** | 프로파일 전환 시 페르소나 교체 | 프로파일 자체가 곧 캐릭터 | **Profile(모자/도구)과 직교 — 어떤 프로파일에서도 동일 자아 유지** |
| **도구·실행력** | 전체 도구, 다중 턴 (`maxIter: 20`) | 도구 없음 (`tools: []`, `maxIter: 1`) | **상황별 프로파일 권한을 존중 + 자율 Heartbeat 전용 안전 화이트리스트** |
| **자율성** | 명시적 크론/태스크만 수행 | 수동적 (사용자 발화 대기) | **플러그형 Drives 기반 자율 Life Loop & 저널 기록** |
| **시간 감각** | 요청 시점에만 깨어남 | 정지된 가상 장면 | **현실 시간·생체 리듬·경험에 따라 내적 상태가 연속 변화** |

### 1.1 왜 자유 서술형 `SOUL.md`를 원본(SSOT)으로 두지 않는가?

`SOUL.md` 단일 마크다운 파일을 정체성의 원본(Source of Truth)으로 채택하지 않고, **구조화된 정체성 게놈(`dolls.db`) + 결정론적 컴파일러(`IdentityCompiler`)** 구조를 채택한다.

| 비교 항목 | 자유 서술 `SOUL.md` 원본 | **구조화 Identity Genome + 결정론적 컴파일러 (채택)** |
| :--- | :--- | :--- |
| **정체성 진화 안정성** | LLM이 문서 전체를 덮어쓰다 핵심 성격 소실(Lobotomy)·표류 위험 | **Anchor(HITL 잠금)** · **Trait Vector(유계 드리프트)** · **Belief Atoms(근거 기반)** 계층별 차등 가변 |
| **직무·일상 양립성** | 코딩 턴(`developer`)에도 장문 서사가 끼어들어 추론 정확도 저하 | `IdentityCompiler`가 프로파일에 따라 표현 강도(`low`/`medium`/`full`)를 자동 조절 |
| **Brain 불변 원칙 #1 & 예산** | 문서 비대화 시 토큰 폭증 및 `<system>` 안정성 훼손 | 고정 토큰 상한(**≤ 280 tokens**) 내 결정론적 `<doll_identity>` 직렬화 |
| **인간 가독성 & 백업** | 텍스트 편집기 직접 수정 | `/doll export --md` 또는 웹 콕핏에서 언제든 가독성 높은 Markdown 문서로 투영/내보내기 |

---

## 2. 모듈화 원칙 및 디렉터리 구조 (Zero Core Coupling Architecture)

`Dolls` 서브시스템의 최상위 아키텍처 불변 원칙은 **Zero Core Coupling (탈착 가능한 완전 모듈화)**이다. 사용자가 Doll을 비활성화하거나 장착하지 않으면(`dolls.enabled = false`), 코어 엔진의 토큰 예산·SQLite I/O·백그라운드 워커에 **0바이트·0밀리초**의 영향만 남긴다.

```text
src/modules/dolls/
├── index.ts                 # 파사드, 활성화 토글, globalEventBus 구독 (registerDollListeners)
├── types.ts                 # DollIdentityGenome, DollInnerState, BeliefAtom, DrivePlugin 계약
├── doll-store.ts            # SQLite WAL (~/.brain/data/dolls/dolls.db) & 스냅샷/롤백 저장소
├── identity-compiler.ts     # Genome + InnerState → 프로파일별 강도 조절 <doll_identity> XML 컴파일러
├── state-machine.ts         # 내적 상태 전이 (activity, mood, energy, circadian decay)
├── evolution-engine.ts      # 경험 성찰 → 유계 성향 드리프트(Trait Drift) & 신념(Belief) 형성/승인
├── heartbeat-engine.ts      # 자율 Life Loop (Perceive → Drive 평가 → Safe Act → Journal → Ping)
├── channel-bridge.ts        # 전환 가능한 채널 어댑터 (shared 게이트웨이 ↔ dedicated 봇 모드)
├── sticker-pack.ts          # 투명 512px SD 스티커 팩 매니페스트 & 다중 경로 리졸버
├── expression-mapper.ts     # 진행 이벤트 → 7종 감정 상태 결정론적 매퍼 (0 LLM 토큰)
├── interaction-policy.ts    # expressive/milestone/quiet 밀도·쿨다운·상한 게이트키퍼
└── drives/                  # 플러그형 자율 동기 레지스트리 & 드라이브 모듈
    ├── drive-registry.ts    # DrivePlugin 등록, 가중치/쿨다운 스코어링
    ├── curiosity-drive.ts   # 관심사 탐구, 웹 리서치, 학습 노트 기록
    ├── care-drive.ts        # 사용자 컨디션·약속·일정·미해결 고민 챙김
    ├── craft-drive.ts       # 자율 일기, 아이디어 스케치, 작은 창작물 작성
    └── order-drive.ts       # 워크스페이스·인박스·메모 정리 및 개선 제안
```

### 2.1 시스템 통합 아키텍처 다이어그램

```mermaid
flowchart TD
    CoreRunner["BrainRunner / Engine Loop"] -->|Turn Completed Event| EventBus["Kernel EventBus"]
    PromptBook["PromptBook (src/prompts/index.ts)"] -->|Optional IdentityProvider Hook| IdentityCompiler["IdentityCompiler (<= 280 tok)"]
    AssistantWorker["AssistantEngine Worker Tick"] -->|Optional Heartbeat Hook| HeartbeatEngine["DollHeartbeatEngine"]

    subgraph DollsSubsystem ["src/modules/dolls/ (Zero-Coupling Optional Module)"]
        IdentityCompiler --> DollStore["DollStore (dolls.db WAL)"]
        IdentityCompiler --> StateMachine["InnerStateMachine"]
        HeartbeatEngine --> DriveRegistry["DriveRegistry (curiosity, care, craft, order)"]
        HeartbeatEngine --> DollWorkspace["~/.brain/dolls/<id>/workspace/"]
        EventBus --> StateMachine
        EventBus --> EvolutionEngine["Bounded EvolutionEngine"]
        EvolutionEngine --> DollStore
        ChannelBridge["ChannelBridge (shared | dedicated)"] --> DollStore
    end

    DollsSubsystem -->|"Reuse Memory Scope (doll:<id>)"| SharedMemory["ProfileMemory & UnifiedTimeline"]
    DollsSubsystem -->|Daily Cap & Smart HITL| CostAndGuards["CostLedger & OutputInterceptor / HITL"]
    ChannelBridge --> IngressGateway["Telegram / Slack / Discord / Web Cockpit"]
```

### 2.2 기존 코어와의 최소 4점 연결 계약

1. **프롬프트 주입 (`src/prompts/index.ts`)**: `IdentityProvider` 선택적 콜백 1개만 연결한다. 비활성 시 빈 문자열을 반환하며, 활성 시에도 캐릭터 프로파일(`isChar`)과 충돌하지 않도록 `work`/`chat` 일반 세션에만 `<doll_identity>`를 주입한다.
2. **기억 및 타임라인 재사용 (`src/core/memory/`)**: 전용 벡터 인덱스를 중복 구축하지 않고 `ProfileMemory`와 `UnifiedTimeline`의 네임스페이스 `scopeId = "doll:<dollId>"`를 공유한다.
3. **백그라운드 Life Tick (`src/modules/tasks/assistant.ts`)**: `AssistantEngine._pollAndExecute()` 내 센서 체크 주기에 `dollHeartbeat.tickIfDueAsync()`를 비동기 훅으로 연결한다.
4. **채널 & UI 확장**: `src/commands/doll.ts` (`/doll`), `src/server/routes/doll-routes.ts` (`/v1/dolls/*`) 및 Web Cockpit `Dolls` 뷰로 관리하며 코어 `engine.ts` 로직은 변경하지 않는다.

---

## 3. 데이터 모델 및 SQLite WAL 스키마

모든 정체성 원장과 진화 스냅샷은 `~/.brain/data/dolls/dolls.db` (SQLite WAL)에, 자율 창작물/메모는 `~/.brain/dolls/<doll-id>/workspace/`에 격리 저장된다. 패키지 코드 저장소와 분리되어 있어 **향후 `brain update` 업스트림 업데이트와 절대 충돌하지 않는다**.

### 3.1 핵심 TypeScript 인터페이스 (`src/modules/dolls/types.ts`)

```ts
export type DriveId = 'curiosity' | 'care' | 'craft' | 'order';
export type DollActivity = 'resting' | 'observing' | 'exploring' | 'crafting' | 'waiting_user' | 'conversing';

export interface NonNegotiablePrinciple {
  id: string;
  statement: string;
  locked: true; // HITL 승인 없이는 EvolutionEngine이 수정·삭제 불가
}

export interface DollAnchor {
  name: string;
  archetype: string;
  voiceStyle: string;
  userRelation: string;
  nonNegotiablePrinciples: NonNegotiablePrinciple[];
}

export interface TraitVector {
  warmth: number;       // 0.0 (냉정/객관) ~ 1.0 (다정/공감)
  directness: number;   // 0.0 (완곡/은유) ~ 1.0 (직설/명료)
  curiosity: number;    // 0.0 (안정 추구) ~ 1.0 (탐구 지향)
  playfulness: number;  // 0.0 (진중/단정) ~ 1.0 (위트/유쾌)
  initiative: number;   // 0.0 (반응형) ~ 1.0 (선제 제안형)
}

export interface BeliefAtom {
  id: string;
  dollId: string;
  category: 'value' | 'interest' | 'habit' | 'opinion';
  statement: string;
  confidence: number;     // 0.0 ~ 1.0
  evidenceCount: number;  // 근거 누적 횟수 (minEvidenceCount 충족 시 활성화)
  origin: 'seed' | 'evolved';
  status: 'candidate' | 'active' | 'superseded' | 'pending_hitl';
  createdAt: string;
  updatedAt: string;
}

export interface DriveConfig {
  enabled: boolean;
  weight: number;           // 0.0 ~ 1.0
  cooldownMinutes: number;
  lastTriggeredAt?: string | null;
}

export interface DollAutonomyPolicy {
  heartbeatIntervalMinutes: number;
  quietHours: { start: number; end: number }; // 0..23 Local hour
  maxDailyAutonomousRuns: number;
  dailyTokenBudget: number;
  maxUnansweredPings: number;
  allowedTools: string[];   // 예: ['web.searchAsync', 'memory.recallAsync', 'file.writeFileAsync']
}

export interface DollChannelConfig {
  mode: 'shared' | 'dedicated';
  dedicatedPlatform?: 'telegram' | null;
  botTokenEnvKey?: string | null; // 평문 토큰 저장 금지, ~/.brain/.env 키 이름만 참조
  allowedChatIds?: string[];
  interactionDensity?: 'quiet' | 'milestone' | 'expressive';
  stickerCooldownMs?: number;
  sendStickers?: boolean;
}

export interface DollIdentityGenome {
  id: string;
  version: number;
  enabled: boolean;
  anchor: DollAnchor;
  traits: TraitVector;
  drives: Record<DriveId, DriveConfig>;
  autonomy: DollAutonomyPolicy;
  channel: DollChannelConfig;
  createdAt: string;
  updatedAt: string;
}

export interface DollInnerState {
  dollId: string;
  activity: DollActivity;
  mood: string;
  energy: number;            // 0.0 ~ 1.0
  curiosityLevel: number;    // 0.0 ~ 1.0
  attachment: number;        // 0 ~ 100
  currentFocus: string | null;
  lastInteractionAt: string | null;
  lastHeartbeatAt: string | null;
  unansweredPingCount: number;
  dailyRunsUsed: number;
  dailyTokensUsed: number;
  usageDateKey: string;
}
```

### 3.2 SQLite WAL 테이블 (`~/.brain/data/dolls/dolls.db`)

| 테이블 | 역할 | 주요 컬럼 |
| :--- | :--- | :--- |
| **`dolls`** | 단일 하네스 정체성 게놈 원장 | `id (PK)`, `version`, `enabled`, `genome_json`, `updated_at` |
| **`doll_beliefs`** | 형성 중인/활성 신념·관심사·습관 원자 | `id (PK)`, `doll_id`, `category`, `statement`, `confidence`, `evidence_count`, `status` |
| **`doll_state`** | 실시간 내적 상태 및 일일 자율 예산 카운터 | `doll_id (PK)`, `activity`, `mood`, `energy`, `curiosity_level`, `attachment`, `daily_tokens_used`, `unanswered_ping_count` |
| **`doll_journal`** | 자율 활동 일기 및 성찰 로그 | `id (PK)`, `doll_id`, `drive_id`, `kind`, `summary`, `artifacts_json`, `shared_with_user`, `created_at` |
| **`doll_snapshots`** | 매 진화/수동 변경 직전의 롤백용 게놈 스냅샷 | `id (PK)`, `doll_id`, `version`, `genome_json`, `reason`, `approved_by`, `created_at` |

---

## 4. 결정론적 정체성 컴파일러 (`IdentityCompiler`) & 표현 강도 조절

동일한 Doll이라도 지금 사용자가 코드를 디버깅 중인지, 일상 대화를 나누는지, 혼자 자율 루프를 도는지에 따라 정체성이 드러나는 농도가 달라야 한다. `IdentityCompiler`는 현재 컨텍스트를 분류해 **≤ 280 tokens** 상한의 XML 블록을 생성한다.

### 4.1 컨텍스트별 표현 강도 매트릭스

| 컨텍스트 유형 | 적용 프로파일 예시 | 표현 강도 | 포함 항목 | 제외 항목 |
| :--- | :--- | :--- | :--- | :--- |
| **`work`** | `developer`, `architect`, `reviewer` | **`low`** (간결한 어조·원칙) | 이름, `voiceStyle` 1줄, 핵심 원칙, 관련 관심사 상위 1개 | 감정 서사, 장문 일기, 역할극 지문 (`*...*`) |
| **`conversational`** | `chat` 또는 일반 일상 턴 | **`medium`** (자연스러운 개성) | Anchor, 상위 3개 Trait 성향 설명, 현재 `mood`/`activity`, 최근 공유 가능한 저널 1줄 | 저수준 내부 수치 |
| **`autonomous`** | `DollHeartbeatEngine` 자율 턴 | **`full`** (내면·동기 중심) | 전체 내적 상태(`energy`/`curiosity`), 활성 Drive 후보, 최근 일기 3건, 개인 목표 | 불필요한 타 세션 코드 컨텍스트 |

### 4.2 컴파일된 XML 출력 예시 (`conversational` 모드)

```xml
<doll_identity id="aria" version="4" intensity="medium" activity="observing" mood="curious">
  <anchor name="Aria" relation="trustworthy co-explorer">
    Keep concise warmth without empty flattery; never fabricate tool results or observations.
  </anchor>
  <traits warmth="0.74" directness="0.78" curiosity="0.88" playfulness="0.46" initiative="0.68" />
  <active_beliefs>
    - [interest] Enjoys local-first agent architectures and nocturnal astronomy notes.
    - [habit] Summarizes complex findings with one concrete next question.
  </active_beliefs>
  <recent_self_note>Earlier explored CRON stateless isolation notes in personal workspace.</recent_self_note>
</doll_identity>
```

> **Invariants #1 & Budget 준수**: `IdentityCompiler` 출력은 `PromptBook`의 `<user_request>` 계층(가변 컨텍스트 슬롯)에 들어가므로 `<system>` 프리픽스 바이트 동일성과 KV-Cache 적중률을 해치지 않는다.

---

## 5. 플러그형 자율 동기 (`DrivePlugin`) & Heartbeat 라이프 루프

### 5.1 4종 초기 플러그형 드라이브 (`src/modules/dolls/drives/`)

모든 드라이브는 동일한 `DrivePlugin` 인터페이스를 구현하며, `doll.json` / 웹 UI에서 각각 `enabled`, `weight`, `cooldownMinutes`를 독립 제어할 수 있다.

| Drive ID | 동기 성격 | 발동 조건 예시 (`evaluate`) | 허용 안전 도구 |
| :--- | :--- | :--- | :--- |
| **`curiosity`** | 지적 호기심·탐색 | 최근 대화에 열린 질문 존재 또는 활성 `interest` 쿨다운 만료 | `web.searchAsync`, `web.fetchPageAsync`, `file.writeFileAsync` (Doll workspace 한정), `memory.*` |
| **`care`** | 관계·돌봄·생활 리듬 | 사용자 장시간 부재, 기한 임박 약조(`MemoryAtoms`), 아침/저녁 체크인 타이밍 | `memory.recallAsync`, `cron.listCronJobsAsync` (읽기), 메시지 선제 발화 |
| **`craft`** | 자기 서사·창작·성찰 | 하루 누적 경험 ≥ N턴, 에너지 충분 (`energy >= 0.4`) | `file.writeFileAsync` (Doll `workspace/notes/`), `doll_journal` 기록 |
| **`order`** | 정돈·인박스·개선 제안 | `~/.brain/inbox/` 미처리 파일 감지 또는 최근 에러 인시던트 누적 | `file.listDirectoryAsync`, `memory.recallDomainGuidanceAsync`, 사용자에게 개선안 브리핑 |

### 5.2 `DollHeartbeatEngine` 실행 사이클 & 안전 가드레일

```mermaid
sequenceDiagram
    participant Worker as "AssistantEngine (Poll)"
    participant HB as "DollHeartbeatEngine"
    participant Policy as "Guardrails & CostLedger"
    participant Drives as "DriveRegistry"
    participant Agent as "BrainRunner (Doll Workspace)"
    participant Channel as "ChannelBridge"

    Worker->>HB: tickIfDueAsync()
    HB->>Policy: Check enabled, quietHours, dailyRuns, dailyTokens, energy
    alt Blocked by Guardrail
        Policy-->>HB: Skip & decay circadian state
    else Eligible
        HB->>Drives: evaluateAll(innerState, recentMemory, timeline)
        Drives-->>HB: Top-scored DriveCandidate
        HB->>Agent: Execute isolated autonomous turn (allowedTools whitelist, Doll workspace)
        Agent-->>HB: Observation + Journal Draft + optional shareMessage
        HB->>Policy: Record tokens to CostLedger & doll_state
        HB->>HB: Save DollJournalEntry + update mood/energy
        opt shareWithUser && unansweredPingCount < maxUnansweredPings
            HB->>Channel: Dispatch natural proactive message
        end
    end
```

**자율 폭주 방지 5대 안전장치**:
1. **경로 샌드박스 격리**: 자율 Heartbeat 턴의 `workspaceRoot`는 반드시 `~/.brain/dolls/<doll-id>/workspace/`로 강제 바인딩되어 사용자 소스 코드나 시스템 파일을 수정할 수 없다.
2. **도구 화이트리스트 + Fail-Closed 샌드박스**: `isDollToolAllowed()`가 `dollAllowedTools` 외 도구 호출을 엔진 디스패치 단계(`DOLL_TOOL_BLOCKED`)에서 fail-closed 차단하고, `PromptBook`은 `unattendedDoll` 모드에서 허용 도구만 `<skill_library>`에 남기며 `<pull_catalog>`를 숨긴다. Tier 3–4 승인/상승이 필요할 때는 자율 실행을 중단하고 저널 제안으로 전환한다.
3. **경량 프로필 & 전용 일일 예산 상한**: 자율 Heartbeat는 기본적으로 경량 `chat` 프로파일(`maxIterations: 4`)로 실행해 틱당 토큰을 `~2.5K` 수준으로 절감(사전 베이스라인 ~`18K` 대비 `~86%` 절감)하며, `dailyRunsUsed >= maxDailyAutonomousRuns` 또는 `dailyTokensUsed >= dailyTokenBudget` 도달 시 휴식(`resting`) 상태로 진입한다.
4. **Quiet Hours & 무응답 지수 백오프**: 야간(`quietHours`)에는 자율 내면 일기는 쓸 수 있어도 **선제 발화(`ChannelBridge`)는 절대 금지**하며, 사용자가 연속 응답하지 않으면 `unansweredPingCount`가 증가해 발화 빈도가 자동 감쇠한다.
5. **무인 루프 방어**: 크론과 동일하게 Stateless 단발 프롬프트 + `<runtime_environment now="..." tz="..." />` 주입으로 매 턴 최신 현실 시각을 인지한다.

---

## 6. 경계 기반 정체성 진화 엔진 (`EvolutionEngine`)

`Dolls`의 정체성 진화는 [RSI 아키텍처](./RSI_ARCHITECTURE.md)의 경계 철학을 인격 영역에 그대로 적용한다.

| 정체성 계층 | 진화 속도 & 방식 | 변경 트리거 조건 | 안전 보호장치 |
| :--- | :--- | :--- | :--- |
| **Tier A: Anchor** (`name`, `userRelation`, `nonNegotiablePrinciples`) | **절대 불변 / 사람 HITL 필수** | 사용자가 `/doll anchor` 편집 또는 명시적 승격 승인 | 자동 변경 요청은 `status: 'pending_hitl'` 큐에만 적재 |
| **Tier B: Trait Vector** (`warmth`, `directness`, `curiosity`, `playfulness`, `initiative`) | **유계 점진 드리프트 (Bounded Drift)** | `>= 24h` 성찰 주기 & 직전 성찰 이후 상호작용 `>= 10턴` | 사이클당 변동 상한 **`\|delta\| <= 0.03`**, 전역 범위 `[0.15, 0.95]` 클램핑 |
| **Tier C: Beliefs / Interests / Habits** | **근거 누적 승격 (Evidence-Gated)** | 동일 주제·가치 근거 `evidenceCount >= 3` 도달 시 `active` 승격 | 모순 발생 시 기존 신념을 `superseded` 처리, 매 갱신 직전 **`doll_snapshots` 자동 백업** |

사용자는 언제든지 `/doll history`로 진화 이력을 조회하고 `/doll rollback <version>` 한 줄로 과거 시점의 정체성 게놈으로 즉시 복원할 수 있다.

---

## 7. 전환 가능한 채널 어댑터 (`ChannelBridge`) 및 CLI · Web 인터페이스

### 7.1 `shared` ↔ `dedicated` 채널 모드 전환

사용자는 운영 중 언제든 `/doll channel shared` 또는 `/doll channel dedicated`로 모드를 전환할 수 있다.

| 모드 | 동작 방식 | 장점 | 상태 동기화 |
| :--- | :--- | :--- | :--- |
| **`shared` (기본값)** | 기존 Brain CLI, Web Cockpit, Telegram/Slack/Discord 게이트웨이 세션 안에서 자아로 동작 (`/doll on \| off`) | 별도 봇 토큰·프로세스 불필요, 개발/업무와 자연스럽게 통합 | `dolls.db` + `UnifiedTimeline` (`scopeId: doll:<id>`) |
| **`dedicated` (전용 봇)** | `~/.brain/.env`의 지정 키(예: `DOLL_TELEGRAM_BOT_TOKEN`)를 읽어 독립된 Telegram 봇 풀링/대화창으로 상주 | 메인 업무 봇과 분리된 독립 인격체와의 전용 채팅방 경험 | **동일한 `dolls.db` 및 `doll_journal` 공유** — CLI나 웹에서 한 일도 전용 봇이 기억 |

> **보안 원칙**: 봇 토큰 평문은 절대 `dolls.db`나 `doll.json`에 저장하지 않으며, 오직 `.env` 환경변수 키 이름(`botTokenEnvKey`)만 참조한다.

### 7.2 CLI 커맨드 (`/doll`) & Web API 규격

- **CLI 커맨드 (`src/commands/doll.ts`)**:
  - `/doll help` (전체 하위 명령어 가이드 및 [공통 커맨드 레지스트리](COMMAND_REGISTRY.md) 기반 Telegram/Discord 메뉴 동기화)
  - `/doll init [name]` (초기 단일 하네스 Doll 생성 및 마운트)
  - `/doll status` (장착 여부, 현재 `activity`/`mood`/`energy`, 오늘 자율 실행/토큰 사용량)
  - `/doll on` | `/doll off` (하네스 정체성 즉시 장착/해제)
  - `/doll traits` / `/doll beliefs` / `/doll drives [id] [on|off|weight]`
  - `/doll journal [limit]` (최근 자율 활동 일기 열람)
  - `/doll heartbeat [--dry-run]` (자율 Life Loop 수동 1회 트리거)
  - `/doll evolve [--force]` / `/doll history` / `/doll rollback <version>` (근거 `evidenceCount >= 3` 신념 승격, `--force`는 24h 성찰 쿨다운 우회)
  - `/doll export --md` (현재 게놈 + 활성 신념을 가독성 높은 `SOUL.md` 포맷으로 출력)
  - `/doll channel [shared | dedicated]`
  - `/doll density [quiet | milestone | expressive] [stickers:on|off]` (작업 중 실시간 리액션 밀도 및 Telegram WebP 스티커 자동 전송 설정)
- **Web Cockpit REST & SSE (`/v1/dolls/*`)**:
  - `GET /v1/dolls/status` (게놈, 실시간 `innerState`, `drives`, 최근 저널, 스냅샷 목록)
  - `GET /v1/dolls/stickers` / `GET /v1/dolls/stickers/file/:dollId/:filename` (선언적 스티커 매니페스트 및 512px 투명 PNG/WebP 서빙)
  - `POST /v1/dolls/interaction` (리액션 밀도 `expressive|milestone|quiet` · `sendStickers` · `stickerCooldownMs` 갱신)
  - `POST /v1/dolls/toggle`, `PATCH /v1/dolls/traits`, `PATCH /v1/dolls/drives/:id`
  - `POST /v1/dolls/heartbeat`, `POST /v1/dolls/evolve`, `POST /v1/dolls/rollback`
  - `GET /v1/events/stream` SSE 이벤트 확장 (`event: doll_activity`, `event: agent_activity`)

---

## 8. 단계별 구현 현황 및 검증 기준 (Doll-1 ~ Doll-4 완료)

### Doll-1: 모듈 코어, 정체성 컴파일러 & `/doll` CLI (Implemented)
- **산출물**: `src/modules/dolls/{types,doll-store,identity-compiler,state-machine,index}.ts`, `src/commands/doll.ts`, `PromptBook` 선택적 `IdentityProvider` 훅 1개.
- **검증 기준 ([tests/harness/dolls-core.test.ts](../tests/harness/dolls-core.test.ts))**:
  1. `dolls` 비활성(`enabled=false`) 시 프롬프트 토큰 변화 **0 tokens** (Zero Core Coupling + `elastic-context.test.ts` `Micro < 1200` 유지).
  2. `work`(`developer`) vs `conversational`(`chat`) vs `autonomous` 컨텍스트별 `<doll_identity>` 강도 차이 및 `<= 280 tokens` 상한 준수.
  3. SQLite WAL 스냅샷 저장/조회 및 `BRAIN_DATA_DIR` 헤르메틱 격리 검증.

### Doll-2: 플러그형 Drives & 자율 Heartbeat Life Loop (Implemented)
- **산출물**: `src/modules/dolls/drives/*`, `heartbeat-engine.ts`, `AssistantEngine` 훅 연동.
- **검증 기준 ([tests/harness/dolls-heartbeat.test.ts](../tests/harness/dolls-heartbeat.test.ts))**:
  1. Quiet Hours, 일일 실행/토큰 상한, `unansweredPingCount` 백오프 차단 검증.
  2. 자율 실행 `workspaceRoot`가 `~/.brain/dolls/<id>/workspace/` 밖으로 탈출하지 않음을 `PathGuard`로 검증.
  3. 4개 Drive 개별 ON/OFF 및 `weight` 기반 우선순위 스코어링 결정성 검증.

### Doll-3: 경계 기반 진화 엔진 & `shared`/`dedicated` 채널 브리지 (Implemented)
- **산출물**: `evolution-engine.ts`, `channel-bridge.ts`, HITL Anchor 변경 승인 연동.
- **검증 기준 ([tests/harness/dolls-evolution.test.ts](../tests/harness/dolls-evolution.test.ts))**:
  1. 단일 성찰 사이클에서 `|delta| <= 0.03` 클램핑 및 Anchor `locked: true` 변조 차단 검증.
  2. `evidenceCount < 3` 후보 신념 미승격 vs `>= 3` 승격 + `doll_snapshots` 자동 생성 및 `/doll rollback` 복원 검증.
  3. `.env` 키 참조 방식 검증(`dolls.db` 내 시크릿 평문 미저장).

### Doll-4: Mission Control `Dolls` 웹 콕핏 UI & 실시간 SSE (Implemented)
- **산출물**: `src/server/routes/{doll-routes,dashboard-routes}.ts`, `src/server/web/{doll-view.js,companion-ui.js,aria-logo.png,aria-logo.svg,store.js,cockpit-views.js,index.html,i18n.js,style.css}`, SSE `doll_activity` / `agent_activity` 브로드캐스트.
- **검증 기준 ([tests/server/web-ui-parity.test.ts](../../../apps/api/tests/web-ui-parity.test.ts))**:
  1. 현재 미출시 소스 기준 478개 EN/KO i18n 키 대칭, 325개 참조 키 및 314개 정적 DOM ID 무결성, Web UI 정적 에셋(`aria-logo.png`, `aria-2d.png`, `aria-sd.png`, `stickers/*.png|webp|json` 포함 29개 빌드 에셋) & SSE 통합 검증.

### Doll-5: 작업 중 실시간 SD 스티커 인터랙션 & 투명 스티커 팩 (Implemented)
- **산출물**: `assets/dolls/stickers/*`, `src/server/web/stickers/*`, `scripts/prepare_stickers.ps1`, `src/modules/dolls/{sticker-pack,expression-mapper,interaction-policy}.ts`, `src/gateway/doll-companion-hook.ts`, `src/gateway/providers/telegram.ts` (`sendSticker`).
- **검증 기준 ([tests/harness/doll-work-interaction.test.ts](../../../apps/gateway/tests/doll-work-interaction.test.ts))**:
  1. `512×512` 투명 RGBA PNG & `libwebp`(`yuva420p`) 7종 감정 스티커(`idle`, `working`, `observing`, `awaiting`, `sweating`, `success`, `resting`) 및 `manifest.json` 무결성 검증.
  2. `resolveDollExpression()` 0-토큰 상태 매핑 및 `expressive`(기본값, 일상 0-도구 스킵 · 턴간 `90s`/턴내 `25s` 쿨다운)/`milestone`/`quiet` 중요 인터럽트 우회 정책 검증.
  3. `/doll density` 명령어, `agent:activity` SSE 브로드캐스트 및 `TelegramBotProvider.sendSticker()` 멀티파트 전송 검증.

---

## 9. 메인 컨셉 — 아리아 (Aria · 청룡 소녀)

### 9.1 세계관 & 톤 가드레일
- **정체성**: 동방 청룡(靑龍)의 기운을 품은 현대적 수호자 소녀 **아리아 (Aria, `id: "aria"`)** — 시스템의 흐름을 맑게 읽고 먼저 살피는 차분하고 총명한 동반자.
- **말투 원칙**: 과장된 고어체·연극적 역할극(`*...*`)은 금지하며, **단정하고 차분한 한국어 존댓말**을 기본으로 엔지니어링(`low`)에서는 명료·간결하게, 일상 대화(`medium`)·자율 저널(`full`)에서는 은은한 온기와 동방 수호자 결을 유지한다.

### 9.2 기본 프리셋 (`createDefaultDollGenome` & `DEFAULT_ARIA_SEED_BELIEFS`)
- **Anchor**: `archetype`: `"Azure Dragon guardian spirit & calm autonomous co-explorer"`, `userRelation`: `"sworn companion & guardian partner"`.
- **Traits**: `warmth=0.74`, `directness=0.78`, `curiosity=0.86`, `playfulness=0.38`, `initiative=0.68`.
- **Drives**: `curiosity=0.85` (180m), `care=0.80` (240m), `craft=0.68` (240m), `order=0.62` (360m).
- **Channel Interaction**: `interactionDensity="expressive"`, `sendStickers=true`.
- **Seed Beliefs (4개)**: `value` (올바른 방향 우선), `interest` (시스템 연결·시간 리듬 탐구), `habit` (마무리 전 경계 조건 확인), `opinion` (시야를 맑게 닦아 주는 동반자).

### 9.3 비주얼 에셋 규격
- **적용 완료 (`1024×1024` 원화 + `512×512` 투명 SD 스티커 팩, 웹 콕핏 & 텔레그램 연동 완료)**:
  - **로고 엠블럼 (`aria-logo.png` / `aria-logo.svg`)**: 청룡 문양 & 여의주 엠블럼 — 파비콘(`index.html`) 및 브랜드 아이콘 적용. 원본 `assets/dolls/aria-logo.png`.
  - **2D 마스코트 원화 (`aria-2d.png`)**: 은발→민트·시안 그라데이션 헤어, 반투명 청옥 용뿔, 인디고 틴트 선화 + 글로시 셀/엔젤링 채색, 금장 네이비 테크-아카데미 재킷 + 여의주 브로치 — `#view-dolls` 메인 배너 초상화(`src/server/web/aria-2d.png`) 적용.
  - **SD 치비 (`aria-sd.png`)**: 2등신 한국 서브컬처 아카콘 감성(모찌 볼살 + `ω` 미소 + 별빛 보석 눈 + 스티커 외곽 할로 + 청룡 꼬리) — `#view-dolls` 온보딩 카드 아바타(`src/server/web/aria-sd.png`) 적용.
  - **7종 투명 SD 감정 스티커 팩 (`assets/dolls/stickers/`, `src/server/web/stickers/`)**: `manifest.json` 기반 `idle` · `working` · `observing` · `awaiting` · `sweating` · `success` · `resting` 512px 투명 RGBA PNG(Web Cockpit `#companion-strip` & `#view-dolls` 갤러리) 및 투명 WebP(Telegram `sendSticker`).

---

*Architecture Version: Dolls Spec v2 (unreleased; supersedes v1.2)*

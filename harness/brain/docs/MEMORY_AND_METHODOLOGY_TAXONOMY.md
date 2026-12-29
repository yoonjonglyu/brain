# Brain Memory, State, Cache & Methodology Taxonomy

> **문서 버전**: 1.5.0 (Code-Verified Ground Truth — `harness/brain` `377` pure TS source files [`0` JS shims] · `13` SQLite DBs · `31` tables; Tier 2 Diet & Cognitive Methodology Kernel Implemented)
> **적용 범위**: `harness/brain` 전체 저장소 · 캐시 · 세션 · 기억 · 증빙 · 자아 · 절차 · 방법론 경계
> **연계 문서**: [`CORE_RULES.md`](./CORE_RULES.md) · [`CORE_ARCHITECTURE.md`](./CORE_ARCHITECTURE.md) · [`COGNITIVE_METHODOLOGY.md`](./COGNITIVE_METHODOLOGY.md) · [`ELASTIC_CONTEXT.md`](./ELASTIC_CONTEXT.md) · [`STATE.md`](./STATE.md) · [`GUARDS.md`](./GUARDS.md)
> **목적**: 흔히 "기억" 또는 "방법론"으로 뭉뚱그려 부르는 **세션 · 캐시 · 히스토리 · 도메인 · 돌(Doll) · 일대기 · 메모리 · 스킬 · 플러그인 · MCP · 증빙 · 거버넌스**를 실제 코드·DB·프롬프트 경계 기준으로 정밀 분해하고, 다이어트 판정(Keep / Merge / Externalize / Retire)과 `src/core/methodology/` 설계의 단일 기준선(SSOT)을 제공한다.

---

## 1. 목적과 6대 직교 평면 (Orthogonal Planes)

"중복된다 / 과하다"는 판단은 **평면(Plane) 경계와 생명주기·신뢰 등급**을 나누지 않았을 때 발생한다. 현재 `harness/brain`의 모든 상태·기억·절차 구성요소는 아래 **6개의 직교 평면**으로 분리된다.

| 평면 | 핵심 질문 (Single Question) | 주 생명주기 | 신뢰 등급 / 변경 권한 |
| :--- | :--- | :--- | :--- |
| **Plane 1 · Ephemeral Turn & Cache** | "지금 이 턴의 속도와 작업 상태를 어떻게 유지하나?" | 1턴 ~ 수 분(TTL) | 휘발성 (언제든 폐기·재계산 가능) |
| **Plane 2 · Session, History & Recovery** | "대화와 파일 작업을 어디까지 되돌리고 이어가나?" | 세션 단위 (수 시간 ~ 수 일) | 모델 서술 + 로컬 스냅샷 (압축·복구 대상) |
| **Plane 3 · Verified Evidence & Governance** | "실제로 무엇이 실행·차단·승인되었고 얼마를 썼나?" | 영구 감사 원장 (Append-only) | **결정론적 진실 원천** (모델이 수정 불가) |
| **Plane 4 · Declarative Memory & Knowledge** | "세션을 넘어 기억해야 할 사실·선호·교훈은 무엇인가?" | 장기 (수 주 ~ 영구) | 사실/교훈 저장소 (추론 입력으로 재주입) |
| **Plane 5 · Identity & Embodiment** | "이 에이전트(Aria)는 누구이며 어떤 기분·목표를 갖나?" | 개체 영속 (장착 시에만 활성) | **Zero Core Coupling** (미장착 시 비용 0) |
| **Plane 6 · Procedural & Methodology** | "어떤 도구와 절차로 어떤 순서·기준에 따라 풀 것인가?" | 코드/매니페스트 (버전 관리) | 실행 능력 + 판단 기준 (예정: `methodology/`) |

### Diagram 1 — 6대 직교 평면 전체 지형도

```mermaid
flowchart TD
    subgraph P1["Plane 1: Ephemeral Turn and Cache (TTL / Volatile)"]
        direction LR
        C_API["apiResponseCache (TtlLruCache)"]
        C_CTX["ContextManager (context.layer)"]
        C_PFX["LLM Prefix Cache (byte-stable system)"]
        C_SUB["Subsystem TTL Caches (disk/RAM)"]
    end

    subgraph P2["Plane 2: Session, History and Recovery"]
        direction LR
        S_DB["sessions.db (sessions)"]
        S_HIST["session.history (L1-L4 compaction)"]
        S_ART["ArtifactManager (plans/*.md, scratch/)"]
        S_CHK["CheckpointManager (shadow snapshots)"]
        S_TL["UnifiedTimeline (timeline_events)"]
    end

    subgraph P3["Plane 3: Verified Evidence and Governance"]
        direction LR
        E_FL["FactLedger (in-session verified state)"]
        E_TE["tool_executions.db (tool_executions)"]
        E_AU["audit.db (audit_events)"]
        E_ID["agent_identities.db (agent_identities)"]
        E_BG["budget.db (usage_ledger, budget_limits)"]
        E_GR["approval_grants.json & integrity.lock.json"]
    end

    subgraph P4["Plane 4: Declarative Memory and Knowledge"]
        direction LR
        M_LTM["memories.md (LongTermMemory)"]
        M_PR["profiles.db (profiles, memory_atoms, vectors)"]
        M_DL["domain_library.db (domains)"]
        M_IN["inbox-ingestor.ts (file/URL/inbox)"]
        M_CH["chronicle.db (chronicle_episodes, meta)"]
    end

    subgraph P5["Plane 5: Identity and Embodiment (Optional)"]
        direction LR
        D_DB["dolls.db (11 tables: genome, beliefs, journal...)"]
        D_PR["config/profiles/*.json (Work / Character)"]
        D_YY["apps/yongyeon (read-only mirror)"]
    end

    subgraph P6["Plane 6: Procedural Capabilities and Methodology"]
        direction LR
        T_AT["agent-tools/ (13 built-in atomic tools)"]
        T_SK["skills/ (16 SKILL.md, 12 Judgment-First)"]
        T_PL["plugins/ (PluginLoader, SDK, bundled)"]
        T_MC["MCP (mcp.json, McpClientManager)"]
        T_SD["semantic_dictionary.db (routing lookup)"]
        T_AG["AGENTS.md / BRAIN.md (untrusted repo context)"]
        T_MT["src/core/methodology/ (L0-L5 + CompletionGate)"]
    end

    P1 --> P2
    P2 --> P4
    P3 --> P2
    P4 --> P6
    P5 --> P6
    P6 --> P3
```

---

## 2. 전수 해부표 (코드 · DB · 생명주기 · 프롬프트 슬롯 1:1 명세)

> 전체 실측 기준: `harness/brain/src/` **377개 순수 TS 파일**(JS shim `0`개) · **13개 SQLite DB** (`doctor.ts`의 `:memory:` `_test` 제외) · **31개 테이블** (HTTP/REST API + `tenants.db`·`agent_jobs.db`·`traces.db` 4테이블은 통합 조합형 `apps/api/`로, 24/7 메신저·IPC 게이트웨이는 `apps/gateway/`로, 웹 콕핏 정적 UI 38에셋은 `apps/cockpit/`으로 분리 완료 — `harness/brain` 내 HTTP·메신저 서버 코드 0개).

### 2.1 세션 & 작업 상태 / 복구 (Plane 2)

| 구성요소 | 실제 경로 | 저장소 / 테이블 | 범위 · 수명 | 쓰기 주체 / 읽기 주체 | 프롬프트 주입 슬롯 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`SessionStore`** | `src/infra/state/index.ts`, `src/infra/state/session-schema.ts` | `sessions.db` (`sessions`) | 세션별 영속 (채널/스레드 격리) | 쓰기: `BrainRunner`, `BrainEngine` / 읽기: CLI·Web·Gateway | 직렬화 전 세션 컨테이너 |
| **`ContextManager`** | `src/core/context/context.ts` | `session.context.layer` (`chat_summary`, `working_memory`, `active_plan`) | 세션 내부 (원자 병합) | 쓰기: 모델 `<context_layer>` 응답, `ResponseDispatcher` / 읽기: `PromptBook`, `Compactor` | `<user_request><session_state><context_layer>` |
| **`session.history[]`** | `src/core/context/budget/compactor.ts`, `src/core/context/budget/compactor-helpers.ts` | `sessions.db` JSON 배열 | 턴별 누적 → L1~L4 점진 압축 | 쓰기: `BrainRunner`, `ResponseDispatcher` / 읽기: `PromptBook` | `<user_request><history>` |
| **`ArtifactManager`** | `src/core/memory/artifact-manager.ts` | 파일 (`plans/plan_<sid>.md`, `scratch/`) | 작업 단위 임시 파일 (24h TTL 회수) | 쓰기: `plan-coordinator.ts`, 도구 / 읽기: `agent-loop.ts`, `doctor.ts` | 직접 미주입 (도구로 열람) |
| **`CheckpointManager`** | `src/core/checkpoints/checkpoint-manager.ts` | 그림자 스냅샷 (`PATHS.checkpoints`) | 체크포인트별 파일 Diff/롤백 | 쓰기: 실행 전 스냅샷 / 읽기: `/rewind`, `/v1/checkpoints` | 미주입 |
| **`UnifiedTimeline`** | `src/core/memory/unified-timeline.ts` | `profiles.db` (`timeline_events`) | 크로스 채널 최근 이벤트 (기본 48h) | 쓰기: `BrainRunner` (턴 종료) / 읽기: `PreTurnMemoryRouter`, `/memory timeline` | `<user_request><memory_context><profile_context>` |
| **`TurnRuntime` & `TurnScope`** | `src/core/session/session-runtime.ts`, `src/core/session/turn-scope.ts` | 메모리 (`AsyncLocalStorage`) | 단일 턴 실행 범위 | 쓰기/읽기: `BrainRunner`, `ResponseDispatcher`, `AbortSignal` | 미주입 (`lastTurnMeter`는 `/status`·`/receipt`용) |

### 2.2 캐시 4종 정밀 구분 (Plane 1)

| 캐시 종류 | 실제 경로 | 매체 · 키 | 만료(TTL) / 무효화 | 현재 역할 및 상태 |
| :--- | :--- | :--- | :--- | :--- |
| **1. `CacheManager` (구 작업 메모리)** | *(제거 완료 — `TtlLruCache`만 `src/infra/cache/index.ts`에 잔존)* | *(폐기됨)* | 세션 정규화 시 구 필드 안전 폐기 | **Retired** — `context.layer`와 `FactLedger`로 완전 통합 완료 |
| **2. `TtlLruCache` / `apiResponseCache`** | `src/infra/cache/lru-cache.ts` | 인메모리 LRU (`buildApiCacheKey`) | 설정된 TTL + 최대 항목 LRU 제거 | OpenAI 호환 API/반복 요청 응답 캐시 (정식 런타임 캐시) |
| **3. LLM Prefix Cache 정렬** | `src/prompts/index.ts` | 공급자 서버 측 (`cachedTokens`) | `<system>` 바이트 불변 유지 (Invariant #1) | 정적 `<system>`과 동적 `<user_request>` 분리로 캐시 적중률 극대화 (`agent-loop.ts` `lastTurnMeter` 계측) |
| **4. 서브시스템 TTL 캐시** | `src/core/skills/skill-loader.ts`, `src/infra/telemetry/host-resources.ts`, `src/models/metadata-enricher.ts` | 메모리/디스크 캐시 | 스킬 `1.5s`, 호스트 자원 `3s/10s`, 원격 카탈로그 `6h` | 반복 디스크·네트워크 I/O 억제 |

### 2.3 선언형 기억 & 도메인 지식 (Plane 4)

| 구성요소 | 실제 경로 | 저장소 / 테이블 | 범위 · 수명 | 쓰기 / 읽기 | 프롬프트 주입 / Pull 규율 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`LongTermMemory`** | `src/core/memory/long-term-memory.ts` | `~/.brain/memories.md` | 전역 영구 (사용자 규칙·선호) | `/remember`, `/forget`, `/v1/memory/ltm` | 코딩 프로필: `<pull_catalog><memory sections="..."/>` (Pull-First, Invariant #3). 필요 시 `<long_term_memory>` |
| **`ProfileMemory`** | `src/core/memory/profile-memory.ts`, `src/core/memory/profile-memory-schema.ts`, `src/core/memory/vector-index.ts` | `profiles.db` (`profiles`, `memory_atoms`, `memory_atom_vectors`, `timeline_events`) | 프로필/캐릭터별 영속 (`readScopes` 교차 조회) | `/memory atoms`, `inbox-ingestor.ts`, `PreTurnMemoryRouter` (RRF 벡터+키워드 검색) | 페르소나 프로필: 자동 회상(`enableAutoRecall`). 코딩 프로필: Pull-First |
| **`DomainLibrary`** | `src/core/memory/domain-library.ts` | `domain_library.db` (`domains`) | 도메인별 영구 교훈 (`software-engineering`, `cron`, `security` 등) | 자동 회고(`BrainRunner`), `/memory reflect`, `/v1/memory/domains/reflect` / 읽기: `/memory domains`, `/memory guidance`, `PromptBook` | `<pull_catalog><memory domains="..."/>` 및 해당 도메인 `<domain_lessons>` |
| **`InboxIngestor`** | `src/modules/knowledge/inbox-ingestor.ts` | 입력(`file`/`URL`/`~/.brain/inbox/`) → `profiles.db` & `domain_library.db` | 적재 시점 변환기 (별도 DB 없음) | `/ingest`, `/v1/memory/ingest`, `/v1/memory/inbox/scan` | 직접 미주입 (적재 후 `ProfileMemory`/`DomainLibrary`로 회상) |
| **`AgentChronicle`** | `src/modules/chronicle/agent-chronicle.ts` | `chronicle.db` (`chronicle_episodes`, `chronicle_meta`) | 전역 에이전트 일대기 | `/chronicle add\|reflect` / 읽기: `/chronicle`, `PromptBook` `chronicleAttr` | `<pull_catalog><memory ... />` 메타 속성 (중복 축) |

### 2.4 실행 증빙 · 보안 감사 · 신원 · 비용 (Plane 3)

| 구성요소 | 실제 경로 | 저장소 / 테이블 | 고유 책임 (SSOT) | 쓰기 / 읽기 | 프롬프트 주입 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`FactLedger`** | `src/core/context/fact-ledger.ts` | `session.context.factLedger` (세션 내 영속) | 턴 내 실제 실행·변경된 파일·명령의 결정론적 요약 (`requestId` 연결) | `ResponseDispatcher` / `PromptBook` | `<user_request><session_state><verified_state>` |
| **`ToolExecutionJournal` + `ExecutionReceipt`** | `src/infra/tool-execution-journal.ts`, `src/infra/execution-receipt.ts` | `tool_executions.db` (`tool_executions`) | **실행 증빙 SSOT**: `tool_call_id`, SHA-256 재시도 체인(`parent_call_id`), `exit_code`, `touched_files`, `policy_decision`, `actor_id`, HITL `interrupt_id` | `BrainEngine`, `ResponseDispatcher` / `/receipt`, `GET /v1/dashboard/receipts` | 미주입 (검증·영수증 전용) |
| **`AuditLogger`** | `src/infra/audit-logger.ts` | `audit.db` (`audit_events`) | **보안/권한 감사 SSOT**: RBAC, HITL, Hardline, Identity 차단 기록 | `ResponseDispatcher`, `BrainEngine`, Gateway / `/logs audit` | 미주입 |
| **`AgentIdentityStore`** | `src/infra/agent-identity.ts` | `agent_identities.db` (`agent_identities`) | **위임 신원 SSOT**: SHA-256 해시 `bid_` 토큰, TTL, `max_risk_tier`, 스킬/경로/도메인 스코프, 개별 폐기 | `/identity issue\|revoke` / `ResponseDispatcher` (`identity_denied`) | 미주입 |
| **`CostLedger`** | `src/core/budget/cost-ledger.ts` | `budget.db` (`usage_ledger`, `budget_limits`) | **비용 원장 SSOT**: 일/월 USD 상한, 모델별 토큰 집계 | `agent-loop.ts` / `/budget`, `/v1/budget` | 미주입 |
| **정책 · 무결성 파일** | `src/guards/approval-grants.ts`, `src/guards/integrity-lock.ts` | `approval_grants.json`, `harness-integrity.lock.json` | 워크스페이스 스코프(`ws=`) 승인 그랜트, 핵심 설정·스킬·플러그인 SHA-256 다이제스트 | `/approve`, `/doctor --lock-integrity` / `ResponseDispatcher`, `PluginLoader` | `<runtime_environment approval_mode="..."/>` |

### 2.5 돌(Doll · Aria) & 프로파일 (Plane 5)

| 구성요소 | 실제 경로 | 저장소 / 테이블 | 범위 · 수명 | 결합 규칙 | 프롬프트 주입 슬롯 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`DollStore` (Aria)** | `src/modules/dolls/doll-store.ts`, `src/modules/dolls/identity-compiler.ts` | `dolls.db` **11개 테이블**: `dolls`, `doll_beliefs`, `doll_state`, `doll_journal`, `doll_intentions`, `doll_heartbeat_leases`, `doll_belief_evidence`, `doll_signals`, `doll_state_clock`, `doll_snapshots`, `doll_sanctuary_events` | 장착형 단일 자율 자아 (신념·상태·일기·지속 목표·진화 스냅샷·성역 이벤트) | `registerIdentityProvider` 역전 주입 (**Zero Core Coupling** — 미장착 시 토큰 0, DB 쓰기 0) | `<user_request><doll_identity>` (목표 `<= 280` 토큰) |
| **직무 / 캐릭터 프로파일** | `src/core/skills/orchestrator.ts`, `config/profiles/` | JSON 시드 + `~/.brain/profiles/` | 역할별 허용 도구·가드레일·지시문·`memoryPolicy` | 세션 바인딩 (`developer`, `architect`, `chat`, `character-*`) | `<system><role>` (불변 영역) |
| **용연(Yongyeon) 미러** | `apps/yongyeon/` (모노레포 별도 앱) | 자체 `yongyeon.db` + `dolls.db` 읽기 전용 미러 | 3D 성역·2D 오피스·협업 허브 메타버스 | 코어 하네스 DB 쓰기 금지 | 미주입 |

### 2.6 절차 · 능력 · 방법론 (Plane 6)

| 구성요소 | 실제 경로 | 저장소 / 형태 | 한 줄 정의 (정확한 역할 구분) | 프롬프트 주입 슬롯 |
| :--- | :--- | :--- | :--- | :--- |
| **`agent-tools/` (13종)** | `src/agent-tools/index.ts`, `src/agent-tools/builtins.ts` | TypeScript 코드 + `skill.json` | **손발(실행 함수)**: `file`, `editor`, `shell`, `git`, `web`, `system`, `memory`, `task`, `cron`, `skill`, `clarify`, `self`, `voice` | 활성 도구: `<skill_library>` / 비활성: `<pull_catalog><tools>` |
| **`skills/` (16종)** | `src/core/skills/skill-loader.ts`, `skills/*/SKILL.md` | Markdown + `references/` | **판단 매뉴얼(절차)**: 언제 무엇을 먼저 확인하고 어떤 지름길을 거절할지 (핵심 12종 Judgment-First 표준화) | 비활성: `<pull_catalog><skills>` / 활성: `<active_skill>` |
| **`plugins/`** | `src/plugins/loader.ts`, `src/plugins/catalog.ts`, `plugins/` | 로컬 패키지 (`plugin.json` + `index.{ts,js,mjs}`) | **확장 묶음(배포 단위)**: 도구 + 슬래시 명령 + 미들웨어 + 훅을 하나로 패키징 (`security.integrity.enforcePlugins` 옵트인 검증) | 등록된 도구만 `kernelToolRegistry` 경유 노출 |
| **MCP** | `src/plugins/mcp/mcp-client.ts`, `src/plugins/mcp/mcp-transport.ts` | `mcp.json` (외부 `stdio`/`HTTP` 서버) | **외부 원격 프로토콜**: 별도 프로세스/서비스의 도구·리소스를 표준 프로토콜로 연결 | 등록된 도구만 `kernelToolRegistry` 경유 노출 |
| **`IntentDictionary`** | `src/core/intent/intent-dictionary.ts`, `src/core/intent/semantic-matcher.ts` | `semantic_dictionary.db` (`semantic_dictionary`) | **라우팅 색인**: 자연어 키워드 → 스킬/도메인/의도 고속 매핑 | 미주입 (`ContextRouter` 내부 판정) |
| **`AGENTS.md` / `BRAIN.md`** | `src/core/context/portable-context.ts`, `src/protocol/renderers.ts` | 저장소 루트 Markdown | **이식 가능한 저장소 컨텍스트**: 타 에이전트와 공유하는 규칙 (신뢰되지 않은 데이터로 취급) | `<user_request><repo_context>` (Tier > 0, `iteration == 0`, `<system>` 금지) |
| **인지 방법론 커널** | `src/core/methodology/` + `src/core/engine/methodology-loop-bridge.ts` + `config/methodology-rules.json` | 순수 DTO 상태 머신 + JSON 규칙 + `IntentDictionary` 동적 KV | **사고 순서 & 완료 검증**: L0~L5 우선순위, 6대 아키타입 플레이북, `tool_executions.db` 기반 `CompletionGate`, 통각/고유수용감각 폐루프 Pivot | `<user_request><directives><methodology>` |

### 2.7 주변부 운영 저장소 (코어 기억·방법론 외곽)

| 구성요소 | 실제 경로 | 저장소 / 테이블 | 역할 및 코어 관련성 |
| :--- | :--- | :--- | :--- |
| **24/7 자율 비서 / 크론** | `src/modules/tasks/task-store.ts` | `tasks.db` (`tasks`, `briefings`, `sensor_cooldowns`) | 백그라운드 태스크 큐, 크론 스케줄, 브리핑, 센서 쿨다운 |
| **RSI 제안 / 진단** | `src/modules/rsi/proposal-store.ts` | `proposals.db` (`rsi_proposals`, `rsi_diagnoses`) | 자가 개선 패치 제안 및 실패 클러스터 진단 |
| **인바운드 웹훅** | `src/modules/webhooks/webhook-store.ts` | `webhooks.db` (`webhooks`) | HMAC 검증 외부 HTTP 트리거 |
| **통합 조합형 API + SaaS *(분리·통합 완료)*** | `apps/api/` (모노레포 별도 앱) | `tenants.db` (`tenants`, `api_keys`), `agent_jobs.db` (`agent_jobs`), `traces.db` (`traces`) — `saas` 활성 시에만 지연 오픈 | 로컬 REST API · OpenAI 호환 · 웹 콕핏 백엔드 · 선택형 멀티테넌트 SaaS를 단일 조합형 앱(`ryuis-brain/runtime` 인프로세스 연동, `--mount`, `--extra-endpoint`)으로 통합 |
| **실시간 라이브 스트리밍 *(분리 완료)*** | `apps/live-control/` (모노레포 별도 앱) | 인메모리 세션 (별도 DB 없음) | Gemini Live WebSocket 브릿지·화면 diff·오버레이·Live Studio UI — 독립 앱으로 분리 완료 |

---

## 3. 1턴 읽기/쓰기 및 프롬프트 경계 흐름도

### Diagram 2 — Single-Turn Read/Write Dataflow & Wire Boundary

```mermaid
flowchart LR
    IN["Ingress (CLI / Web / TG / Slack / DC / Cron)"] --> PR["PreTurnMemoryRouter (persona auto-recall)"]
    IN --> CR["ContextRouter + IntentDictionary (Tier 0/1/2)"]

    M_PR["profiles.db (memory_atoms, timeline_events)"] -.-> PR
    T_SD["semantic_dictionary.db"] -.-> CR
    M_DL["domain_library.db"] -.-> PB
    M_LTM["memories.md"] -.-> PB
    D_DB["dolls.db (optional)"] -.-> PB
    T_AG["AGENTS.md / BRAIN.md"] -.-> PB
    S_HIST["sessions.db (history, context.layer, FactLedger)"] -.-> PB

    PR --> PB["PromptBook.compose() (Wire Boundary)"]
    CR --> PB

    subgraph PROMPT["LLM Prompt (Invariant #1 / #3 / #6)"]
        SYS["system: protocol + guardrails + role (byte-stable)"]
        USR["user_request: skill_library -> active_skill -> pull_catalog -> directives -> doll_identity -> repo_context -> memory_context -> session_state -> history -> runtime_environment -> user_input"]
    end

    PB --> SYS
    PB --> USR
    SYS --> ENG["BrainEngine + ResponseDispatcher"]
    USR --> ENG

    ENG --> GUARD["Guards (Hardline, Shell, Path, Egress, Identity, HITL)"]
    GUARD --> TOOLS["agent-tools / plugins / MCP"]
    TOOLS --> ENG

    ENG --> OUT_TE["tool_executions.db (receipt evidence)"]
    ENG --> OUT_AU["audit.db (security decisions)"]
    ENG --> OUT_BG["budget.db (token/USD ledger)"]
    ENG --> OUT_SE["sessions.db (history + FactLedger + context.layer)"]
    ENG --> OUT_DL["domain_library.db (post-turn reflection)"]
    ENG --> OUT_TL["profiles.db (timeline_events)"]
```

### 프롬프트 슬롯 규율 요약 (`src/prompts/index.ts`)

| 영역 | XML 태그 | 주입 조건 | 불변식 |
| :--- | :--- | :--- | :--- |
| `<system>` | `<protocol>`, `<guardrails>`, `<role>` | 항상 고정 (동적 데이터 금지) | **Invariant #1** (절대 압축 금지, 바이트 안정 프리픽스 캐시) |
| `<user_request>` | `<skill_library>`, `<active_skill>`, `<pull_catalog>` | 활성 도구만 스키마 확장, 나머지는 인덱스만 노출 | **Invariant #3** (Pull-First) |
| `<user_request>` | `<directives>` (`<response_language>`, `<execution_policy>`, `<domain_lessons>`) | 턴별 지시문·도메인 교훈 | `src/core/`는 DTO만 반환, `protocol/renderers.ts` 직렬화 (**Invariant #6**) |
| `<user_request>` | `<doll_identity>` | Doll 장착 시에만 (`<= 280` 토큰 목표) | Zero Core Coupling |
| `<user_request>` | `<repo_context>` (`AGENTS.md` / `BRAIN.md`) | `!isChar && !isUnattendedDoll && tier > 0 && iteration === 0` | 신뢰되지 않은 데이터로만 취급 |
| `<user_request>` | `<memory_context>` (`<long_term_memory>`, `<current_scene>`, `<profile_context>`) | 정책(`memoryPolicy`) 및 Pull 요청 시 | 페르소나 자동 회상 / 코딩 Pull-First |
| `<user_request>` | `<session_state>` (`<verified_state>`, `<context_layer>`) | 실행 중 세션 상태 요약 | `FactLedger`는 결정론적 (`<knowledge_cache>` 폐기 완료) |
| `<user_request>` | `<history>`, `<runtime_environment>`, `<user_input>` | 동적 꼬리 영역 (`user_input` CDATA 보호) | L1~L4 압축 시 사용자 입력 보존 (**Invariant #2**) |

---

## 4. 중복 · 충돌 · 경계 겹침 분석 (5대 Overlap Clusters)

### Diagram 3 — 5대 중복·충돌 클러스터 지도

```mermaid
flowchart TD
    subgraph K1["Cluster 1: In-Session Working State (4-way overlap)"]
        K1A["CacheManager (@deprecated knowledge_cache)"]
        K1B["ContextManager (context.layer)"]
        K1C["FactLedger (verified_state)"]
        K1D["ArtifactManager (plans/*.md)"]
        K1A -.->|"superseded by"| K1B
        K1A -.->|"superseded by"| K1C
    end

    subgraph K2["Cluster 2: Logs and Diaries (4-way overlap)"]
        K2A["chronicle.db (/chronicle)"]
        K2B["tool_executions.db (/receipt)"]
        K2C["dolls.db -> doll_journal (/doll journal)"]
        K2D["profiles.db (episodes / timeline_events)"]
        K2A -.->|"overlaps"| K2B
        K2A -.->|"overlaps"| K2C
        K2A -.->|"overlaps"| K2D
    end

    subgraph K3["Cluster 3: Scattered Memory CLI (5 entrypoints)"]
        K3A["/memory"]
        K3B["/remember & /forget"]
        K3C["/ingest (inbox-ingestor.ts)"]
        K3D["/chronicle"]
        K3C -.->|"candidate to merge into"| K3A
        K3D -.->|"candidate to merge/retire"| K3A
    end

    subgraph K4["Cluster 4: Procedural Layer Confusion"]
        K4A["agent-tools/ (HOW to execute)"]
        K4B["skills/ SKILL.md (HOW to judge & decide)"]
        K4C["plugins/ (PACKAGING local extensions)"]
        K4D["MCP (PROTOCOL to external servers)"]
        K4E["AGENTS.md (REPO context, untrusted)"]
    end

    subgraph K5["Cluster 5: Heavy Peripherals vs Local Core"]
        K5A["apps/api/ (unified REST + lazy SaaS)"]
        K5B["apps/live-control/ (extracted standalone app)"]
        K5C["webhooks/ (310 lines, inbound HTTP)"]
        K5D["council/ (330 lines, overlaps Yongyeon Hub)"]
        K5E["plugins/ (10 bundled, mixed utility)"]
    end
```

### 클러스터별 핵심 진단

1. **Cluster 1 — 턴/세션 작업 상태 4중 중첩**:
   - `CacheManager`는 이미 `@deprecated`로 표시돼 있지만 여전히 `src/infra/cache/index.ts`와 `PromptBook` `<knowledge_cache>` 경로가 남아 있다. `context.layer`(서술 요약·계획) + `FactLedger`(결정론적 실행 사실) + `ArtifactManager`(파일 계획)로 3각 역할만 남기면 깔끔하다.
2. **Cluster 2 — 기록/일지 4중 중첩**:
   - 실행 증빙은 **`tool_executions.db` (`/receipt`)**, 보안 감사는 **`audit.db` (`/logs audit`)**, 자아 일기는 **`dolls.db -> doll_journal`**, 대화 타임라인은 **`profiles.db -> timeline_events`**로 이미 주인이 정해졌다. **`chronicle.db` (`/chronicle`)**만 역할이 애매하게 남아 있다.
3. **Cluster 3 — 기억 CLI 진입점 분산**:
   - `/remember`·`/forget`은 일상 단축 명령으로서 가치가 분명하지만, `/ingest`는 사실상 `profiles.db`·`domain_library.db` 적재 도구이므로 `/memory ingest`로 통합하는 편이 인지 방법론 L2 진입점 일관성에 맞는다.
4. **Cluster 4 — 절차 계층 개념 혼선 (중복 아님, 정의 명확화 대상)**:
   - `agent-tools/`는 **원자 실행 함수**, `SKILL.md`는 **판단·절차 문서**, `plugins/`는 **배포 패키징 단위**, `MCP`는 **외부 프로세스 연결 규약**, `AGENTS.md`는 **저장소 컨텍스트**다. 서로 대체 관계가 아니므로 문서와 `COGNITIVE_METHODOLOGY.md`에서 역할만 1줄로 못 박으면 된다.
5. **Cluster 5 — 로컬 퍼스널 하네스 대비 중량 주변부**:
   - HTTP REST API와 `agent-backend/`는 `apps/api/`(프리셋·지연 SaaS·`--mount`·`--extra-endpoint`)로, `live-control/`은 `apps/live-control/`로, 웹 콕핏 UI는 `apps/cockpit/`으로 분리 완료되었다. 남은 `webhooks/`(**310줄**), `council/`(**330줄**), 번들 플러그인 10종은 모두 **코어 인지 방법론(L0~L5 + CompletionGate)의 필수 전제가 아니다**. 제품 범위 결정에 따라 유지/분리/제거해야 한다.

---

## 5. 목표 통합 구조 & 의사결정 매트릭스

### Diagram 4 — 방법론 커널(`src/core/methodology/`) 직결 목표 구조

```mermaid
flowchart TD
    ING["1. Ingress (CLI / Web / Messenger / Cron)"] --> METH["2. Methodology Kernel (Planned: src/core/methodology/)"]

    subgraph METH_BOX["Cognitive Methodology (Zone A)"]
        CLS["classifier.ts (6 Task Archetypes)"]
        PLB["playbooks.ts (L0-L5 Precedence Ladder)"]
        GATE["gate.ts (CompletionGate & Closed-Loop Pivot)"]
    end

    METH --> CLS
    CLS --> PLB
    PLB -->|"L1 Local First"| P6_T["agent-tools/ (file, editor, git, shell)"]
    PLB -->|"L2 Memory Second"| P4_M["Canonical Memory (/memory: memories.md, profiles.db, domain_library.db)"]
    PLB -->|"L3 Skills & Ext"| P6_S["12 Judgment-First SKILL.md + plugins + MCP"]
    PLB -->|"L4 Web / L5 Clarify"| P6_W["web + egress-guard / clarify"]

    P6_T --> EXEC["3. Zero-Trust Boundary (BBB, Identity, HITL, Sandbox)"]
    P6_S --> EXEC
    P6_W --> EXEC

    EXEC --> EV["4. Evidence SSOT (No Duplicate Ledger!)"]
    EV -->|"Reuse existing"| TE["tool_executions.db + FactLedger"]
    TE --> GATE

    BIO1["SessionFatigueMonitor (Nociception)"] -->|"elevated / fatigued / critical"| GATE
    BIO2["ProprioceptionMonitor (Host Telemetry)"] -->|"high pressure"| GATE

    GATE -->|"Verified / Honest Unverified"| PERSIST["5. Single-Truth Persistence"]
    GATE -->|"Reject / Pivot"| PLB

    PERSIST --> S_OUT1["Receipts: tool_executions.db"]
    PERSIST --> S_OUT2["Security: audit.db"]
    PERSIST --> S_OUT3["Cost: budget.db"]
    PERSIST --> S_OUT4["Memory: memories.md / profiles.db / domain_library.db"]
    PERSIST --> S_OUT5["Identity (opt): dolls.db"]
```

### 의사결정 매트릭스 (확정용 O/X 표)

| 대상 | 현재 규모 / DB | 중복 · 충돌 축 | 권고 판정 | 결정이 필요한 핵심 질문 |
| :--- | :--- | :--- | :---: | :--- |
| **`tool_executions.db` + `FactLedger`** | SQLite 1개 + 세션 객체 | 없음 (`EvidenceLedger` 대체) | **Keep · 승격** | `CompletionGate`의 1차 검증 원천으로 그대로 재사용 |
| **`memories.md` · `profiles.db` · `domain_library.db`** | 파일 1 + SQLite 2 (5테이블) | 없음 (LTM / Atom / 도메인 교훈 3분할 명확) | **Keep** | `/memory` 단일 진입점 유지 |
| **`agent_identities.db` · `audit.db` · `budget.db`** | SQLite 3 (4테이블) | 없음 (신원 · 감사 · 비용 각 1 SSOT) | **Keep** | 유지 |
| **`dolls.db`** | SQLite 1 (11테이블) | Zero Core Coupling 충족 | **Keep (Optional)** | 미장착 시 비용 0 계약 유지 |
| **`TtlLruCache` / Prefix Cache** | `lru-cache.ts` (177줄) | 없음 | **Keep** | 정식 런타임 캐시 SSOT |
| **`CacheManager` (`<knowledge_cache>`)** | *(제거 완료)* | Cluster 1 (`context.layer`·`FactLedger` 중복) | **Retired** | 제거 완료 (`TtlLruCache`/`apiResponseCache`만 유지) |
| **빈 `core/utils` 디렉터리** | *(삭제 완료)* | 잔재 | **Retired** | 삭제 완료 |
| **`/ingest` (`src/commands/ingest.ts`)** | 얇은 alias (모듈 `inbox-ingestor.ts` 유지) | Cluster 3 (`/memory`와 진입점 분산) | **Merged** | `/memory ingest` 정규 진입점 통합 완료 (구 `/ingest` alias 유지) |
| **`chronicle.db` (`/chronicle`)** | 3파일 · 421줄 · SQLite 1 (2테이블) | Cluster 2 (`/receipt`·`audit`·`doll_journal`과 중복) | **Merged (B안)** | `/memory chronicle` 통합 및 상시 Turn-0 SQLite 프로브 제거 완료 (구 `/chronicle` alias 유지) |
| **`apps/api/`** | **통합 조합형 API 분리 완료 · 선택형 SaaS SQLite 3 (4테이블)** | Cluster 5 (코어 순수 런타임 vs HTTP/SaaS) | **Externalized** | `harness/brain`은 `ryuis-brain/runtime` 인프로세스 파사드만 제공하며 HTTP 서버 코드 0개. `saas` DB는 기본 `local` 프리셋에서 열리지 않음 |
| **`apps/live-control/`** | **독립 앱 분리 완료** | Cluster 5 (실험 프로토타입) | **Externalized** | Gemini Live WebSocket 브릿지 및 Live Studio UI를 별도 앱으로 분리 |
| **`council/` (`/council`)** | 2파일 · 330줄 | Cluster 5 (용연 협업 허브와 역할 중첩) | **Keep or Retire** | 용연 없이 CLI 단독 멀티 프로필 원탁을 쓸지 |
| **`webhooks/` + `webhook-routes.ts`** | 2파일 · 310줄 · SQLite 1 (1테이블) | Cluster 5 (외부 HTTP 트리거) | **Keep or Externalize** | 표준 Ingress에 정식 포함할지 |
| **`plugins/` 번들 10종 + `gnm`/`example`** | 12폴더 · ~3,900줄 | Cluster 5 (범용 유틸 과다) | **Slim** | 핵심(`yongyeon-bridge`, `code-graph`, `git-insights`, `sqlite-explorer`)만 남길지 |

---

## 6. 구현 완료 현황 및 향후 로드맵

1. **Tier 2 다이어트 완료**: `CacheManager` 제거, 빈 `core/utils` 디렉터리 삭제, `/memory ingest` · `/memory chronicle` 통합(B안, 구 명령 alias 유지), `council`/`webhooks`/`plugins` 유지 확정.
2. **인지 방법론 커널 v1 & 도구 최신화 완료**: `src/core/methodology/` + `src/core/engine/methodology-loop-bridge.ts` + `config/methodology-rules.json` + 동적 KV `IntentDictionary` 시드(`methodology_archetype`, `methodology_verification`) + `tool_executions.db` 재사용 `CompletionGate` + 통각/고유수용감각/도메인 교훈 폐루프 연결 완료. 신규 도구 기능으로 `self.inspectSelfAsync('methodology')`, `harness.methodology.enabled`, `memory.learnSignalAsync`/`listSignalsAsync`, `system.getHostResourcesAsync` 노출 완료.
3. **차세대 인지 방법론 (Phase 4+ 예정 — 미완결)**: 현재 방법론은 v1 기반이며, 향후 **(a) 특정 상황 → 1차 기능 호출 → 결과 분기별 후속 경로가 갈라지는 상황-분기형 워크 메모리 방법론**과 **(b) 이를 실시간 판정·게이팅·학습하는 전용 판단 모델(Decision Model) 계층 연동**을 반영 예정 ([`COGNITIVE_METHODOLOGY.md` 6절](./COGNITIVE_METHODOLOGY.md)).
4. **기타 향후 선택 과제**: 필요 시 `council`/`webhooks`/번들 `plugins/` 10종 중 미사용 항목 정리, 수면 기억 공고화(`src/modules/consolidation/`), 원격 위임(`guards/delegation-guard.ts`).

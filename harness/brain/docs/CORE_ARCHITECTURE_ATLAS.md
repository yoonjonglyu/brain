# Brain Core Architecture Atlas — 인체모형도 · 뇌 해부도 · 아키텍처 그래프 & 역할 일치 점검

> **문서 버전**: 1.1.0 (Companion to [`CORE_ARCHITECTURE.md`](./CORE_ARCHITECTURE.md))
> **적용 범위**: `harness/brain` 코어 · 경계면 · 외곽 어댑터 · 예정(Planned) 확장 슬롯
> **목적**: (1) 실제 코드베이스 모듈과 인체·뇌 부위 역할의 1:1 일치 여부를 정밀 점검하고, (2) 전신 인체모형도·뇌 해부도 SVG와 (3) 턴 신호 흐름·Two-Zone 경계·Kernel IoC DAG 그래프를 한곳에서 시각화합니다.

---

## 1. 인체 전신 계통 1:1 모형도 (Biomimetic Human Body Map)

![Brain Harness Biomimetic Human Body Map](./assets/biomimetic-body-map.svg)

- **실선(초록/파랑/빨강/인디고)**: 현재 코드베이스에 구현 완료된 생리 계통
- **황색(Amber)**: 로컬 기능은 동작하나 멀티모달/원격 확장 여지가 남은 부분 구현 계통 (`감각 기관`, `군체 신경망`, `후천 면역`, `소뇌`, `섬엽·mPFC`)
- **점선 보라(Dashed Purple)**: 기존 모듈에 임시 편법으로 우겨넣지 않고 독립 슬롯으로 비워 둔 예정 계통 (`림프계·수면 공고화`, `원격 군체 브리지` — `고유수용감각`과 `통각·피로 누적계`는 v1.2.0에서 구현 완료 승격)

---

## 2. 뇌 부위별 해부학 1:1 도식 (Neuroanatomical Region Map)

![Brain Harness Neuroanatomical Region Map](./assets/biomimetic-brain-map.svg)

---

## 3. 실제 모듈 ↔ 인체/뇌 부위 역할 일치 점검 결과 (v1.1.0 Audit)

`CORE_ARCHITECTURE.md` v1.0.0과 최근 리팩토링(Invariant #6, `core/* → modules/*` 0건 역전, Zone B 9개 헬퍼 모듈 분리) 이후의 실제 `src/` 디렉터리를 1:1 대조한 결과입니다.

| 점검 항목 | 기존 상태 (v1.0.0) | 실제 코드 대조 결과 | 조치 (v1.1.0 반영) |
| :--- | :--- | :--- | :--- |
| **`response-dispatcher.ts` 역할 중복** | ACC·기저핵·운동신경 3곳에 중복 등재되어 경계가 모호함 | `tool-guardrail-evaluator.ts`(ACC), `tool-dispatch-helpers.ts`(운동 보조)로 실제 코드 분리 완료 | 뇌 대응표에 **운동 피질(Motor Cortex)**을 정식 신설해 `response-dispatcher` + `tool-dispatch-helpers`를 배정하고, ACC는 `tool-guardrail-evaluator` + `harness/index.ts`로, 기저핵은 `models/*` 라우터로 분리 확정 |
| **`token-estimator.ts` 경로 불일치** | `src/infra/token-estimator.ts`로 오기재 | 실제 경로는 `src/core/context/budget/token-estimator.ts` | `CORE_ARCHITECTURE.md` §5.2 및 대사계 경로 정정 |
| **Zone B 신규 분리 모듈 9종 미반영** | 대형 파일 분리 전 경로만 수록 | `tool-guardrail-evaluator`, `tool-dispatch-helpers`, `profile-memory-schema/snapshot`, `model-registry-helpers`, `xml-formatters`, `compactor-helpers`, `session-schema`, `session-queue`, `model-helpers`, `setup-wizard` 신설 완료 | 전신/뇌 대응표·SVG·Two-Zone 그래프에 전량 반영 |
| **배선 조립기 & 역전 훅 누락** | `composition/*`, `runtime-hooks.ts` 미수록 | `src/composition/bootstrap.ts`가 `core/engine/runtime-hooks.ts`·`models/runtime-hooks.ts`·`prompts/contributors.ts`를 부팅 시 주입 | **배선 조립기(Composition Root)** 및 **호르몬 수용체(Kernel IoC)** 경계에 정식 반영 |
| **`core/skills/orchestrator.ts` 누락** | 대응표 미기재 | 프로필·역할·페르소나 전환 조율 담당 | **섬엽 & 내측 전전두엽(Insula / mPFC)** 축에 편입 |
| **`modules/council/` 상태 보정** | "초기 골격만 존재 · 예정"으로 표기 | `/council` 로컬 멀티 프로필 토론·인계가 이미 동작 중이며, 원격 Brain 간 분산 위임만 미구현 | **로컬 부분 구현** + **원격 Swarm Bridge 예정**으로 정확히 구분 |
| **`infra/audit-logger.ts` / `guards/lifecycle-guard.ts` 누락** | 대응표 미기재 | 경계 감사 기록 및 턴 수명주기 보호 수행 | 감사 로그(내분비/고유수용 기반), 수명주기 가드(선천 면역/뇌간 반사)에 편입 |
| **Invariant #6 정적 기준** | 구형 `@deprecated` XML 래퍼 6개 잔존 | `3de8111`에서 6개 전량 삭제, `src/core/` 내 `escapeXml` **0건**, `core/* → modules/*` **0건** | CI 불변식(`tests/core/invariants.test.ts`) 통과 기준 확정 |

---

## 4. 생체 신호 흐름 그래프 (End-to-End Turn Signal Flow)

한 번의 사용자 요청이 감각 수용기를 통해 유입되어 대뇌(Zone A)·시냅스 간극(LLM Wire)·면역 장벽(BBB)·운동 피질·근골격계(Zone B)를 거쳐 응답으로 돌아오는 전체 경로입니다.

```mermaid
flowchart TD
    In["감각 수용기 (Afferent PNS)<br/>cli/* · server/* · gateway/session-queue.ts · mcp/*"]
    Thal["시상 (Thalamus · 게이팅)<br/>context-router.ts · skill-scorer.ts · preturn-router.ts"]
    Mem["해마 & 측두엽 (Memory DTO)<br/>fact-ledger · profile-memory · long-term-memory · domain-library"]
    DLPFC["배외측 전전두엽 (DLPFC · Zone A)<br/>runner.ts · agent-loop.ts · plan-coordinator.ts"]
    Broca["브로카 영역 / 시냅스 간극 송신 (Boundary)<br/>prompts/index.ts · prompts/xml-formatters.ts · protocol/renderers.ts"]
    LLM(("대뇌 연합 연산 기판<br/>LLM Provider Adapter<br/>models/providers/*"))
    Wern["베르니케 영역 / 시냅스 간극 수신 (Boundary)<br/>protocol/parser.ts · validator.ts · schema.ts"]
    BBB["편도체 & 안와전두피질 (BBB · Zero-Trust Guard)<br/>output-interceptor · approval-grants · path/shell/ssrf-guard"]
    ACC["전대상피질 (ACC · 오류/루프 감지)<br/>tool-guardrail-evaluator.ts · harness/index.ts"]
    Motor["운동 피질 & 신경근 접합부 (Motor / NMJ)<br/>response-dispatcher.ts · tool-dispatch-helpers.ts · core/middleware/*"]
    Effector["근골격계 (Effectors · Zone B)<br/>agent-tools/{file,editor,shell,git,web,voice,cron,task,self...}"]
    Para["부교감신경 & 뇌간 (Parasympathetic / Brainstem)<br/>compactor.ts · compactor-helpers.ts · infra/state/{index,session-schema}.ts"]

    In -->|"표준 턴 입력 (DTO)"| Thal
    Thal -->|"Tier 0/1/2 + JIT 스킬"| DLPFC
    Mem -->|"순수 DTO Snapshot"| DLPFC
    DLPFC -->|"Structured TurnScope"| Broca
    Broca -->|"LLM Wire XML (유일한 직렬화)"| LLM
    LLM -->|"Raw XML Stream"| Wern
    Wern -->|"Typed ToolCall / Response DTO"| BBB
    BBB -->|"차단(Veto) 또는 승인"| ACC
    ACC -->|"루프/폴링 정상 통과"| Motor
    Motor -->|"읽기 병렬 / 쓰기 직렬"| Effector
    Effector -->|"ToolResult DTO"| DLPFC
    DLPFC -->|"턴 완료 / 예산 초과 시"| Para
```

---

## 5. Two-Zone + Boundary 실제 모듈 지도 (v1.1.0 Refactored Map)

리팩토링이 완료된 실제 파일들이 **Zone A(통합 복잡성)**, **Boundary(경계 코덱·가드·계약)**, **Zone B(단일 원자 기능)** 어디에 놓이는지 한눈에 보여줍니다.

```mermaid
flowchart LR
    subgraph ZoneA ["Zone A: 통합·조율 영역 (Essential Complexity)"]
        direction TB
        ZA1["Engine Loop (DLPFC)<br/>runner · engine · agent-loop · plan-coordinator · adaptive-execution"]
        ZA2["Context & Budget (Thalamus / Hypothalamus)<br/>context-router · budget.ts · compactor.ts"]
        ZA3["Memory Orchestrators (Hippocampus / Temporal)<br/>profile-memory · domain-library · long-term-memory · preturn-router"]
        ZA4["Model & Prompt Orchestration<br/>models/index · fallback-router · harness/index · prompts/index"]
    end

    subgraph Boundary ["Boundary: 유일한 변환·차단·계약 경계 (Strict Contract)"]
        direction TB
        B1["LLM Wire Codec (Synaptic Cleft)<br/>protocol/{builder,renderers,parser,validator,schema}.ts<br/>prompts/xml-formatters.ts"]
        B2["Zero-Trust Guards (BBB / Amygdala / OFC)<br/>guards/{output-interceptor,approval-grants,command-classifier,rbac,rsi-boundary}.ts"]
        B3["IoC & Middleware (Receptor / NMJ)<br/>kernel/contracts/* · core/engine/runtime-hooks.ts<br/>prompts/contributors.ts · core/middleware/*"]
    end

    subgraph ZoneB ["Zone B: 단일 기능·아토믹 영역 (Ruthless Simplicity)"]
        direction TB
        ZB1["Extracted Pure Core Helpers & Sensors<br/>fatigue-monitor · tool-guardrail-evaluator · tool-dispatch-helpers<br/>compactor-helpers · token-estimator<br/>profile-memory-{schema,snapshot,scoring}"]
        ZB2["Infra Telemetry & Pure Helpers<br/>infra/telemetry · infra/state/session-schema · model-registry-helpers<br/>fs-utils · xml-utils · flag-parser · path/shell/ssrf-guard"]
        ZB3["Effectors & Channel Adapters<br/>agent-tools/* · models/providers/*<br/>gateway/session-queue · commands/{model-helpers,setup-wizard}"]
    end

    ZoneA <==>|"Typed DTO / Contract Only"| Boundary
    Boundary <==>|"Deterministic I/O"| ZoneB
```

---

## 6. Kernel IoC & 의존성 방향성 그래프 (Zero-SCC DAG)

`core/*`와 `prompts/*`가 선택적 확장 모듈(`modules/*`, `plugins/*`)에 직접 결합되지 않고, 오직 `composition/bootstrap.ts`에서 하향 역전 주입되는 구조입니다.

```mermaid
flowchart BT
    subgraph Core ["Immutable Core & Kernel (Zero modules/* imports)"]
        K["kernel/{contracts,event-bus,container}.ts"]
        RH["core/engine/runtime-hooks.ts<br/>models/runtime-hooks.ts"]
        PC["prompts/contributors.ts"]
        CE["core/{engine,context,memory,skills}/*"]
        CE --> K
        CE --> RH
    end

    subgraph Optional ["Optional Organs & Extensions"]
        MD["modules/dolls/* · modules/chronicle/*"]
        MR["modules/desktop/* · modules/rsi/*"]
        PL["plugins/* (MCP / External)"]
    end

    Boot["composition/bootstrap.ts<br/>(Composition Root · 신경 배선 조립기)"]

    Boot -->|"registerRuntimeHooks()"| RH
    Boot -->|"registerPromptContributor()"| PC
    Boot -->|"wire & bind"| MD
    Boot -->|"wire & bind"| MR
    Boot -->|"wire & bind"| PL
```

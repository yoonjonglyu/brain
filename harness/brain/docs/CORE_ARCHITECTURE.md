# Brain Core Architecture — Biomimetic Systems & Complexity Boundary Specification

> **문서 버전**: 1.4.0 (Aligned with Brain v2.2.2 / Protocol v2.3.0 / Cognitive Methodology Kernel Implemented)
> **적용 범위**: `harness/brain` 코어 전체 및 향후 확장 모듈
> **연계 문서**: 개발 철학·6대 코어룰 [`CORE_RULES.md`](./CORE_RULES.md) · 전신/뇌 SVG & 그래프 [`CORE_ARCHITECTURE_ATLAS.md`](./CORE_ARCHITECTURE_ATLAS.md) · 인지 방법론 규격 [`COGNITIVE_METHODOLOGY.md`](./COGNITIVE_METHODOLOGY.md) · 기억·상태·방법론 정밀 분류표 [`MEMORY_AND_METHODOLOGY_TAXONOMY.md`](./MEMORY_AND_METHODOLOGY_TAXONOMY.md)
> **핵심 목적**: (1) 인체 생리·해부학 구조와 Brain 하네스의 1:1 대응 및 미구현 영역(예정)의 구조적 구상, (2) 계통 간 경계면(Membrane/Junction) 규격화, (3) **통합 복잡 영역(Integration Zone)**과 **단일 기능 영역(Atomic Zone)** 사이의 칼같은 경계 규율 수립.

---

## 1. 설계 철학: 왜 인체 시스템인가 (Biomimetic Systems Principle)

인체는 단일 프로토콜이나 단일 복잡도 규칙으로 동작하지 않습니다.
- **신경계**는 전기 신호(활동 전위)로 초고속 제어를 수행하고,
- **순환계**는 혈액으로 에너지와 자원을 운반하며,
- **시냅스·세포막·혈액-뇌 장벽(BBB)** 같은 **엄격한 경계면**에서만 신호 형태가 변환되고 필터링됩니다.

Brain 하네스 역시 동일한 원리를 따릅니다.
1. **계통별 최적 매체 분리 (Invariant #6)**: 내부 엔진·히스토리·컴팩터·서브모듈은 순수 타입 객체(JSON/DTO)로 통신하고, XML은 오직 LLM I/O 경계(`PromptBook.compose()` ↔ `protocol/parser.ts`)에서만 직렬화·역직렬화합니다.
2. **복잡성의 의도적 국소화**: 대뇌 피질(통합·판단)은 본질적으로 복잡해야 하지만, 근섬유와 반사궁(단일 기능 실행)은 극단적으로 단순하고 결정론적이어야 합니다.
3. **빈 자리의 구조적 예약**: 현재 구현되지 않은 생리 계통을 억지로 기존 모듈에 우겨넣지 않고, 아키텍처 지도 위에 **예정(Planned)** 슬롯으로 비워 두어 향후 확장 시 경계가 무너지지 않게 합니다.

---

## 2. 인체 전신 계통 ↔ Brain Harness 1:1 대응표

상태 표기: `구현 완료` · `부분 구현` · `예정 (구상)`

| 인체 계통 (Biological System) | 생리학적 역할 | Brain Harness 대응 모듈 | 현재 상태 | 비고 / 구상 |
| :--- | :--- | :--- | :---: | :--- |
| **중추신경계 (CNS — 뇌)** | 추론·계획·기억·판단·언어 처리 | `src/core/engine/`, `src/core/context/`, `src/core/memory/`, `src/prompts/`, `src/protocol/` | **구현 완료** | 3절 뇌 부위별 세부 대응표 참조 |
| **척수 (Spinal Cord — 반사/중계)** | 상위 피질 개입 없는 즉각 차단·고속 중계·0-LLM 결정론적 직접 실행 | `src/guards/shell-guard.ts`, `path-guard.ts`, `ssrf-guard.ts`, `src/core/middleware/`, `src/modules/action-deck/`, `src/infra/action-deck/` | **구현 완료** | Hardline 차단·경로 정규화 및 Action Deck(`action_deck.db`) 0-LLM 직접 실행 |
| **말초신경계 — 감각신경 (Afferent PNS)** | 외부 자극 수집 및 정규화 전달 | `src/cli/`, `apps/api/`, `apps/gateway/` (`session-queue.ts`), `src/commands/` (`model-helpers.ts`, `setup-wizard.ts`), `src/modules/webhooks/`, `src/plugins/mcp/` | **구현 완료** | 채널별 입력을 단일 턴 요청으로 수렴 (`ryuis-brain/runtime` 인프로세스 연동) |
| **말초신경계 — 운동신경 (Efferent PNS)** | 의도를 외부 행동 명령으로 전달 | `src/core/engine/response-dispatcher.ts`, `tool-dispatch-helpers.ts`, `src/agent-tools/index.ts`, `apps/gateway/` 송신부 | **구현 완료** | 읽기 병렬 / 쓰기 직렬 실행 제어 포함 |
| **자율신경계 — 교감신경 (Sympathetic)** | 위기 대응·긴급 중단·우회 생존 | `src/models/circuit-breaker.ts`, `fallback-router.ts`, `model-health.ts`, `AbortSignal` Kill-Switch, `tool-guardrail-evaluator.ts` | **구현 완료** | 429/503 격리, 스키마 위반 모델 배제 |
| **자율신경계 — 부교감신경 (Parasympathetic)** | 자원 회수·안정화·유지보수 | `src/core/context/budget/{compactor,compactor-helpers}.ts`, `src/infra/scratch-reaper.ts`, `pruneExpiredHydratedTools` | **구현 완료** | L1~L4 컴팩션, 만료 hydration·스크래치 회수 |
| **내분비계 & 생체시계 (Endocrine / Circadian)** | 주기적 리듬·전역 모드·자아 상태 조율 | `src/modules/tasks/` (Cron), `src/modules/dolls/` (Heartbeat/Mood), `src/infra/config/`, `src/infra/audit-logger.ts` | **구현 완료** | 시간 기반 트리거, 전역 정책 전파, 감사 기록 |
| **면역계 — 선천 면역 (Innate Immunity)** | 즉시 차단·무결성 검사·격리 | `src/guards/output-interceptor.ts`, `approval-grants.ts` (Hardline), `rbac.ts`, `rsi-boundary.ts`, `lifecycle-guard.ts` | **구현 완료** | 프롬프트 인젝션·탈옥·수명주기·프로토콜 위반 차단 |
| **면역계 — 후천 면역 (Adaptive Immunity)** | 과거 실패 학습·항체(규칙) 축적 | `src/core/memory/domain-library.ts` (실패 회고), `approval-grants.ts` (승인 기억), `src/modules/rsi/` Watchdog | **부분 구현** | 자동 실패 패턴 일반화 및 보안 규칙 자가 제안 확장 예정 |
| **순환계 & 대사계 (Circulatory / Metabolic)** | 에너지(토큰/비용) 배분·유량 조절 | `src/core/context/budget.ts`, `budget/{slot-inspector,token-estimator}.ts`, `src/core/budget/cost-ledger.ts`, `src/models/tpm-pacer.ts`, `src/infra/cache/` | **구현 완료** | 모델별 Soft-Budget, TPM 페이싱, 프리픽스 캐시 정렬 |
| **근골격계 & 운동 기관 (Effectors)** | 물리/디지털 세계 직접 조작 | `src/agent-tools/` (`file`, `editor`, `shell`, `git`, `web`, `voice`, `cron`, `task`, `memory`, `self`, `skill`, `clarify`, `system`), `src/modules/desktop/` | **구현 완료** | 각 도구는 단일 원자 기능만 수행 |
| **감각·표현 기관 (Sensory / Expression)** | 시각·청각·텍스트·웹·실시간 스트림 입출력 | `src/modules/desktop/` (시각), `src/agent-tools/voice/` (로컬 음성/Kill-Switch 훅), `apps/live-control/` (독립 Gemini Live 앱), `models/image-gen.ts`, `web` | **부분 구현** | 상시 멀티모달 스트림은 `apps/live-control/`에서 독립 운영 |
| **피부 & 물리 장벽 (Integumentary)** | 외부 환경과 내부 장기의 물리적 격리 | `src/core/sandbox/`, `src/infra/paths.ts`, `workspace-layout.ts`, `BRAIN_DATA_DIR` 격리 | **구현 완료** | Host-Jail / 가상 샌드박스 / 테스트 데이터 분리 |
| **재생 & 자가치유계 (Regeneration)** | 손상 복구·백업·자가 업데이트·자가 수술 | `src/modules/rsi/`, `src/infra/backup/`, `src/infra/updater.ts`, `src/core/checkpoints/` | **구현 완료** | Worktree 격리 수술 + Watchdog 롤백 + `.tar.gz` 이관 |
| **신경관 & 배선 조립기 (Composition Root)** | 부팅 시 코어와 선택적 장기 간 역전 배선 | `src/composition/{bootstrap,brain-runtime,container}.ts`, `src/kernel/` | **구현 완료** | `core/* → modules/*` 직접 의존 0건 유지 |
| **고유수용감각 (Proprioception)** | 신체 부하(CPU/RAM/디스크/GPU/Top 5 프로세스/WAL/모델 지연 EWMA) 실시간 체감 | `src/infra/telemetry/{index,cpu-sampler,disk-probe,gpu-probe,process-probe,host-resources}.ts` (`ProprioceptionMonitor`, `HostResourceCollector`, `classifyHostPressure`) | **구현 완료** | 호스트 자원 스냅샷(비블로킹 TTL 캐시), `/desktop resources`, 웹 콕핏 카드 및 동시성/압축 권고 산출 |
| **통각 & 피로 누적계 (Nociception / Fatigue)** | 반복 실패·컴팩션 과열·XML/보안 재시도 피로 정량 감지 | `src/core/engine/fatigue-monitor.ts` (`SessionFatigueMonitor`) | **구현 완료** | `agent-loop.ts` 연동 완료; 0-LLM 결정론적 피로도(`fresh`~`critical`)·권고안 산출 |
| **림프계 & 수면 기억 공고화 (Glymphatic / Sleep)** | 유휴 시간대 노폐물 정리·단기→장기 기억 통합·모순 해소 | *(미구현 — `src/modules/consolidation/` 예정)* | **예정 (구상)** | 야간/유휴 오프라인 배치로 에피소드→시맨틱 압축, 중복 벡터 병합, 모순 기억 정리 |
| **군체 신경망 (Inter-Organism Swarm Bridge)** | 다중 프로필 협의 및 원격 Brain 개체 간 위임·검증 | 현재: `src/modules/council/` (로컬 멀티 프로필 협의) / 예정: 원격 노드 위임 + `guards/delegation-guard.ts` | **부분 구현 / 예정** | 로컬 `/council` 동작 완료; 원격 Capability Token 위임은 예정 슬롯 |

---

## 3. 뇌 해부학 세부 1:1 대응표 (Brain Regions Mapping)

단순히 "LLM = 뇌"로 뭉뚱그리지 않고, 실제 신경해부학적 기능 분화를 Brain 하네스의 결정론적 제어 모듈과 1:1로 대응시킵니다. (LLM 자체는 추론 연산을 제공하는 **대뇌 피질 연합 영역의 연산 기판**이며, 아래 모듈들이 그 입출력·기억·억제·조율을 결정론적으로 지배합니다.)

| 뇌 부위 (Brain Region) | 신경학적 기능 | Brain Harness 대응 모듈 | 상태 | 설계 메모 / 향후 구상 |
| :--- | :--- | :--- | :---: | :--- |
| **배외측 전전두엽 (DLPFC)** | 목표 유지·다단계 계획·실행 제어 | `src/core/engine/agent-loop.ts`, `plan-coordinator.ts`, `adaptive-execution.ts` | **구현 완료** | `originalGoal` 고정, Plan→Work→Verify 3단계 파이프라인 |
| **안와전두피질 (OFC)** | 위험도 평가·보상/비용 기반 승인 판단 | `src/guards/approval-grants.ts`, `command-classifier.ts`, `rbac.ts` | **구현 완료** | Risk Tier 1–4 판정, `manual`/`auto`/`turbo` + HITL |
| **전대상피질 (ACC)** | 오류·모순·반복 교착 감지 및 경보 | `src/core/engine/tool-guardrail-evaluator.ts`, `src/harness/index.ts` (`HarnessGuardrailError`) | **구현 완료** | 중복 호출·폴링 서킷·연속 실패·스키마 위반 시 즉시 개입/차단 |
| **운동 피질 (Motor Cortex)** | 읽기 병렬/쓰기 직렬 실행 조율 및 도구 발사 | `src/core/engine/response-dispatcher.ts`, `src/core/engine/tool-dispatch-helpers.ts` | **구현 완료** | ACC 판정과 분리된 순수 실행 디스패치·시각 프레임 추출·Pull hydration |
| **시상 (Thalamus)** | 감각 게이팅·주의 집중·작업 영역 라우팅 | `src/core/context/context-router.ts`, `skill-scorer.ts`, `src/core/memory/preturn-router.ts` | **구현 완료** | Tier 0/1/2 판별, JIT 스킬 선택, Pull-First 게이팅 |
| **해마 (Hippocampus)** | 에피소드 색인·단기→장기 기억 전환·사실 앵커 | `src/core/memory/profile-memory{,-schema,-snapshot,-scoring}.ts`, `vector-index.ts`, `unified-timeline.ts`, `src/core/context/fact-ledger.ts` | **구현 완료** | Plane 1 Verified FactLedger + 시계열/벡터 에피소드 회상 |
| **측두엽 신피질 (Temporal Neocortex)** | 의미 기억(Semantic LTM)·도메인 지식 저장 | `src/core/memory/long-term-memory.ts`, `domain-library.ts`, `src/modules/knowledge/` | **구현 완료** | 영구 지식·도메인 교훈·프로젝트 지식 베이스 |
| **편도체 (Amygdala)** | 위협 탐지·무조건 반사적 거부(Veto) | `src/guards/output-interceptor.ts`, `path-guard.ts`, `ssrf-guard.ts`, `shell-guard.ts`, Hardline Blocklist | **구현 완료** | 어떤 모드(`/yolo`, 무인 크론)에서도 우회 불가한 최우선 차단 |
| **브로카 영역 (Broca's Area)** | 내부 사고/데이터를 구조화된 발화 규격으로 인코딩 | `src/prompts/{index,xml-formatters}.ts`, `src/protocol/{builder,renderers}.ts` | **구현 완료** | 내부 순수 DTO → LLM Wire XML 단일 송신 직렬화기 |
| **베르니케 영역 (Wernicke's Area)** | 외부/모델 발화를 구조화된 내부 의미로 디코딩 | `src/protocol/{parser,validator,schema}.ts`, `src/core/intent/` | **구현 완료** | LLM XML 출력 → Zod 검증 완료 타입 객체 변환 |
| **기저핵 (Basal Ganglia)** | 행동 선택(Action Gating)·모델/경로 라우팅 | `src/models/{fallback-router,routing-profiles,task-classifier,model-registry-helpers}.ts`, `src/models/decision/` | **구현 완료** | 모델·프로바이더·폴백 홉 순위 결정 |
| **소뇌 (Cerebellum)** | 절차적 기술(Procedural Skill)·운동 정밀도 보정 | `src/core/skills/skill-loader.ts`, `src/core/middleware/` | **부분 구현** | 스킬 로드·파라미터 정규화 구현. 실행 궤적 기반 미세 파라미터 자동 보정 구상 |
| **뇌간 / 연수 (Brainstem / Medulla)** | 생명 유지·기초 런타임·영속성·회복 탄력성 | `src/kernel/{container,event-bus}.ts`, `src/infra/state/{index,session-schema}.ts`, `sqlite.ts`, `circuit-breaker.ts`, `tpm-pacer.ts` | **구현 완료** | WAL 동시성, DI 컨테이너, 서킷 브레이커 |
| **시상하부 / 송과체 (Hypothalamus / Pineal)** | 항상성(Homeostasis)·일주기 리듬·예산 균형 | `src/modules/tasks/` (Cron), `src/modules/dolls/` (Heartbeat), `src/core/context/budget.ts`, `src/core/budget/` | **구현 완료** | 토큰/비용 항상성 유지 및 주기적 자율 각성 |
| **섬엽 & 내측 전전두엽 (Insula / mPFC)** | 내부 감각 통합(Interoception)·자아·역할·연대기 | `src/core/skills/orchestrator.ts`, `src/modules/{chronicle,dolls,character}/`, `src/agent-tools/self/` | **부분 구현** | 장착 자아(`Aria`)·역할 전환·연대기 구현. 실시간 내부 확신도·리소스 압박 체감 지표 구상 |
| **전두극 / 인지 방법론 커널 (Frontopolar / BA10)** | 정보원 우선순위(L0~L5)·작업 유형별 방법론·완료 검증 게이트·피로 기반 전략 전환 | `src/core/methodology/{types,rules-loader,classifier,playbooks,gate,index}.ts`, `src/core/engine/methodology-loop-bridge.ts`, `config/methodology-rules.json` | **v1 구현 완료 / Phase 4+ 예정** | v1(`L0~L5` + `CompletionGate` + 폐루프) 완료. 향후 **Phase 4+(상황-분기형 워크 메모리 그래프 + 전용 판단 모델 연동)** 확장 예정 ([`COGNITIVE_METHODOLOGY.md` 6절](./COGNITIVE_METHODOLOGY.md)) |
| **디폴트 모드 네트워크 (DMN)** | 유휴 시 자발적 성찰·기억 재구성·미래 시뮬레이션 | *(미구현 — `src/modules/consolidation/` 예정)* | **예정 (구상)** | 사용자 부재 시 미완료 목표 정리·장기 기억 충돌 해소·사전 가설 검증 |
| **사회적 뇌 / 마음 이론 (Theory of Mind)** | 상대방의 의도·인지 부하·숙련도 모델링 | *(미구현 — `src/core/profile/user-state-model.ts` 예정)* | **예정 (구상)** | 사용자 피로도·전문성·현재 작업 맥락에 따라 설명 깊이와 HITL 개입 빈도 동적 조절 |

---

## 4. 생체 경계면(Membranes & Junctions) ↔ 아키텍처 경계 대응표

생명체에서 **경계면이 무너지면 곧 질환(패혈증·자가면역·신경 독성)**입니다. 소프트웨어에서도 경계면은 단순한 "파일 분리"가 아니라 **데이터 표현 형식, 신뢰 등급, 실행 권한이 전환되는 유일한 변환 지점**입니다.

| 생체 경계면 (Biological Boundary) | 생리적 전환 규칙 | Brain Harness 경계면 | 핵심 모듈 / 계약 | 경계 불변 규칙 |
| :--- | :--- | :--- | :--- | :--- |
| **시냅스 간극 (Synaptic Cleft)** | 축삭 내 전기 신호 ↔ 간극 화학 전달물질(신경전달물질) | **LLM Wire Boundary** | `src/prompts/index.ts`, `src/protocol/builder.ts`, `src/protocol/renderers.ts`, `src/protocol/parser.ts`, `validator.ts` | **Invariant #6**: 내부는 순수 TypeScript 객체/JSON만 사용. XML은 오직 이 경계에서만 직렬화/역직렬화. |
| **혈액-뇌 장벽 (Blood-Brain Barrier)** | 혈류 내 독소·병원체의 중추신경 침투 차단 | **Zero-Trust Guard Boundary** | `src/guards/output-interceptor.ts`, `path-guard.ts`, `ssrf-guard.ts`, `shell-guard.ts`, `approval-grants.ts` | 미검증 사용자 입력·LLM 출력·외부 웹 응답은 가드 통과 없이 OS나 상태 저장소에 직접 닿지 못함. |
| **신경근 접합부 (Neuromuscular Junction)** | 운동 신경 의도 → 근섬유 기계적 수축 | **Tool Dispatch & Middleware Boundary** | `src/core/middleware/`, `src/agent-tools/index.ts`, `tool-module.ts` | 구조화된 `ToolCallParsed`만 수용, 파라미터 정규화·권한 검사 후 단일 원자 도구 실행, `ToolResult` 반환. |
| **감각 수용기 (Sensory Transducer)** | 빛·소리·압력 → 표준 활동 전위 | **Channel & Plugin Ingress Boundary** | `src/cli/`, `apps/api/`, `apps/gateway/`, `src/plugins/mcp/` | 플랫폼 종속 포맷(Telegram/Slack/Discord/HTTP/MCP)은 어댑터 경계에서 즉시 정규화하고 코어로 새지 않음. |
| **핵막 & 세포막 (Nuclear / Cell Membrane)** | 유전 정보(DNA) 보호 및 선택적 물질 수송 | **RSI Tier & Sandbox Boundary** | `src/guards/rsi-boundary.ts` (Tier 0–3), `src/core/sandbox/` | Tier 0 불변 핵은 런타임 자가 수정 절대 불가. 모든 파일/셸 실행은 Sandbox/Workspace 경계 내부로 한정. |
| **호르몬 수용체 (Endocrine Receptor)** | 장기가 내분비선을 직접 참조하지 않고 수용체 인터페이스로만 반응 | **Kernel IoC & Contributor Boundary** | `src/kernel/contracts/`, `event-bus.ts`, `src/core/engine/runtime-hooks.ts`, `src/models/runtime-hooks.ts`, `src/prompts/contributors.ts`, `src/composition/bootstrap.ts` | `core/*`는 `modules/dolls`, `modules/chronicle`, `modules/desktop`, `modules/rsi`, `plugins/*`를 직접 import하지 않고 계약/훅 인터페이스로만 결합(Zero-SCC DAG). |
| **면역 관문 (Immune Checkpoint)** | 외부 세포·이식 조직의 자기/비자기 식별 | **Inter-Agent Trust Boundary** *(예정)* | *(예정 — `src/guards/delegation-guard.ts`)* | 외부 에이전트·서드파티 플러그인 위임 시 최소 권한 Capability Token 발급 및 결과 스키마 검증 강제. |

---

## 5. 복잡성 경계 규율: 통합 복잡 영역 vs 단일 기능 영역

`KISS`와 `SOLID`는 훌륭한 원칙이지만, **어디에 복잡성을 허용하고 어디를 극단적으로 단순하게 잠글지** 경계 없이 일괄 적용하면 두 가지 실패가 발생합니다.
- **실패 패턴 A (과잉 단순화)**: 통합·조율 영역에 단순함만 강요하면, 처리되지 못한 예외·상태·정책 분기가 하위 도구와 유틸리티 전체로 흩뿌려져 시스템 전체가 스파게티가 됩니다.
- **실패 패턴 B (과잉 추상화)**: 단일 기능 영역에 불필요한 추상화·세션 의존·재시도 로직을 넣으면, 단순해야 할 도구가 예측 불가능하고 테스트 불가능한 미니 엔진으로 변질됩니다.

Brain은 모든 코드를 **두 개의 비대칭 영역(Zone A / Zone B)**과 **그 사이의 경계 코덱(Boundary)**으로 칼같이 나눕니다.

```mermaid
flowchart LR
    subgraph ZoneA ["Zone A: 통합·조율 영역 (Essential Complexity)"]
        direction TB
        Loop["agent-loop.ts / plan-coordinator.ts"]
        Router["context-router.ts / budget.ts"]
        Harness["harness/index.ts / fallback-router.ts"]
        Prompt["prompts/index.ts (조립 오케스트레이션)"]
    end

    subgraph Boundary ["Boundary: 경계 변환 & 차단 게이트 (Strict Contract)"]
        direction TB
        Wire["protocol/builder.ts · parser.ts · validator.ts"]
        Guard["guards/* (Path · Shell · SSRF · Output · Approval)"]
        MW["core/middleware/* · kernel/contracts/*"]
    end

    subgraph ZoneB ["Zone B: 단일 기능·아토믹 영역 (Ruthless Simplicity)"]
        direction TB
        Tools["agent-tools/* (file · editor · shell · git · web ...)"]
        Codecs["infra/fs-utils · xml-utils · flag-parser · token-estimator"]
        Providers["models/providers/* (단일 API 어댑터)"]
    end

    ZoneA <==>|"Typed DTO / Contract Only"| Boundary
    Boundary <==>|"Deterministic Input / Output"| ZoneB
```

### 5.1 Zone A — 통합·조율 영역 (Complex Integration Zone · "대뇌 피질 / 시상")

- **해당 경로**: `src/core/engine/*`, `src/core/context/*`, `src/harness/*`, `src/models/index.ts` & `fallback-router.ts`, `src/prompts/index.ts`, `src/composition/bootstrap.ts`
- **역할**: 여러 제약 조건(토큰 예산, 모델 능력, 보안 티어, 멀티턴 상태, 실패 복구, HITL 중단/재개)을 동시에 조율해 시스템 전체의 일관성을 유지합니다.
- **설계 원칙**:
  1. **본질적 복잡성(Essential Complexity)의 의도적 수용**: 이곳이 복잡해지는 것을 두려워해 로직을 하위 도구로 떠넘기지 않습니다. 모든 정책 충돌과 상태 전이는 이곳에서 완결합니다.
  2. **정교한 통제 수단**: 복잡성이 무질서(Accidental Complexity)로 번지지 않도록 반드시 **명시적 상태 머신, 불변식(Invariant #1~#6), 타입 계약(DTO), 감사 로그/텔레메트리**로 제어합니다.
  3. **하위 세부 구현 격리**: 파일 I/O 세밀 분기, 정규식 파싱, 원시 XML 문자열 조립, 벤더별 HTTP 포맷 같은 저수준 세부 사항은 직접 작성하지 않고 Boundary/Zone B에 위임합니다.

### 5.2 Zone B — 단일 기능·아토믹 영역 (Atomic Functional Zone · "근섬유 / 반사궁 / 효소")

- **해당 경로**: `src/agent-tools/*`, 순수 계측/판정 코어 헬퍼(`fatigue-monitor.ts`, `infra/telemetry/index.ts`, `tool-guardrail-evaluator.ts`, `tool-dispatch-helpers.ts`, `compactor-helpers.ts`, `profile-memory-schema.ts`, `profile-memory-snapshot.ts`, `model-registry-helpers.ts`, `infra/state/session-schema.ts`, `prompts/xml-formatters.ts`, `gateway/session-queue.ts`, `commands/model-helpers.ts`, `commands/setup-wizard.ts`), 개별 판정기(`src/guards/path-guard.ts`, `shell-guard.ts`, `ssrf-guard.ts`), 순수 코덱(`src/protocol/{parser,builder,renderers,schema}.ts`), 순수 유틸리티(`src/infra/{fs-utils,xml-utils,flag-parser}.ts`, `src/core/context/budget/token-estimator.ts`), 개별 모델 어댑터(`src/models/providers/*`)
- **역할**: 주어진 하나의 원자적 기능을 **가장 단순하고, 결정론적이고, 실패 모드가 명확하게** 완수합니다.
- **설계 원칙**:
  1. **극단적 KISS & SRP**: "하나의 입력 계약 → 하나의 기능 수행 → 하나의 구조화된 결과". 조건 분기가 2개 이상의 도메인 정책을 넘나들면 즉시 설계 오류입니다.
  2. **상위 문맥 무지(Context-Blindness)**: `AgentLoop`, `PromptBook`, `ContextRouter`, 전체 `Session` 수명주기를 알지 못해야 합니다. 필요한 값만 최소 파라미터로 받습니다.
  3. **암묵적 영리함 금지**: 도구 내부에서 몰래 재시도하거나, 다른 도구를 우회 호출하거나, LLM을 호출해 결과를 임의로 꾸미거나, 프롬프트 XML을 직접 조립하지 않습니다. 실패하면 명확한 `errorType`과 `error`를 구조화해 상위로 돌려보냅니다.

### 5.3 영역별 KISS / SOLID 적용 매트릭스

| 원칙 | Zone A (통합·조율 영역) | Boundary (경계·계약 영역) | Zone B (단일 기능·아토믹 영역) |
| :--- | :--- | :--- | :--- |
| **KISS** | 우발적 복잡성 제거, 본질적 조율 복잡성은 명시적 상태 머신으로 수용 | 1:1 변환·검증 규칙만 유지, 비즈니스 로직 금지 | **최우선 절대 원칙** — 짧고 선형적이며 예측 가능한 구현 |
| **SRP** | "하나의 조율 책임"(예: 루프 제어 vs 예산 관리 vs 액션 디스패치) | "하나의 경계 책임"(예: 직렬화 vs 보안 판정 vs 계약 중계) | "하나의 원자 기능"(예: 파일 읽기, 경로 검증, XML 이스케이프) |
| **OCP / DIP** | `kernel/contracts`, `contributors` 등 인터페이스에 의존해 확장 개방 | 안정된 DTO/Schema 버전 계약 유지 | 불필요한 추상 계층·팩토리 남용 금지 (구체적이고 직관적인 함수 우선) |
| **상태(State)** | 명시적 세션/턴 상태 소유 및 전이 책임 | 무상태(Stateless) 또는 좁은 캐시/판정 상태만 허용 | **가급적 순수 함수 / 무상태**, 부수 효과는 단일 대상(파일/OS/API)에 국한 |
| **데이터 포맷** | 순수 TypeScript 객체 / DTO (`TurnInput`, `toolMeta`, `ChronicleSnapshot`) | 내부 DTO ↔ 외부 포맷(XML / HTTP / MCP / CLI) 유일한 변환점 | 구조화된 입력/출력 객체만 취급 (XML/프롬프트 조립 금지) |

### 5.4 절대 금지 월경 규칙 (Forbidden Boundary Crossings)

코드 작성 및 리뷰 시 아래 5가지 중 하나라도 해당하면 **경계 위반(Architectural Breach)**으로 간주하고 즉시 차단합니다.

1. **Zone B → Zone A 역참조 금지**: `agent-tools/*`, `protocol/*`, `infra/*`가 `core/engine/*`, `harness/*`, `prompts/*`를 import하거나 실행 루프 상태를 직접 조작하는 행위.
2. **Zone A 내부 저수준 직렬화·파싱 누출 금지**: `agent-loop.ts`, `response-dispatcher.ts`, `budget.ts`, `compactor.ts`, `runner.ts` 내부에서 LLM용 XML 문자열을 직접 조립하거나 정규식으로 뜯는 행위 (**Invariant #6 위반**).
3. **Zone B 내부 암묵적 오케스트레이션 금지**: 단일 도구·어댑터가 내부적으로 모델 폴백, 자체 재시도 루프, 멀티스텝 판단, 세션 히스토리 직접 수정을 수행하는 행위.
4. **Core → Optional Module 직접 결합 금지**: `src/core/*` 또는 `src/prompts/*`가 `src/modules/dolls/*`, `src/modules/chronicle/*`, `src/plugins/*`를 직접 import하는 행위 (`src/kernel/contracts/` 및 `src/prompts/contributors.ts` 역전 등록만 허용).
5. **예정 슬롯의 임시 편법 탑재 금지**: 2~3절의 `예정 (구상)` 기능(고유수용감각, 피로 누적 감지, 수면 기억 공고화, 군체 브리지 등)을 기존 `agent-loop.ts`나 `profile-memory.ts`에 임시 플래그/조건문으로 덧붙이는 행위. 반드시 독립 모듈 + 경계 계약으로 신설한다.

### 5.5 신규 기능·리팩토링 칼같은 판정 체크리스트 (Surgical Gate)

새 파일이나 함수를 추가하기 전에 아래 5문항에 명확히 답할 수 있어야 합니다.

1. **이 코드는 Zone A(통합), Boundary(경계), Zone B(단일 기능) 중 어디에 속하는가?** (둘 다에 걸쳐 있다면 즉시 분리한다.)
2. **Zone B라면, 상위 세션·루프·프롬프트 지식 없이 단독 단위 테스트가 5줄 이내로 가능한가?**
3. **Zone A라면, 복잡성이 하위 모듈로 새지 않고 명시적 상태/불변식/DTO로 봉인되어 있는가?**
4. **외부 포맷(XML, 플랫폼 페이로드, 벤더 API JSON)이 경계 바깥으로 단 한 줄이라도 흘러나오지 않는가?**
5. **인체 대응표의 기존 계통에 정확히 부합하는가, 아니면 `예정 (구상)` 슬롯을 정식 승격해야 하는가?**

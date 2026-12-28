<div align="center">
  <img src="../../assets/dolls/aria-logo.png" alt="Brain × Aria — 청룡 엠블럼" width="96" />
</div>

# Brain 시스템 아키텍처 명세서 (v2.0.11)

> **문서 버전**: 2.0.11 (기존 서브시스템 개요). Brain v2.1.0의 갱신된 경계·피로 및 호스트 텔레메트리·프로바이더 정책은 [코어 아키텍처](../CORE_ARCHITECTURE.md), [아키텍처 아틀라스](../CORE_ARCHITECTURE_ATLAS.md), [변경 이력](../../CHANGELOG.md)을 참고하세요. [Live Scenario Harness](../LIVE_SCENARIO_HARNESS.md)는 설계 단계입니다.
> **프로토콜 규격**: Brain Agent XML Protocol v2.3.0  
> **대상 레이어**: 전체 서브시스템 (`src/core/`, `src/guards/`, `src/infra/`, `src/kernel/`, `src/models/`, `src/modules/`, `src/server/`)  
> **상위 연계**: [`README.ko.md`](../../README.ko.md), [`docs/README.ko.md`](../README.ko.md), [`docs/DOLLS_ARCHITECTURE.md`](../DOLLS_ARCHITECTURE.md), [`docs/AGENT_BACKEND.md`](../AGENT_BACKEND.md)

---

## 1. 개요 및 핵심 철학

**Brain**은 대형 언어 모델(LLM)을 자율적이고 안정적으로 구동하기 위한 **독립형 퍼스널 AGI 에이전트 OS 및 하네스(Harness) 프레임워크**이며, Zero Core Coupling 원칙 아래 단일 장착 자율 정체성 **Dolls (`Aria · 청룡`, [`DOLLS_ARCHITECTURE.md`](../DOLLS_ARCHITECTURE.md))**를 선택적으로 결합할 수 있습니다(미장착 시 토큰·DB 비용 0). 단순한 프롬프트 래퍼가 아닌, 비결정적 모델 출력을 안전하고 결정론적인 실행 환경과 연결하는 포괄적인 시스템입니다.

```mermaid
graph TD
    classDef client fill:#e1f5fe,stroke:#0288d1,stroke-width:2px;
    classDef server fill:#ede7f6,stroke:#512da8,stroke-width:2px;
    classDef core fill:#e8f5e9,stroke:#388e3c,stroke-width:2px;
    classDef memory fill:#fff3e0,stroke:#f57c00,stroke-width:2px;
    classDef security fill:#ffebee,stroke:#d32f2f,stroke-width:2px;
    classDef infra fill:#eceff1,stroke:#455a64,stroke-width:2px;

    Clients["Client Interfaces<br/>(CLI / Web UI / Gateway / REST API)"]:::client
    Server["Server & Backend Subsystem<br/>(Job Queue / Worker Pool / Auth / WebSocket / SSE)"]:::server
    CoreEngine["Core Execution Engine<br/>(BrainEngine / AgentLoop / PlanCoordinator / Dispatcher)"]:::core
    DollsLayer["Optional Mounted Doll Identity<br/>(Aria · src/modules/dolls/ · Zero Core Coupling)"]:::memory
    MemoryLayer["Memory & Context Layer<br/>(Elastic Budget / Profile / Chronicle / LongTerm)"]:::memory
    Guardrails["Guardrails & Sandbox<br/>(Schema Validator / Path Guard / Shell Guard / Interceptor / Sandbox)"]:::security
    ToolsMesh["Tools & Model Mesh<br/>(Atomic Tools / Middleware Pipeline / Fallback Router / Circuit Breaker)"]:::infra

    Clients --> Server
    Server --> CoreEngine
    CoreEngine -.->|Optional Hook <= 280 tok| DollsLayer
    CoreEngine --> MemoryLayer
    CoreEngine --> Guardrails
    CoreEngine --> ToolsMesh
```

### 핵심 아키텍처 원칙
1. **헤르메틱 격리성 (Hermetic Isolation)**: 샌드박스 및 격리된 사용자 디렉터리(`~/.brain/`)를 통해 실행 및 테스트 시 호스트 환경 오염을 100% 원천 차단.
2. **단일 진실 공급원 (SSOT & Declarative Config)**: 버전(`src/infra/version.ts`), 기본 포트(`3199`), 모델 프리셋 및 Fallback Chain(`config/models.json`)을 선언적 JSON과 단일 모듈로 통일.
3. **프로토콜 중심 상호작용 (Protocol-First XML Streaming)**: JSON 이스케이프 환각을 제거하는 표준 XML Protocol v2.3.0(`<thought>`, `<plan>`, `<tool_call>`, `<final_response>`) 및 Zod 런타임 검증 강제.
4. **마이크로커널 및 의존성 주입 (Microkernel & DI)**: `ServiceContainer`, `EventBus`, `CommandRegistry`, `ToolMiddleware`를 통한 무충돌 모듈 확장성.
5. **계층형 복원 탄력성 (Multi-Layer Resilience Mesh)**: 서킷 브레이커, 슬라이딩 윈도우 TPM 페이서, 동적 Safety Fallback 체인의 다계층 모델 보호망 구축.

---

## 2. 7대 시스템 계층 구조

```mermaid
flowchart TD
    subgraph L1 ["1. 프레젠테이션 & 게이트웨이 계층"]
        CLI["CLI 대화형 모드 (src/cli/)"]
        WEB["웹 UI & 대시보드 (src/server/web/)"]
        GATEWAY["다채널 게이트웨이 (src/gateway/)"]
        REST["REST API & 네이티브 WS (src/server/agent-backend/)"]
    end

    subgraph L2 ["2. 백엔드 서브시스템 (상용 서버 계층)"]
        AUTH["테넌트 & 인증 스토어 (src/server/agent-backend/tenant/)"]
        QUEUE["잡 큐 & 워커 풀 (src/server/agent-backend/queue/)"]
        TRACE["OpenTelemetry / Langfuse 트레이서 (src/server/agent-backend/telemetry/)"]
    end

    subgraph L3 ["3. 코어 에이전트 루프 & 추론 엔진"]
        RUNNER["Runner & 슬래시 디스패처 (src/core/engine/runner.ts)"]
        LOOP["에이전트 루프 (Harness 2.0) (src/core/engine/agent-loop.ts)"]
        PLAN["플랜 코디네이터 (src/core/engine/plan-coordinator.ts)"]
        DISPATCH["응답 디스패처 (src/core/engine/response-dispatcher.ts)"]
    end

    subgraph L4 ["4. 컨텍스트 & 메모리 서브시스템"]
        BUDGET["엘라스틱 컨텍스트 버짓 매니저 (src/core/context/)"]
        CHRONICLE["에이전트 연대기 (일일 저널) (src/modules/chronicle/agent-chronicle.ts)"]
        MEM["프로파일 & 에피소딕 메모리 (src/core/memory/profile-memory.ts)"]
        LTM["장기 기억 저장소 (SQLite FTS5) (src/core/memory/long-term-memory.ts)"]
    end

    subgraph L5 ["5. 보안 및 안전 가드레일"]
        ZOD["XML 스키마 검증기 (src/guards/agent-schema.ts)"]
        OUTPUT["출력 인터셉터 & 소프트랜딩 (src/guards/output-interceptor.ts)"]
        PATHG["경로 가드 (PathGuard) (src/guards/path-guard.ts)"]
        SHELLG["쉘 가드 (ShellGuard) (src/guards/shell-guard.ts)"]
        SANDBOX["가상 샌드박스 드라이버 (src/core/sandbox/)"]
    end

    subgraph L6 ["6. 도구 및 미들웨어 파이프라인"]
        PIPE["도구 미들웨어 파이프라인 (src/core/middleware/pipeline.ts)"]
        REDIRECT["도구 별칭 자동 리다이렉션 (src/core/middleware/redirect-middleware.ts)"]
        NORM["인자 자동 정규화 미들웨어 (src/core/middleware/normalize-middleware.ts)"]
        ATOMIC["13대 아토믹 도구군 (self·voice 포함) (src/agent-tools/)"]
        SKILLS["스킬 및 플러그인 로더 (src/core/skills/, src/plugins/)"]
    end

    subgraph L7 ["7. 모델 메시 & 인프라 SSOT"]
        ROUTER["폴백 라우터 (src/models/fallback-router.ts)"]
        BREAKER["서킷 브레이커 (src/models/circuit-breaker.ts)"]
        PACER["TPM 페이서 (src/models/tpm-pacer.ts)"]
        PROVIDERS["모델 제공자 어댑터 (src/models/providers/)"]
        INFRA["인프라 단일 진실 공급원 (src/infra/)"]
    end

    L1 --> L2
    L2 --> L3
    L3 --> L4
    L3 --> L5
    L3 --> L6
    L6 --> L7
```

---

## 3. 서브시스템별 심층 분석

### 3.1 프레젠테이션 & 게이트웨이 계층
- **CLI (`src/cli/`)**: 실시간 스피너, 구문 강조, 대화형 슬래시 커맨드(`/plan`, `/model`, `/env`, `/status`)를 제공하는 터미널 TTY 인터페이스.
- **Web SPA (`src/server/web/`)**: 다크-글래스모피즘 기반 웹 콘솔. 실시간 토큰 SSE 스트리밍, 런타임 모델 핫스왑, 대화형 HITL(Human-In-The-Loop) 모달 지원.
- **게이트웨이 (`src/gateway/`)**: 텔레그램 봇 등 외부 메신저 및 웹훅 이벤트를 Brain 세션으로 연결하는 데몬.

### 3.2 엔터프라이즈 백엔드 서브시스템 (`src/server/agent-backend/`)
- **비동기 작업 큐 (`queue/job-queue.ts`, `queue/job-worker.ts`)**: SQLite WAL 기반 비동기 큐(`agent_jobs.db`), 우선순위 스케줄링, 안전 취소, 동시성 제어 풀.
- **멀티테넌트 인증 및 격리 (`tenant/auth-middleware.ts`, `tenant/tenant-store.ts`)**: API 키 인증(`bk_live_...`), 테넌트별 데이터 격리, 슬라이딩 윈도우 레이트 리밋, 토큰 쿼터.
- **네이티브 웹소켓 게이트웨이 (`websocket/native-ws.ts`)**: 무의존성 RFC 6455 양방향 소켓 게이트웨이로 1ms 미만의 이벤트 및 사고 스트리밍 제공.
- **분산 텔레메트리 (`telemetry/tracer.ts`)**: 턴별 레이턴시, 토큰 소모량, 도구 실행 시간을 OpenTelemetry 및 Langfuse 포맷으로 실시간 추적.

### 3.3 코어 추론 엔진 (`src/core/`)
- **BrainEngine (`execution/engine.ts`)**: 도구 실행 오케스트레이터, 실행 시간 계량, `EISDIR` 자동 복구, 시맨틱 히스토리 절삭.
- **AgentLoop (`engine/agent-loop.ts`)**: 최대 반복 횟수(`maxIterations`), 컨텍스트 예산 감시, 완료 조건 평가를 수행하는 멀티 턴 자율 루프.
- **PlanCoordinator (`engine/plan-coordinator.ts`)**: Google Research Harness² 기반 복합 태스크 분해기(`make-plan`), 스텝 파싱 및 검증기(Verifier) XML 요청 합성.
- **ResponseDispatcher (`engine/response-dispatcher.ts`)**: 병렬 도구 호출 처리, 폴링 루프 감지(`maxPollingStreak`), 연속 실패 방어.

### 3.4 컨텍스트 & 메모리 서브시스템 (`src/core/context/`, `src/core/memory/`)
1. **Working Memory**: 시맨틱 관측 결과 감쇠 기능이 포함된 단기 턴 히스토리 슬라이딩 윈도우.
2. **Profile Memory**: 페르소나별 씬/시나리오 추적, 감정적 친밀도, 에피소드 기억을 관리하는 SQLite WAL(`profiles.db`).
3. **Agent Chronicle**: 에이전트의 사고, 결정, 학습 내용을 매일 영구 보존하는 마크다운 저널.
4. **Long-Term Memory**: SQLite FTS5 기반의 자연어 전문 검색 및 연상 회상 엔진.
5. **Elastic Context Budget Manager**: 3단계 의도 기반 티어링(Micro, Focused, Agentic)과 4단계 점진적 컴팩션으로 토큰 한도 초과 방지.

### 3.5 보안 및 가드레일 (`src/guards/`, `src/core/sandbox/`)
- **Zod 스키마 검증기 (`agent-schema.ts`)**: `<agent_response>` XML 구조를 파싱 전에 엄격 검증하여 오작동 차단.
- **출력 인터셉터 (`output-interceptor.ts`)**: 상용 모델의 영문 안전 거절문을 감지하여 프로파일에 정의된 인캐릭터 소프트랜딩으로 우아하게 전환.
- **경로 가드 (`path-guard.ts`)**: 상대 경로 조작(`../../`) 및 작업 디렉터리 외부로의 무단 접근을 차단.
- **쉘 가드 (`shell-guard.ts`)**: 읽기 전용 정찰 명령어와 시스템 파괴 명령어를 분류하여 고위험 명령 실행 전 HITL 승인 요구.
- **가상 샌드박스 (`sandbox/`)**: `HostJailDriver`, `DockerSandboxDriver`, `CloudDriver` 드라이버와 환경변수 정화기(`EnvSanitizer`) 제공.

### 3.6 도구 및 미들웨어 파이프라인 (`src/core/middleware/`, `src/agent-tools/`)
- **미들웨어 파이프라인 (`pipeline.ts`)**: 도구 호출 전후(`beforeExecute`, `afterExecute`) 훅을 처리하는 양파 껍질 구조 파이프라인.
- **리다이렉트 미들웨어 (`redirect-middleware.ts`)**: 소형 모델의 도구 명칭 오타 자동 교정(예: `task.getTaskStatusAsync` $\rightarrow$ `shell.getTaskStatusAsync`).
- **정규화 미들웨어 (`normalize-middleware.ts`)**: 파라미터 유사어 및 오타 자동 교정(예: `path`, `target`, `file` $\rightarrow$ `filePath`).
- **13대 아토믹 도구군**: `file`, `shell`, `editor`, `git`, `web`, `system`, `memory`, `task`, `cron`, `skill`, `clarify`, `self`, `voice`. [MCP](../MCP.md) 및 플러그인은 동적으로 등록됩니다.

### 3.7 모델 메시 & 인프라 SSOT (`src/models/`, `src/infra/`)
- **선언적 모델 설정 (`config/models.json`)**: 엔드포인트, 단가, 파이프라인 프리셋(`planner`, `fast`, `pro`), 안전 폴백 체인 중앙 관리.
- **폴백 라우터 (`fallback-router.ts`)**: API 장애, 정책 거절 또는 `vendorStatus: 'deprecated'` 제외 시 검증된 적격 후보 체인을 따라 무중단 핫스왑. `HALF_OPEN` 프로브는 정상/과부하 `CLOSED` 모델을 역전하지 못하며 가격 미상 모델은 후순위(`Infinity`)로 정렬.
- **모델 헬스 스토어 (`model-health.ts`)**: 정적 선언(`config/models.json`)과 동적 런타임 상태(`data/model-health.json`)를 분리하여 `runtimeStatus`(`unverified | verified | account_unavailable | incompatible | non_chat`), 브레이커 스냅샷, XML `toolCompliance`를 영속 관리.
- **벤더 카탈로그 동기화 (`vendor-sync.ts`)**: `google`, `openrouter`, `anthropic`, `ollama` 및 커스텀 `openai` 호환 엔드포인트의 실시간 모델 목록·스펙을 조회하여 커스텀 모델 및 `userOverrides`를 보존한 채 비파괴 동기화 (`/model sync [--probe|--no-probe|--probe-limit N]`, `/model endpoint`). 신규 모델은 `unverified`로 격리되며 경량 프로브 또는 수동 호출 성공 시 `verified`로 승격.
- **서킷 브레이커 (`circuit-breaker.ts`)**: 4상태 FSM(`CLOSED | OPEN | HALF_OPEN | QUARANTINED`)으로 페널티 계층(`CLOSED 정상 < 과부하 < HALF_OPEN >= 1000 < OPEN/QUARANTINED >= 10000`)과 지수 격리(`30m → 6h → 24h`), 공유 턴 타임아웃 예산을 강제.
- **TPM 페이서 (`tpm-pacer.ts`)**: 슬라이딩 윈도우 토큰 페이싱으로 HTTP 429 레이트 리밋 방지.
- **인프라 SSOT (`src/infra/version.ts`, `src/infra/paths.ts`, `src/infra/i18n/`)**: 다국어 번역, 버전 및 경로 상수 단일화.

---

## 4. 엔드-투-엔드 요청 처리 시퀀스

```mermaid
sequenceDiagram
    autonumber
    actor User as 사용자 / 클라이언트
    participant Server as 서버 / 백엔드
    participant Runner as 러너 / 슬래시
    participant Loop as 에이전트 루프
    participant Context as 컨텍스트 버짓 매니저
    participant Router as 폴백 라우터
    participant Model as LLM 모델 제공자
    participant Interceptor as 출력 인터셉터
    participant Dispatcher as 응답 디스패처
    participant Middleware as 도구 미들웨어 파이프라인
    participant Tool as 아토믹 도구 / 스킬

    User->>Server: 요청 전송 (HTTP POST / WebSocket / CLI)
    Server->>Runner: 세션 로드 및 작업 위임
    Runner->>Loop: runAgentLoop(session, input)
    
    loop 자율 턴 실행 (최대 maxIterations 회)
        Loop->>Context: 컨텍스트 조립 및 토큰 예산 검사/압축
        Context-->>Loop: 최적화된 프롬프트 반환
        Loop->>Router: 모델 생성 요청
        Router->>Model: API 호출 (CircuitBreaker / TPMPacer 보호)
        Model-->>Router: XML 원문 반환
        Router-->>Loop: rawXml
        
        Loop->>Interceptor: XML 스키마 & 보안 검증 (Zod, PathGuard, ShellGuard)
        alt 거절/오류 감지
            Interceptor-->>Loop: 인캐릭터 소프트랜딩 또는 포맷 에러 피드백
        else 유효한 응답
            Interceptor-->>Loop: parsed XML (<thought>, <tool_call>, <final_response>)
        end
        
        alt tool_call 존재 시
            Loop->>Dispatcher: dispatchToolCalls(tool_calls)
            Dispatcher->>Middleware: beforeExecute 파이프라인 (Redirect, Normalize)
            Middleware-->>Dispatcher: 교정된 도구 명칭 및 정규화 인자
            Dispatcher->>Tool: 도구 실제 실행 (샌드박스 격리)
            Tool-->>Dispatcher: 도구 실행 결과 (toolResult)
            Dispatcher-->>Loop: toolResults 반환
        else final_response 완료
            Loop->>User: 최종 응답 및 메트릭 전송 (Stream/Response)
        end
    end
```

---

## 5. 소스코드 디렉터리 맵

| 디렉터리 | 주요 책임 및 역할 | 핵심 모듈 |
|:---|:---|:---|
| [`src/agent-tools/`](../../src/agent-tools) | 스키마가 동봉된 13대 아토믹 도구 구현체 | `file`, `shell`, `editor`, `git`, `cron`, `web`, `clarify` |
| [`src/cli/`](../../src/cli) | 대화형 터미널 셸, 진행 스피너, 설정 마법사 | `main.ts`, `env-wizard.ts`, `ui.ts` |
| [`src/commands/`](../../src/commands) | 도메인 주도 CLI 명령어 레지스트리 | `registry.ts`, `session.ts`, `memory.ts`, `model.ts` |
| [`src/core/context/`](../../src/core/context) | 엘라스틱 컨텍스트 티어링, 버짓 관리 및 토큰 견적기 | `budget.ts`, `context-router.ts` |
| [`src/core/engine/`](../../src/core/engine) | 자율 에이전트 루프, 엔진 파사드, 플랜 코디네이터 및 Runner | `engine.ts`, `runner.ts`, `agent-loop.ts`, `plan-coordinator.ts` |
| [`src/core/memory/`](../../src/core/memory) | 일일 연대기, 아티팩트 시스템, 프로파일 에피소딕 및 LTM | `agent-chronicle.ts`, `profile-memory.ts`, `long-term-memory.ts` |
| [`src/core/middleware/`](../../src/core/middleware) | 도구 별칭 리다이렉션 및 인자 정규화 파이프라인 | `pipeline.ts`, `redirect-middleware.ts`, `normalize-middleware.ts` |
| [`src/core/sandbox/`](../../src/core/sandbox) | 샌드박스 드라이버 (Host Jail, Docker, Cloud) 및 환경변수 정화 | `sandbox-manager.ts`, `drivers/host-jail-driver.ts` |
| [`src/core/skills/`](../../src/core/skills) | 페르소나 프로파일 오케스트레이터 및 SKILL.md 패키지 로더 | `orchestrator.ts`, `skill-loader.ts`, `skill-installer.ts` |
| [`src/modules/tasks/`](../../src/modules/tasks) | 24/7 자율 비서 엔진, 크론 스케줄러 및 능동 감지 센서 | `assistant.ts`, `cron-scheduler.ts`, `proactive-sensor.ts` |
| [`src/gateway/`](../../src/gateway) | 인그레스 다채널 데몬 (텔레그램 봇 게이트웨이) | `gateway.ts`, `providers/telegram.ts` |
| [`src/guards/`](../../src/guards) | XML Zod 스키마, 경로 트래버설 및 파괴적 쉘 가드 | `agent-schema.ts`, `output-interceptor.ts`, `path-guard.ts`, `shell-guard.ts` |
| [`src/infra/`](../../src/infra) | 버전, 경로, 원자적 I/O, i18n, 로깅 및 SQLite 세션 상태 | `version.ts`, `paths.ts`, `i18n/`, `config/`, `state/` |
| [`src/kernel/`](../../src/kernel) | 커널 IoC 컨테이너, 이벤트 버스 및 확장 계약(Contracts) | `container.ts`, `event-bus.ts`, `registry.ts` |
| [`src/models/`](../../src/models) | 다중 벤더 모델 어댑터, 서킷 브레이커, 폴백 라우터, 벤더 동기화 | `index.ts`, `fallback-router.ts`, `circuit-breaker.ts`, `vendor-sync.ts` |
| [`src/protocol/`](../../src/protocol) | XML 프로토콜 파서, 빌더 및 스키마 검증기 | `builder.ts`, `parser.ts`, `schema.ts`, `validator.ts` |
| [`src/server/agent-backend/`](../../src/server/agent-backend) | 상용 백엔드 (잡 큐, 워커 풀, 멀티테넌트 인증, WS) | `backend-router.ts`, `queue/`, `tenant/`, `websocket/` |
| [`src/server/web/`](../../src/server/web) | 다크-글래스모피즘 SPA 웹 대시보드 에셋 | `index.html`, `app.js`, `style.css` |
| [`src/composition/`](../../src/composition) | Layer-5 통합 루트, 런타임 생명주기 및 DI 연결 | `container.ts`, `brain-runtime.ts`, `bootstrap.ts` |
| [`src/core/session/`](../../src/core/session) | 완결형 세션 런타임 및 타입 `TurnScope` (`WeakMap`) | `turn-scope.ts`, `session-runtime.ts` |

---

## 6. 6계층 모듈러 모놀리스 & 자동 아키텍처 피트니스 가드

`v2.0.10` 모듈러 리팩터링 이후 Brain은 [`tests/core/architecture-fitness.test.ts`](../../tests/core/architecture-fitness.test.ts) 래칫 가드를 통해 단방향 의존 경계를 강제합니다(상세: [`docs/ARCHITECTURE_REFACTOR_PLAN.md`](./ARCHITECTURE_REFACTOR_PLAN.md)):

- **Layer 0 (`src/kernel/`, `src/types/`)**: 순수 계약(`command`, `middleware`, `lifecycle`, `gateway`, `runner`), `constants.ts`, `presets.ts`, `event-bus.ts`, `container.ts` (`kernelUp = 0`).
- **Layer 1 (`src/infra/`, `src/protocol/`)**: 순수 인프라, `flag-parser.ts`, `xml-utils.ts` 및 역전된 설정/업데이터 훅 (`infraUp = 0`).
- **Layer 2 (`src/guards/`)**: 보안·정책 가드, `lifecycle-guard.ts`, 주입식 도구/소프트랜딩 조회 (`guardsUp = 0`).
- **Layer 3 (`src/models/`, `src/prompts/`, `src/core/`, `src/agent-tools/`, `src/plugins/`, `src/modules/`)**: 완결형 도메인 모듈 (`modelsToCore = 0`, `promptsToModules = 0`, `globalSymbols = 0`) — `models/pricing.ts`, `models/runtime-hooks.ts`, `prompts/contributors.ts`, `core/engine/turn-pipeline.ts`, `agent-tools/self/introspection-hooks.ts` 포함.
- **Layer 4 (`src/gateway/`, `src/server/`, `src/cli/`, `src/commands/`)**: 슬림 전송 어댑터 (`system-models-routes.ts`, `system-extensions-routes.ts` 분리).
- **Layer 5 (`src/composition/`)**: 단일 통합 계층 (`bootstrapBrainComposition()`, `defaultBrainRuntime`, `wireDefaultServices()`).

| 지표 | 베이스라인 (`f34c3e7`) | 리팩터링 후 (`v2.0.10`) |
| :--- | :---: | :---: |
| 최대 순환 의존성 (SCC) | 91개 파일 (단일 거대 SCC) | **9개 파일** (국소 소규모 SCC 5개) |
| `kernel -> upper` | 14 | **0** |
| `infra -> upper` | 31 | **0** |
| `guards -> upper` | 5 | **0** |
| `models -> core` | 6 | **0** |
| `prompts -> modules` | 1 | **0** |
| `globalThis[Symbol.for(...)]` | 3 | **0** |


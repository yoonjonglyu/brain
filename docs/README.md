# Brain System Architecture Documentation (v2.0.0 Major)

Brain은 비결정적 대형 언어 모델(LLM)을 엔터프라이즈 환경에서 자율적이고 안전하게 구동하기 위한 **모듈러 에이전틱 하네스 시스템**입니다.

---

## 🗺️ 문서 인덱스 (Documentation Index)

시스템 계층별 아키텍처와 상세 설계는 다음 문서들을 통해 관리됩니다:

| 문서 | 레이어 | 핵심 내용 |
| :--- | :--- | :--- |
| **[`HARNESS.md`](./HARNESS.md)** | **Harness Core** | 단일 턴 실행 통제, 3단계 파이프라인, 토큰 버짓, 에러 규약 (**핵심 기준 문서**) |
| **[`GUARDS.md`](./GUARDS.md)** | **Guardrails** | 보안 정책, Zero-Trust 필터링, Path Traversal 격리, 탈옥 방지 |
| **[`APP.md`](./APP.md)** | **Application Framework** | 에이전트 프로파일(전문가/캐릭터/도구), 다중 인터페이스(CLI/Web/API) 서빙 |
| **[`COMPONENTS.md`](./COMPONENTS.md)** | **Component Architecture** | 페르소나(Persona), 스킬(Skills), 템플릿(Templates), 지식(Knowledge) 표준화 |
| **[`PROMPTS.md`](./PROMPTS.md)** | **Prompt Engineering** | XML 프로토콜 v2.0.0 조립기, 템플릿, 컨텍스트 주입 |
| **[`ROLES.md`](./ROLES.md)** | **Persona System** | 역할별 권한, 허용 도구 선언, 특화 지침 |
| **[`SKILLBOOK.md`](./SKILLBOOK.md)** | **Tool Execution** | 파일, 쉘 등 도구 라이브러리 및 런타임 샌드박스 |
| **[`INTERFACES.md`](./INTERFACES.md)** | **User Interfaces** | CLI 터미널(TTY/인터랙티브), Web UI(SPA/컴포넌트), REST/WS 스트리밍 UX |
| **[`MODELS.md`](./MODELS.md)** | **Model Gateway** | 다중 LLM 프로바이더 추상화, 지능형 라우팅, 장애 폴백 메쉬, 토큰/비용 계량 |
| **[`STATE.md`](./STATE.md)** | **State & Session** | 3계층 메모리, 원자적(Atomic) 영속화, 동시성 락, 세션 수명주기 |
| **[`CONFIG.md`](./CONFIG.md)** | **Configuration** | 5단계 계층형 오버라이드, Zod 부팅 검증, 시크릿 마스킹, 핫 리로딩 |
| **[`LOGGING.md`](./LOGGING.md)** | **Observability** | 분산 추적(Distributed Tracing), 보안 감사 로그(Audit), 실시간 메트릭 |
| **[`GATEWAY.md`](./GATEWAY.md)** | **Ingress Gateway** | 외부 API 게이트웨이, SSE/WebSocket 정규화, 텔레그램/슬랙 승인 연동 |
| **[`SECRETARY.md`](./SECRETARY.md)** | **Autonomous Secretary** | 24/7 상시 백그라운드 워커, 우선순위 태스크 큐, 자율 브리핑 원장 |
| **[`HARNESS2_IMPLEMENTATION.md`](./HARNESS2_IMPLEMENTATION.md)** | **Harness² Architecture** | 8대 컴포넌트(c1..c8), PPC(Propose-Probe-Compose), Domain Library 구현 명세 |
| **[`google-harness2.md`](./google-harness2.md)** | **Research Reference** | Google Research Harness²(재귀적 에이전트 하네싱) 심층 분석 및 Brain 비교 |
| **[`ELASTIC_CONTEXT.md`](./ELASTIC_CONTEXT.md)** | **Elastic Context Engine** | 의도 기반 3단계 티어링, 동적 스킬 라우팅, 델타 프롬프트, 도구 결과 감쇠, Soft-Budget 최적화 |
| **[`AGENT_BACKEND.md`](./AGENT_BACKEND.md)** | **Agent Backend** | 멀티테넌트 SaaS 인증(`bk_live_...`), 내구성 비동기 큐(`agent_jobs.db`), 분산 트레이싱(Langfuse/OTel), RFC 6455 웹소켓 |

---

## 🏗️ 메이저 버전 마일스톤 (Major Version Roadmap)

1. **Phase 1: 하네스 핵심 파이프라인 정립 (Completed ✅)**
   - [`HARNESS.md`](./HARNESS.md) 및 10단계 FSM 설계 완료
   - 하네스 파이프라인 분리 (Pre-execution, Execution, Post-execution)
   - 표준화된 DTO 및 에러 계층 도입

2. **Phase 2: 엔진 통합 및 ReAct 루프 고도화 (Completed ✅)**
   - `core/engine.js`와 `app/engine.js`의 일원화 및 루프 제어자 격상
   - 선언적 프로파일 오케스트레이터 (`core/orchestrator.js`, `profiles/`)
   - Tier 4 고위험 작업 감지 및 HITL(Human-In-The-Loop) 세션 동결/재개

3. **Phase 3: 컨텍스트 버짓 매니저 및 4단계 점진적 컴팩션 (Completed ✅)**
   - 토큰 슬롯 계층 할당 (Slot A: 25%, Slot B: 10%, Slot C: 15%, Slot D: 20%, Slot E: 30%)
   - 4단계 점진적 컴팩션 엔진 (`core/budget.js` - L1: Delta Offloading, L2: Micro-Summarization, L3: Cache Eviction, L4: Emergency Compaction)

4. **Phase 4: 멀티채널 서빙 및 모던 Web Dashboard (Completed ✅)**
   - 모던 웹 대시보드 SPA (`src/web/` - 다크모드/글래스모피즘, 실시간 스트리밍, 대화형 HITL 승인 모달)
   - 멀티채널 HTTP 게이트웨이 서버 (`src/server.js` - REST API, SSE 스트리밍, 프로파일 전환, `pnpm serve`)

5. **Phase 5: 24/7 비서 엔진 & 자율 프로젝트 오케스트레이션 (Completed ✅)**
   - 24시간 백그라운드 태스크 워커 및 브리핑 원장 ([`SECRETARY.md`](./SECRETARY.md))
   - 슬래시 명령어 통합 (`/tasks`, `/task`, `/briefing`)
   - 3D/블렌더 자율 도구 실행 및 멀티스텝 프로젝트 자체 완결 지원 환경 구비

6. **Phase 6: Google Research Harness² 2단계 재귀 아키텍처 완결 (Completed ✅)**
   - 8대 수정 가능 하네스 컴포넌트(c1..c8) 및 Omitted-is-Inherited 차분 상속 ([`core/harness2-spec.js`](../core/harness2-spec.js))
   - Task-Level Recursion: Propose–Probe–Compose (PPC) 대조 기반 하네스 정제 ([`core/harness2-loop.js`](../core/harness2-loop.js))
   - Harnessing-Level Recursion: 실증 경험 성찰(Experience Reflector) 및 영속적 도메인 라이브러리 ([`core/domain-library.js`](../core/domain-library.js))
   - CLI 명령어 지원 (`/harness2 status`, `/harness2 domains`, `/harness2 guidance`, `/harness2 reflect`)
   - 상세 구현 명세: [`HARNESS2_IMPLEMENTATION.md`](./HARNESS2_IMPLEMENTATION.md)

7. **Phase 7: Google Harness² & Nous Hermes 기반 7대 도구/스킬 생태계 구축 (Completed ✅)**
   - Hermes 핵심 역량인 인라인 정밀 에디터/REPL (`skillbook/editor`: grep search, search & replace, sandbox snippet eval)
   - 실시간 외부 정보 탐색 및 원격 수집 (`skillbook/web`: searchWeb, fetchUrlContent, downloadFile)
   - 자율 Git 형상 추적 및 무중단 커밋 (`skillbook/git`: getStatus, commit with `--no-gpg-sign`, getDiff, getLog, branch)
   - 호스트 환경 무결성 진단 및 런타임 검사 (`skillbook/system`: getDiagnostics, checkPort, checkDependencies)
   - 7대 빌트인 스킬 통합 (`file`, `shell`, `blender`, `web`, `git`, `editor`, `system`) 및 프로파일별 최적 권한 바인딩
   - 상세 구현 명세: [`SKILLBOOK.md`](./SKILLBOOK.md)

8. **Phase 8: Nous Hermes 에이전트 아키텍처 전면 흡수 & 자가 수정 피드백 루프 (Completed ✅)**
   - 하이브리드 도구 호출 및 사고 스트림 정규화 (XML `<tool_call>`, JSON, Markdown ```json 코드 블록, `<thought>`/`<scratchpad>` 투명 처리)
   - 줄바꿈(CRLF/LF) 자동 정규화, 들여쓰기 공백 퍼지 앵커링 치환 및 라인 단위 고속 패처 (`replaceLinesAsync`)
   - 코드 수정 직후 자동 구문 무결성 사후 검증 (`node -c`, `python -m py_compile`)
   - 패치 실패 시 주변 코드 스니펫 및 `self_correction_hint`를 포함한 Rich Error 피드백 자동 주입
   - 상세 구현 명세: [`HERMES_INTEGRATION.md`](./HERMES_INTEGRATION.md)

9. **Phase 9: Elastic Context Engine & 로컬/경량 모델 최적화 (Completed ✅)**
   - 의도 기반 3단계 컨텍스트 티어링 (Tier 0: Micro, Tier 1: Focused, Tier 2: Agentic)
   - JIT 동적 스킬 라우팅 및 비활성 스킬 인덱스 카탈로그
   - 루프 스텝(`iteration > 0`) 델타 프롬프팅 및 이전 도구 결과 시간차 자동 감쇠(`autoDecayObservations`)
   - 도구 출력 시맨틱 캡(최대 2,000자 상한 & Head-Tail 절삭)으로 인퍼런스 서버 과부하 원천 차단
   - 로컬/무료 티어 모델 대상 실효 턴 상한선(`softTokenBudget = 3,500`) 거버넌스 수립
   - 상세 구현 명세: [`ELASTIC_CONTEXT.md`](./ELASTIC_CONTEXT.md)

10. **Phase 10: Standard Skill Ecosystem & JIT Prompt Assembly (Completed ✅)**
   - Antigravity / Claude Code 표준 규격 `SKILL.md` (YAML Frontmatter + Markdown) 엔진 구축 (`core/skill-loader.js`)
   - 자연어 질의 및 `[skill:name]` 태그 기반 Zero-Turn JIT 스킬 감지 및 프롬프트 주입 (`<active_skill>`)
   - 비활성 스킬 생태계 카탈로그 자동 인덱싱 (`<available_skills_catalog>`)
   - 5대 표준 빌트인 스킬 구축 (`code-edit`, `task-planner`, `git-workflow`, `system-diagnostics`, `code-review`)
   - 레거시 템플릿과의 100% 하위 호환 폴백 지원 및 토큰 2,100대 유지 검증 (`tests/test_skill_ecosystem.js`)

11. **Phase 11: Full TypeScript 100% Migration (Completed ✅)**
   - 하네스, 코어 엔진, 세션, 프롬프트, 도구, CLI 전 계층의 순수 TypeScript 마이그레이션 (`src/**/*.ts`).
   - 정적 타입 검사(`tsc --noEmit`) 0 오류 달성 및 `types/` 전용 d.ts 규격 정립.

12. **Phase 12: Clean Architecture & Subsystem Isolation (Completed ✅)**
   - **외부 설정 분리 (`config/`)**: 보안 정책(`harness-policy.json`), 모델 레지스트리(`models.json`), 프로파일 정의(`config/profiles/*.json`), 가드레일 마크다운(`guards/*.md`)을 `src/` 외부로 분리.
   - **에이전트 도구 일원화 (`src/agent-tools/`)**: 스킬북(`skillbook`)을 `agent-tools`로 개명하고 도구 로직(`index.ts`)과 파라미터 스키마(`skill.json`)를 동봉(Co-location).
   - **루트 타입 분리 (`types/`)**: `src/types/`를 루트 `types/`로 추출하여 소스 트리와 완전 격리.
   - **중앙 집중식 인프라**: `src/infra/paths.ts` 동적 루트 감지 및 `src/infra/fs-utils.ts` Windows-Safe 원자적 파일 쓰기.
   - **테스트 격리 (`tests/`)**: 모든 검증 테스트를 `tests/`로 이동.

13. **Phase 13: Kernel Layer & Plugin Subsystem (Completed ✅)**
   - `src/kernel/`: 의존성 주입 IoC 컨테이너 (`ServiceContainer` / `TOKENS`), 모듈 간 결합도를 낮추는 이벤트 버스 (`EventBus`), O(1) 레지스트리 (`Registry<T>`).
   - `src/plugins/`: 인메모리, 로컬 디렉터리, 외부 npm 패키지(`brain-plugin-*`) 플러그인 동적 로더 (`PluginLoader`) 및 매니페스트(`brain-plugin.json`) 검증.

14. **Phase 14: Command Registry & Domain Handlers (Completed ✅)**
   - 1,683라인의 모놀리식 슬래시 커맨드 분기(`slash-commands.ts`)를 선언적 도메인 라우팅 레지스트리(`src/commands/`)로 완전 분할 (`system`, `model`, `session`, `task`, `memory`, `skill`, `gateway`, `doctor`).

15. **Phase 15: Decomposed Engine Pipeline & Resilient Routing (Completed ✅)**
   - KISS 및 SOLID 원칙에 입각한 코어 파이프라인 분리: `AgentLoop`, `PlanCoordinator`, `ResponseDispatcher`.
   - 모델 서브시스템 분리: `CircuitBreaker`, `TpmPacer`, `FallbackRouter`.
   - 구조적 싱글톤 컨테이너 적용 및 하드코딩 패턴 제거.

16. **Phase 16: Hermes-Style Multi-Environment Deployment & Packaging (Completed ✅)**
   - `PACKAGE_ROOT`와 `USER_HOME`(`~/.brain`) 격리로 읽기 전용 npm 및 컨테이너 배포 완벽 지원.
   - 최초 실행 시 자동 온보딩 부트스트랩 (`src/infra/bootstrap.ts`).
   - 전역 실행 바이너리 (`bin/brain.js`, `bin/brain-gateway.js`) 및 원샷 실행 (`brain "<prompt>"`).
   - 시스템 환경 진단 닥터 (`brain doctor`).
   - 크로스 플랫폼 원라인 인스톨러 (`install.sh`, `install.ps1`), `Dockerfile`, `docker-compose.yml`, `scripts/brain-gateway.service`.
   - 33개 전체 통합 테스트 스위트 100% 샌드박스 격리 통과 (`pnpm run test:all`).

17. **Phase 17: Production AI Agent Backend Subsystem (Completed ✅)**
   - 멀티테넌트 인증 및 암호화 거버넌스 (`src/server/agent-backend/tenant/`): SHA-256 기반 API Key(`bk_live_...`) 안전 보관, 슬라이딩 윈도우 Rate Limiter, 월간 토큰 쿼터 제어, 무설정 개발 모드 우회.
   - 내구성 비동기 작업 큐 & 워커 풀 (`src/server/agent-backend/queue/`): `agent_jobs.db` (SQLite WAL) 기반 작업 영속화, 5개 동시성 제어, 실시간 스트리밍, Tier 4 비동기 HITL 동결 및 웹훅/API 승인 재개.
   - 분산 관측성 텔레메트리 (`src/server/agent-backend/telemetry/`): `traces.db` (SQLite WAL) 기반 Trace/Span 계층 트레이싱, Langfuse Ingestion 및 OpenTelemetry 표준 스키마 지원.
   - 무의존성 양방향 WebSocket 게이트웨이 (`src/server/agent-backend/websocket/`): 외부 의존성 제로의 순수 Node.js RFC 6455 웹소켓 게이트웨이 (`/v1/agent/ws`), 실시간 양방향 프롬프트 및 사고 스트림 통신.
   - 클라우드 격리 샌드박스 (`src/core/sandbox/drivers/cloud-driver.ts`): E2B, Modal, Firecracker 등 원격 컨테이너 격리 연동.
   - 33개 통합 테스트 스위트 100% 통과 및 상세 아키텍처 명세서 작성 ([`docs/AGENT_BACKEND.md`](./AGENT_BACKEND.md)).

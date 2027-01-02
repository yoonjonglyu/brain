<div align="center">
  <img src="../assets/dolls/aria-logo.png" alt="Brain × Aria — 청룡 엠블럼" width="96" />
</div>

# Brain 시스템 아키텍처 문서 인덱스 (v2.2.2)

> [시작 가이드](../../../docs/GETTING_STARTED.ko.md) | [전체 문서 허브](../../../docs/README.md) | [공식 웹사이트](https://archive.ryuislabs.com/brain/) | [게이트웨이 운영 가이드](./GATEWAY_OPERATIONS.ko.md) | 아키텍처 문서의 경로는 하네스 패키지를 기준으로 한다. 소스 레포에서는 `harness/brain`에 위치한다.

> **언어**: [ [English](./README.md) | 한국어 ]

**Brain**은 내 PC와 메신저(CLI · 웹 콕핏 · Telegram/Slack/Discord)에 상시 상주하며 장기 기억·직무/페르소나 프로파일·선택적 단일 하네스 자아 **Dolls (`Aria · 청룡`)**·24/7 자율 비서·안전 폐루프 RSI·XML 도구 실행을 하나로 결합한 **생체 모사형 로컬 퍼스트 퍼스널 AGI (J.A.R.V.I.S.) 하네스**입니다.

> *"느려도 정교하고 확실해야 한다. 경계가 선명한 시스템만이 오래 살아남는다."* — [`CORE_RULES.md`](./CORE_RULES.md)

<div align="center">
  <a href="./CORE_ARCHITECTURE_ATLAS.md">
    <img src="./assets/biomimetic-body-map.svg" alt="Brain Harness 인체 전신 계통 1:1 모형도" width="100%" />
  </a>
  <p><sub>이미지를 클릭하면 전체 <a href="./CORE_ARCHITECTURE_ATLAS.md">시각 아키텍처 아틀라스</a>(뇌 17개 부위 해부도 · 턴 신호 흐름 · Two-Zone 지도 · Kernel IoC DAG)를 볼 수 있습니다.</sub></p>
</div>

### 목적별 추천 읽기 경로

- **처음 시작하는 사용자 · 운영자**: [시작 가이드](../../../docs/GETTING_STARTED.ko.md) → [게이트웨이 운영 가이드](./GATEWAY_OPERATIONS.ko.md) → [MCP 가이드](./MCP.md) → [환경 설정](./CONFIG.md)
- **아키텍트 · 기여자**: [6대 코어룰](./CORE_RULES.md) → [코어 아키텍처 규격](./CORE_ARCHITECTURE.md) → [시각 아틀라스](./CORE_ARCHITECTURE_ATLAS.md) → [하네스 코어](./HARNESS.md) → [가드레일](./GUARDS.md)
- **자율 자아 & 월드모델**: [Dolls 아키텍처](./DOLLS_ARCHITECTURE.md) → [Doll 웹 표현](./DOLL_EMBODIMENT.md) → [용연 v2 도메인 분리 설계](../../../docs/YONGYEON_V2_DOMAIN_ARCHITECTURE.md) → [용연 아키텍처](../../../docs/YONGYEON_ARCHITECTURE.md)

---

## 🗺️ 문서 인덱스 (Documentation Index)

시스템 계층별 아키텍처와 상세 설계를 5개 카테고리로 분류해 관리합니다. 컴패니언 앱·모드·플러그인까지 포함한 모노레포 마스터 인덱스는 [`docs/README.md`](../../../docs/README.md)를 참고하십시오.

### 1. 코어 철학 · 룰 · 인지 아키텍처

| 문서 | 레이어 / 도메인 | 핵심 내용 |
| :--- | :--- | :--- |
| **[`CORE_RULES.md`](./CORE_RULES.md)** | **코어 엔지니어링 룰** | 6대 개발 철학 및 코어룰 (정확성 우선 · Two-Zone 복잡성 경계 · 경계막 무결성 · 검증된 인과 · 예정 슬롯 · 로컬 주권) |
| **[`CORE_ARCHITECTURE.md`](./CORE_ARCHITECTURE.md)** | **코어 설계 규격** | 생체 모사 대응표, 타입 기반 내부 계약, 경계면·Zone A/B 복잡성 규율, 미구현 예정 슬롯 구분 |
| **[`COGNITIVE_METHODOLOGY.md`](./COGNITIVE_METHODOLOGY.md)** | **인지 방법론 (v1 + 로드맵)** | v1 구현 완료(L0~L5 사다리, 동적 KV 아키타입, `CompletionGate`, 생체 반사) + Phase 4+ 로드맵(조건부 워크 메모리·판단 모델) |
| **[`MEMORY_AND_METHODOLOGY_TAXONOMY.md`](./MEMORY_AND_METHODOLOGY_TAXONOMY.md)** | **기억·상태·방법론 정밀 분류표** | `harness/brain` 코어 13개 SQLite DB·31개 테이블 기준 6대 직교 평면 전수 해부(`api`[지연 SaaS 포함]·`cockpit`·`live-control`은 `apps/` 분리 완료), Mermaid 그래프 4종 및 다이어트 의사결정 매트릭스 |
| **[`CORE_ARCHITECTURE_ATLAS.md`](./CORE_ARCHITECTURE_ATLAS.md)** | **시각 아키텍처 아틀라스** | 전신·뇌 해부도 1:1 SVG, 실제 모듈 역할 일치 점검표, 턴 신호 흐름·Two-Zone 지도·Kernel IoC DAG |
| **[`ADAPTIVE_CONTEXT_POLICY.md`](./ADAPTIVE_CONTEXT_POLICY.md)** | **설계 제안** | 실행 한계, 정보 보존 하한, 비용 예산 분리 및 검증·모노레포 전환 단계 |

### 2. 엔진 · 컨텍스트 · 상태 · 모델

| 문서 | 레이어 / 도메인 | 핵심 내용 |
| :--- | :--- | :--- |
| **[`HARNESS.md`](./HARNESS.md)** | **하네스 코어** | 단일 턴 실행 통제, 3단계 파이프라인, 토큰 버짓, 에러 규약 (**핵심 기준 문서**) |
| **[`ELASTIC_CONTEXT.md`](./ELASTIC_CONTEXT.md)** | **엘라스틱 컨텍스트 엔진** | Pull-First 카탈로그, 모델 기반 유동 예산, 관찰 자동 감쇠 및 사용자 입력 보존형 L1~L4 컴팩션 |
| **[`STATE.md`](./STATE.md)** | **상태 및 세션** | 3계층 메모리, 원자적(Atomic) 영속화, 동시성 락, 세션 수명주기 |
| **[`MODELS.md`](./MODELS.md)** | **모델 게이트웨이** | 다중 LLM 프로바이더 추상화, 지능형 라우팅, 장애 폴백 메쉬, 토큰/비용 계량 |
| **[`CONFIG.md`](./CONFIG.md)** | **환경 설정** | 5단계 계층형 오버라이드 사다리, Zod 부팅 검증, 시크릿 마스킹, 핫 리로딩 |
| **[`LOGGING.md`](./LOGGING.md)** | **관측성 및 로깅** | 분산 추적(Distributed Tracing), 보안 감사 로그(Audit), 실시간 메트릭 |
| **[`RSI_ARCHITECTURE.md`](./RSI_ARCHITECTURE.md)** | **RSI 자가개선 아키텍처** | Tier 0~3 불변/가변 경계, 5대 RSI 전용 도구(`self.inspect`/`proposePatch`/`promote`), Watchdog 롤백 및 로드맵 |
| [RSI 자기 인식 후속 설계](./methodology/09-self-awareness-and-rsi.md) | **초안** | 실효 기능 상태, 실행 영수증, 성공 오판 진단, 검증 가능한 개선 루프 |

### 3. 도구 · 프로토콜 · 페르소나 · 보안

| 문서 | 레이어 / 도메인 | 핵심 내용 |
| :--- | :--- | :--- |
| **[`SKILLBOOK.md`](./SKILLBOOK.md)** | **도구 실행 생태계** | 13대 아토믹 도구 라이브러리(`self`, `voice` 포함) 및 런타임 가상 샌드박스 |
| **[`HERMES_INTEGRATION.md`](./HERMES_INTEGRATION.md)** | **정밀 코드 패칭 엔진** | 퍼지 들여쓰기 앵커링 치환, 라인 단위 고속 패처(`replaceLinesAsync`), 구문 사후 검증 |
| **[`MCP.md`](./MCP.md)** | **MCP** | 프리셋, 전송 방식, 도구·리소스·프롬프트, 설정 및 진단 |
| **[`PROMPTS.md`](./PROMPTS.md)** | **프롬프트 엔지니어링** | XML 프로토콜 v2.3.0 조립기, 템플릿, 컨텍스트 주입 |
| **[`COMPONENTS.md`](./COMPONENTS.md)** | **컴포넌트 아키텍처** | 페르소나(Persona), 스킬(Skills), 템플릿(Templates), 지식(Knowledge) 표준화 |
| **[`ROLES.md`](./ROLES.md)** | **페르소나 시스템** | 역할별 권한, 허용 도구 선언, 특화 지침 |
| **[`GUARDS.md`](./GUARDS.md)** | **가드레일** | 보안 정책, Zero-Trust 필터링, Path Traversal 격리, 프롬프트 인젝션 방어 |
| **[`LIVE_SCENARIO_HARNESS.md`](./LIVE_SCENARIO_HARNESS.md)** | **실전 검증 아키텍처** | 일회용 실전 스테이징 샌드박스 격리, 비용·HITL 하드 캡, 6대 실전 시나리오(S1~S6), 리포트 규격 (설계 단계) |

### 4. 인터페이스 · 게이트웨이 · API · 자율 비서

| 문서 | 레이어 / 도메인 | 핵심 내용 |
| :--- | :--- | :--- |
| **[`APP.md`](./APP.md)** | **애플리케이션 프레임워크** | 에이전트 프로파일(전문가/캐릭터/도구), 다중 인터페이스(CLI/Web/API) 서빙 |
| **[`INTERFACES.md`](./INTERFACES.md)** | **사용자 인터페이스** | CLI 터미널(TTY/인터랙티브), Mission Control 웹 콕핏(Bento 뷰, RSI 콘솔, Live Inspector, 실시간 SSE), REST/WS UX |
| **[`I18N.md`](./I18N.md)** · **[모듈형 설계서](../../../docs/I18N_ARCHITECTURE.md)** | **i18n** | UI 언어 결정, 세션별 설정, 독립 응답 언어 선호, React 대비 Pure JSON 모듈화 및 `audit:i18n` |
| **[`AGENT_BACKEND.md`](./AGENT_BACKEND.md)** | **상용 에이전트 백엔드 (`apps/api` 통합)** | [`apps/api`](../../../apps/api/README.md) 내 선택형 멀티테넌트 SaaS 서브시스템 참고 명세 (`bk_live_...`, `agent_jobs.db`, 분산 텔레메트리, RFC 6455 웹소켓) |
| **[`GATEWAY.md`](./GATEWAY.md)** | **인그레스 게이트웨이** | 외부 API 게이트웨이, SSE/WebSocket 정규화, 텔레그램 승인 연동 |
| **[Action Deck 아키텍처](./ACTION_DECK_ARCHITECTURE.md)** | **Phase 1–6 구현 (미출시)** | 등록형 0-LLM 직접 실행, 멀티스텝 시퀀스, 프로필/실시간 SSE, Cron/Task 브릿지, 메신저·콕핏·용연 Work 연동 |
| **[커맨드 레지스트리](./COMMAND_REGISTRY.md)** | **현역 · 정본** | 동적 help, 명령 등록 및 메신저 메뉴 합성, typed Action Deck dispatch |
| **[`SECRETARY.md`](./SECRETARY.md)** | **24/7 자율 비서** | 24/7 상시 백그라운드 워커, 우선순위 태스크 큐(`tasks.db`), 자율 브리핑 원장 |
| **[`LIVE_VOICE_CONTROL_ARCHITECTURE.md`](./LIVE_VOICE_CONTROL_ARCHITECTURE.md)** | **음성 & 실시간 데스크톱 제어** | 1단계 로컬 음성/킬스위치 도구·스킬 및 2단계 Gemini Live 실시간 화면·음성 제어 프로토타입 |

### 5. 자율 자아 · Dolls · 용연 월드모델

| 문서 | 레이어 / 도메인 | 핵심 내용 |
| :--- | :--- | :--- |
| **[`DOLLS_ARCHITECTURE.md`](./DOLLS_ARCHITECTURE.md)** | **Dolls 자율 정체성 아키텍처** | 단일 하네스 자아(`dolls.db`), 결정론적 `IdentityCompiler`, 플러그형 드라이브, 유계 진화 엔진 및 전환형 채널 브리지 |
| **[Doll·Bot 아키텍처 (R1–R7)](./doll-bot/README.md)** | **R1–R7 구현 완료 (R3–R6 기본 OFF)** | 단일 마운트 자아·epoch 펜싱, `BotRole`/`ChannelBinding` 역할 격리, 인증 인바운드·콜백, `connectionId` 레지스트리·장애 격리, 전역·역할별 예산, 제한된 proactive outbox·감사, 검증된 경험·방법론 게이트 |
| **[`DOLL_EMBODIMENT.md`](./DOLL_EMBODIMENT.md)** | **Doll 웹 표현** | 상태 기반 모션 및 옵트인 로컬 음성 출력 |
| **[`YONGYEON_V2_DOMAIN_ARCHITECTURE.md`](../../../docs/YONGYEON_V2_DOMAIN_ARCHITECTURE.md)** | **용연 v2 도메인 분리 설계 (SSOT)** | `Play` / `Work` 독립 도메인 분리, `.yymod` 경계 통합, `Work → Play` 단방향 투영 브리지, 통합 `WorkItem`, 4-Shell UI |
| **[`YONGYEON_ARCHITECTURE.md`](../../../docs/YONGYEON_ARCHITECTURE.md)** | **용연 성역 & 월드모델** | 헤드리스 6구역 월드모델(`apps/yongyeon`), 1인칭 3D 수묵화 신사, `dolls.db` 심층 미러, `brain yongyeon` CLI 및 `yongyeon-bridge` 플러그인 |
| **[`YONGYEON_VIRTUAL_OFFICE.md`](../../../docs/YONGYEON_VIRTUAL_OFFICE.md)** | **용연 아지트 / 버추얼 오피스** | Phase 1–5 컴퍼니 운영, 14도구 MCP 게이트웨이, 협업실·DAG 및 `/mobile` PWA |
| **[`YONGYEON_MOD_PLATFORM_RFC.md`](../../../docs/YONGYEON_MOD_PLATFORM_RFC.md)** | **용연 모드 플랫폼 RFC** | 선언형 `.yymod` 스키마 v1, 권한 격리, 해시 저장소 및 창작자 카탈로그 |
| **[`WORLD_MODEL_DECISION_PLAN.md`](../../../docs/WORLD_MODEL_DECISION_PLAN.md)** | **월드모델 × 판단 모델** | 용연 What-if 롤아웃과 System 1 판단 모델 보정 루프 설계 |

---

## 📦 아카이브된 과거 설계 문서

설계 히스토리 참고용으로 보존되는 초기 구현 플랜입니다:
- [`archive/ASSISTANT_ARCHITECTURE.md`](./archive/ASSISTANT_ARCHITECTURE.md) — 초기 24/7 자율 비서 및 크론잡 아키텍처 설계안
- [`archive/CLI_MODERNIZATION_PLAN.md`](./archive/CLI_MODERNIZATION_PLAN.md) — Phase 1~4 CLI 명령어 및 `/setup` 마법사 최신화 플랜
- [Archive index and historical architecture documents](./archive/README.md)

---

## 🏗️ 메이저 버전 마일스톤 (Major Version Roadmap)

1. **Phase 1: 하네스 핵심 파이프라인 정립 (Completed ✅)**
   - 10단계 FSM 설계, 3단계 실행 파이프라인, 표준화된 DTO 및 에러 계층 도입.
2. **Phase 2: 엔진 통합 및 ReAct 루프 고도화 (Completed ✅)**
   - `BrainEngine` 단일화, 선언적 프로파일 오케스트레이터(`config/profiles/`), Tier 4 HITL 승인 브로커.
3. **Phase 3: 컨텍스트 버짓 매니저 및 4단계 점진적 컴팩션 (Completed ✅)**
   - 토큰 슬롯 계층 할당 및 4단계 점진적 컴팩션 엔진 (`src/core/context/budget.ts`).
4. **Phase 4: 멀티채널 서빙 및 모던 Web Dashboard (Completed ✅)**
   - 다크-글래스모피즘 웹 SPA (`apps/cockpit/public/`) 및 통합 조합형 HTTP/SSE API (`apps/api`, `port: 3199`).
5. **Phase 5: 24/7 비서 엔진 & 자율 프로젝트 오케스트레이션 (Completed ✅)**
   - 24시간 백그라운드 태스크 워커, 크론 스케줄러, 브리핑 원장.
6. **Phase 6: Google Research Harness² 2단계 재귀 아키텍처 완결 (Completed ✅)**
   - 8대 수정 가능 컴포넌트(c1..c8), Task-Level PPC 재귀, 영속적 도메인 라이브러리(`domain_library.db`).
7. **Phase 7: 통합 11대 아토믹 도구 생태계 구축 (Completed ✅)**
   - 아토믹 도구군 (`file`, `shell`, `editor`, `git`, `web`, `system`, `memory`, `task`, `cron`, `skill`, `clarify`).
8. **Phase 8: 정밀 코드 패칭 엔진 & 자가 수정 피드백 루프 (Completed ✅)**
   - 인라인 정밀 에디터, 라인 단위 패처, 자동 구문 사후 검증, Rich Error 피드백 루프.
9. **Phase 9: Elastic Context Engine & 모델 기반 컨텍스트 최적화 (Completed ✅)**
   - 의도 기반 3단계 컨텍스트 티어링, Pull-First 스킬/지식 카탈로그, 모델 스펙 기반 동적 예산 거버넌스.
10. **Phase 10: 표준 스킬 생태계 & JIT 프롬프트 어셈블리 (Completed ✅)**
    - 표준 `SKILL.md` 파서, 자연어 기반 Zero-Turn JIT 스킬 감지 및 프롬프트 주입.
11. **Phase 11: 순수 100% TypeScript 전면 마이그레이션 (Completed ✅)**
    - 정적 타입 검사(`tsc --noEmit`) 0 오류 달성 및 `types/` 전용 d.ts 규격 정립.
12. **Phase 12: 프로덕션 AI 에이전트 백엔드 서브시스템 (Completed ✅)**
    - 멀티테넌트 인증(`bk_live_...`), 내구성 비동기 작업 큐, 네이티브 RFC 6455 웹소켓 게이트웨이, 분산 텔레메트리.
13. **Phase 13: SSOT 하드코딩 정리 및 다국어 지원 체계 구축 (Completed ✅)**
    - `config/models.json` 선언적 프리셋, 동적 Safety Fallback 체인, 단일 진실 공급원(`version.ts`), 다국어 i18n 엔진.
14. **Phase 14: 멀티 게이트웨이 · 설정 마법사 · 실무 수요 확장 모듈 (Completed ✅)**
    - Telegram · Slack(Socket Mode) · Discord(Gateway WS v10) 채널/스레드 세션 격리, 대화형 `brain gateway setup` 마법사, `CostLedger`(`budget.db`) + `/budget`, Anthropic 네이티브 `/v1/messages` + Ollama 자동 탐지, 체크포인트 Diff(`/rewind diff`), 발신자 RBAC + `audit.db`, 무의존성 MCP Client(`/mcp`), HMAC 인바운드 웹훅 + `/recipe`.
15. **Phase 15: 스마트 HITL · 무압축 가드레일 · 모델 기반 유동 컴팩션 · 5대 불변 원칙 검증 (v2.0.2–2.0.3, Completed ✅)**
    - Pull-First 스킬/지식 카탈로그, 무압축 불변 `<system>` 가드레일, 사용자 입력 보존 L4 컴팩션, 모델 기반 유동 예산/컴팩션, 스마트 HITL(`manual`/`auto`/`turbo` + `/yolo` + 4선택지 승인 범위 + Hardline Blocklist SSOT), 웹 채팅 전송 큐, 5대 불변 원칙 자동 검증 (**48개 헤르메틱 테스트 스위트**).
16. **Phase 16: 퍼스널 AGI (J.A.R.V.I.S.) 브랜딩 · 캐릭터 & 프로파일 스튜디오 · 텔레그램 실시간 진행률 수정 (v2.0.4, Completed ✅)**
    - CLI·웹 콕핏·문서 전반의 Personal AGI (J.A.R.V.I.S.) 브랜딩 통일, 사용자 커스텀 프로파일 CRUD(`~/.brain/profiles`), **Character & Profile Studio**(AI 한 줄 캐릭터 생성 `/profile forge` + SillyTavern/RisuAI Character Card v2 가져오기/내보내기 + 웹 콕핏 풀 페르소나 에디터 및 즉시 첫 인사 시작), 텔레그램 실시간 진행률 `result.message_id` 수정.
17. **Phase 17: 원격 데스크톱 고도화 · 창 없는 대화형 게이트웨이 · 글로벌 워크스페이스 · 품질 기준선 확립 (v2.0.5, Completed ✅)**
    - `DesktopSessionProbe` Session 0 감지, `AppCatalog` 기반 검증된 Windows 앱 탐색·실행(`findAppsAsync`/`openAppAsync`), `/desktop snap` 및 텔레그램 `sendPhoto` 이미지 전송, Telegram·Slack·Discord 3버튼 HITL 범위(`Once`/`Session`/`Reject`) 및 RBAC·미디어/중복제거/진행률 패리티, 창 없는 `wscript.exe` Interactive Logon Task(`brain gateway startup`, `Priority=4`), `SSRF Guard`(`src/guards/ssrf-guard.ts`), `src/infra/defaults.ts` SSOT 통합, Hermes 스타일 글로벌 `~/.brain/workspace` 기본 루트 및 세션별 `/cd` 격리, 24시나리오 Golden Eval(`pnpm run eval`), 프로덕션 `dist/` CLI 스모크 테스트(`pnpm run test:smoke`), Web UI 정합성 검증 및 **55개 헤르메틱 테스트 스위트** 달성.
18. **Phase 18: 안전 폐루프 자가개선 RSI-1~4 · 절전 복귀형 크론 고도화 (v2.0.6, Completed ✅)**
    - 크론 기본 `catchUpPolicy: 'run_once'` 및 절전 복귀 시계 점프 감지, TCB 4단계 불변·가변 경계(`config/rsi-boundary.json` + `SelfBoundaryGuard`), 12번째 내장 도구 `self`(`inspectSelfAsync`, `proposePatchAsync`, `promoteProposalAsync`, `migrateStateAsync`), Worktree 격리 수술실 + `/rsi` 커맨드, `GatewayWatchdog` 자동 롤백, `RsiStateMigrator` 온라인 백업/복원, Tier 2 `~/.brain/` 오버레이 분리(`RsiOverlayManager`), `RsiUpdateReconciler` 업스트림 자동 졸업(`superseded`)/재적응(`needs_readapt`) 및 **59개 헤르메틱 테스트 스위트** 달성.
19. **Phase 19: Stateless · 시각 인지 크론 및 Mission Control 웹 콕핏 고도화 (v2.0.6, Completed ✅)**
    - `<runtime_environment>` 내 `now`/`tz`/`default_deliver` 실시간 주입 및 반복 크론 기본 Stateless 실행 전환(`metadata.retainHistory: true` 옵트인), Zero-build 중앙 `BrainStore`, `/v1/events/stream` SSE 텔레메트리, Mission Control Bento 오버뷰(서킷 브레이커 메시·SVG 예산 게이지·크론 제어), `RSI Console`, 우측 `Live Agent Inspector`(`Ctrl+I`), 멀티 세션 전환기 및 `Ctrl+K` 커맨드 팔레트 탑재.
20. **Phase 20: 단일 하네스 Dolls (`Aria`), 라이브 E2E 안정화 및 포커스 보존 컴팩션 (v2.0.7, Completed ✅)**
    - 선택적 단일 하네스 자율 정체성 `Dolls`(`docs/DOLLS_ARCHITECTURE.md`, `dolls.db`, `/doll`, 웹 `#/dolls`, 승인된 청룡 엠블럼 `assets/dolls/aria-logo.png`), fail-closed `dollAllowedTools` Heartbeat 샌드박스 + 경량 `chat` 실행(`~86%` 토큰 절감), 텔레그램 직렬 큐·Safe HTML·명령어 메뉴 동기화, 30분 영구 오류 모델 격리 & 동적 폴백, 슬래시 플래그 포워딩 & 중첩 XML `<args>` 보안 수정, 병렬 읽기 관찰 보존, 포커스·앵커 보존 `/compact` 및 **64개 헤르메틱 테스트 스위트** 달성.
21. **Phase 21: 아리아 SD 비주얼 컴패니언, AI 서비스 API, 벤더 동기화 및 RSI 런타임 진단 (v2.0.8, Completed ✅)**
    - 7종 `512×512` 투명 아리아 SD 스티커 팩(`assets/dolls/stickers/`, `apps/cockpit/public/stickers/`), 0-토큰 표정 매핑 + 일상 0-도구 억제·`90s` 턴간 쿨다운 정책(`expressive`/`milestone`/`quiet`, `/doll density`, Telegram `sendSticker`, SSE `agent_activity`), OpenAI 호환 멀티모달 AI 서비스 API(`POST /v1/chat/completions`, `POST /v1/images/generations`) + `TtlLruCache`, 역량 기반 동적 라우팅 · `/model sync` 벤더 카탈로그 동기화, 스킬·플러그인/MCP 거버넌스, `GatewayProgressStreamer` 중복 edit 억제, `CircuitBreaker` 503 지수 백오프 및 `self.inspectSelfAsync()` 런타임 로그·아키텍처 인트로스펙션 탑재.
22. **Phase 22: 백업·이관 · 자가인식 · 경로 선택 · 런타임 위생 · 프로바이더 중립 온보딩 (v2.0.9, Completed ✅)**
    - 단일 `.tar.gz` 백업/검증/이관/리셋/안전 제거(`src/infra/backup/`), `SelfConfigRegistry` + `settings.json` 영구 오버레이 + 전 운영 프로필 `self` 개방 + `brain-self-guide`, `BRAIN_DATA_DIR` 테스트 모드 분리 및 설치/설정 경로 선택(`install.ps1`/`install.sh`/`brain init`/`/setup 9`), `buildStamp` 구 빌드 게이트웨이 감지 · `/update plan` · `doctor --fix` 스크래치 24h TTL 회수기 · IPv4 우선 Telegram 백오프, 테이블 기반 `schemaVersion` 마이그레이션(`anthropic` 엔드포인트 + `providerDefaults` + `"auto"` 자동 매칭), `/skills list-modified` 및 **78개 헤르메틱 테스트 스위트** 달성.
    - **다음 로드맵 (v2.1.0+)**: Skydive 스타일 실시간 음성인식 조작 고도화(STT/TTS), Computer Use 심화, DOLL 시스템 개선.

### v2.1.0 — 생체 모사 아키텍처 · Invariant #6 · 감각 반사 회로

- **코어 엔지니어링 룰 & 시각 아틀라스**: RyuisLabs 6대 코어룰([`CORE_RULES.md`](./CORE_RULES.md)) 성문화 및 인체 전신·뇌 17개 부위 1:1 해부도 SVG 아틀라스([`CORE_ARCHITECTURE_ATLAS.md`](./CORE_ARCHITECTURE_ATLAS.md)) 추가.
- **타입 기반 내부 프로토콜 경계 (Invariant #6)**: `src/core/` 내부 레거시 XML 래퍼 완전 제거, 순수 TypeScript DTO 유통 및 LLM 경계 직렬화 CI 잠금(`tests/core/invariants.test.ts`), Zone B 헬퍼 모듈 6종 분리.
- **통각(Nociception) & 고유수용감각(Proprioception) 회로 통합**: 멀티턴 세션 피로 누적계(`src/core/engine/fatigue-monitor.ts`)와 실시간 호스트 CPU/RAM/WAL/지연 계측(`src/infra/telemetry/index.ts`) 구현 및 병렬 도구 동시성 상한, 호스트 부하 시 컨텍스트 압축 반사, LLM 실패 지연 계측, `/status` 실시간 리포트 연결.

### v2.0.11 릴리스 주요 개선

- `asharyu-design-react@1.0.0` + `asharyu-design-token@2.1.2` 기반 공식 제품 웹사이트 & 한/영 문서 허브(`apps/website`) GitHub Pages 배포.
- 한/영 온보딩 마법사(`brain init` / `brain setup`), Windows/POSIX 설치 UX 및 시작 가이드 고도화.
- 클래식 웹 콕핏 스크립트 빌드 수정(`tsconfig.build.json` + `post_build.js` + `web-ui-parity.test.ts` 회귀 가드).
- 음성 STT 안정화: Gemini 오디오 404 자동 폴백(`gemini-3.5-flash-lite` → `gemini-3.8-flash`) 및 Windows 로컬 `BRAIN_STT_CMD` UTF-8 환경 주입.
- 동적 플러그인/MCP 범용 자동 라우팅(`extractDynamicToolTokens()`), MCP `initialize` 타임아웃 상향(Stdio `60s` / HTTP `30s`, `initTimeoutMs` 오버라이드), 프로필 `traits.language` 제거(`/locale` · `/locale response`로 일원화).
- 프롬프트/런타임 캐싱 정렬 및 경량화: `<user_request>` 정적→가변 배치(`<runtime_environment now="...">`를 `<user_input>` 직전으로 이동, 동적 장면 `<current_scene>`을 `<system>`에서 분리), `<skill_library>` · `<pull_catalog><tools>` 알파벳 고정 정렬, 3종 Pull 카탈로그를 `<pull_catalog>`(`tools`/`skills`/`memory`)로 통합, 단방향 `<tool_feedback>`/`<system_feedback>` 분리, 가드레일(`agent.md`/`coding.md`)·비캐릭터 프로필 경량화(말투·인격은 `<doll_identity>` 위임) 및 루프 밀도/히스토리 감쇠·빈 `<context_layer>` 생략, Google Gemini(`cachedContentTokenCount`)·OpenAI 호환(`prompt_tokens_details.cached_tokens`) `tokens.cached` 계측 연동, `skillLoader.ensureFresh()` `1.5s` 런타임 스로틀.

### v2.0.10 안정성 보완

도구 하이드레이션과 실행 권한 분리, TTL 만료, HITL 실행 복구 표식 및 RSI 단축 명령의 최신 동작은 [Elastic Context](ELASTIC_CONTEXT.md), [보안](GUARDS.md), [상태](STATE.md), CHANGELOG를 참고하십시오.

### Current release v2.2.2 / 현재 릴리스

Action Deck(Phase 1–6), Dolls R1–R7 & 컴패니언 모드, 음성 `edge-tts` 자동 설치·`/voice` UX, 데이터 보존 클린 업데이트, 다중 프로바이더 자동 모델 라우팅·AI 어드바이저·통합 Thinking Effort 내역은 [v2.2.2 변경 이력](../CHANGELOG.md#222---2027-01-03)을 참고하세요.

### Previous release v2.2.1

See [v2.2.1 changelog](../CHANGELOG.md#221---2026-12-31) for execution, recovery, model and packaging hardening.

### v2.2.0 verified baseline / 검증 기준선

- **인지 방법론 커널 v1 · 독립 앱 분리 · 모듈형 i18n · 용연 v0.2.0**: 동적 Key-Value 인지 방법론 커널(`CompletionGate` + 생체 반사 폐루프), 2단계 기억 다이어트(`CacheManager` 폐기), 독립 워크스페이스 앱 분리(`apps/api`, `apps/gateway`, `apps/cockpit`, `apps/live-control`, `apps/yongyeon` **v0.2.0** `Play`/`Work` 도메인 분리 및 4-Shell UI), 5개 표면 Pure JSON 모듈형 i18n 및 CI `audit:i18n` 래칫, 코어 **110** + 앱 **27** + 용연 **124** 테스트, Golden Eval **30/30**.

- **P0/P1 보안 · 실행 영수증 · Agent Identity · RedMonk 2027 대응**: 동적 식별자 하드닝(`safe-identifiers.ts`), 문맥 인식 셸 정책(`command-prefixes.ts` + `command-classifier.ts`, `ws=` 승인 그랜트, 옵트인 `BRAIN_SANDBOX_SHELL=true`), 아웃바운드 이그레스 가드(`egress-guard.ts`), SHA-256 무결성 락파일(`/doctor --lock-integrity|--verify-integrity`), `tool_executions.db` 통합 실행 영수증(`/receipt`, `GET /v1/dashboard/receipts`) + 실시간 토큰 미터, 스코프 제한 단기 Agent Identity(`/identity`), 판단 중심 이식 스킬 12종 + `AGENTS.md` 와이어 경계 브릿지, 레거시 `/gate`·`/recipe`·`/harness2` 제거(`DomainLibrary`를 `/memory domains|guidance|reflect` · `/v1/memory/domains*`로 이관), **120개** 헤르메틱 테스트 슈트, **30시나리오** `--baseline` Golden Eval.
- **14개 내장 프로바이더 & 호스트 자원 모니터**: Model Taxonomy v2, 벤더 카탈로그 동기화·보강, 전 채널 통합 음성(`voice.tts.*`/`voice.channels.*`), 모듈형 호스트 자원 계측(`GET /v1/dashboard/resources`, `GET /v1/desktop/resources`, `/desktop resources`).
- [Adaptive BASIC model routing / 기본 적응 실행](MODELS.md), [runtime setting](CONFIG.md), [desktop observation and gateway](GATEWAY.md).
- [Voice Phase 1 and Phase 2 prototype / 음성 구현 범위](LIVE_VOICE_CONTROL_ARCHITECTURE.md), [work and character profiles](ROLES.md), [공식 번들 플러그인 10종](../../../plugins/README.md).
- [MCP 설치·운영](MCP.md), [UI와 응답 언어 설정](I18N.md), [게이트웨이 중단 범위](GATEWAY.md).
- [변경 이력](../CHANGELOG.md) 및 [Live Scenario Harness](LIVE_SCENARIO_HARNESS.md)(설계 단계, 미구현). 적응형 컨텍스트 정책은 구현된 BASIC 라우팅과 별도의 설계 제안입니다.

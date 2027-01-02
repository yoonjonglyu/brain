# Brain Workspace Documentation Hub

> **A local-first, biomimetic Personal AGI harness** — *"Precision and certainty over speed. Boundaries define integrity."*  
> 전체 프로젝트 규모 확장에 따라 문서를 **5대 축(Pillar)**으로 분류하고 상호 링크한 마스터 인덱스입니다. 기존 파일 경로는 외부·웹사이트 링크 호환성을 위해 그대로 유지합니다.

### 목적별 빠른 읽기 경로
- **처음 시작 · 운영:** [시작 가이드 (KO)](GETTING_STARTED.ko.md) / [EN](GETTING_STARTED.md) → [게이트웨이 운영](../harness/brain/docs/GATEWAY_OPERATIONS.ko.md) → [환경 설정](../harness/brain/docs/CONFIG.md) → [MCP 가이드](../harness/brain/docs/MCP.md)
- **코어 아키텍처 · 인지:** [6대 코어룰](../harness/brain/docs/CORE_RULES.md) → [코어 아키텍처](../harness/brain/docs/CORE_ARCHITECTURE.md) → [시각 아틀라스](../harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md) → [인지 방법론](../harness/brain/docs/COGNITIVE_METHODOLOGY.md) → [기억·방법론 분류표](../harness/brain/docs/MEMORY_AND_METHODOLOGY_TAXONOMY.md)
- **용연 · 모드 · 월드모델:** [용연 v2 도메인 분리 설계](YONGYEON_V2_DOMAIN_ARCHITECTURE.md) → [모드 플랫폼 RFC](YONGYEON_MOD_PLATFORM_RFC.md) → [버추얼 오피스/컴퍼니](YONGYEON_VIRTUAL_OFFICE.md) → [앱 README](../apps/yongyeon/README.md)

---

## Pillar 1 — 시작 · 설치 · 운영 (Onboarding & Operations)

| 문서 | 상태 | 핵심 내용 |
| :--- | :--- | :--- |
| [Getting Started (English)](GETTING_STARTED.md) | Active | 설치부터 REPL, Web Cockpit, 24/7 Gateway, 로컬 STT, 용연까지 2분 안내 |
| [시작 가이드 (한국어)](GETTING_STARTED.ko.md) | Active | 한국어 온보딩 마법사·콕핏·게이트웨이·로컬 STT·용연 실행 안내 |
| [Gateway Operations (EN)](../harness/brain/docs/GATEWAY_OPERATIONS.md) · [한국어](../harness/brain/docs/GATEWAY_OPERATIONS.ko.md) | Active | 24/7 Telegram/Slack/Discord 데몬 운영·복구·HITL 승인 |
| [Action Deck architecture](../harness/brain/docs/ACTION_DECK_ARCHITECTURE.md) | Implemented (Phases 1–5, unreleased) | 무모델 직접 실행, 선택적 LLM과 메신저/콕핏 연결 |
| [Command registry](../harness/brain/docs/COMMAND_REGISTRY.md) | Active | 단일 등록 정의·동적 help·Gateway 메뉴·권한 경계 |
| [Configuration (`CONFIG.md`)](../harness/brain/docs/CONFIG.md) | Active | 5단계 계층형 설정 오버라이드, Zod 부팅 검증, 시크릿 마스킹 |
| [MCP (`MCP.md`)](../harness/brain/docs/MCP.md) | Active | 카탈로그, stdio/HTTP 전송, 도구·리소스·프롬프트 진단 |
| [i18n (`I18N.md`)](../harness/brain/docs/I18N.md) | Active | UI 로케일, 세션별 응답 언어 선호 및 적용 범위 |
| **[모듈형 i18n & Locale 아키텍처](I18N_ARCHITECTURE.md)** | **구현 완료 (Phase 0–4 · CI 래칫)** | React 19 · `asharyu-design-react` 이관 대비 Pure JSON 사전, `brain_locale` 통일, `audit:i18n` 게이트 |

## Pillar 2 — 코어 하네스 & 인지 아키텍처 (Brain Core & Cognitive Methodology)

전체 서브시스템 상세 목록은 [Brain Harness 문서 인덱스 (EN)](../harness/brain/docs/README.md) · [한국어](../harness/brain/docs/README.ko.md)에서도 볼 수 있습니다.

| 문서 | 상태 | 핵심 내용 |
| :--- | :--- | :--- |
| [Core Engineering Rules (`CORE_RULES.md`)](../harness/brain/docs/CORE_RULES.md) | Active | 6대 코어 엔지니어링 룰과 RyuisLabs 설계 철학 |
| [Core Architecture (`CORE_ARCHITECTURE.md`)](../harness/brain/docs/CORE_ARCHITECTURE.md) | Active | 생체 모사 1:1 매핑, Invariant #6 타입 계약, Two-Zone 복잡성 경계 |
| [Visual Architecture Atlas (`CORE_ARCHITECTURE_ATLAS.md`)](../harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md) | Active | 전신·뇌 17부위 해부도 SVG, 신호 흐름, Two-Zone 지도, Kernel IoC DAG |
| [Cognitive Methodology (`COGNITIVE_METHODOLOGY.md`)](../harness/brain/docs/COGNITIVE_METHODOLOGY.md) | **v1 구현 완료 + Phase 4+ 로드맵** | L0–L5 사다리, 동적 KV 아키타입, `CompletionGate`, 조건부 워크 메모리·판단 모델 로드맵 |
| [Memory & Methodology Taxonomy](../harness/brain/docs/MEMORY_AND_METHODOLOGY_TAXONOMY.md) | Active | 13개 코어 SQLite DB · 31개 테이블 6평면 정밀 해부 및 다이어트 매트릭스 |
| [Harness Core (`HARNESS.md`)](../harness/brain/docs/HARNESS.md) | Active | 단일 턴 제어, 3단계 파이프라인, 토큰 버짓, 에러 계약 |
| [Guards (`GUARDS.md`)](../harness/brain/docs/GUARDS.md) | Active | Zero-Trust 필터링, Path Traversal 격리, SSRF/Egress·셸 정책 |
| [State (`STATE.md`)](../harness/brain/docs/STATE.md) | Active | 3계층 메모리, 원자적 영속화, 세션 수명주기 |
| [Elastic Context (`ELASTIC_CONTEXT.md`)](../harness/brain/docs/ELASTIC_CONTEXT.md) | Active | Pull-First 카탈로그, 모델 기반 동적 예산, L1–L4 컴팩션 |
| [Models (`MODELS.md`)](../harness/brain/docs/MODELS.md) | Active | 14개 프로바이더 추상화, 자동 sync/enrich/256토큰 스마트 프로브, 세대·프리뷰 인식 라우팅, 종류별 정렬, 폴백 메쉬, 비용 계량 |
| [Prompts (`PROMPTS.md`)](../harness/brain/docs/PROMPTS.md) | Active | XML 프로토콜 v2.3.0 조립기, `<methodology>`, 캐시 친화 정렬 |
| [Skillbook (`SKILLBOOK.md`)](../harness/brain/docs/SKILLBOOK.md) | Active | 13대 아토믹 도구(`self`, `voice` 포함) 및 가상 샌드박스 |
| [RSI Architecture (`RSI_ARCHITECTURE.md`)](../harness/brain/docs/RSI_ARCHITECTURE.md) | Active | Tier 0–3 경계, Worktree 수술실, Watchdog 롤백, 오버레이 동기화 |
| [RSI 자기 인식 후속 설계](../harness/brain/docs/methodology/09-self-awareness-and-rsi.md) | Draft | 효과 증거, 상태 인식, 진단·검증 및 개선 폐루프 |
| [Live Scenario Harness](../harness/brain/docs/LIVE_SCENARIO_HARNESS.md) | Planned | 실전 스테이징 샌드박스 검증 규격 (미구현) |

## Pillar 3 — 자아(Dolls) · 월드모델 · 용연(Yongyeon) · 모드 플랫폼

| 문서 | 상태 | 핵심 내용 |
| :--- | :--- | :--- |
| **[용연 v2 도메인 분리 아키텍처](YONGYEON_V2_DOMAIN_ARCHITECTURE.md)** | **구현 완료 (Phase 0–2B · SSOT)** | **`Play` / `Work` 독립 도메인 분리, `.yymod` 경계 통합, `Work → Play` 단방향 투영 브리지, 통합 `WorkItem`, 4-Shell UI** |
| **[Doll · Bot · 용연 통합 및 모바일 커맨더 설계서](DOLL_BOT_YONGYEON_UNIFIED_PLAN.md)** | **구현 완료 (Phase 1–4)** | **`BotRole`·Companion·통합 TTS 브리지, Openbot형 모바일 커맨더(`/mobile` 3탭 + Gateway `/bot`), 2D/3D 오피스 투영, 보안·계약 고정** |
| **[Asharyu 디자인 시스템 통합 전환 설계서](REACT_ASHARYU_MIGRATION_PLAN.md)** | **Blueprint (Wave 1 대기)** | **`asharyu-design-web@1.1.0` (Zero-Build 권장) + `asharyu-design-react@1.1.0` (선택) · `asharyu-design-token@2.1.3` 기준 Web Cockpit · Yongyeon 전환 계획** |
| [용연(龍淵) 기존 아키텍처 설계서](YONGYEON_ARCHITECTURE.md) | Implemented (v0.4–v0.5) | 헤드리스 6구역 월드모델, 3D 수묵 신사, `dolls.db` 미러, VRM 아바타·모션 |
| [용연 아지트 / 버추얼 오피스](YONGYEON_VIRTUAL_OFFICE.md) | Implemented (Phase 1–5) | 컴퍼니 운영(권한 3단계·큐·감사·Skill/Routine·핸드오버), MCP 14도구, `/mobile` PWA |
| [용연 모드 플랫폼 RFC v0.3](YONGYEON_MOD_PLATFORM_RFC.md) | Implemented (P0–P3) | 선언형 `.yymod` 스키마·보안·해시 저장소·카탈로그·무료/유료 모델 |
| [용연 모드 제작 가이드](../apps/yongyeon/docs/MOD_CREATOR_GUIDE.md) | Active | `.yymod` 스캐폴딩·검증·패키징 크리에이터 매뉴얼 |
| [용연 모듈화 및 확장 설계서](YONGYEON_MODULARIZATION_PLAN.md) | Implemented (Phase 1–3) | 129개 JS 모듈 · 725줄 미만 · 0 사이클 · 0 디렉터리 상호 의존 달성 기록 |
| [Dolls Architecture](../harness/brain/docs/DOLLS_ARCHITECTURE.md) | Active | 단일 하네스 자율 정체성(`dolls.db`), `IdentityCompiler`, 드라이브·진화 |
| [Doll Embodiment](../harness/brain/docs/DOLL_EMBODIMENT.md) | Active | 옵트인 상태 기반 모션 및 로컬 음성 출력 |
| [World Model × Decision Model Plan](WORLD_MODEL_DECISION_PLAN.md) | Active | What-if 롤아웃과 System 1 판단 모델(`Jev`) 보정 루프 설계 |
| [google/GNM Integration Review](GNM_INTEGRATION_REVIEW.md) | Active | 모션 리타게팅 및 옵트인 실시간 표정 미러링 사이드카 검토 |

## Pillar 4 — 컴패니언 앱 & 플러그인 생태계 (Companion Apps & Plugins)

| 문서 | 대상 | 핵심 내용 |
| :--- | :--- | :--- |
| [Monorepo Architecture](MONOREPO.md) | Workspace | 모노레포 패키지 경계 및 전환 기준 |
| [Apps Overview](../apps/README.md) | `apps/*` | 6개 컴패니언 앱 요약 및 실행 명령 |
| [Unified API (`apps/api`)](../apps/api/README.md) · [SaaS 명세](../harness/brain/docs/AGENT_BACKEND.md) | `@ryuis-brain/api` | 조합형 HTTP/SSE/WS/OpenAI-호환/선택형 멀티테넌트 SaaS API (`:3199`) |
| [Web Cockpit (`apps/cockpit`)](../apps/cockpit/README.md) · [UI 명세](../harness/brain/docs/INTERFACES.md) | `@ryuis-brain/cockpit` | Zero-build Mission Control SPA (`:3198` 또는 `brain serve` 임베드) |
| [Gateway (`apps/gateway`)](../apps/gateway/README.md) · [구조 명세](../harness/brain/docs/GATEWAY.md) | `@ryuis-brain/gateway` | 독립 24/7 메신저(Telegram/Slack/Discord) 및 IPC 데몬 |
| [Live Control (`apps/live-control`)](../apps/live-control/README.md) · [음성 명세](../harness/brain/docs/LIVE_VOICE_CONTROL_ARCHITECTURE.md) | `@ryuis-brain/live-control` | Gemini Live 실시간 음성·화면 스트리밍 브리지 (`:3200`) |
| [Official Website (`apps/website`)](../apps/website/README.md) | `apps/website` | `asharyu-design-react` 기반 공식 제품·한/영 문서 웹사이트 |
| [Yongyeon App (`apps/yongyeon`)](../apps/yongyeon/README.md) | `@ryuislabs/yongyeon` | 3D 수묵 성역 · 2D 오피스 · Aria Live Studio · `.yymod` CLI (`:3299`) |
| [Plugins Overview (`plugins/`)](../plugins/README.md) | `plugins/*` | Plugin SDK 및 10종 공식 번들 플러그인(`yongyeon-bridge` 포함) |

## Pillar 5 — 설계 제안 & 아카이브 (Proposals & Archive)

| 문서 | 상태 | 핵심 내용 |
| :--- | :--- | :--- |
| [Adaptive Context Policy Proposal](../harness/brain/docs/ADAPTIVE_CONTEXT_POLICY.md) | Proposal | 실행 한계·정보 보존 하한·비용 예산 분리 설계 제안 |
| [Harness Modularization Plan](HARNESS_MODULARIZATION_PLAN.md) | Historical snapshot | 2026-12-29 완료 단계의 기록; 기존 링크 호환을 위해 경로 보존 |
| [Dec 31 Harness audit](harness-audit-2026-12-31/README.md) | Dated audit & remediation record | 원래 감사와 개별 재검토 이력; 현재 구현과 구분 |
| [Archive Index (`archive/README.md`)](../harness/brain/docs/archive/README.md) | Archived | 초기 아키텍처·CLI 개편·Harness² 구현 이력 문서 모음 |

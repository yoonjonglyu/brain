<div align="center">
  <img src="https://raw.githubusercontent.com/yoonjonglyu/brain/main/harness/brain/assets/dolls/aria-logo.png" alt="Brain × Aria — 청룡 엠블럼" width="144" />
  <h1>Brain — 퍼스널 AGI 하네스 & 자율 Doll 런타임</h1>
  <p><strong>단일 로컬-퍼스트 실행 하네스 · 선택적 장착형 자율 정체성 (Aria · 청룡 소녀)</strong></p>
  <p><em>"느려도 정교하고 확실해야 한다. 경계가 선명한 시스템만이 오래 살아남는다."</em></p>
</div>

<p align="center">
  <a href="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml">
    <img src="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml/badge.svg" alt="CI Status">
  </a>
  <img src="https://img.shields.io/badge/Language-TypeScript_5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.12-339933?logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Harness_%C3%97_Doll-Aria_(%EC%B2%AD%EB%A3%A1)-0EA5E9" alt="Harness x Doll">
  <img src="https://img.shields.io/badge/Protocol-Brain_XML_v2.3.0-0284C7" alt="Protocol">
  <img src="https://img.shields.io/badge/Tests-120_Hermetic_Suites-10B981" alt="Tests">
  <img src="https://img.shields.io/badge/i18n-English_%7C_한국어-2ECC71" alt="i18n">
  <img src="https://img.shields.io/badge/License-GPL--3.0-blue.svg" alt="License">
</p>

<p align="center">
  <b>언어:</b> <a href="README.md">English</a> | 한국어 ·
  <a href="docs/CORE_RULES.md">코어룰</a> ·
  <a href="docs/CORE_ARCHITECTURE.md">코어 아키텍처</a> ·
  <a href="docs/CORE_ARCHITECTURE_ATLAS.md">아키텍처 아틀라스</a> ·
  <a href="docs/README.ko.md">문서 인덱스</a>
</p>

> **Brain**은 내 PC와 메신저(CLI · Mission Control 웹 콕핏 · 텔레그램/슬랙/디스코드)에 상시 상주하며 생각하고 실행하는 **로컬 퍼스트 퍼스널 AGI (J.A.R.V.I.S.) 하네스**입니다.
>
> 코어 실행 엔진(XML 프로토콜 v2.3.0, 12대 아토믹 도구, 모델 기반 유동 컴팩션, 스마트 HITL, 안전 폐루프 RSI, 24/7 자율 비서) 위에 **선택적 단일 자아 `Dolls` (`아리아 · 청룡 수호자`)**를 장착할 수 있으며, 미장착 시 **Zero Core Coupling(추가 토큰·DB I/O 0)**을 보장합니다.

> 소스 개발: 이 패키지는 Brain 워크스페이스의 `harness/brain`에 있으며 아래 디렉터리 설명은 패키지 기준이다. [게이트웨이 운영 가이드](docs/GATEWAY_OPERATIONS.ko.md)

---

## 📑 목차 (Table of Contents)

- [하네스 × 장착형 Doll 정체성 (Aria · 청룡)](#-하네스--장착형-doll-정체성-aria--청룡)
- [주요 기능](#-주요-기능)
- [시스템 아키텍처](#-시스템-아키텍처)
- [빠른 시작](#-빠른-시작)
- [프로젝트 디렉터리 구조](#-프로젝트-디렉터리-구조)
- [대화형 CLI 및 슬래시 명령어](#-대화형-cli-및-슬래시-명령어)
- [웹 대시보드 및 REST API](#-웹-대시보드-및-rest-api)
- [환경 설정 및 모델 제공자](#-환경-설정-및-모델-제공자)
- [다국어 지원 (i18n)](#-다국어-지원-i18n)
- [테스트 및 품질 보증](#-테스트-및-품질-보증)
- [기여하기](#-기여하기)
- [라이선스](#-라이선스)

---

## 🐉 하네스 × 장착형 Doll 정체성 (Aria · 청룡)

Brain은 **하네스(실행 엔진·도구·기억·가드레일)**와 그 위에 얹히는 **직무 프로파일**, **캐릭터 챗**, **단일 하네스 장착 자아 `Dolls`**를 명확히 분리합니다:

| 구분 | 직무 프로파일 (`developer`, `architect`) | 캐릭터 챗 (`character-*`) | **장착형 Doll — Aria (`src/modules/dolls/`)** |
| :--- | :--- | :--- | :--- |
| **핵심 은유** | 작업별 직무 모자 | 대화창 속 연기 가면 | **하네스(몸)에 깃든 단일 자아** |
| **프로파일 관계** | 프로파일 변경 시 페르소나 교체 | 프로파일 자체가 캐릭터 | **직무 프로파일과 직교 — 모든 턴·채널에서 동일 자아 유지** |
| **도구·안전** | 전체 도구, 최대 `20`회 반복 | 도구 없음 (`tools: []`), `1`회 | **현재 프로파일 권한 존중 + Heartbeat 전용 `dollAllowedTools` fail-closed 샌드박스** |
| **자율성·시간** | 명시적 크론/태스크만 실행 | 사용자 입력 대기(수동적) | **플러그형 Drives(`curiosity`, `care`, `craft`, `order`) + Quiet Hours · 생체 상태 전이** |
| **코어 결합도** | 코어 런타임 기본 | 프로파일 격리 | **Zero Core Coupling (미장착 시 토큰 0 · DB I/O 0)** |

- **기본 캐릭터 챗 시드**: 창작 캐릭터 Seorin·Iris·Mira와 태고선맥 성인 시점 캐릭터 4종, `character-taego-cheonga`(청아·24세), `character-taego-unhyeon`(운현·25세), `character-taego-namyeon`(남연·28세), `character-taego-hyewol`(혜월·26세)을 제공합니다. `/profile <id>`로 전환하며, 첫 설치 또는 업데이트 시드를 통해 등록됩니다. 커스텀 표시된 프로필은 유지됩니다. [프로필 구조](docs/ROLES.md)
- **결정론적 `<doll_identity>` 컴파일러**: `dolls.db`의 게놈·내적 상태를 **280-token 목표(핵심 Anchor 원칙 보존)** XML로 컴파일해 work(`low`)·일상(`medium`)·자율(`full`) 강도를 자동 조절하며 불변 `<system>`을 훼손하지 않습니다.
- **Fail-Closed 자율 Heartbeat**: `dollAllowedTools` 화이트리스트 강제, 경량 `chat` 프로파일(`maxIterations: 4`, 틱당 토큰 `~86%` 절감), Doll 전용 워크스페이스(`~/.brain/dolls/<id>/workspace`), 야간 Quiet Hours 발화 억제 및 일일 상한 적용.
- **경계 기반 진화 & 즉시 롤백**: `evidenceCount >= 3` 근거 누적 신념 승격, 성찰 사이클당 성향 드리프트 `|delta| <= 0.03` 제한, Anchor 원칙 HITL 잠금, 매 진화 직전 스냅샷 백업 및 `/doll rollback` 복원 지원.

```bash
# CLI · Telegram · 웹 콕핏(http://localhost:3199/#/dolls)에서 아리아 장착 및 점검
/doll init Aria
/doll status
/doll heartbeat --dry-run
/doll intentions
/doll help

# 선택적 번들 3D 성역 & 브리지 플러그인 (공식 번들 10종)
brain yongyeon
/plugin install yongyeon-bridge
```

- **Doll v2 지속 목표**: 재시작 후에도 목표와 체크포인트를 이어가며, 이벤트 기반 Heartbeat, 실패 백오프, 근거 중복 방지, 사용자 정책과 Drive 도구의 교집합, 호출 전 토큰 예산 검사를 지원합니다. CLI 또는 웹에서 목표 조회/취소 가능.

- **웹 표현**: 기존 Aria 스티커의 상태별 움직임과 직접 채팅 응답을 위한 기기 내장 음성 기능은 사용자 선택 시에만 활성화됩니다. [상세 사용법](./docs/DOLL_EMBODIMENT.md).

> 상세 설계 명세: [`docs/DOLLS_ARCHITECTURE.md`](./docs/DOLLS_ARCHITECTURE.md) · 3D 산사 성역 & 월드모델: [`apps/yongyeon`](https://github.com/yoonjonglyu/brain/blob/main/apps/yongyeon/README.md)

---

## ✨ 주요 기능

| 핵심 역량 | 상세 설명 |
| :--- | :--- |
| **생체 모사 아키텍처 & 6대 코어룰** | **시상**(라우팅)·**해마**(기억)·**편도체**(가드)·**통각**(피로)·**고유수용감각**(호스트 계측)을 인체 생리에 1:1로 대응시키고, [6대 코어 엔지니어링 룰](docs/CORE_RULES.md)과 Two-Zone 복잡성 경계로 제어([아틀라스](docs/CORE_ARCHITECTURE_ATLAS.md)). |
| **타입 기반 내부 프로토콜 경계 (Invariant #6)** | `src/core/` 내부는 순수 TypeScript DTO만 유통하고 XML 직렬화는 LLM 경계에서만 수행하며 `tests/core/invariants.test.ts`로 CI 잠금. |
| **통각 피로 누적계 & 고유수용감각 텔레메트리** | 멀티턴 피로 누적·회복 감지(`src/core/engine/fatigue-monitor.ts`)와 모듈형 컴퓨터 자원 계측기(`src/infra/telemetry/{index,cpu-sampler,disk-probe,gpu-probe,process-probe,host-resources}.ts` — CPU %, RAM, 디스크, 선택적 NVIDIA GPU/VRAM/온도, Top 5 RAM/CPU 프로세스, WAL·지연)를 컨텍스트 압박 반사, `/status`, `/desktop resources`, 웹 콕핏(`resource-monitor.js`)에 통합. |
| **실행 영수증 & 실시간 토큰 미터** | SQLite WAL `tool_executions.db`가 `toolCallId`, SHA-256 재시도 체인, `exit_code`, `touched_files`, `policy_decision`, `actor_id`를 통합 기록. `/receipt [last\|session [n]\|call <id>\|--json]`, `/status` `Token Meter:`, `GET /v1/dashboard/receipts` 제공. |
| **스코프 제한 Agent Identity** | SQLite WAL `agent_identities.db`에 SHA-256 해시 `bid_` 토큰, TTL 만료, 최대 리스크 티어, 스킬/경로/도메인 스코프, 개별 폐기 저장(`/identity [issue\|list\|bind\|unbind\|revoke]`, 별칭 `/id`). `ResponseDispatcher`에서 `identity_denied` 차단 및 저널 기록. |
| **하네스 다층 보안 방어** | 동적 식별자 하드닝(`safe-identifiers.ts`), 문맥 인식 셸 정책(`command-prefixes.ts` + `command-classifier.ts`, `sideEffects` 분류, `ws=` 스코프 승인), 아웃바운드 이그레스 가드(`egress-guard.ts`: `allow_public`/`allowlist` + 와일드카드 차단), SHA-256 무결성 락파일(`integrity-lock.ts` + 저장소 자동실행 설정 경고 `/doctor --lock-integrity\|--verify-integrity` 및 옵트인 `security.integrity.enforcePlugins`), 옵트인 셸 샌드박스 라우팅(`sandbox.enforceShell` / `BRAIN_SANDBOX_SHELL=true`). |
| **판단 중심 스킬 & `AGENTS.md` 브릿지** | 핵심 이식 스킬 12종을 `## Check First`, `## Refuse Shortcuts`, `## Required Evidence`(`references/brain-tool-examples.md`) 구조로 통일하고, 신뢰되지 않은 저장소 `AGENTS.md` 컨텍스트는 `<user_request>` 내부 와이어 경계에만 주입(`<system>` 무변경). |
| **단일 하네스 Dolls 자아 (`Aria`)** | 미장착 시 코어 비용 0인 선택적 자아(`src/modules/dolls/`, `dolls.db`), `<= 280` tok `<doll_identity>`, `dollAllowedTools` fail-closed Heartbeat, 유계 진화·롤백 및 `shared`/`dedicated` 텔레그램 채널 브리지 지원. |
| **포터블 다중 환경 런타임** | 전역 실행 바이너리(`brain`, `brain-gateway`), 크로스 플랫폼 원라인 설치기(`install.sh`, `install.ps1`), 격리된 개인 홈(`~/.brain/`), `brain doctor` 자가 진단, Docker/systemd 데몬 완벽 지원. |
| **마이크로커널 및 확장 플러그인 코어** | IoC `ServiceContainer`(토큰 기반 DI), `EventBus`(라이프사이클/도구 이벤트), 제네릭 `Registry<T>`, 매니페스트 검증 기반 동적 플러그인 로더 지원. |
| **커맨드 레지스트리 및 도메인 핸들러** | 모듈화된 도메인 명령어 핸들러(`system`, `model`, `session`, `approval`, `task`, `memory`, `skill`, `gateway`, `doctor`, `budget`)를 CLI·웹·메신저에서 일관되게 실행. |
| **XML 프로토콜 v2.3.0 및 병렬 도구 호출** | 구조화된 XML 태그로 JSON 이스케이프 환각을 차단하고, 단일 턴 내 독립적 읽기 도구 병렬 실행 및 쓰기·미확인 효과가 포함된 배치의 순차 실행, 실시간 `<thinking>` 진행 상황 방송 지원. |
| **고수준 디렉터리 통합 개요** | `file.inspectDirectoryOverview`로 폴더 계층과 핵심 파일 프리뷰를 단 1회 호출로 파악해 지루한 다중 턴 탐색 루프 제거. |
| **동적 워크스페이스 바인딩** | `-C` / `--workspace` 플래그 및 `/cd`, `/pwd`, `/workspace` 슬래시 명령어로 작업공간 경계를 지키며 여러 프로젝트를 자유롭게 전환. |
| **무압축 코딩·지식 아카이빙 가드레일** | 시스템 프롬프트 원문을 보존하며 프로젝트 루트 `BRAIN.md` 유지, Conventional Commits Git 규율 및 TDD 검증 원칙 준수. |
| **도메인 교훈 축적 & Plan·방법론 게이트** | 실행 결과 기반 영구 **Domain Library** 경험 축적(`src/core/memory/domain-library.ts`, `domain_library.db`, `runner.ts` 반성 경로)과 `PlanCoordinator`·방법론 게이트 적용 (구 PPC 래퍼 `harness2-loop.ts`는 `4f15087`에서 폐기됨). |
| **정밀 코드 패칭 엔진** | 퍼지 들여쓰기 앵커링, 라인 단위 정밀 패처(`replaceLinesAsync`), 자동 구문 사후 검증(`node -c`, `python -m py_compile`) 및 스크래치 스크립트 자동화. |
| **가상 샌드박스 격리 체계** | 플러그형 다중 드라이버 샌드박스(`HostJailDriver`, `DockerSandboxDriver`) 및 호스트 자격증명 유출을 방어하는 환경변수 정화기(`EnvSanitizer`). |
| **모델 기반 유동 컨텍스트 엔진** | Pull-First 스킬/지식 로딩, 각 모델의 `contextWindow`·`tpmLimit` 기반 동적 예산 산출, 모델 용량별 병렬 읽기 관찰 유지(`keepRecent`), 포커스·앵커 보존 `/compact` 및 사용자 입력을 끝까지 보존하는 L1~L4 컴팩션. |
| **멀티 벤더 LLM 메시 & 회복력 라우터** | `config/models.json` 기반 Google GenAI(Gemma 4, Gemini), Anthropic, OpenRouter, OpenAI, NVIDIA NIM, 로컬 **Ollama(실시간 태그 검증)** 라우팅과 프로토콜 기반 실시간 벤더 카탈로그 동기화(`/model sync`), 동적 동일 벤더 폴백, 30분 영구 오류 격리, 서킷 브레이커, TPM 페이서 지원. |
| **SQLite WAL 멀티 프로세스 동시성** | 락 경합 없는 다중 고성능 스토리지 엔진(`tasks.db`, `profiles.db`, `dolls.db`, `chronicle.db`, `domain_library.db`, `budget.db`, `audit.db`, `tool_executions.db`, `agent_identities.db`, `webhooks.db`) 기반 안정적 동시성 보장. |
| **스마트 HITL · Hardline Blocklist · 보안 가드** | 4단계 위험도 분류, `Manual` / `Auto` / `Turbo (/yolo)` 모드, 웹/CLI `[1회 / 세션 / 항상 / 거절]` 및 메신저 `[Once / Session / Reject]` 3버튼 승인 범위, 절대 우회 불가 **Hardline Blocklist**, **SSRF Guard**, 발신자 **RBAC**, 감사 로그, **CostLedger** 예산 상한 지원. |
| **24/7 멀티 게이트웨이 데몬** | **Telegram · Slack(Socket Mode) · Discord(Gateway WS v10)** 상시 양방향 연동, 채널/스레드별 세션 격리, 이벤트 중복 제거(dedup), 실시간 진행률 스트리밍, 멀티모달 첨부파일, `brain gateway setup`, 창 없는 Windows Interactive Logon Task(`brain gateway startup`) 제공. |
| **네이티브 MCP Client & 인바운드 웹훅** | 무의존성 **MCP Client**(`stdio`/`HTTP`)로 외부 툴을 `kernelToolRegistry`에 즉시 연결하며, HMAC-SHA256 **인바운드 웹훅**(`POST /v1/hooks/:id`) 지원. [MCP 운영 가이드](docs/MCP.md) |
| **통합 조합형 API & 분리 앱** | 로컬 REST API · OpenAI 호환 엔드포인트(`/v1/chat/completions`, `/v1/images/generations`, `/v1/openapi.json`) · 웹 콕핏 백엔드 · 선택형 멀티테넌트 SaaS(`tenants.db`, `agent_jobs.db`, `traces.db`, RFC 6455 WS)가 [`apps/api`](../../apps/api/README.md)로 통합되었으며 `ryuis-brain/runtime`을 인프로세스로 호출합니다(2-hop HTTP 제거, 프리셋 `local`/`yongyeon`/`openai`/`saas`/`all`, `--mount`, `--extra-endpoint`). Gemini Live Studio는 [`apps/live-control`](../../apps/live-control/README.md), Zero-build SPA는 [`apps/cockpit`](../../apps/cockpit/README.md)에 위치합니다. |
| **안전 폐루프 자가개선 (RSI-1~4)** | 4계층 TCB 불변/가변 경계(`config/rsi-boundary.json` + `SelfBoundaryGuard`), 12번째 아토믹 도구 `self`, Worktree 격리 패치 제안(`/rsi`), HITL `GatewayWatchdog` 자동 롤백, WAL `RsiStateMigrator`, Tier 2 `~/.brain/` 오버레이 분리 및 `RsiUpdateReconciler`. |
| **24/7 상시 자율 비서 및 크론 스케줄러** | SQLite 우선순위 큐(`tasks.db`), 기본 `run_once` 미실행 보완 및 절전 복귀 복구, 반복 크론 기본 Stateless 실행, `<runtime_environment now="..." tz="..." />` 시각 주입 및 브리핑 자동 생성. |
| **Mission Control 웹 콕핏** | Zero-build SPA(`http://localhost:3199`), 중앙 `BrainStore` + 실시간 SSE(`/v1/events/stream`), Bento 미션 컨트롤(모델 서킷 브레이커, SVG 예산 게이지, 크론 제어), 청룡 엠블럼(`aria-logo.png`) 탑재 **Dolls(`#/dolls`) 콘솔**, RSI 콘솔, 우측 Live Inspector(`Ctrl+I`), 멀티 세션 전환 및 `Ctrl+K` 커맨드 팔레트. |
| **범용 원격 데스크톱 · Computer Use** | 특정 앱에 국한되지 않고 모든 OS 앱(Antigravity, VS Code, Photoshop 등)을 폰 웹 조종석(`🖥️ 원격`), Telegram `/desktop snap` 및 멀티모달 VLM 비전 루프로 제어. `DesktopSessionProbe` Session 0 감지, `AppCatalog` 검증 앱 탐색/실행(`findAppsAsync`/`openAppAsync`), DPI 독립 `0..1000` 좌표, UIA Set-of-Mark 탐색, 한글/유니코드 `SendInput`, Window Scope Lock, Tailscale/LAN 안내 및 1탭 `긴급 정지` 지원. |
| **다국어(i18n) 현지화 엔진** | 영어/한국어 UI, 세션별 언어 설정, 명시적 응답 언어 선호 및 요청 단위 격리. [적용 범위](docs/I18N.md) |

---

## 🏛️ 시스템 아키텍처

<div align="center">
  <a href="docs/CORE_ARCHITECTURE_ATLAS.md">
    <img src="docs/assets/biomimetic-body-map.svg" alt="Brain Harness 인체 전신 계통 1:1 모형도" width="100%" />
  </a>
  <p><sub>이미지를 클릭하면 전체 <a href="docs/CORE_ARCHITECTURE_ATLAS.md">아키텍처 아틀라스</a>(뇌 17개 부위 해부도 · 턴 신호 흐름도 · Two-Zone 지도 · Kernel IoC Zero-SCC DAG)를 볼 수 있습니다.</sub></p>
</div>

<details>
<summary><strong>뇌 17개 부위 1:1 해부도 SVG 펼쳐보기</strong></summary>
<br />
<div align="center">
  <img src="docs/assets/biomimetic-brain-map.svg" alt="Brain Harness 뇌 부위별 1:1 해부도" width="100%" />
</div>
</details>

```mermaid
flowchart TD
    User([사용자 / CLI / 웹 / 텔레그램 / npm]) --> Entry[엔트리포인트 / 인그레스 게이트웨이]

    subgraph UI_Layer ["인터페이스 및 커맨드 계층 (src/cli, src/commands, src/runtime.ts)"]
        Entry --> CLI["CLI 대화형 터미널 & 단발 실행 (src/cli/)"]
        CLI --> CmdRegistry["커맨드 레지스트리 & 도메인 핸들러 (src/commands/)"]
    end

    subgraph Companion_Apps ["분리된 독립 앱 (apps/)"]
        ApiApp["통합 조합형 API + SaaS (apps/api :3199)"]
        GwApp["메신저 & IPC 게이트웨이 (apps/gateway)"]
        CockpitApp["웹 콕핏 SPA (apps/cockpit :3198)"]
        LiveControlApp["apps/live-control (:3200)"]
        CockpitApp -.->|"/v1/* 프록시"| ApiApp
        ApiApp -->|"인프로세스 ryuis-brain/runtime"| CmdRegistry
        GwApp -->|"인프로세스 ryuis-brain/runtime"| CmdRegistry
    end

    subgraph Kernel_Layer ["커널 및 플러그인 확장 코어 (src/kernel/, src/plugins/)"]
        Container["ServiceContainer & TOKENS (src/kernel/container.ts)"]
        EventBus["EventBus Pub/Sub (src/kernel/event-bus.ts)"]
        Registry["Generic Registry (src/kernel/registry.ts)"]
        PluginLoader["Dynamic PluginLoader (src/plugins/)"]
    end

    subgraph Core_Execution ["코어 도메인 및 실행 파이프라인 (src/core/, src/modules/)"]
        CmdRegistry --> CoreRunner["Runner (src/core/engine/runner.ts)"]
        CoreRunner --> AgentLoop["에이전트 루프 (src/core/engine/agent-loop.ts)"]
        AgentLoop --> PlanCoord["플랜 코디네이터 (src/core/engine/plan-coordinator.ts)"]
        AgentLoop --> RespDisp["응답 디스패처 (src/core/engine/response-dispatcher.ts)"]
        CoreRunner --> CoreEngine["엔진 파사드 (src/core/engine/engine.ts)"]

        CoreEngine --> Sandbox["가상 샌드박스 (src/core/sandbox/: HostJail / Docker)"]
        CoreEngine --> ContextSub["엘라스틱 컨텍스트 & 버짓 (src/core/context/, src/core/budget/)"]
        CoreEngine --> MemorySub["메모리 서브시스템 (src/core/memory/, src/modules/chronicle/)"]
        CoreEngine --> SkillsSub["스킬 로더 & 프로파일 (src/core/skills/)"]
        CoreEngine --> TasksSub["24/7 비서 · 레시피 · 웹훅 (src/modules/tasks/, recipes/, webhooks/)"]
        DollsSub["선택적 장착 Doll — Aria (src/modules/dolls/, dolls.db)"] -.->|Zero-Coupling 훅| TasksSub
    end

    subgraph Harness_Layer ["하네스 제어 및 가드레일 (src/harness/, src/guards/, src/models/)"]
        AgentLoop --> HarnessCore["HarnessCore FSM (src/harness/index.ts)"]
        HarnessCore --> PromptBook["PromptBook XML 조립기 (src/prompts/)"]
        DollsSub -.->|Identity <= 280 tok| PromptBook
        EventBus -.->|turn:completed| DollsSub
        HarnessCore --> ModelManager["ModelManager 파사드 (src/models/index.ts)"]
        ModelManager --> CircuitBreaker["서킷 브레이커 (src/models/circuit-breaker.ts)"]
        ModelManager --> TpmPacer["TPM 페이서 (src/models/tpm-pacer.ts)"]
        ModelManager --> FallbackRouter["폴백 라우터 (src/models/fallback-router.ts)"]
        HarnessCore --> Interceptor["출력 인터셉터 (src/guards/output-interceptor.ts)"]
        HarnessCore --> PathGuard["경로 가드 (src/guards/path-guard.ts)"]
        HarnessCore --> ShellGuard["쉘 읽기전용 필터 (src/guards/shell-guard.ts)"]
        HarnessCore --> RbacGuard["발신자 RBAC & 감사 로그 (src/guards/rbac.ts, src/infra/audit-logger.ts)"]
    end

    subgraph Execution_Modules ["에이전트 도구 · MCP · 인프라"]
        PromptBook --> StandardSkills["표준 스킬셋 (skills/*/SKILL.md)"]
        PromptBook --> AgentTools["12대 아토믹 도구 모듈 (src/agent-tools/)"]
        PromptBook --> McpBridge["MCP Client 브리지 (src/plugins/mcp/)"]
        CoreEngine --> CentralPaths["경로 시스템 (src/infra/paths.ts)"]
        CoreEngine --> VersionSSOT["버전 SSOT (src/infra/version.ts)"]
        CoreEngine --> I18nSub["i18n 다국어 엔진 (src/infra/i18n/)"]
    end
```

---

## 🚀 빠른 시작

### 1. 원라인 글로벌 자동 설치 & npm / Docker 설치

다음 명령어로 어느 환경에서나 간편하게 `brain`을 설치할 수 있습니다:

#### npm 전역 설치 (권장)
```bash
npm install -g ryuis-brain
```

Windows에서는 Node.js 22+와 함께 제공되는 최신 npm을 권장합니다. 구형 npm 8에서 SQLite 사전 빌드 바이너리가 포함되어 있음에도 `node-gyp` 빌드 오류가 발생하면 npm을 업데이트하거나 배포 패키지에 한해 `npm install -g --ignore-scripts ryuis-brain@2.2.1` 이후 `brain doctor`로 확인하세요. Git 소스 설치에는 이 우회 방법을 적용하지 않습니다.

#### Docker 컨테이너 실행 (로컬 빌드)
```bash
# 로컬 Dockerfile로 빌드하여 Web UI + 24/7 Telegram Gateway 동시 실행:
docker compose up -d --build
```

#### Linux / macOS / WSL (스크립트)
```bash
curl -fsSL https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.sh | bash
```

#### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex
```

설치 완료 후 [`config/runtime-deps.json`](config/runtime-deps.json) 기준으로 필수(`Node.js >= 22.12.0`, `Git`, SQLite) 및 선택 런타임(`Python 3`, `Pillow`, `edge-tts`, `uv`, 로컬 STT `.venv`) 상태를 내장 진단 도구로 점검합니다:
```bash
brain doctor
```

---

### 2. 소스코드 빌드 및 개발자 환경 구축

```bash
# 저장소 복제
git clone https://github.com/yoonjonglyu/brain.git
cd brain

# 의존성 설치 및 프로덕션 빌드
pnpm install
pnpm run build

# 전역 심볼릭 링크 연결
npm link --workspace=ryuis-brain
```

### 3. 환경 설정 (.env 온보딩 절차)

Brain은 **CLI 대화형 마법사**와 **웹 대시보드 GUI**를 통해 서버 재시작 없는 실시간 핫 리로딩 `.env` 환경 설정을 제공합니다:

```bash
# 방법 A: 대화형 4단계 CLI 온보딩 마법사 실행 (권장)
brain init

# 방법 B: CLI .env 직접 관리 명령어
brain env list
brain env set GEMINI_API_KEY <YOUR_GEMINI_API_KEY>
brain env set PORT 3199

# 방법 C: 웹 대시보드 GUI 설정
# `brain serve 3199` 실행 후 브라우저에서 http://localhost:3199 접속 ➔ 상단 [⚙️ 환경설정 (.env)] 클릭
```

### 4. Brain 실행하기

#### 전역 CLI 명령어

```bash
# 1. 대화형 터미널 REPL 시작
brain

# 2. 특정 프로젝트 작업 디렉터리에서 시작
brain -C /path/to/project

# 3. 단발성 프롬프트 직접 실행
brain "이 프로젝트의 아키텍처와 핵심 컴포넌트를 요약해줘"

# 4. 시스템 및 API 키 상태 자가 진단
brain doctor

# 5. 웹 대시보드 서버 실행 (기본 포트: 3199)
brain serve 3199

# 6. 대화형 게이트웨이 설정 마법사 (Telegram / Slack / Discord), 데몬 & Windows 대화형 부팅 태스크
brain gateway setup
brain gateway start
brain gateway startup

# 7. 백업, 교차 PC 이전, 스코프 초기화 및 안전 제거 (파괴적 작업은 CLI 전용, .env 항상 제외)
brain backup create [--workspace]
brain backup verify <archive.tar.gz>
brain backup restore <archive.tar.gz> [--dry-run] [--remap-paths]
brain data reset <scope> [--backup] [--dry-run]
brain uninstall [--purge-data]
```

#### Docker & Docker Compose

```bash
docker-compose up -d
```

---

## 📂 프로젝트 디렉터리 구조

```text
brain/
├── assets/                 # 공식 브랜드 비주얼 에셋
│   └── dolls/              # 승인된 청룡 원화(aria-logo, aria-2d, aria-sd) & 512px 투명 스티커 팩(stickers/)
├── bin/                    # 독립 실행형 CLI 바이너리
│   ├── brain.js            # 메인 CLI 엔트리포인트 (dist 감지 및 tsx 폴백)
│   └── brain-gateway.js    # 텔레그램 인그레스 게이트웨이 바이너리
├── config/                 # 외부 선언적 설정 및 정책 (SSOT)
│   ├── harness-policy.json # 보안 제약조건, 위험 등급 및 도구 권한 매핑
│   ├── models.json         # 선언적 모델 프리셋 및 안전 폴백 체인
│   ├── guards/             # 마크다운 보안 및 행동 지침
│   │   ├── agent.md        # Protocol v2.3.0 XML 출력 규격
│   │   └── coding.md       # 방어적 코딩, BRAIN.md 영구 기록 및 TDD 규약
│   └── profiles/           # 에이전트 페르소나 정의 (developer, architect 등)
├── data/                   # 런타임 영구 상태 디렉터리 (Git 제외)
│   ├── agent_identities.db # SQLite WAL: 스코프 제한 단기 Agent Identity (SHA-256 해시 토큰)
│   ├── audit.db            # SQLite WAL: 게이트웨이 RBAC & HITL 불변 감사 로그
│   ├── budget.db           # SQLite WAL: 토큰 비용 원장 및 일/월 예산 상한
│   ├── chronicle.db        # SQLite WAL: 에이전트 일일 저널
│   ├── dolls/dolls.db      # SQLite WAL: 장착형 Doll 정체성 게놈·신념·상태·스냅샷
│   ├── domain_library.db   # SQLite WAL: 도메인 교훈 및 가이드
│   ├── harness-integrity.lock.json # 핵심 설정·스킬·로컬 플러그인 SHA-256 무결성 락파일
│   ├── profiles.db         # SQLite WAL: 프로파일 에피소드 및 친밀도
│   ├── tasks.db            # SQLite WAL: 24/7 비서 작업 큐
│   ├── tool_executions.db  # SQLite WAL: 통합 도구 실행 저널, 재시도 체인 및 영수증 증빙
│   ├── webhooks.db         # SQLite WAL: 인바운드 웹훅 트리거 및 HMAC 시크릿
│   ├── logs/               # 감사 추적 및 분산 텔레메트리 로그
│   └── sessions/           # 세션 상태 및 턴 히스토리
├── docs/                   # 상세 기술 서브시스템 명세서
├── scripts/                # 검증 스크립트, 설치기 및 systemd 유닛
│   ├── run_all_tests.ts    # 120개 헤르메틱 격리 테스트 통합 실행기
│   └── brain-gateway.service # Linux systemd 백그라운드 서비스 유닛
├── skills/                 # Antigravity/Claude 표준 SKILL.md 패키지 (14종)
├── src/                    # 순수 TypeScript 소스 트리 (비코드 자산 배제)
│   ├── agent-tools/        # 스키마 동봉 12대 아토믹 도구 모듈 (self 포함)
│   ├── cli/                # 대화형 TTY REPL, env-wizard & gateway-wizard
│   ├── commands/           # 모듈러 도메인 커맨드 핸들러 (/budget, /mcp, /receipt, /identity 등)
│   ├── core/               # 코어 서브시스템 (budget, checkpoints, context, engine + fatigue-monitor, memory, sandbox 등)
│   ├── gateway/            # 멀티 게이트웨이 데몬 (Telegram, Slack, Discord, media, progress)
│   ├── guards/             # RBAC, Zod 스키마, 경로 가드, 쉘 읽기전용 필터
│   ├── harness/            # 단일 턴 제어 FSM 및 자가 수정 재시도 루프
│   ├── infra/              # 경로(PATHS), 부트스트랩, i18n, telemetry(고유수용감각), 감사 로거, 버전 SSOT
│   ├── kernel/             # ServiceContainer (DI), EventBus, 제네릭 레지스트리
│   ├── models/             # 멀티 벤더 어댑터 (Google, OpenAI, NVIDIA, Anthropic), 서킷 브레이커
│   ├── modules/            # 도메인 모듈 (character, chronicle, dolls, recipes, tasks, webhooks)
│   ├── plugins/            # 동적 플러그인 로더, 매니페스트 검증기 & 네이티브 MCP Client (mcp/)
│   ├── prompts/            # JIT PromptBook 및 XML 컨텍스트 조립기
│   ├── protocol/           # XML 파서, 빌더 및 응답 검증기
│   └── server/             # 로컬 HTTP/SSE 데몬 REST API 및 웹훅 (UI는 apps/cockpit으로 분리)
│       └── routes/         # 로컬 REST 라우트 (OpenAI 호환, 세션, 메모리, 데스크톱, 대시보드, RSI, Dolls)
├── tests/                  # 전용 헤르메틱 격리 검증 슈트 (아키텍처 불변 원칙 포함)
├── Dockerfile              # 경량 멀티 스테이지 컨테이너 빌드
├── docker-compose.yml      # 멀티 서비스 합성 (Web + Gateway)
├── install.sh              # Linux/macOS/WSL 원라인 설치 스크립트
├── install.ps1             # Windows PowerShell 원라인 설치 스크립트
└── tsconfig.build.json     # 배포용 컴파일러 설정
```

---

## ⌨️ 대화형 CLI 및 슬래시 명령어

대화형 터미널 모드(`brain` 또는 `pnpm start`) 실행 시 지원되는 슬래시 명령어 목록입니다:

| 도메인 | 명령어 | 인자 | 설명 |
| :--- | :--- | :--- | :--- |
| **시스템** | `/help` | `[명령어]` | 범주별 명령어 메뉴 출력 또는 특정 명령어 상세 도움말(`/help doll`) 조회 |
| | `/setup` | `[1..8 \| gateway]` | API 키, 모델, 프로파일, 게이트웨이(`/setup 8`) 대화형 설정 마법사 |
| | `/budget` | `[status \| limit <daily\|monthly> <usd\|off> \| action <warn\|downgrade\|pause>]` | API 비용 원장 조회 및 일/월 예산 상한 설정 (별칭: `/cost`, `/usage`) |
| | `/sandbox` | `[status \| driver <name> \| cloud <url> \| test [cmd]]` | 가상 실행 샌드박스 상태·드라이버 제어 및 격리 명령 테스트 실행 |
| | `/rewind` | `[list \| diff \| <turn\|id>]` | 체크포인트 변경 Diff 미리보기 및 워크스페이스/세션 롤백 (`/undo`, `/rollback`) |
| | `/doctor` | `[--fix \| --lock-integrity \| --verify-integrity]` | 필수/선택 런타임(`config/runtime-deps.json`), SQLite, 텔레메트리, API 및 SHA-256 무결성 락파일 진단 |
| | `/receipt` | `[last \| session [n] \| call <id> \| --json]` | 검증 가능한 실행 영수증, 정책 경계 결정, 변경 파일 및 재시도 체인 조회 (별칭: `/receipts`) |
| | `/identity` | `[issue \| list [--all] \| bind <id> \| unbind \| revoke <id>]` | 스코프 제한 단기·개별 폐기형 Agent Identity 발급 및 세션 바인딩 (별칭: `/id`) |
| | `/update` | `[check \| apply \| sync]` | 업데이트 확인, 자가 업데이트(`git`/`npm`) 및 `~/.brain` 설정 안전 병합 |
| | `/backup` | `[create \| list \| verify \| storage \| clean]` | 단일 `.tar.gz` 백업(`.env` 제외)·검증·용량 확인 및 임시 정리 (`restore`/`reset`/`uninstall`은 CLI 전용) |
| | `/desktop` | `[status \| resources \| snap \| windows \| focus \| allow \| stop \| resume \| help]` | 원격 데스크톱 조종석, 컴퓨터 자원 모니터(CPU/RAM/디스크/GPU/Top 5), 텔레그램 스냅샷, 앱 범위 잠금(Scope Lock) 및 긴급 정지 제어 (`/cu`, `/remote`) |
| | `/clear` | — | 현재 세션 기록 초기화 및 작업 기억 정리 |
| | `/exit` | — | 세션 정상 종료 및 상태 영구 저장 |
| **작업공간 & 세션** | `/cd` | `<경로>` | 현재 작업 디렉터리 동적 변경 |
| | `/pwd` | — | 현재 작업 공간 절대 경로 출력 |
| | `/workspace` | `[경로]` | 작업 공간 루트 확인 또는 전환 |
| | `/status` | — | 세션 컨텍스트, 활성 프로파일, 토큰 예산, 실시간 토큰 미터, 통각 피로 상태 및 고유수용감각 호스트 텔레메트리 점검 |
| | `/locale` | `[en\|ko\|auto\|response en\|ko\|auto]` | 세션 UI 언어 및 별도 응답 언어 선호 설정 ([가이드](docs/I18N.md)) |
| | `/compact` | `[keepTurns] [focus]` | 대화 히스토리를 수동 압축하면서 지정한 핵심 조건/앵커 보존 |
| | `/scene` | `<설명>` | 현재 페르소나의 동적 장면(Scene) 상태 조회 또는 전환 |
| | `/profile` | `[list \| show \| create \| forge \| clone \| export \| delete \| <id>]` | 프로파일 전환, AI 캐릭터 생성(`/profile forge`) 및 커스텀 페르소나 관리 |
| | `/plan` | `[on \| off \| info]` | 자율 다단계 플래닝 모드 토글 |
| **Dolls 정체성** | `/doll` | `[help \| init \| status \| on \| off \| traits \| beliefs \| drives \| journal \| heartbeat \| evolve \| history \| rollback \| export \| channel \| density]` | 단일 하네스 자아(`Aria`) 초기화, 자율 Heartbeat·유계 진화·채널 및 작업 중 SD 스티커 리액션 밀도 제어 |
| **모델 & 설정** | `/model` | `[list \| help \| routing \| auto \| sync \| endpoint \| use \| add \| set \| remove \| default \| info]` | LLM 모델 확인, 전환, 역량 기반 동적 라우팅 자동 배정(`/model auto`), 커스텀 등록, 벤더 엔드포인트 관리 및 실시간 벤더 카탈로그 동기화 |
| | `/preset` | `[아이디 \| 번호]` | 사전 구성된 라우팅 프리셋 적용 (`planner`, `fast`, `pro`) |
| | `/key` | `<제공자> <키>` | Google, OpenAI, OpenRouter, NVIDIA API 키 등록 |
| | `/env` | `[list \| set \| unset \| init \| path \| wizard]` | `.env` 환경 변수 관리 및 대화형 온보딩 마법사 |
| | `/config` | `[list \| get \| set \| key \| endpoint]` | 런타임 및 `.env` 설정 확인/수정 |
| **비서 & 태스크** | `/tasks` | `[list \| clear]` | 24/7 상시 자율 비서 작업 큐 확인 및 정리 |
| | `/task` | `<제목> \| <지시문> [--wt]` | 백그라운드 자율 작업 등록 (선택적 격리 Git Worktree 실행) |
| | `/worktree` | `[list \| diff \| merge \| prune]` | 격리 Worktree 변경사항 Diff 조회, 병합 및 정리 (별칭 `/wt`) |
| | `/council` | `[--profiles=a,b] [--rounds=n] [--wt] <주제>` | 멀티 프로파일 협업(`architect→developer→reviewer`) 또는 원탁 토론 |
| | `/briefing` | `[개수]` | 최신 경영/업무 브리핑 원장 확인 |
| | `/cron` | `[list \| pause \| resume \| delete]` | 주기적 예약 크론 작업 관리 |
| | `/rsi` | `[status \| list \| show <no\|id> [--full] \| promote \| reject \| reconcile \| boundary \| help]` | RSI 경계 점검, 격리 패치 제안 관리 및 업스트림 정합성 조정 |
| | `/goal` | `<목표>` | 고수준 목표를 마일스톤 단위로 분해 |
| | `/approve` | `[once \| session \| always \| mode <manual\|auto\|turbo> \| list \| revoke \| clear]` | Tier 4 승인 범위 지정, 그랜트 관리 및 승인 정책 모드 전환 |
| | `/reject` | `[사유]` | 고위험 작업 거절 및 루프 재개 |
| | `/yolo` | `[on \| off]` (별칭 `/turbo`) | Turbo 자동 승인 모드 토글 (Hardline Blocklist 강제, 삭제/다운로드 등 치명 작업은 확인 유지) |
| **메모리 & 지식** | `/memory` | `[atoms \| policy \| timeline \| probe \| snapshot \| domains \| guidance \| reflect]` | LTM, 구조화 `MemoryAtom`, `memoryPolicy`, 크로스 채널 타임라인, 선제 알림 점검, 스냅샷 백업 및 `DomainLibrary` 도메인 교훈 |
| | `/remember` | `<내용>` | 프로젝트 영구 제약조건 또는 사용자 선호도 저장 |
| | `/forget` | `<아이디>` | 저장된 기억 항목 삭제 |
| | `/ingest` | `[status \| scan \| <파일\|URL>]` | 파일, URL 또는 `~/.brain/inbox/` 문서를 `MemoryAtom` 및 `DomainLibrary`에 흡수 |
| | `/chronicle` | `[개수]` | 에이전트 사고 및 의사결정 일일 저널 열람 |
| **스킬 & 확장** | `/skills` | — | 로드된 아토믹 도구 및 워크플로우 스킬셋 점검 |
| | `/mcp` | `[catalog \| install \| list \| add \| tools \| ping \| reload \| enable/disable \| env \| remove]` | 표준 MCP 서버(`stdio`/`HTTP`) 연결 및 `kernelToolRegistry` 등록 ([가이드](docs/MCP.md)) |
| | `/logs` | `[stats \| tail \| errors \| audit \| clean]` | 시스템 로그 및 게이트웨이 RBAC/HITL 감사 로그(`audit.db`) 조회 |
| | `/skill-install` | `<경로 \| 패키지>` | `SKILL.md` 패키지 동적 설치 및 검증 |
| | `/skill-uninstall`| `<아이디>` | 설치된 스킬 패키지 안전 제거 |

---

## 🌐 웹 대시보드 및 REST API

Brain은 `http://localhost:3199`에서 작동하는 Mission Control 웹 콕핏을 내장하고 있습니다:

- **중앙 상태 스토어 · 멀티 뷰 · 실시간 SSE (`미션 컨트롤`, `Dolls`, `에이전트 챗`, `RSI 콘솔`)**: `BrainStore`(`store.js`)와 `GET /v1/events/stream` SSE를 통해 모델 서킷 브레이커 메시, SVG 예산 게이지, 실시간 크론 카운트다운/제어, 청룡 엠블럼(`aria-logo.png`)이 적용된 **Aria Doll 콕핏(`#/dolls`)**, 멀티 세션 전환, 우측 접이식 **실시간 인스펙터(`Ctrl+I`)**, `Ctrl+K` 커맨드 팔레트를 제공합니다.
- **실시간 SSE 스트리밍 & 순차 전송 큐**: 실시간 토큰/사고 스트림 렌더링과 응답 대기 중 중복 입력을 순차 처리하는 클라이언트 대기열 제공.
- **Character & Profile Studio (`➕`)**: **AI 한 줄 캐릭터 자동 생성**, 캐릭터 풀 편집기, **Character Card v2/v3 (`.json` 및 `.png` 드래그앤드롭) 가져오기/내보내기**, 채팅 아바타 표시, **감정·친밀도 배지 스트립**, **Web Speech 음성 모드(TTS/STT)** 지원.
- **4선택지 HITL 승인 모달 & 모드 전환**: Tier 4 작업 시 **거절 / 1회만 허용 / 세션 동안 허용 / 항상 허용** 4버튼과 `Manual / Auto / Turbo` 모드 셀렉터 제공.
- **주요 REST API 엔드포인트**:
  - `GET /v1/openapi.json`, `POST /v1/chat/completions`(동기/SSE 스트리밍, 멀티모달 `image_url`, `agent`/`direct` 모드), `POST /v1/images/generations`: 멀티테넌트 `bk_live_...` 인증·토큰 쿼터 연동 OpenAI 호환 비즈니스 AI 서비스 API 게이트웨이.
  - `GET /v1/health`, `GET/POST/DELETE /v1/models*`, `POST /v1/models/active`, `GET/POST/DELETE /v1/models/endpoints`, `GET/POST /v1/models/routing`, `POST /v1/models/sync`: 헬스체크(`version`/`installMode`), 모델 핫스왑, 역량 기반 동적 라우팅 전략 제어, 실시간 벤더 카탈로그 동기화 및 엔드포인트 CRUD.
  - `GET/POST /v1/system/update*`: 업데이트 확인, `~/.brain` 안전 동기화(`sync`) 및 자가 업데이트(`apply`).
  - `GET /v1/system/storage`, `GET /v1/system/backups`, `POST /v1/system/backup`, `POST /v1/system/backup/verify`: 용량 점검 및 안전한 단일 `.tar.gz` 백업/검증 (`.env` 항상 제외, REST `restore`/`uninstall` 미제공).
  - `GET/POST/PATCH /v1/desktop/*` (`status`, `resources`, `windows`, `frame`, `policy`, `focus`, `input`, `stop`, `resume`): 원격 화면 JPEG/PNG 스트림, 호스트 자원 스냅샷(`?fresh=1`), 터치/드래그/스크롤/유니코드/단축키 제어(`verifyChange` 전후 화면 변화 검증 포함), 창 포커스, Scope Lock 및 긴급 정지(`stop`/`resume`).
  - `GET/POST/DELETE /v1/env*`, `GET /v1/config`: `.env` 환경변수 및 API 키 실시간 반영.
  - `GET/POST/DELETE /v1/profiles*`, `GET /v1/profiles/:id/avatar`: 프로파일/페르소나 CRUD 및 PNG 아바타 서빙.
  - `POST /v1/profiles/generate` & `POST /v1/profiles/import`: AI 캐릭터 자동 생성 및 Character Card v2/v3 JSON/PNG 가져오기.
  - `GET/POST/PATCH/DELETE /v1/memory*`: LTM, 연대기, 구조화 `MemoryAtom`, 스냅샷 백업/복원, `memoryPolicy`, 지식 흡수(`/v1/memory/ingest`, `/v1/memory/inbox/scan`) 및 `/v1/memory/impulses/probe`.
  - `GET/POST/DELETE /v1/worktrees*` & `POST /v1/council/run`: 격리 Git Worktree Diff/병합/정리 및 멀티 프로파일 협업 실행.
  - `GET /v1/approvals/grants`, `POST /v1/approvals/grants/revoke`, `DELETE /v1/approvals/grants`, `POST /v1/approvals/mode`: HITL 그랜트 및 승인 모드 관리.
  - `GET /v1/dashboard/overview`, `GET /v1/dashboard/resources`, `GET /v1/dashboard/receipts` & `GET /v1/events/stream`: Mission Control 텔레메트리 스냅샷, 즉시 갱신 가능한 컴퓨터 자원 API(`?fresh=1`, CPU/RAM/디스크/GPU/Top 5), 검증 가능한 실행 영수증 API(`?sessionId=...&limit=...`), 실시간 SSE 스트림(`doll_activity`, `agent_activity` 포함).
  - `GET /v1/dolls/status`, `GET /v1/dolls/stickers`, `GET /v1/dolls/stickers/file/:dollId/:filename`, `POST /v1/dolls/{toggle,heartbeat,evolve,rollback,interaction}`, `PATCH /v1/dolls/{traits,drives/:id}`: 단일 하네스 Doll 상태, 투명 SD 스티커 팩 서빙, 리액션 밀도 제어, 유계 진화·드라이브·성향 제어.
  - `GET /v1/rsi/status`, `POST /v1/rsi/proposals/:id/{promote,reject}`, `POST /v1/rsi/reconcile`: RSI 경계, 격리 Diff 제안 승격/거절 및 업스트림 정합성.
  - `GET /v1/skills`: 12대 아토믹 도구 카탈로그 및 스키마 조회.
  - `GET /v1/sessions` & `DELETE /v1/sessions/:id`: 멀티채널 세션 목록(턴·토큰 통계 포함) 조회 및 세션 삭제.
  - `POST /v1/sessions/:id/chat` & `/v1/sessions/:id/chat/stream`: 일반 및 SSE 실시간 대화 실행 (멀티모달 `images[]`, `model`, `profile` 및 웹 콕핏 업로드/붙여넣기 지원).
  - `POST /v1/assistant/crons/:id/{trigger,pause,resume}`: 예약 크론 수동 실행 및 일시정지/재개.
  - `POST /v1/sessions/:id/approve` / `POST /v1/sessions/:id/reject`: HITL 승인 브로커.
  - `POST /v1/hooks/:hookId` & `/v1/hooks`: HMAC-SHA256 인증 기반 인바운드 웹훅 트리거 및 관리.
  - `GET /v1/checkpoints`, `GET /v1/checkpoints/:id/diff`, `POST /v1/checkpoints/rollback`: 섀도우 깃 Diff 및 롤백.
  - `GET /v1/budget`: 실시간 일/월 USD 비용 원장 및 예산 상한 조회.
  - **통합 조합형 API 및 독립 앱 (`apps/api`, `apps/live-control`)**: 로컬 REST/OpenAI 호환 및 선택형 멀티테넌트 `/v1/agent/*` · `WS /v1/agent/ws`는 통합 [`apps/api`](../../apps/api/README.md)(기본 `local` 프리셋에서 SaaS DB 미오픈, `--mount=saas:3100` 분리 리스너, `--extra-endpoint=./custom.mjs`, `GET /v1/endpoints` 지원)에, `/v1/live/*` 및 Live Studio UI는 [`apps/live-control`](../../apps/live-control/README.md)(`:3200`)에 위치합니다.

---

## 🌐 다국어 지원 (i18n)

웹 Cockpit과 일부 CLI·게이트웨이 표시에 한국어·영어를 지원합니다. 인터페이스 언어와 모델 응답 언어는 별도로 설정합니다.

```bash
export BRAIN_LOCALE=ko
# Brain 대화형 세션에서:
/config set system.locale ko
/locale ko
/locale response ko  # 응답 언어 선호를 명시적으로 설정 (선택)
/locale response auto
```

웹의 언어 선택은 브라우저에 저장되며 요청 단위로 처리됩니다. 다른 세션의 언어를 바꾸지 않습니다. [i18n 운영 및 적용 범위](docs/I18N.md)를 참고하세요.

---

## 🧪 테스트 및 품질 보증

Brain은 별도 데이터 디렉터리를 사용하는 **120개 헤르메틱 격리 테스트 슈트**(P0 동적 식별자·문맥 인식 셸 정책, P1 실행 정체성 및 RedMonk 2027 Stage 2~4 영수증·토큰 미터·이그레스/무결성/샌드박스·Agent Identity 스위트, Dolls 코어·Heartbeat·진화 스위트, 통각 피로·고유수용감각 텔레메트리 슈트, 백업/이관·자가인식·경로 분리·런타임 위생·프로바이더 중립 온보딩 테스트 및 Invariant #6을 포함한 6대 아키텍처 불변 원칙 테스트 포함)를 유지합니다:

```bash
# 1. 정적 타입스크립트 무결성 검사 (0 에러)
pnpm run typecheck

# 2. 사전 컴파일 배포 빌드 및 dist 스모크 테스트 (tsc -> dist/)
pnpm run build && pnpm run test:smoke

# 3. 환경 진단 및 30시나리오 Golden Eval (기준선 회귀 검사 포함)
pnpm run doctor && pnpm run eval && pnpm exec tsx scripts/run_golden_eval.ts --baseline

# 4. 전체 120개 헤르메틱 격리 테스트 슈트 실행 (소유한 테스트 샌드박스만 정리)
pnpm run test:all
```

---

## 🤝 기여하기 (Contributing)

Brain은 오픈소스 커뮤니티의 기여를 열렬히 환영합니다!
풀 리퀘스트를 제출하기 전 [기여 가이드](https://github.com/yoonjonglyu/brain/blob/main/CONTRIBUTING.ko.md)와 [행동 강령](https://github.com/yoonjonglyu/brain/blob/main/CODE_OF_CONDUCT.md)을 먼저 확인해 주세요.

```bash
# 브랜치 생성 규칙
git checkout -b feat/기능-명칭

# 커밋 전 무결성 검증
pnpm run typecheck
pnpm run build
pnpm run test:all
```

---

## 📄 라이선스 및 소유권 (License & Ownership)

Copyright (C) 2026 **Yoonjong Ryu** ([@yoonjonglyu](https://github.com/yoonjonglyu)). All rights reserved.

본 프로젝트는 **GNU General Public License v3.0 (GPL-3.0)**과 **섹션 7 추가 조항**에 따라 배포됩니다:

- **저작자 표시 보존 (Section 7b)**: 모든 복제물, 배포물 및 사용자 화면에서 원저작권 표시 및 저작자 표기("Yoonjong Ryu (@yoonjonglyu)")를 반드시 보존해야 합니다.
- **출처 허위 표기 금지 (Section 7c)**: 원저작물의 출처를 왜곡하거나 원작자임을 사칭하는 행위를 금지합니다.
- **상표 및 명칭 보호 (Section 7e)**: 서면 허가 없이 원저작자 이름이나 프로젝트 명칭("Brain")을 홍보, 상업적 추천 또는 광고 목적으로 사용할 수 없습니다.

상세 법률 전문은 [LICENSE](./LICENSE) 파일을 참고하세요.

### 실행 안정성 (미출시 변경)

도구 하이드레이션은 스키마 노출만 제어하며 실행 권한을 부여하지 않습니다. 미사용 하이드레이션은 사용자 턴 2회 후 만료됩니다. 명시적 HITL 승인은 실행 전에 SQLite에 기록되며, 장애로 결과를 확인할 수 없으면 자동 재실행을 차단합니다. 실제 외부 상태를 확인한 뒤 `/reject`로 복구 표식을 정리할 수 있습니다. [Elastic Context](docs/ELASTIC_CONTEXT.md), [보안 가이드](docs/GUARDS.md)를 참고하세요.

### 데스크톱 조작 안정성

- 대상 창을 먼저 활성화하고 검사합니다. 마크 번호와 0..1000 좌표는 최신 캡처 기준이며 크기 조정된 이미지의 픽셀이 아닙니다. 실제 화면 픽셀은 `space: physical`로 명시해야 합니다. 비어 있거나 실패한 검사 이후에는 이전 마크를 사용할 수 없으며, 세션과 웹 콕핏 사이에도 마크가 공유되지 않습니다. 웹 콕핏은 실제 표시된 프레임의 검사 ID를 입력에 포함하며 오래된 입력은 자동 재시도 없이 거부하고 화면을 새로 고칩니다.
- UIA 이름과 유형을 확인하고 `clickElementAsync`에 동일 검사의 `expectedName`과 `observationId`를 전달할 수 있습니다. Windows의 지원되는 단일 좌클릭은 UIA InvokePattern을 사용하고 미지원인 경우에만 좌표로 대체합니다. 실패하거나 오래된 호출은 자동 재시도하지 않습니다.
- `success` / `dispatched`는 입력 전달 여부이며 앱에서 의도한 결과가 발생했다는 뜻이 아닙니다. `verification.outcome`은 `change_observed`, `no_change_observed`, `inconclusive`로 나뉩니다. 인코딩된 프레임만 변화한 경우에는 결과를 확정하지 않으며 다시 검사합니다. 잠금 상태와 민감 창 보호는 그대로 적용됩니다.

### BASIC 모드 적응형 실행

`harness.adaptiveExecution`(기본 활성화)은 평소 워커/기본 모델 또는 기존 특화 모델을 사용합니다. 명시적 복합 작업, 새로운 화면 검사, 불확실한 데스크톱 결과, 고위험 도구 결과, 반복 실패·무진전이 감지되면 다음 기존 추론 단계에만 설정된 플래너/검증기 또는 사용 가능한 비전 모델을 선택합니다. 실행 구간당 최대 4번의 품질 라우팅 판단을 수행하며 별도 추론 호출이나 PLAN 파이프라인을 추가하지 않습니다. 증거를 처리하면 기본 모델로 돌아오고, 모델 장애 대비 폴백은 별도로 유지합니다.

사용자 원래 목표는 도구 응답 사이에도 유지됩니다. 화면 상태가 바뀔 수 있는 입력 이후에는 이전 검사 이미지를 제외하며 사용자가 첨부한 이미지는 유지합니다. 입력 성공은 목표 달성을 의미하지 않으며, 불확실하거나 중복된 입력은 새로운 화면 검사 없이 반복하지 않습니다. 미확인 결과는 명시합니다. 인라인 모델/태스크 태그, API의 명시적 모델 지정, 수동으로 지정한 세션 모델(또는 이전 버전의 기본 모델·워커와 다른 세션 지정 모델)은 품질 라우팅이 변경하지 않습니다. 기본 프로필 모델이나 파이프라인 프리셋의 워커는 BASIC 적응 라우팅 대상입니다(파이프라인 프리셋을 선택하면 해당 워커로 돌아갑니다). 명시적 PLAN 모드 및 무인 Doll은 기존 라우팅·승인·허용 도구·토큰 예산을 유지합니다. `harness.adaptiveExecution: false`로 품질 라우팅만 비활성화할 수 있으며 안전 가드는 유지됩니다. 실제 모델의 의미 해석 성능은 별도의 실사용 검증이 필요합니다.

### Current source reference / 현재 소스 기준

[코어룰](docs/CORE_RULES.md), [코어 아키텍처](docs/CORE_ARCHITECTURE.md), [아키텍처 아틀라스](docs/CORE_ARCHITECTURE_ATLAS.md), [변경 이력](CHANGELOG.md), [모델 라우팅](docs/MODELS.md), [설정](docs/CONFIG.md), [데스크톱/게이트웨이](docs/GATEWAY.md), [음성 구현 및 한계](docs/LIVE_VOICE_CONTROL_ARCHITECTURE.md), [프로파일 시드](docs/ROLES.md), [공식 플러그인](https://github.com/yoonjonglyu/brain/blob/main/plugins/README.md)을 참고하세요. 적응형 컨텍스트 정책은 별도 [제안서](docs/ADAPTIVE_CONTEXT_POLICY.md)에 정리되어 있습니다.

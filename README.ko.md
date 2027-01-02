<div align="center">
  <img src="harness/brain/assets/dolls/aria-logo.png" alt="Brain × Aria — 청룡 엠블럼" width="136" />
  <h1>Brain</h1>
  <p><strong>정교한 경계와 로컬 주권 위에 세운 생체 모사형 퍼스널 AGI(Personal AGI) 하네스</strong></p>
  <p><em>"느려도 정교하고 확실해야 한다. 경계가 선명한 시스템만이 오래 살아남는다."</em></p>

  <p>
    <a href="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml"><img src="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  </p>

  <p>
    <a href="README.md">English</a> ·
    <strong>한국어</strong> ·
    <a href="https://www.npmjs.com/package/ryuis-brain">npm</a> ·
    <a href="https://github.com/yoonjonglyu/brain/releases/tag/v2.2.2">v2.2.2 릴리스</a> ·
    <a href="docs/GETTING_STARTED.ko.md">시작 가이드</a> ·
    <a href="harness/brain/docs/CORE_RULES.md">코어룰</a> ·
    <a href="harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md">아키텍처 아틀라스</a> ·
    <a href="https://archive.ryuislabs.com/brain/">공식 웹사이트</a> ·
    <a href="LICENSE">GPL-3.0-or-later</a>
  </p>
</div>

---

**Brain**은 언어 모델을 결정론적 도구, 영구 기억, 터미널 REPL, 선택적 웹 콕핏, 24/7 메신저 게이트웨이(Telegram · Slack · Discord), 로컬 오픈소스 음성 STT, 그리고 **용연(龍淵) 3D 수묵 성역**까지 하나로 연결하는 **로컬 퍼스트 퍼스널 AGI(Personal AGI) 하네스**입니다.

프롬프트 몇 줄 대신 명시적 상태 머신과 경계막으로 제어하는 하네스입니다. CI로 잠긴 아키텍처 불변식, 멀티턴 피로 누적 감지(통각), 호스트 자원 계측(고유수용감각)을 묶어 긴 세션에서도 안정적으로 동작하게 설계했습니다.

## 왜 Brain인가?

| 핵심 축 | Brain의 설계 방식 |
| :--- | :--- |
| **생체 모사 아키텍처** | 결정론적 제어 계층을 인체 생리·뇌 해부학에 1:1로 대응시킵니다 — **시상**(적응형 3단계 컨텍스트 라우팅), **해마**(사실 앵커 `FactLedger` · 벡터 기억), **편도체**(Zero-Trust 하드라인 가드 · 문맥 인식 셸 정책 · 아웃바운드 이그레스 가드 · 무결성 락파일 · `manual` / `auto` / `turbo` HITL 승인 모드), **통각**(멀티턴 피로 누적계), **고유수용감각**(실시간 CPU%·RAM·Disk·GPU·WAL·지연 계측 및 압박 반사). |
| **Two-Zone 복잡성 경계 & 순수 DAG** | 복잡한 조율을 맡는 **Zone A**(명시적 상태 머신 · 순수 DTO)와 극단적으로 단순한 **Zone B**(상위 문맥 무지 · 원자적 도구)를 칼같이 가릅니다. `harness/brain/src/` **383개 순수 TS 파일**(JS shim `0`개) 기준 **1,000줄 초과 0개 · 700줄 초과 14개 · 파일 사이클 0건 · Zone B 위반 0건**을 유지하며, CI(`tests/core/invariants.test.ts`, 코어 **110개** + API **9개** + 게이트웨이 **7개** + 콕핏 **2개** + 라이브 컨트롤 **9개** 헤르메틱 슈트, **30개** 기준선 비교 Golden Eval)로 검증합니다. |
| **로컬 주권 & 프로바이더 독립성** | 모든 상태는 `BRAIN_HOME`(`~/.brain`, SQLite WAL)에 머뭅니다. API 키 없는 로컬 **Ollama**를 포함한 **14개 내장 프로바이더**(Gemini/Gemma 4, OpenRouter, OpenAI, NVIDIA NIM, Anthropic, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Cerebras, Perplexity)와 함께 **실행 영수증 & 실시간 토큰 미터**(`/receipt`, `GET /v1/dashboard/receipts`), **스코프 제한 Agent Identity**(`/identity`), **판단 중심 스킬 12종 + `AGENTS.md` 브릿지**, 전 채널 통합 음성(`sherpa-onnx` + `SenseVoiceSmall int8` + `Silero VAD` STT · 공통 `voice.tts.*` / `voice.channels.*`), 모듈형 호스트 자원 모니터링(`/v1/dashboard/resources`, `/v1/desktop/resources`, `/desktop resources`), MCP 및 공식 번들 플러그인 10종을 지원합니다. |
| **선택적 자아 & 용연(龍淵) 협업 허브** | 터미널과 웹 콕핏(`brain serve 3199`)에 더해, 단일 하네스 자율 정체성(**Aria · 청룡**)과 3D 수묵 신사 **[용연(龍淵) / Aria Live Studio](apps/yongyeon/README.md#aria-live-studio)**(`brain yongyeon`, **151 JS 모듈 · 0 사이클 · Play/Work 도메인 분리 · 124/124 테스트**)를 결합해 실시간 협업 허브(회의실·작업 DAG·SHA-256 산출물 BlackBoard), 14도구 MCP, 다구역 선언형 모드(`moon-garden` v0.2.0 · `jade-academy` v1.1.0 · `ai-companions`)를 제공합니다. |

## 한눈에 보는 생체 모사 아키텍처

<div align="center">
  <a href="harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md">
    <img src="harness/brain/docs/assets/biomimetic-body-map.svg" alt="Brain Harness 인체 전신 계통 1:1 모형도" width="100%" />
  </a>
  <p><sub>이미지를 클릭하면 전체 <a href="harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md">아키텍처 아틀라스</a>(뇌 17개 부위 해부도 · 턴 신호 흐름도 · Two-Zone 지도 · Kernel IoC DAG)를 볼 수 있습니다.</sub></p>
</div>

<details>
<summary><strong>뇌 부위별 1:1 해부도 &amp; 용연(龍淵) 3D 수묵 성역 미리보기</strong></summary>
<br />
<div align="center">
  <img src="harness/brain/docs/assets/biomimetic-brain-map.svg" alt="Brain Harness 뇌 부위별 1:1 해부도" width="100%" />
  <br /><br />
  <img src="apps/website/public/yongyeon-sanctuary-3d.png" alt="용연 3D 수묵 성역" width="100%" />
  <p><sub><strong>용연(龍淵)</strong> — Aria를 위한 1인칭 3D 동양 수묵 성역 및 결정론적 월드모델 (<code>brain yongyeon</code>).</sub></p>
</div>
</details>

## 빠른 시작

**Node.js 22.12+** 및 npm 환경이 필요합니다. 용연 VRM/TTS·Python 샌드박스 등 선택 기능은 **Python 3.9+**, `pillow`, `edge-tts`, `uv`를 사용하며 모든 최소 버전 기준은 [`harness/brain/config/runtime-deps.json`](harness/brain/config/runtime-deps.json)에서 단일 관리됩니다.

```sh
npm install -g ryuis-brain@2.2.2
brain init        # 한/영 인터랙티브 마법사 (모델 프로바이더, 승인 모드, 게이트웨이, STT, 경로 설정)
brain doctor      # 필수/선택 런타임, API 키, 게이트웨이 상태 점검
brain             # 인터랙티브 터미널 REPL 시작
```

Windows PowerShell의 `AllSigned` / `Restricted` 실행 정책 환경에서는 `brain` 대신 **`brain.cmd`**를 사용하세요.

> **v2.2.2:** **Action Deck**(Phase 1–6 0-LLM 직접 실행·시퀀스·셋업 위자드), **Dolls R1–R7 & 컴패니언 모드**(역할·바인딩·이중 예산·제한적 프로액티브·검증된 경험·자율 예산/방해금지), **음성**(`edge-tts` 자동 설치·`/voice` UX·실패 정직 알림), **데이터 보존 클린 업데이트**, **다중 프로바이더 자동 모델 라우팅**(AI 라우팅 어드바이저·통합 Thinking Effort·콕핏 라우팅 UI·한국어 `/model list` 수정)이 반영되었습니다. [변경 이력](harness/brain/CHANGELOG.md#222---2027-01-03) 참조.
>
> **v2.2.1:** 승인·실행 격리, 영속 복구, 모델·배포 안정성을 보강했습니다. [변경 이력](harness/brain/CHANGELOG.md#221---2026-12-31) 참조.
>
> **v2.2.0 기준선:** Brain v2.2.0에는 동적 Key-Value **Core Cognitive Methodology Kernel v1**(`CompletionGate` + 생체 반사 폐루프), 2단계 기억 다이어트(`CacheManager` 폐기), 독립 조합형 워크스페이스 앱 분리(`apps/api`, `apps/gateway`, `apps/cockpit`, `apps/live-control`), 워크스페이스 전역 모듈형 i18n(Phase 0–4 + CI `audit:i18n` 래칫), **용연 v0.2.0**(`Play`/`Work` 도메인 분리 + 4-Shell UI + 5종 CC BY 컴패니언)이 포함되며, v2.1.x 기반(Invariant #6, 통각, 고유수용감각, `/receipt`, `/identity`, 이그레스 가드, 무결성 락파일, 문맥 인식 셸 정책, 판단 중심 스킬 + `AGENTS.md` 브릿지, 30시나리오 `--baseline` Golden Eval)을 계승합니다. 상세 내역은 [릴리스 변경 이력](harness/brain/CHANGELOG.md), 예정된 실전 검증 장치는 [Live Scenario Harness 명세](harness/brain/docs/LIVE_SCENARIO_HARNESS.md)를 참고하세요.

## 핵심 문서 가이드

| 문서 | 다루는 내용 |
| :--- | :--- |
| **[코어 엔지니어링 룰 (`CORE_RULES.md`)](harness/brain/docs/CORE_RULES.md)** | 6대 개발 철학 및 코어룰 (*느려도 정교하고 확실하게 · Two-Zone · 경계 우선 · 검증된 인과*) |
| **[코어 아키텍처 설계 규격 (`CORE_ARCHITECTURE.md`)](harness/brain/docs/CORE_ARCHITECTURE.md)** | 인체 전신·뇌 부위 1:1 대응표, 경계막 계약, 미구현 예정 슬롯 명세 |
| **[아키텍처 아틀라스 (`CORE_ARCHITECTURE_ATLAS.md`)](harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md)** | 전신·뇌 해부도 SVG, 실제 모듈 역할 일치 점검표, 턴 신호 흐름·Two-Zone·IoC DAG 그래프 |
| **[시작 가이드 (KO)](docs/GETTING_STARTED.ko.md)** · **[Getting Started (EN)](docs/GETTING_STARTED.md)** | 설치, 프로바이더 설정, 일상 활용 단계별 가이드 |
| **[게이트웨이 운영 가이드](harness/brain/docs/GATEWAY_OPERATIONS.ko.md)** | 24/7 Telegram · Slack · Discord 데몬 및 HITL 승인 운영 |
| **[Action Deck 아키텍처](harness/brain/docs/ACTION_DECK_ARCHITECTURE.md)** | 등록형 0-LLM 즉시 실행, 멀티스텝 시퀀스, 프로필/실시간 SSE, Cron/Task 트리거 및 메신저·콕핏·용연 Work 연동 |
| **[아키텍처 (`BRAIN.md`)](harness/brain/BRAIN.md)** · **[MCP 가이드](harness/brain/docs/MCP.md)** · **[전체 문서 인덱스](harness/brain/docs/README.ko.md)** · **[변경 이력](harness/brain/CHANGELOG.md)** | 시스템 아키텍처 개요, MCP 연동, 전체 서브시스템 규격 및 버전 히스토리 |

## 모노레포 구성

기존 npm 배포 패키지 이름은 [`ryuis-brain`](https://www.npmjs.com/package/ryuis-brain)으로 유지됩니다.

| 디렉터리 | 역할 |
| :--- | :--- |
| [harness/brain](harness/brain/README.ko.md) | 코어 순수 DAG 하네스, CLI, 통합 앱 런처, 내장 원자 도구 및 `ryuis-brain/runtime` |
| [apps/cockpit](apps/cockpit/README.md) | Zero-build Mission Control 웹 콕핏 SPA (`brain serve` 내장 서빙 및 독립 `:3198` 프록시) |
| [apps/api](apps/api/README.md) | 통합 조합형 REST API · OpenAI 호환 · WebSocket · 선택형 멀티테넌트 SaaS 백엔드 (프리셋, `--mount`, `--extra-endpoint`, `ryuis-brain/runtime` 인프로세스 연동) |
| [apps/gateway](apps/gateway/README.md) | 독립 실행 24/7 Telegram · Slack · Discord 및 IPC 게이트웨이 데몬 (`ryuis-brain/runtime` 인프로세스 연동) |
| [apps/live-control](apps/live-control/README.md) | 독립 실행 Gemini Live 실시간 음성·카메라·화면 스트리밍 브릿지 및 Live Studio UI |
| [apps](apps/README.md) · [apps/website](apps/website/README.md) | 애플리케이션 그룹 및 `asharyu-design-react` 기반 공식 제품·문서 웹사이트 |
| [apps/yongyeon](apps/yongyeon/README.md) | **용연(龍淵)** · **[Aria Live Studio](apps/yongyeon/README.md#aria-live-studio)** — Aria용 1인칭 3D 수묵 성역 및 결정론적 월드모델 |
| [plugins](plugins/README.md) | 독립 버전 확장 패키지 (플러그인 SDK + 공식 번들 플러그인 10종) |
| [docs](docs/README.md) | 시작 가이드, 워크스페이스 아키텍처 및 설계 문서 |

선택적 앱 실행:

```sh
pnpm run website:dev      # 공식 웹사이트 실행 (Asharyu React)
pnpm run yongyeon:serve    # 용연 3D 성역 실행 (http://127.0.0.1:3299)
# 또는 전역 npm 설치 환경에서:
brain yongyeon
```

## 로컬 개발 및 검증

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run audit:i18n
pnpm run test:all
pnpm run test:apps
pnpm run test:plugins
pnpm run test:yongyeon
pnpm run build
pnpm run test:smoke
pnpm run eval
```

소스에서 직접 설치하려면 [install.sh](install.sh) 또는 [install.ps1](install.ps1)을 사용할 수 있으며, 버그 제보나 제안은 [GitHub Issues](https://github.com/yoonjonglyu/brain/issues)로 남겨 주세요(API 키나 개인 로그는 제외).

---

<div align="center">
  <p>Designed &amp; maintained by <strong>Isa (Yoonjong Ryu / <a href="https://github.com/yoonjonglyu">@yoonjonglyu</a>)</strong> · <strong>RyuisLabs (류이즈랩스)</strong></p>
</div>

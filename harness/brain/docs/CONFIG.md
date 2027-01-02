# Brain Configuration Subsystem Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Enterprise Configuration Architecture)
- **대상 레이어**: `config/` (Declarative Policies & Profiles) & `src/infra/config/`
- **상위 연계**: [`docs/HARNESS.md`](./HARNESS.md) & [`docs/APP.md`](./APP.md)
- **핵심 목표**: 5단계 계층형 설정 오버라이드, Zod 기반 부팅 유효성 검증, 시크릿 보안 마스킹, 런타임 정책 핫 리로딩
---

## 1. 개요 및 계층형 우선순위 모델 (Hierarchical Override Model)

Brain Configuration Subsystem은 시스템 전체의 설정(데이터 디렉터리, 모델 키, 보안 정책, 레이트 리미트)을 단일 인터페이스로 관리합니다.

설정 값은 아래의 우선순위 사다리(Ladder)에 따라 높은 레벨이 낮은 레벨을 덮어씁니다(Override):

```
 [Level 5: Per-Request Options] (최고 우선순위 - API 인입 옵션 / CLI 플래그)
               ▲
 [Level 4: Agent Profile Runtime] (profile.json 내 runtime 설정)
               ▲
 [Level 3: Project Local .env] (<workspace>/.env 파일)
               ▲
 [Level 2: Global User .env] (~/.brain/.env 글로벌 환경 설정)
               ▲
 [Level 1: Configuration Policies] (config/harness-policy.json, config/models.json)
               ▲
 [Level 0: Factory Defaults] (최하위 우선순위 - 코드 내 기본값)
```

---

## 2. Zod 기반 부팅 검증 스키마 (`src/infra/config/`)

애플리케이션 부팅 시 필수 설정의 누락, 잘못된 URL 형식, 부적절한 포트 번호 등을 사전에 엄격히 검증하여 런타임 장애를 방지합니다.

```typescript
import { z } from 'zod';

export const AppConfigSchema = z.object({
  environment: z.enum(['development', 'test', 'production']).default('development'),
  
  paths: z.object({
    data: z.string().default('./data'),
    logs: z.string().default('./logs'),
    sessions: z.string().default('./data/sessions')
  }),

  server: z.object({
    port: z.number().int().min(1024).max(65535).default(3199),
    host: z.string().default('127.0.0.1'),
    corsOrigins: z.array(z.string()).default(['*'])
  }),

  keys: z.object({
    gemini: z.string().optional(),
    anthropic: z.string().optional(),
    openai: z.string().optional(),
    telegramBotToken: z.string().optional()
  }),

  harness: z.object({
    maxIterations: z.number().int().min(1).max(50).default(20),
    defaultModel: z.string().default('gemini-1.5-pro'),
    circuitBreakerThreshold: z.number().int().default(3)
  })
});
```

---

## 3. 시크릿 보안 마스킹 (Secret Masking)

`config.getAll()` 또는 로거를 통해 설정 객체를 출력할 때, `keys.*`, `*token*`, `*secret*`, `*password*` 패턴을 가진 필드는 자동으로 `***` 마스킹 처리되어 유출을 원천 방지합니다.

---

## 4. 런타임 정책 핫 리로딩 (Policy Hot Reloading)

보안 가드레일 정책 파일([`config/harness-policy.json`](../config/harness-policy.json))은 파일시스템 감시자(`fs.watch`)를 통해 변경 사항이 실시간으로 감지됩니다.
- 서버 재시작 없이 새로운 금지 명령어(`forbidden_commands`)나 탈옥 키워드가 즉시 인터셉터에 반영됩니다.

---

## 5. 프로덕션 AI 에이전트 백엔드 서브시스템 환경 변수 (`src/server/agent-backend/`)

멀티테넌트 SaaS 및 클라우드 배포 시 사용하는 서브시스템 전용 환경 변수입니다:

| 환경 변수 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `BRAIN_REQUIRE_AUTH` | `false` | `true` 설정 시 모든 API 요청에 Bearer API 키(`bk_live_...`) 인증을 필수로 강제. `false`일 경우 로컬 개발 편의를 위해 `tenant_default` 시스템 테넌트로 자동 우회. |
| `BRAIN_CLOUD_SANDBOX_URL` | — | E2B, Modal, Firecracker 등 원격 마이크로VM 격리 샌드박스 실행기 URL (예: `https://sandbox.internal.corp/exec`). |
| `BRAIN_CLOUD_SANDBOX_KEY` | — | 원격 샌드박스 호출 시 전달할 Bearer 인증 토큰. |
| `PORT` | `3199` | Web Dashboard, REST API 및 WebSocket 게이트웨이 통합 HTTP 서버 포트. |
| `BRAIN_DATA_DIR` | `data/` (또는 `~/.brain/data`) | SQLite WAL 엔진(`agent_jobs.db`, `tenants.db`, `traces.db`) 영속 데이터베이스 저장 루트 경로. |

---

## 6. 사용자 `.env` 온보딩 및 환경설정 절차 (CLI & Web Dashboard)

사용자가 수동으로 텍스트 편집기를 열어 `.env` 파일을 찾거나 수정할 필요 없이, **CLI**와 **Web Dashboard** 양쪽에서 표준화된 절차로 `.env` 환경변수를 설정·관리할 수 있습니다.

### 6.1 CLI 버전 `.env` 설정 절차 (`brain init`, `brain gateway setup` & `/env`)
1. **대화형 4단계 온보딩 마법사 (`src/cli/env-wizard.ts`)**:
   - 터미널에서 `brain init` (또는 `brain env wizard`, REPL 내 `/env wizard`, `/init`) 실행.
   - **[Step 1/4] AI 프로바이더 API 키 설정**: Gemini, OpenRouter, OpenAI, NVIDIA NIM, Anthropic 중 선택 입력.
   - **[Step 2/4] 기본 AI 모델 및 3단계 파이프라인 선택**: 로컬 Ollama(`127.0.0.1:11434`) 자동 탐지 안내 + 3단계 협업 파이프라인 또는 단일 기본 모델 선택.
   - **[Step 3/4] 24/7 멀티 게이트웨이 설정 (선택)**: Telegram, Slack, Discord 토큰 빠른 설정.
   - **[Step 4/4] 웹 대시보드 포트 설정 (선택)**: `PORT` 설정 (기본 `3199`).
2. **대화형 멀티 게이트웨이 설정 마법사 (`src/cli/gateway-wizard.ts`)**:
   - `brain gateway setup` (`brain setup gateway`, `/setup 8`)으로 Telegram / Slack / Discord 설정, 라이브 API 연결 검증, 설정 초기화를 수행합니다.
3. **예산 · RBAC · 세션 스코프 주요 환경변수**:
   - `BRAIN_DAILY_BUDGET_USD`, `BRAIN_MONTHLY_BUDGET_USD`, `BRAIN_BUDGET_ACTION` (`warn | downgrade | pause`)
   - `GATEWAY_SESSION_SCOPE` (`channel | thread`), `GATEWAY_ADMIN_USERS`, `GATEWAY_OPERATOR_USERS`, `GATEWAY_VIEWER_USERS`, `GATEWAY_DEFAULT_ROLE`
4. **원샷 및 대화형 `/env` 명령어 (`src/commands/system.ts`)**:
   - `/env` 또는 `/env list` (`brain env list`): 카테고리별 `.env` 설정 현황(시크릿 마스킹 적용) 및 파일 경로 조회.
   - `/env set <KEY> <VALUE>` (`brain env set GEMINI_API_KEY AIza...`): `.env` 파일에 즉시 기록하고 `ModelManager`를 무중단 핫 리로드.
   - `/env unset <KEY>` (`brain env unset CUSTOM_VAR`): `.env` 및 현재 프로세스 환경에서 변수 삭제.
   - `/env init` (`brain env init`): 기본 `.env` 템플릿 생성.
   - `/env path` (`brain env path`): 현재 활성 `.env` 파일 절대 경로 확인.

### 6.2 Web Dashboard 버전 `.env` 설정 절차 (`⚙️ 환경설정 (.env)` & `/v1/env`)
1. **자동 온보딩 감지 배너 (`#onboarding-banner`)**:
   - 웹 대시보드(`http://localhost:3199`) 접속 시 `GET /v1/health` 및 `GET /v1/env`의 `needsOnboarding` 상태를 확인합니다.
   - 등록된 AI 프로바이더 API 키가 하나도 없으면 상단 버튼이 `⚠️ 환경설정 (.env 미설정)`으로 강조되고, 메인 화면에 **`🔑 지금 .env 설정하기`** 온보딩 배너가 자동 노출됩니다.
2. **통합 `.env` 설정 모달 (`#env-modal`)**:
   - 상단 헤더의 **`⚙️ 환경설정 (.env)`** 버튼을 클릭하면 활성 `.env` 경로와 함께 4개 카테고리(**1. AI 모델 프로바이더 API 키**, **2. 24/7 텔레그램 자율 비서**, **3. 웹 서버 & 백엔드 설정**, **4. 사용자 정의 커스텀 환경변수**) 입력 폼이 열립니다.
   - 값을 입력하고 **`💾 변경사항 .env 저장 및 즉시 반영`**을 누르면 `POST /v1/env`를 통해 `.env` 파일에 영구 저장되며 서버 재시작 없이 즉시 모델과 런타임에 반영됩니다.
   - 개별 항목 우측의 **`삭제`** 버튼을 통해 `DELETE /v1/env/:key`로 특정 변수를 제거할 수 있습니다.


## BASIC adaptive execution setting

`harness.adaptiveExecution` is a boolean, default `true`, registered in the configuration schema and `SelfConfigRegistry` (tier 2, persisted through `settings.json`). Example overlay: `{"harness":{"adaptiveExecution":false}}`. This disables evidence-driven BASIC quality selection, not safety gates or existing provider availability fallback. Model stages and explicit model pins are configured through the existing model subsystem; see [Models](MODELS.md). No new provider credentials are required.

### Interface locale

`system.locale` (`en` or `ko`) is the default interface locale. `BRAIN_LOCALE`, `LC_ALL`, and `LANG` are normalized for initial environment-based defaults. Browser request locale, explicit session locale, and channel hint can override the default without mutating configuration. Response language is separate; see [I18N](I18N.md).


## Per-feature provider policy

The selected chat model controls inference; optional features do not infer permission to send data merely from the presence of an API key. Configure them independently. Existing explicit provider/model choices and Google adapters are retained.

| Setting | Values / behavior |
| --- | --- |
| `BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK` (`models.allowCrossProviderFallback`) | Default false. Automatic fallback, including stage recovery and budget downgrade, stays within the requested endpoint. Set true only if you explicitly permit prompt/image transfer to other configured endpoints. Explicit stage/preset choices still select their requested provider. |
| `BRAIN_EMBEDDING_PROVIDER` (`memory.embeddingProvider`) | `auto`, `google`/`gemini`, `openai`, `ollama`, `local`, `none`. Auto uses a sole configured cloud provider; if multiple cloud keys are present, choose explicitly. `local` requires a loopback Ollama endpoint; `ollama` allows explicitly configured endpoints. No silent provider fallback. |
| `BRAIN_STT_PROVIDER` (`media.sttProvider`) | `auto`, `local`, `gemini`/`google`, `openai`, `groq`, `disabled`. Auto prefers a configured local STT command, otherwise the sole configured cloud adapter. Multiple cloud keys require selection. A failure never silently uploads to another provider. |
| `BRAIN_VIDEO_PROVIDER` (`media.videoProvider`) | `auto` or `gemini`/`google` enables the implemented Gemini video adapter when configured. Other/disabled selections report unavailable without media upload. |
| `BRAIN_IMAGE_PROVIDER` (`models.imageGeneration.endpoint`) | Explicit image endpoint, or auto uses the active model endpoint. Google and OpenAI native image adapters are implemented; compatible custom OpenAI endpoints must declare `supportsImageGeneration: true`. Chat-only endpoints fail without network traffic. |
| `YONGYEON_TTS_PROVIDER` | `browser:local`, `windows-sapi`, `custom-url`, `custom-cmd`, `gemini-tts`, `edge-tts`. New Live Studio defaults to local browser speech with voice off until enabled. Existing explicitly saved voice choices take precedence. No silent cloud fallback. |

The Web Cockpit Gemini Live protocol is optional and is not a generic realtime provider implementation. Unsupported adapters should report unavailable rather than attempt a different cloud service.

**Memory migration:** existing atom content and vectors are retained. New embeddings carry a provider/model space identifier (Ollama also includes endpoint identity); semantic queries compare only compatible spaces. Old unqualified cloud vectors are not used for semantic scoring, so affected queries use lexical retrieval until explicitly reindexed. Do not delete or backfill user memory automatically.

---

## 런타임 의존성 매니페스트 (`config/runtime-deps.json`)

필수·선택 외부 런타임의 최소 버전, 탐색 커맨드, 설치 안내 문구는 [`config/runtime-deps.json`](../config/runtime-deps.json) 단일 파일에서 선언적으로 관리하며 `src/infra/runtime-deps.ts`가 이를 로드해 공용으로 검증합니다.

- **적용 대상**:
  - `install.ps1` / `install.sh`: 로컬 소스 설치 시 `core.node.minVersion`을 동적으로 읽어 검증
  - `brain doctor` (`/doctor`): Core(`Node.js`, `Git`) 및 Optional(`Python 3`, `Pillow`, `edge-tts`, `uv`, 로컬 STT `.venv`) 상태와 원클릭 설치 명령 출력
  - `brain update apply` (`/update apply`): 업데이트 완료 후 `verify-runtime-deps` 단계에서 새 매니페스트 기준 호환성 자동 검증
  - `brain update clean` (`/update clean`): 최신 버전이어도 **사용자 데이터(`BRAIN_HOME`/`~/.brain`, `.env`, `settings.json`, `dataDir` SQLite DB·메모리·세션)** 를 보존한 채 하네스 코드만 전부 삭제·재다운로드하는 클린 재설치. `BRAIN_HOME`/`dataDir`이 코드 경로와 겹치면 `dryRun` 포함 즉시 차단(fail-closed)하며, CLI(`--confirm`, dirty 시 `--force`), REST API(`POST /v1/system/update/clean`, 미확인 시 `400 CONFIRMATION_REQUIRED`), Cockpit(`Clean Reinstall` 버튼 + `CLEAN` 직접 입력) 모두 명시적 경고·확인을 요구합니다.
  - `host-jail-driver.ts` / `agent-tools/editor`: 매니페스트의 OS별 Python 후보(`win32`: `python` → `py -3` → `python3`)를 공용 사용
- **버전 상향 시**: `config/runtime-deps.json`의 `minVersion` / `pipSpec`만 수정하면 진단·업데이트·설치 스크립트에 일괄 반영됩니다.

---

## 통합 음성 · 미디어 설정 (`voice.*`, `media.*`)

별도 설정 파일을 늘리지 않고 기존 `AppConfigSchema`(`src/infra/config/schema.ts`), `harness-config.ts`, `~/.brain/config/settings.json`, `.env` 체계 안에 단일 공용 음성 설정(`voice.tts.*`, `voice.stt.*`, `voice.channels.*`, `voice.safety.*`)을 통합했습니다.

- **공유 설정과 채널 차이**. Gateway는 `voice.tts.*` 설정으로 오디오 파일을 합성한다. 용연은 사용자가 선택한 음성을 우선하며 `YONGYEON_TTS_*` 설정과 `BRAIN_TTS_*` 설정을 지원한다. Cockpit은 사용자가 켜면 브라우저의 로컬 음성만 사용한다. 지원하는 제공자·음색과 설정 우선순위는 채널마다 다르다. [발화 검증 기록](VOICE_STABILIZATION_2027-01-01.md)을 참고한다.
- **우선순위**: 런타임 오버라이드 → `~/.brain/config/settings.json` (`self-registry` / `/config`) → `.env` (`BRAIN_TTS_*` / `BRAIN_STT_*`) → `harness-config.ts` 기본값
- **채널별 응답 정책 (`voice.channels.*`)**:
  - `desktop`: 로컬 OS 스피커(`allowLocalSpeak`) 및 마이크 STT
  - `telegram` / `slack` / `discord`: 인바운드 음성 메모 STT(`inboundStt`)와 아웃바운드 음성 답장 정책(`outboundVoiceReply`: `disabled | on-request | mirror-voice`)을 채널별로 제어 (`telegram.blockLocalSpeakerFallback: true`로 원격 메신저 세션의 로컬 PC 스피커 오출력 차단). Telegram은 `sendVoice`(OGG/OPUS) 및 `sendAudio`(WAV/MP3/M4A 자동 라우팅) 아웃바운드 파이프라인(`GatewayManager.sendVoiceToPlatform` + `synthesizeAudioFileAsync`)을 지원합니다.
  - `webCockpit`은 활성 채팅의 정상 최종 응답만 로컬에서 읽는다. `/v1/live/*`와 Gemini Live WebSocket은 독립 `apps/live-control` 서비스에서 제공한다.
  - `yongyeon`: 공용 `voice.tts.*` 백엔드를 사용하는 신사 음성 출력·립싱크·독백 토글
- **안전 원칙 (`voice.safety`)**: `explicitOptInOnly: true`, `allowSilentCloudFallback: false` (API 키 존재만으로 외부 클라우드 TTS/STT 자동 전송 금지; 활성화 시 Tier 4 HITL 승인 필요), 킬스위치 및 Barge-in 키워드(`["stop", "cancel", "멈춰"]`).
- **편의 설정 & 자동 설치 (`/voice`)**: `/voice` 화면에서 `gemini`/`edge-tts`/`openai` 준비 상태와 추천 목소리 프리셋을 한 번에 확인하고 `/voice tts gemini Leda`, `/voice tts edge-tts`(미설치 시 자동 설치, `install.ps1`/`install.sh`에도 best-effort 포함), `/voice voices`, `/voice fallback on|off`(`voice.tts.fallbackToLocal`, 기본 `false`로 fail-closed 유지), `/voice test`로 즉시 검증합니다.
- **모델 레지스트리 v2 연계 (`models.json` `schemaVersion: 2`)**: `features.{stt, tts, embedding, imageGen, video, realtime}` 슬롯과 `kind`/`modalities` 메타데이터로 비채팅 모델을 분리 관리합니다. 원격 오픈 카탈로그(`models.dev/api.json`) 조회는 기본 활성화되어 있으며 오프라인 시 내장 시드(`BUILTIN_SEED_RULES`)로 자동 폴백됩니다(상세 내용은 [MODELS.md](MODELS.md#10-model-taxonomy-v2-4-tier-multi-modal-vendor-sync--feature-slots-srcmodelstaxonomyts) 참고).

---

## Companion Mode 설정 (`companion.*`)

별도 DB·스케줄러·음성 엔진을 만들지 않고 기존 Doll/Memory/Live Control을 얇게 연결하는 동반자 모드 설정(`settings.json` / `SelfConfigRegistry` `riskTier: 2`, 기본 `enabled: false`).

| 키 | 기본값 | 설명 |
| --- | --- | --- |
| `companion.enabled` | `false` | Companion Mode 마스터 스위치 |
| `companion.incognitoDefault` | `false` | 세션 미지정 시 기본 인코그니토(메모리·에피소드·교훈·Doll 상태 저장 생략) |
| `companion.recallCuesEnabled` | `true` | 동적 `<user>` 프롬프트에 `<companion_cue>` 주입 (`<system>` 바이트 불변) |
| `companion.conversationalHeartbeat` | `true` | 자율 하트비트에서 보고서 톤 대신 1~2문장 대화형 오프닝 사용 |
| `companion.cadenceAdaptive` | `true` | 미응답 핑 시 적응형 백오프(`cadence_deferred`) 적용 |
| `companion.openingStyle` | `'warm'` | `'warm' \| 'concise' \| 'playful'` |
| `companion.liveBindDoll` | `true` | Live Control 음성 세션에 장착된 Doll 말투·기억 단서 바인딩 |
| `companion.collapseToolLogsInUi` | `true` | Cockpit 채팅의 `<tool_call>` 카드를 요약 `<details>`로 접기 |

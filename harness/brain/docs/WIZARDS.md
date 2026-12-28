# Brain Wizards Architecture & Design (`src/wizards/`)

> **Status**: Active (Promoted from scattered `src/cli/*-wizard.ts` and `src/commands/setup-wizard.ts`)<br>
> **Module Root**: `harness/brain/src/wizards/`<br>
> **Related Docs**: `docs/CONFIG.md`, `docs/MODELS.md`, `docs/GATEWAY.md`, `docs/INTERFACES.md`

---

## 1. 목적 및 모듈 승격 배경

기존에는 초기 온보딩(`brain init`), 게이트웨이 설정(`brain gateway setup`), 세션 내 슬래시 설정(`/setup`, `/env`)이 `src/cli/`와 `src/commands/`에 흩어져 있어 다음과 같은 문제가 있었습니다.

1. **진입점 파편화**: CLI 서브커맨드, REPL 슬래시 명령어, 테스트 코드가 각기 다른 경로에서 위자드를 직접 import했습니다.
2. **프로바이더·키 목록 중복 하드코딩**: `env-wizard.ts`, `model-helpers.ts`, `doctor.ts`, `config/index.ts`가 각각 독립된 프로바이더 배열을 들고 있어, 새 프로바이더를 추가할 때마다 여러 파일을 수동 동기화해야 했습니다.
3. **확장성 부족**: 향후 음성/로컬 STT 위자드, 모델 라우팅 위자드, 스토리지/백업 위자드 등을 추가할 표준 레지스트리가 없었습니다.

이를 해결하기 위해 모든 대화형·메뉴형 설정 흐름을 독립 도메인 모듈 **`src/wizards/`**로 승격하고, 단일 선언적 레지스트리(`registry.ts`)와 동적 키 레지스트리(`config.getKeyRegistryEntries()`)를 결합했습니다.

---

## 2. 디렉토리 및 모듈 구조

```text
harness/brain/src/wizards/
├── index.ts           # 공개 배럴 진입점 (외부 모듈은 여기만 참조)
├── registry.ts        # 선언적 위자드 레지스트리 (listWizards, getWizard, resolveWizardId, runWizard)
├── init-wizard.ts     # 5단계 이중언어(KO/EN) 초기 온보딩 위자드 (brain init / /init)
├── gateway-wizard.ts  # 24/7 메신저 게이트웨이 위자드 & 실시간 연결 검증 (Telegram/Slack/Discord)
└── setup-commands.ts  # REPL/Web/Gateway 공용 슬래시 핸들러 (/setup, /env)
```

### 이전 경로 정리 (Shim 제거)
모든 내부 진입점(`src/cli/main.ts`, `src/commands/system.ts`, `scripts/run_gateway.js`, 테스트)이 `src/wizards/*`를 직접 참조하도록 전환되었으며, 불필요한 하위 호환 더미 심(`src/cli/env-wizard.ts`, `src/cli/gateway-wizard.ts`, `src/commands/setup-wizard.ts`)은 제거 대상입니다.

---

## 3. 단일 진실 공급원 (Dynamic Data Binding)

위자드 모듈은 프로바이더 목록이나 환경변수 정의를 자체 하드코딩하지 않습니다.

```text
src/infra/config/index.ts (ENV_DEFINITIONS)
  └── config.getKeyRegistryEntries(kind?: 'ai' | 'gateway')
        ├── src/wizards/init-wizard.ts      (Step 1 프로바이더 번호/ID 동적 목록)
        ├── src/commands/model-helpers.ts   (/key 상태 출력 및 등록)
        ├── src/commands/doctor.ts          (/doctor AI 프로바이더 진단)
        ├── src/infra/config/index.ts       (setApiKey, getApiKeyStatus, getEnvStatus, ensureEnvTemplate)
        └── src/server/web/modals.js        (Web Cockpit .env 모달 카테고리별 동적 렌더링)
```

- 새 AI 프로바이더를 `ENV_DEFINITIONS` (`category: 'providers'`, `secret: true`)와 `config/models.json`에 추가하면, `brain init`의 프로바이더 메뉴 번호(`1~N`), ID/별칭 매칭, `.env` 템플릿 생성까지 **별도 위자드 코드 수정 없이 자동 반영**됩니다.
- 모델 기본값과 3단계 파이프라인 제안 역시 `modelManager.getProviderDefaults(endpoint)` 및 `modelManager.resolveConfiguredProvider()`를 동적으로 조회합니다.

---

## 4. 위자드별 설계 및 흐름

### 4.1 Wizard Registry (`src/wizards/registry.ts`)
- **`InteractiveWizardId`**: `'init' | 'gateway'`
- **`WizardDescriptor`**: `{ id, aliases, title, description, cliInvocation, slashInvocation? }`
- **주요 API**:
  - `listWizards()`: 등록된 모든 위자드 메타데이터 반환
  - `resolveWizardId(input)`: ID 또는 별칭(`onboarding` → `init`, `gw` → `gateway`) 정규화
  - `getWizard(idOrAlias)`: 단일 위자드 메타데이터 조회
  - `runWizard(idOrAlias, options?)`: 타입 오버로드된 단일 실행 진입점

### 4.2 Init / Onboarding Wizard (`src/wizards/init-wizard.ts`)
`brain init`, `brain env wizard`, `brain setup`, REPL `/init`에서 실행되는 5단계 이중언어(한국어/영어) 온보딩 흐름입니다.

1. **Language & `.env` 초기화**: `config.ensureEnvTemplate()`로 `~/.brain/.env` 보장, `system.locale`을 `settings.json`에 영속 저장.
2. **Step 1/5 — AI 프로바이더 키 설정 (복수 폴백 루프)**:
   - `config.getKeyRegistryEntries('ai')` + 로컬 `ollama` 항목을 동적 번호(`1~N`)로 출력.
   - 번호(`1`), ID(`groq`), 별칭(`google`, `claude`) 모두 입력 허용.
   - 저장 즉시 `config.setApiKey()` + `modelManager.reloadProviders()`로 런타임 반영.
3. **Step 2/5 — 모델 파이프라인 & HITL 승인 모드**:
   - 로컬 Ollama 설치 모델 자동 감지(`discoverLocalOllamaModels`).
   - 3단계 협업 파이프라인(`applyProviderDefaults`), 단일 기본 모델, 로컬 오프라인 중 선택.
   - HITL 승인 모드(`manual` / `auto` / `turbo`) 영속 저장(`approvalGrants.setMode(..., true)`).
4. **Step 3/5 — 24/7 메신저 게이트웨이 & 실시간 검증**:
   - Telegram / Slack / Discord 토큰·채널 입력 후 `verifyGatewayConnection()`(또는 테스트 주입 `verifyPlatform`)으로 즉시 API 연결 검증.
5. **Step 4/5 — 로컬 음성 STT & 저장 경로**:
   - `~/.brain/tools/stt/stt_cli.py` + `.venv` 자동 감지 시 `BRAIN_STT_CMD` 원클릭 연결 제안.
   - `BRAIN_DATA_DIR`, `BRAIN_WORKSPACE` 사용자 지정 경로 생성 및 `.env` 저장.
6. **Step 5/5 — Web Cockpit 포트 & 시작 가이드**:
   - `PORT` 저장 후 OS별(`win32` `gateway startup` vs Unix `gateway start`) 다음 실행 명령 치트시트 출력.

### 4.3 Gateway Wizard (`src/wizards/gateway-wizard.ts`)
- `brain gateway setup [--platform telegram|slack|discord]` 전용 대화형 마법사.
- 플랫폼별 현재 설정 요약(토큰 마스킹, 세션 격리 키 `telegram-<chatId>` 등), 개별 설정/초기화(`clearPlatformConfig`), 일괄 연결 검증(`verifyGatewayConnection`)을 제공합니다.
- `verifyGatewayConnection()`은 `init-wizard.ts`와 `setup-commands.ts`(`/setup 8 verify`)에서도 공유됩니다.

### 4.4 Slash Setup & Env Handlers (`src/wizards/setup-commands.ts`)
- **`/setup [1..9]`**: 터미널 TTY 없이도 REPL·웹 콕핏·메신저 게이트웨이에서 동일한 번호 기반 빠른 설정 제공(모델/파이프라인, API 키, 프로필, Plan 모드, 특화 모델, 고급 개발 설정, `.env`, 게이트웨이 검증, 저장 경로).
- **`/env [list|set|unset|init|path]`**: `.env` 상태 조회(시크릿 마스킹), 변수 설정/삭제, 템플릿 초기화.

---

## 5. 진입점 매트릭스

| 사용자 명령 | 라우팅 위치 | 실행 대상 |
| :--- | :--- | :--- |
| `brain wizard [list\|init\|gateway]` | `src/cli/main.ts` | `listWizards()` / `runWizard()` |
| `brain init` / `brain setup` / `brain env wizard` | `src/cli/main.ts` | `runWizard('init')` |
| `brain gateway setup [--platform <p>]` / `brain setup gateway` | `src/cli/main.ts` | `runWizard('gateway', { initialPlatform })` |
| REPL `/init` / `/env wizard` / `/setup wizard` | `src/cli/main.ts` | `runWizard('init', rl)` |
| `/setup [1..10\|wizards]` | `src/commands/index.ts` → `setupHandler` | `src/wizards/setup-commands.ts` |
| `/env [list\|check\|set\|unset\|init\|path]` | `src/commands/index.ts` → `envHandler` | `src/wizards/setup-commands.ts` |

---

## 6. 보안 및 설정 분리 원칙

1. **시크릿과 비시크릿의 저장소 분리**:
   - API 키·봇 토큰·경로 오버라이드 → `~/.brain/.env` (시크릿 출력 시 `xxxx...xxx` 마스킹).
   - 언어(`system.locale`), 승인 모드, 음성/라우팅 옵션 → `~/.brain/config/settings.json` 오버레이.
2. **무음 클라우드 폴백 금지**:
   - 위자드에서 특정 프로바이더 키를 등록하거나 로컬 STT를 건너뛰더라도, 명시적 허용 없이 다른 유료 프로바이더로 자동 전환하지 않습니다.
3. **HTTP `/v1/env` 보안 경계 (`src/server/routes/system-routes.ts`)**:
   - `/v1/env`는 Web Cockpit Settings 모달(`src/server/web/modals.js`) 전용 백엔드입니다.
   - `POST /v1/env`와 `DELETE /v1/env/:key`는 **루프백(`127.0.0.1` / `::1`) 전용 + 서버 토큰 인증 필수 + `ENV_DEFINITIONS` 화이트리스트**로 보호되며, 로컬 셸 명령을 실행할 수 있는 `BRAIN_STT_CMD`·`BRAIN_TTS_CMD`는 HTTP를 통한 변경이 차단됩니다(CLI `/env set` 또는 `brain init` 전용).

---

## 7. 테스트 설계 및 확장 가이드

### 테스트 주입 인터페이스
`runInteractiveEnvWizard`와 `runInteractiveGatewayWizard`는 TTY 없이 결정론적 테스트가 가능하도록 다음 옵션을 받습니다.
- `input?: NodeJS.ReadableStream` (`PassThrough`로 응답 시퀀스 주입)
- `output?: NodeJS.WritableStream` (프롬프트 감지 및 출력 검증)
- `verifyPlatform?: (platform) => Promise<{ ok: boolean; detail: string }>` (외부 API 호출 목킹)

### 새 위자드 추가 절차
1. `src/wizards/<name>-wizard.ts` 작성 (`input`/`output` 주입 가능하게 설계).
2. `src/wizards/registry.ts`의 `InteractiveWizardId`, `WIZARD_DESCRIPTORS`, `runWizard()`에 등록.
3. `src/wizards/index.ts`에서 공개 함수와 타입 재수출.
4. `src/cli/main.ts` 또는 `src/commands/`에 진입점 연결 후 `tests/core/`에 비대화형 스트림 테스트 추가.

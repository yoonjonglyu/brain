# Brain CLI 명령어 최신화 및 사용자 모델·설정 등록 구현 플랜

> **작업 목표**: 다른 AI 모델이나 개발자가 이 문서만 읽고도 즉시 구현과 검증을 완수할 수 있도록 작성된 상세 실행 명세서입니다. 기존 통합 테스트 스위트(`scripts/test_*.js`)와의 하위 호환성을 100% 유지하면서 CLI 명령어를 정돈하고, 사용자 모델 및 설정 등록 기능을 추가합니다.

---

## 1. 현황 진단 (As-Is 문제점)

1. **명령어 처리기 이원화 및 중복**:
   - `core/runner.js`의 `handleSlashCommand()`와 `src/cli-handlers.js`의 `CommandHandler`에 슬래시 명령어가 중복 구현되어 있습니다.
   - `/model`, `/profile`, `/clear`, `/approve`, `/reject`, `/help` 등이 두 파일에서 서로 다른 출력 포맷과 검증 로직으로 동작합니다. (예: `cli-handlers.js`의 `/model`은 미등록 모델 ID를 검증 없이 통과시키는 버그 존재)
2. **구버전(v1) 레거시 명령어와 최신(v2) 명령어 혼재**:
   - `src/cli-handlers.js`의 `/persona`는 `roles/` 디렉터리의 파일명을 확장자(`.json`)도 제거하지 않은 채 읽어들여 사실상 정상 동작하지 않는 v1 유물이며, v2의 `/profile`과 역할이 겹칩니다.
   - `cli-handlers.js` 내부의 `handleStatus()`는 호출되지 않는 데드 코드입니다.
   - `/help` 실행 시 15개 이상의 명령어가 카테고리 구분 없이 나열되어 가독성이 떨어집니다.
3. **사용자 모델 및 설정(API Key 등) 등록 인터페이스 부재**:
   - 새 모델을 추가하려면 사용자가 직접 `models/registry.json`을 수동 편집해야 하며, API 키나 기본 설정을 CLI에서 등록·조회·변경할 수 있는 `/config` 명령어가 없습니다.

---

## 2. 단계별 상세 구현 명세 (Step-by-Step Tasks)

### Phase 1: 슬래시 명령어 체계 최신화 및 단일화

#### 1-1. 명령어 카테고리 재정의 (5대 그룹)
| 카테고리 | 명령어 | 설명 |
| :--- | :--- | :--- |
| **1. 세션 & 코어** | `/status`, `/session [list\|<id>\|delete <id>]`, `/clear`, `/plan [on\|off]`, `/help` | 세션 상태 확인, 세션 전환, 컨텍스트 초기화, Plan 모드(`activeTask`) 토글 |
| **2. 모델 & 프로파일** | `/model [list\|use\|add\|remove\|default\|info]`, `/profile [list\|<id>]` (별칭 `/switch`) | 활성 모델 전환 및 사용자 커스텀 모델 등록/삭제, 에이전트 프로파일 전환 |
| **3. 설정 & 자격증명** | `/config [list\|get\|set\|key\|endpoint]` | 런타임/영구 설정 조회·변경 및 프로바이더별 API 키(`.env`) 등록 |
| **4. 기억 & 스킬북** | `/memory` (별칭 `/memories`), `/remember <내용>`, `/skills` | 영구 장기 기억(`.brain/memories.md`) 조회·추가 및 7대 스킬북 카탈로그 확인 |
| **5. 자율 비서 & 고급** | `/task`, `/tasks`, `/briefing`, `/goal` (별칭 `/project`), `/harness2`, `/approve`, `/reject`, `/gate` | 24/7 백그라운드 태스크 큐, 장기 목표 분해, Harness² 도메인 지식, HITL 승인 |

#### 1-2. `src/cli-handlers.js` 정리 및 다이어트
- **중복 핸들러 제거 및 위임**:
  - `handleClear`, `handleModel`, `handleProfile`, `handleApprove`, `handleReject`, `handleStatus`(데드 코드)를 직접 구현하지 않고 `runner.handleSlashCommand(session, input)`을 호출한 뒤 `ui.printMessage()` 또는 `ui.printExecutionResult()`로 출력하도록 단일화합니다.
  - 단, `/approve`와 `/reject` 실행 시 `ui.printExecutionResult({ status: res.interrupted ? 'interrupted' : 'completed', output: res.output, stats: res.stats })` 형태로 출력하여 CLI UX를 유지합니다.
- **레거시 `/persona` 및 `/init` 정리**:
  - `/plan [on|off]` 명령어를 `runner.handleSlashCommand`에 정식 추가하여 `session.context.activeTask`를 토글하도록 합니다.
  - `/persona`는 `/help` 목록에서는 제거하되, 입력 시 `/persona plan`은 `/plan`으로, `/persona list`는 `/profile list` 안내로 연결하는 하위 호환 브릿지만 남깁니다.
  - `/init` 역시 `/clear` + 런타임 리로드 별칭으로 간소화합니다.
- **카테고리형 `/help` 포맷 적용**:
  - `runner.handleSlashCommand`의 `/help`와 `cli-handlers.js`의 `handleHelp`가 동일한 카테고리별 구조화 도움말을 출력하도록 통일합니다.

---

### Phase 2: 사용자 모델 동적 등록·관리 기능 구현 (`/model` 확장)

#### 2-1. `models/index.js` CRUD 및 영속화 메서드 추가
- `saveRegistry()`:
  - `this.registryPath` (`models/registry.json`)에 현재 `defaultModelId`, `endpoints`, `modelSettings`를 원자적(임시 파일 작성 후 `fs.renameSync`)으로 저장합니다.
  - **주의**: 런타임 테스트용으로 임시 등록된 메모리 전용 모델(예: `mock-fast-e2e` 등 `endpoint`나 `provider`가 없는 Mock 객체)은 `registry.json` 파일에 기록되지 않도록 필터링합니다.
- `addModel(id, spec)`:
  - 필수값 검증: `id`, `endpoint` (등록된 엔드포인트: `google`, `openrouter`, `openai`, `nvidia`, `ollama`), `modelName`.
  - 기본값 보정: `tier: spec.tier || 2`, `temperature: spec.temperature ?? 0.7`, `contextWindow: spec.contextWindow || 128000`, `fallback: spec.fallback || this.defaultModelId`.
  - `this.modelSettings[id]`에 저장 후 해당 엔드포인트의 Provider 인스턴스를 생성하여 `this.models.set(id, instance)`에 등록하고 `this.saveRegistry()`를 호출합니다.
- `removeModel(id)`:
  - 기본 모델(`this.defaultModelId`)이거나 존재하지 않는 모델이면 에러를 던집니다.
  - `this.models.delete(id)` 및 `delete this.modelSettings[id]` 수행 후, 만약 현재 `activeModelId === id`이면 `this.defaultModelId`로 전환하고 `this.saveRegistry()`를 호출합니다.
- `setDefaultModel(id)`:
  - `this.models.has(id)` 확인 후 `this.defaultModelId = id`로 변경하고 `this.saveRegistry()`를 호출합니다.
- `upsertEndpoint(name, epConfig)`:
  - 새로운 OpenAI 호환 엔드포인트(예: 로컬 LM Studio, vLLM, 커스텀 프록시 등)를 `endpoints`에 추가하고 `saveRegistry()`를 호출합니다.

#### 2-2. `core/runner.js`의 `/model` 명령어 확장
- `/model` 또는 `/model list`:
  - 등록된 모든 모델의 `[ID]`, `엔드포인트`, `실제 모델명(modelName)`, `컨텍스트 윈도우`, `활성/기본 여부`를 한눈에 보이도록 출력합니다.
- `/model <id>` 또는 `/model use <id>`:
  - 기존 동작과 100% 호환되게 활성 모델을 `<id>`로 변경합니다 (`✅ 활성 모델이 '<id>'(으)로 변경되었습니다.`).
- `/model default <id>`:
  - `modelManager.setDefaultModel(id)`를 호출하여 영구 기본 모델을 변경합니다.
- `/model add <id> <endpoint> <modelName> [contextWindow] [fallback]`:
  - 예시: `/model add my-flash google gemini-2.5-flash 1048576` 또는 `/model add local-llama ollama llama3.3:70b 128000`
  - `modelManager.addModel(...)` 호출 후 등록 완료 메시지를 반환합니다.
- `/model remove <id>` (별칭 `delete`, `rm`):
  - `modelManager.removeModel(id)` 호출 후 삭제 완료 메시지를 반환합니다.
- `/model info <id>`:
  - 해당 모델의 상세 설정(`endpoint`, `modelName`, `temperature`, `contextWindow`, `fallback`, `pricing`)을 요약 출력합니다.

---

### Phase 3: 사용자 설정 및 API 키 등록 기능 구현 (`/config` 신설)

#### 3-1. `config/index.js` 설정 제어 및 `.env` 영속화 메서드 추가
- `updateEnvFile(envKey, envValue)`:
  - 프로젝트 루트의 `.env` 파일을 읽어 해당 `envKey=` 라인이 있으면 값을 교체하고, 없으면 파일 끝에 추가하여 저장합니다.
  - 동시에 `process.env[envKey] = envValue`를 갱신합니다.
- `setApiKey(provider, apiKey)`:
  - 지원 프로바이더 매핑 테이블:
    - `gemini` (또는 `google`) → `.env`의 `GEMINI_API_KEY` 및 `config.set('keys.gemini', apiKey)`
    - `openai` → `.env`의 `OPENAI_API_KEY` 및 `config.set('keys.openai', apiKey)`
    - `openrouter` → `.env`의 `OPENROUTER_API_KEY` 및 `config.set('keys.openrouter', apiKey)`
    - `anthropic` → `.env`의 `ANTHROPIC_API_KEY` 및 `config.set('keys.anthropic', apiKey)`
    - `nvidia` → `.env`의 `NVIDIA_API_KEY` 및 `config.set('nvidiaModel.apiKey', apiKey)`
    - `telegram` → `.env`의 `TELEGRAM_BOT_TOKEN` 및 `config.set('gateway.telegram.botToken', apiKey)`
  - 키 저장 직후 `modelManager.init()`을 재호출하여 새 API 키로 모델 프로바이더 인스턴스들을 즉시 재초기화합니다.

#### 3-2. `core/runner.js`에 `/config` 슬래시 명령어 추가
- `/config` 또는 `/config list`:
  - `config.getAll(true)`(시크릿 마스킹 활성화)를 기반으로 현재 주요 설정(`default.*`, `system.*`, 등록된 API Key 마스킹 상태, `paths.*`)을 깔끔하게 출력합니다.
- `/config get <key>`:
  - 특정 키(예: `default.model`, `keys.gemini`)의 값을 조회합니다 (보안 키는 마스킹하여 표시).
- `/config set <key> <value>`:
  - 런타임 설정을 변경(`config.set(key, parsedValue)`)합니다. 또한 `default.model` 변경 시 `modelManager.setDefaultModel(value)`와 연동합니다.
- `/config key <provider> <apiKey>`:
  - `config.setApiKey(provider, apiKey)`를 호출하여 `.env`에 영구 기록하고 프로바이더를 리로드합니다.
- `/config endpoint <name> <type> <baseURL> [apiKeyConfig]`:
  - `modelManager.upsertEndpoint(...)`를 호출하여 커스텀 엔드포인트를 등록합니다.

---

### Phase 4: REST API 연동 및 검증 테스트 작성

#### 4-1. `src/server.js` API 엔드포인트 확장
- `POST /v1/models`: 새 모델 등록 (`modelManager.addModel`)
- `DELETE /v1/models/:id`: 모델 삭제 (`modelManager.removeModel`)
- `GET /v1/config`: 마스킹된 전체 설정 조회 (`config.getAll(true)`)
- `POST /v1/config`: 설정 또는 API 키 업데이트

#### 4-2. 신규 통합 테스트 작성 및 기존 테스트 회귀 검증
- **신규 테스트 파일**: `scripts/test_cli_and_config.js` 작성
  1. `/help` 카테고리 출력 검증
  2. `/plan on`, `/plan off` 토글 검증
  3. `/model add`, `/model info`, `/model use`, `/model default`, `/model remove` 전체 생명주기 및 `models/registry.json` 원복 검증
  4. `/config list`, `/config set`, `/config get` 동작 및 시크릿 마스킹 검증
- **기존 테스트 회귀 검증**:
  - `node scripts/test_gateways.js`
  - `node scripts/test_harness_v2.js`
  - `node scripts/test_hermes_e2e.js`

---

## 3. 하위 호환성 주의사항 (필수 유지 출력 키워드)

기존 자동화 테스트들이 슬래시 명령어의 특정 출력 문자열을 `assert`하고 있으므로, 아래 키워드들은 수정 후에도 반드시 출력에 포함되어야 합니다.

1. `/skills` 출력에 `'7대 통합 스킬북'` 문자열 포함 유지 (`scripts/test_gateways.js:59`, `scripts/test_hermes_e2e.js:220`)
2. `/tasks` 출력에 `'24/7 비서 태스크 현황'` 문자열 포함 유지 (`scripts/test_gateways.js:63`)
3. `/task <title> | <prompt>` 출력에 `'접수 완료'` 및 `ID: task-...` 포맷 유지, `/task cancel`에 `'중지/취소 완료'`, `/task delete`에 `'영구 삭제 완료'` 유지 (`scripts/test_gateways.js:67-76`)
4. `/status` 출력에 `'현재 세션 및 에이전트 상태'` 문자열 포함 유지 (`scripts/test_gateways.js:84`, `scripts/test_gateway_v2.js:24`)
5. `/remember` 출력에 `'장기 기억 저장 완료'` 문자열 포함 유지 (`scripts/test_memory_system.js:54`)
6. `/goal` 출력에 `'[자율 프로젝트 착수 완료]'` 문자열 포함 유지 (`scripts/test_project_orchestrator.js:72`)
7. `/harness2` 출력에 `'Google Research Harness²'` 및 `'[Harness² Reflection]'`, `'Harness² Guidance for ['` 문자열 포함 유지 (`scripts/test_harness2.js:106-112`)


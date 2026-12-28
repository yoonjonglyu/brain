# Brain Harness 전체 점검 보고서 (2026-12-26)

- **점검 일자**: `2026-12-26`
- **점검 대상**: `harness/brain` (`ryuis-brain v2.0.10`, 기준 커밋 `61cae99`, 소스 340개 파일 / 94,018 LOC)
- **제외 범위**: `apps/yongyeon` (사용자 요청에 따라 제외)
- **점검 근거**:
  - 정적 교차 무결성 스캔 (`skill.json` ↔ TS export, Web UI ↔ Server `/v1/*`, `i18n.js` EN/KO, `config/models.json`, `fetch` 타임아웃, `setInterval`, `new Database()`, `windowsHide`, 고아 파일, 대형 파일/빈 `catch`)
  - 6개 하위 시스템 직접 코드 검토 (`core/engine`, `protocol`, `prompts`, `harness`, `models`, `gateway`, `server`, `guards`, `agent-tools`, `modules/desktop`, `modules/dolls`, `modules/tasks`, `plugins/mcp`, `infra`, `scripts`)
  - 실환경 진단 및 런타임 로그: `brain doctor`, `run_golden_eval.ts`, `E:\.brain\data\gateway\gateway-error.log`, `E:\.brain\data\model-health.json`, `E:\.brain\data\logs\2026-12-24\app_*.ndjson`

---

## 1. 요약 (Executive Summary)

| 등급 | 건수 | 핵심 영향 |
| :--- | :---: | :--- |
| **P0 (Critical)** | **4건** | Windows MCP 실행 불가(`ENOENT`/`EPIPE`), Telegram 미처리 Promise 거부, IPC 영구 Hang, 게이트웨이 Stale 감지 누락 |
| **P1 (High)** | **6건** | Desktop Takeover 타이트 재시도 및 CP949 깨짐, `fetch()` 타임아웃 부재 5곳, 서버 기본 `0.0.0.0` 바인딩/`?token=` 노출, Tier-0 토큰 팽창·Eval 오염, `self.listDiagnosesAsync` 매니페스트 누락, 타이머 관리 누락 |
| **P2 (Medium / Debt)** | **4건** | `HALF_OPEN` 재시작 초기화로 단일 경량 모델 편중, HITL 일시정지 시 `_desktopActive` 유실, `windowsHide` 누락 3곳, God Files(11개 >1,000 LOC) 및 빈 `catch {}` 과다 |
| **정상 확인 (Healthy)** | **6영역** | Web UI ↔ Server 65개 경로, `i18n.js` EN/KO 대칭, `models.json` 34개 모델 참조 무결성, 미참조 `.ts` 0건, SQLite 직접 생성 정합성, `src/gateway.js` 브리지 |

### 수정 로드맵

```mermaid
flowchart LR
  W1["Wave 1: P0 런타임/크래시 차단"] --> W2["Wave 2: P1 안전/안정성/토큰"]
  W2 --> W3["Wave 3: P2 복원력/관측성"]
  W3 --> W4["Wave 4: 대형 파일 분해"]
```

---

## 2. 상세 점검 결과 (P0 → P1 → P2)

### P0 — Critical (즉시 수정 권장)

#### P0-1. Windows MCP 공식 카탈로그 11/12 실행 실패(`ENOENT`) 및 `stdin` `EPIPE` 크래시 위험
- **위치**:
  - [catalog.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/plugins/mcp/catalog.ts#L29-L140)
  - [mcp-transport.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/plugins/mcp/mcp-transport.ts#L89-L93), [mcp-transport.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/plugins/mcp/mcp-transport.ts#L169), [mcp-transport.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/plugins/mcp/mcp-transport.ts#L191)
- **원인 및 재현**:
  - 공식 MCP 카탈로그 프리셋 12개 중 **11개가 `command: 'npx'`**를 사용합니다.
  - `StdioMcpTransport.ensureProcess()`가 Windows `.cmd` 확장자(`npx.cmd` 등) 해석이나 `shell` 처리 없이 `spawn(this.command, this.args, ...)`를 직접 호출하므로 Windows에서 `ENOENT`로 실패합니다.
  - `request()`/`notify()`의 `proc.stdin.write(payload)`에 `try/catch`가 없고 `proc.stdin.on('error', ...)` 리스너도 없어, 자식 프로세스 조기 종료 직후 쓰기 시 미처리 `EPIPE` 예외가 발생할 수 있습니다.
- **권장 수정**:
  - Windows에서 `npx`/`npm`/`pnpm`/`uvx` 등 `.cmd`/`.bat` 커맨드를 해석하는 헬퍼(`cmd.exe /c` 또는 `where` 기반 절대경로 실행, 인자 이스케이프 포함)를 도입합니다.
  - `this.proc.stdin.on('error', ...)`를 등록하고 `stdin.write`를 안전하게 감싸 `pending` 엔트리를 즉시 reject하도록 보강합니다.

#### P0-2. Telegram `callback_query` 오류 핸들러의 이중 미처리 Promise 거부
- **위치**:
  - [gateway/index.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway/index.ts#L122-L135)
  - [telegram.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway/providers/telegram.ts#L314-L327)
- **로그 근거** (`E:\.brain\data\gateway\gateway-error.log`):
  ```text
  Callback query error: Error: Telegram answerCallbackQuery failed: fetch failed
      at TelegramBotProvider.answerCallbackQuery (...)
      at async HarnessGateway.handleTelegramCallback (...)
  ```
- **원인**: `callback_query` 핸들러의 `catch (error)` 블록 내부에서 `await this.Providers.telegram!.answerCallbackQuery(callback.id, 'Error processing request')`를 **예외 방어(`.catch`) 없이 재호출**합니다. 네트워크 단절 시 `EventEmitter`에서 미처리 Promise 거부(unhandled rejection)로 이어집니다.
- **권장 수정**: `catch` 블록 내 `answerCallbackQuery` 호출에 `.catch(() => {})` 및 에러 로깅을 추가하고, `telegram.ts`의 일시적 네트워크 오류 처리(짧은 재시도 또는 non-fatal 경고)를 정비합니다.

#### P0-3. Gateway IPC 클라이언트(`sendIpcCommand`) 타임아웃 부재 및 빈 EOF 영구 Hang
- **위치**: [gateway/index.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway/index.ts#L264-L305)
- **원인 및 재현**:
  - `net.connect(this._ipcSocketPath, ...)` 소켓에 타임아웃이 전혀 없습니다.
  - `client.on('end', ...)`에서 `if (!settled && buffer.trim())`만 처리하므로, 서버/피어가 빈 응답으로 연결을 닫으면 Promise가 영원히 `pending` 상태로 멈춥니다.
- **권장 수정**:
  - 기본 타임아웃(예: `10s`, `client.setTimeout()` + 타이머)을 추가하고 만료 시 `client.destroy()` 및 명확한 에러로 `reject`합니다.
  - `client.on('end')` / `client.on('close')` 시 `!settled`이면 빈 EOF 오류로 `reject`하도록 처리합니다.

#### P0-4. Gateway 실행기 Stale 감지 누락(`gateway.ts` 단일 mtime 비교) 및 구 경로 런처 혼재
- **위치**:
  - [scripts/run_gateway.js](file:///e:/withc/Documents/coding/brain/harness/brain/scripts/run_gateway.js#L76-L95)
  - 호스트 런처: `E:\.brain\data\gateway\launch-interactive.vbs`
- **증거**:
  - `brain doctor` 출력: `⚠️ Running Gateway (PID 15556) is STALE: compiled dist/ on disk is newer than the running gateway`
  - `launch-interactive.vbs`가 모노레포 루트 심(shim) `E:\withc\Documents\coding\brain\scripts\run_gateway.js`를 호출 중이며, `gateway.pid`(15556)와 실제 실행 중인 `node.exe`(PID 9924) 간 불일치도 관찰되었습니다.
- **원인**: `resolveGatewayEntry()`가 `src/gateway.ts`의 mtime과 `dist/src/gateway.js` mtime만 비교하므로, `src/core/**`, `src/modules/**`, `src/models/**` 등이 수정돼도 재빌드 없이 구 `dist/`로 기동되거나 stale 판정이 부정확해집니다.
- **권장 수정**: `getBuildStamp()`(또는 전체 `src/` mtime/빌드 해시) 기준으로 진입점 및 stale 여부를 판정하고, `launch-interactive.vbs` 및 PID 관리 로직을 단일화합니다.

---

### P1 — High (우선 수정 권장)

#### P1-1. Desktop Computer Use: Human Takeover 쿨다운 중 타이트 재시도 루프 & Capture 오류/CP949 깨짐
- **위치**:
  - [computer-use-guard.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/desktop/computer-use-guard.ts#L378-L415)
  - [agent-tools/system/index.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/agent-tools/system/index.ts#L327-L340)
  - [windows-bridge-executor.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/desktop/windows-bridge-executor.ts#L420-L460), [windows-bridge-executor.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/desktop/windows-bridge-executor.ts#L865-L915)
- **로그 근거**:
  - `2026-12-24/app_02.ndjson`: 10초 takeover 쿨다운 중 `system.mouseClickAsync`가 **4회 연속 재시도**(`paused for 6s` → `3s` → `10s` → `1s`)
  - `gateway-error.log`:
    ```text
    [Gateway Runner] Unhandled Rejection: Error: "8"媛쒖쓽 ?몄닔媛€ ?덈뒗 "Capture"??瑜? ?몄텧?섎뒗 ?숈븞 ?덉쇅媛€ 諛쒖깮?덉뒿?덈떎. "The handle is invalid"
    ```
- **원인**:
  - `HUMAN_TAKEOVER_DETECTED` 응답에 `doNotRetry: true` 및 `remediation` 안내가 빠져 있어 모델이 쿨다운을 무시하고 즉시 재호출합니다.
  - PowerShell 브리지 프로세스의 표준 출력/에러 인코딩이 Windows 콘솔 코드페이지(CP949)와 충돌해 한국어 예외 메시지가 깨지고, 예외가 상위에서 잡히지 않고 `Unhandled Rejection`으로 전파되었습니다.
- **권장 수정**:
  - `HUMAN_TAKEOVER_DETECTED` 반환 시 `doNotRetry: true`와 명시적 `remediation`(쿨다운 대기 또는 사용자 확인 후 `resume`)을 포함합니다.
  - PowerShell 브리지 실행 시 `chcp 65001` / `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`를 보장하고, `Capture` 호출 실패 시 영문 에러 코드(`DESKTOP_HANDLE_INVALID` 등)로 정규화하며 상위 핸들러에서 catch합니다.

#### P1-2. 타임아웃 없는 `fetch()` 호출 5곳 (영구 Hang 위험)
- **위치**:
  - [channel-bridge.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/dolls/channel-bridge.ts#L92) (`api.telegram.org/bot.../sendMessage`)
  - [harnessClient.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway/harnessClient.ts#L33)
  - [gateway-wizard.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/cli/gateway-wizard.ts#L48), [gateway-wizard.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/cli/gateway-wizard.ts#L65), [gateway-wizard.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/cli/gateway-wizard.ts#L87) (Telegram/Slack/Discord 토큰 검증)
- **원인**: `signal: AbortSignal.timeout(...)` 없이 외부 HTTP 요청을 수행해, 원격 엔드포인트 무응답 시 워커/마법사/프로액티브 알림이 무기한 대기할 수 있습니다.
- **권장 수정**: 5곳 모두 `signal: AbortSignal.timeout(10000)`(또는 설정 기반 타임아웃)을 적용합니다.

#### P1-3. HTTP 서버 기본 `0.0.0.0` 바인딩, `?token=` 쿼리스트링 인증 노출, 비동기 `stop()` 미대기
- **위치**:
  - [server.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/server/server.ts#L62), [server.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/server/server.ts#L141), [server.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/server/server.ts#L154-L175)
  - [auth.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/server/middleware/auth.ts#L56)
  - [gateway.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway.ts#L857)
- **원인**:
  - 기본 호스트가 `0.0.0.0`으로 모든 네트워크 인터페이스에 바인딩됩니다.
  - `?token=<secret>` 쿼리스트링 인증은 브라우저 히스토리/프록시/로그에 토큰을 노출할 수 있고, 기동 콘솔에도 평문 토큰 URL이 출력됩니다.
  - `server.stop()`이 동기 `void` 메서드라 `mcpClientManager.closeAll()`, `pluginLoader.unloadAll()`, `desktopDriver.dispose()`가 완료되지 않은 채 프로세스가 종료될 수 있습니다.
- **권장 수정**:
  - 기본 바인딩을 `127.0.0.1`로 두고 원격 접근 시 명시적 opt-in(`BRAIN_HOST=0.0.0.0`)을 요구합니다.
  - SSE/WS 등 브라우저 제약이 있는 경로 외에는 `Authorization`/`x-brain-token` 헤더 인증을 우선하고 평문 토큰 로그 출력을 축소합니다.
  - `stop()`을 `async`로 전환해 `gateway.ts` 종료 시 `await embeddedWebServer?.stop()`으로 정리 완료를 보장합니다.

#### P1-4. `run_golden_eval.ts` `BRAIN_HOME` 미격리 및 실런타임 Tier-0 인사 프롬프트 토큰 팽창
- **위치**:
  - [run_golden_eval.ts](file:///e:/withc/Documents/coding/brain/harness/brain/scripts/run_golden_eval.ts#L70-L75)
  - [prompts/index.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/prompts/index.ts#L485-L635)
- **측정 근거**:
  - 호스트에서 `run_golden_eval.ts` 실행 시 **23/24 (95.8%)** — `t0-greeting: token count 1200 >= maxTokens 1200` 실패 (`avgTier0Tokens: 1438`).
  - 호스트에서 `"안녕하세요!"` 실제 `promptBook.compose()` 측정 결과: **`1,637 tokens`** (`sysChars: 3575`, `userChars: 2961`, `activeSkills: []`, `inactiveCount: 13`).
- **원인**:
  - `run_golden_eval.ts`가 `BRAIN_DATA_DIR`만 임시 디렉터리로 격리하고 **`BRAIN_HOME`을 격리하지 않아** 호스트 `E:\.brain`의 스킬·메모리·도메인·설정이 평가에 섞여 들어갑니다.
  - 실런타임에서도 `developer` 기본 가드레일(Compact Mandate) + `runtime_environment` + 카탈로그 인덱스가 순수 인사 턴에 `1,637` 토큰을 소모합니다.
- **권장 수정**:
  - `run_golden_eval.ts`에서 `BRAIN_HOME`도 샌드박스 임시 경로로 격리하고(테스트/CI 일관성), `golden-tasks.json` 임계치는 낮추지 않습니다.
  - 순수 인사(`plan.tier === 0 && activeSkills.length === 0`) 전용 초경량 시스템 프로토콜/가드레일 축약 모드를 검토해 실사용 토큰과 지연시간을 절감합니다.

#### P1-5. `self.listDiagnosesAsync` 도구 매니페스트(`skill.json`) 누락
- **위치**:
  - [agent-tools/self/index.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/agent-tools/self/index.ts#L654)
  - [agent-tools/self/skill.json](file:///e:/withc/Documents/coding/brain/harness/brain/src/agent-tools/self/skill.json)
- **원인**: 정적 스캔 결과 `self` 도구 모듈은 `declared: 12`이나 `listDiagnosesAsync`가 `export async function`으로 추가되어 `skill.json`에 선언되지 않았습니다. 에이전트가 XML 도구 호출로 RSI 진단 큐를 조회할 때 매니페스트/스키마에 노출되지 않습니다.
- **권장 수정**: `src/agent-tools/self/skill.json`에 `listDiagnosesAsync` 함수 스키마(선택적 `status`, `limit` 파라미터, Tier 1 read-only)를 추가합니다.

#### P1-6. 미해제/비-unref `setInterval` 타이머 및 Web Cockpit 백그라운드 폴링
- **위치**:
  - [gateway.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway.ts#L873), [gateway.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway.ts#L886), [gateway.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/gateway.ts#L896) (`hasClear=false`, 886줄은 `unref=false`)
  - [worker.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/tasks/worker.ts#L49) (`unref=false`)
  - [live-orchestrator.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/live-control/live-orchestrator.ts#L165) (`unref=false`)
  - [screen-streamer.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/live-control/screen-streamer.ts#L44) (`unref=false`)
  - [job-worker.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/server/agent-backend/queue/job-worker.ts#L49) (`unref=false`)
  - [cockpit-views.js](file:///e:/withc/Documents/coding/brain/harness/brain/src/server/web/cockpit-views.js#L1025) (1초 주기 DOM 타이머, `clearInterval` 및 `document.hidden` 가드 없음)
- **원인**: `gateway.ts`의 3개 인터벌 핸들이 저장되지 않아 `shutdown()` 시 해제되지 않으며, 5분 주기 헬스체크(886줄)와 일부 워커 타이머는 비정상 종료 시 이벤트 루프를 붙잡습니다. `cockpit-views.js`의 1초 카운트다운은 비가시 탭에서도 계속 DOM을 쿼리합니다.
- **권장 수정**: `gateway.ts` 인터벌 ID를 배열로 보관해 `cleanupResources()`에서 `clearInterval`하고, 보조 타이머에 `.unref()` 및 `cockpit-views.js`에 `document.hidden` 가드를 추가합니다.

---

### P2 — Medium / Technical Debt

#### P2-1. `FallbackRouter` `HALF_OPEN` 복구 타이머의 재시작 초기화로 인한 단일 경량 모델 편중
- **위치**: [fallback-router.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/models/fallback-router.ts#L25), [fallback-router.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/models/fallback-router.ts#L146-L175)
- **현황 근거** (`E:\.brain\data\model-health.json`):
  - `gemma-4-26b`, `gemma-4-31b`, `gemini-3.8-flash`, `gemini-3.5-flash`, `gemini-3.5-flash-lite` **5개 모델이 모두 `HALF_OPEN`(일시적 503 이력)** 상태로 정체
  - `gemini-flash-lite`가 **262회 호출**을 독식(`SCHEMA_BREACH: tool_call.skillName` 2회 발생)
- **원인**: `_halfOpenLastSeenAt` Map이 메모리에만 유지되어 게이트웨이/프로세스 재시작마다 10분 프로브 타이머가 리셋되며, `CLOSED`인 경량 모델이 계속 최우선으로 선택됩니다.
- **권장 수정**: `halfOpenSince` 또는 `lastProbeAt`을 `model-health.json`에 영속화해 재시작 후에도 주기적 복구 프로브가 제때 실행되도록 개선합니다.

#### P2-2. HITL 일시정지 시 `agent-loop.ts` `finally`가 `_desktopActive`를 삭제해 재개 후 Kill-Switch 가드 약화
- **위치**:
  - [agent-loop.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/core/engine/agent-loop.ts#L145), [agent-loop.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/core/engine/agent-loop.ts#L539-L545)
  - [engine.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/core/engine/engine.ts#L170-L315)
- **원인**: `agent-loop.ts`가 HITL `interrupt`로 `return`할 때도 `finally` 블록이 `delete session.context._desktopActive`를 실행합니다. 승인 후 `engine.resume()`으로 복귀했을 때 `_desktopActive`가 복원되지 않으면 루프 초반의 `computerUseGuard.isKillSwitchEngaged() && session.context?._desktopActive` 체크가 우회될 수 있습니다.
- **권장 수정**: `session.interrupted` 스냅샷에 `_desktopActive` 상태를 함께 보존하고 `resume()` 시 복원하거나, `finally`에서 `interrupted` 반환인 경우 플래그를 유지합니다.

#### P2-3. Windows 자식 프로세스 `windowsHide: true` 누락 (콘솔 깜빡임)
- **위치**:
  - [base-driver.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/core/sandbox/drivers/base-driver.ts#L56) (`taskkill`)
  - [docker-driver.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/core/sandbox/drivers/docker-driver.ts#L48) (`docker info`)
  - [script-runner.ts](file:///e:/withc/Documents/coding/brain/harness/brain/src/modules/tasks/script-runner.ts#L80) (`exec`)
- **원인**: Windows GUI/백그라운드 서비스 환경에서 `windowsHide: true` 누락 시 짧은 콘솔 창이 깜빡일 수 있습니다.
- **권장 수정**: 위 3곳에 `windowsHide: true` 옵션을 명시합니다.

#### P2-4. 구조적 유지보수 부채: 초대형 God Files 및 빈 `catch {}` 집중
- **1,000 LOC 초과 대형 파일 (11개)**:
  - `src/server/web/modals.js` (1,795L)
  - `src/models/index.ts` (1,739L, `any=33`)
  - `src/core/memory/profile-memory.ts` (1,533L, `emptyCatch=15`)
  - `src/infra/updater.ts` (1,207L)
  - `src/server/web/app.js` (1,172L, `emptyCatch=5`)
  - `src/models/vendor-sync.ts` (1,153L)
  - `src/agent-tools/system/index.ts` (1,069L, `emptyCatch=5`)
  - `src/modules/desktop/windows-bridge-executor.ts` (1,068L, `emptyCatch=10`)
  - `src/server/web/cockpit-views.js` (1,062L)
  - `src/server/web/i18n.js` (1,038L)
  - `src/infra/state/index.ts` (1,012L, `any=22`)
- **빈 `catch {}` 집중 상위 파일**:
  - `profile-memory.ts` (15), `live-stream.js` (11), `windows-bridge-executor.ts` (10), `dashboard-routes.ts` (10), `gateway.ts` (9), `data-manager.ts` (9), `discord.ts` (8), `posix-executor.ts` (8), `store.js` (7), `async-utils.ts` (6), `config/index.ts` (6)
- **권장 수정**: 기능 버그(Wave 1~2) 해결 후, `profile-memory.ts`·`windows-bridge-executor.ts`·`models/index.ts`·`modals.js` 순으로 책임 단위 분해 및 디버그 로깅 보강(`logger.debug`)을 진행합니다.

---

## 3. 정상 확인 영역 (Verified Healthy)

- **Web UI ↔ Server `/v1/*` 경로 대칭**: Web UI가 호출하는 65개 `/v1/*` 엔드포인트 모두 서버 라우트에 대응 (누락 0건)
- **Web UI `i18n.js` EN/KO 대칭**: 490/490 키 100% 일치 (스캐너에 잡힌 `en`/`ko` 1건씩은 블록 헤더 자체의 매칭 아티팩트)
- **`config/models.json` 참조 무결성**: 총 34개 모델의 `endpoint`, `fallback`, `providerDefaults`, `safetyFallbackChain` 깨진 참조 0건
- **미참조 `.ts` 파일**: `src/` 내 고아 `.ts` 파일 0건
- **`better-sqlite3` 직접 호출**: 6곳 모두 의도된 용도 (`infra/sqlite.ts` 팩토리, `doctor.ts` 인메모리 진단, 읽기 전용 스냅샷 4곳)
- **`src/gateway.js`**: `scripts/run_gateway.js`에서 사용하는 의도된 유니버설 ESM 브리지 파일

---

## 4. 우선순위별 수정 체크리스트

### Wave 1 — P0 런타임/크래시 차단 (`2e26d9d`, 로컬 커밋 완료)
- [x] `src/plugins/mcp/mcp-transport.ts`: Windows `.cmd` 실행 해석(`resolveWindowsSpawnCommand`, `cmd.exe /d /c`) + `stdin.on('error')` / `write` 방어
- [x] `src/gateway/index.ts`: `callback_query` 오류 응답 `.catch()` + `sendIpcCommand` 타임아웃 및 빈 EOF reject
- [x] `scripts/run_gateway.js`: `getNewestSrcMtimeMs()` 기반 전체 `src/` stale 감지 보강
- [ ] 호스트 운영 조치: `E:\.brain\data\gateway\launch-interactive.vbs` 경로 정리 및 `brain gateway restart` (사용자 수동 실행 권장)
- [x] 검증: `mcp-ecosystem.test.ts` (7/7), `gateways.test.ts`, `typecheck` PASS

### Wave 2 — P1 안전/안정성/토큰 개선 (로컬 커밋 완료)
- [x] `desktop-driver.ts`: `HUMAN_TAKEOVER_DETECTED`에 `doNotRetry: true` 및 `remediation` 추가
- [x] `windows-bridge-executor.ts`: PowerShell UTF-8(No-BOM) 인코딩 + `InvariantCulture` 강제 + `stdin.on('error')` 방어
- [x] 타임아웃 없는 `fetch()` 5곳에 `AbortSignal.timeout` 추가 (`channel-bridge.ts`, `harnessClient.ts`, `gateway-wizard.ts`)
- [x] `server.ts` / `gateway.ts`: 기본 호스트 `127.0.0.1` 전환, 콘솔 URL 내 평문 `?token=` 출력 제거(헤더 안내), `stopAsync()` 추가 및 `gateway.ts` 인터벌 정리
- [x] `scripts/run_golden_eval.ts`: `BRAIN_HOME` / `BRAIN_WORKSPACE` 임시 샌드박스 격리
- [x] `src/agent-tools/self/skill.json`: `listDiagnosesAsync` 매니페스트 등록
- [x] `src/server/web/cockpit-views.js`: 1초 카운트다운 인터벌에 `document.hidden` 가드 추가
- [x] `src/prompts/index.ts`: 순수 Tier-0 인사(`!showPullCatalog`) 시 `memory_sections` 속성 생략으로 타임존 무관 `eval` 24/24 여유 확보
- [x] 검증: Milestone 3 로컬 전체 검증 (`eval` 24/24, `typecheck`, `test:skills` 14/14, `test:server` 8/8, `test:harness` 21/21, `test:core` 35/35, `test:context` 4/4, `test:memory` 7/7, `build`, `verify_dist_smoke.js` 4/4)

### Wave 3 — P2 복원력/관측성 보강 (로컬 커밋 완료)
- [x] `fallback-router.ts` / `model-health.ts`: `HALF_OPEN` 복구 프로브 타임스탬프 영속화 (Phase 5 `8477f9a`, `phase5-domain-purification.test.ts` 검증)
- [x] `agent-loop.ts` / `engine.ts` / `core/session/turn-scope.ts`: HITL `interrupt`→`resume` 간 `_desktopActive` 상태 보존 (Phase 2 `4224c2c`, `session-runtime.test.ts` 회귀 검증)
- [x] `base-driver.ts` / `docker-driver.ts` / `script-runner.ts`: `windowsHide: true` 추가 (Phase 5 `8477f9a`, `phase5-domain-purification.test.ts` 검증)
- [x] 검증: Phase 7 최종 릴리스 게이트 통과 (`tsc --noEmit` EXIT 0, `run_golden_eval.ts` 24/24, 전체 `run_all_tests.ts` 101/101[100/101 + 타이밍 플래키 `semantic-matcher.test.ts` 재실행 `context 4/4`], `npm run build`, `verify_dist_smoke.js` 4/4)

### Wave 4 — 구조 리팩터링 (핵심 완료 · 후속 선택 과제 분리)
- [x] 핵심 모듈 분해: `windows-bridge-executor.ts` (1,071L → 271L), `profile-memory.ts` 타입/스코어링 분리, `system-routes.ts` 3개 서브 라우터 분할 (-351L), `models/pricing.ts` & `models/runtime-hooks.ts` 추출
- [x] 빈 `catch {}` 계측 보강: `gateway.ts`, `dashboard-routes.ts`, `windows-bridge-executor.ts`에 맥락 있는 `logger.debug` 적용
- [x] 6계층 역방향 엣지 `0` / `globalThis[Symbol.for(...)]` `0` / 최대 SCC `91 → 9` (`tests/core/architecture-fitness.test.ts` 래칫 가드 잠금)
- [ ] 후속 선택 과제: `server/web/modals.js` (1,795L) 및 `models/index.ts` 잔여 파사드 메서드 분해, 호스트 `E:\.brain\data\gateway\launch-interactive.vbs` 수동 점검 및 `brain gateway restart`

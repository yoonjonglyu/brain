# 01. 실행 지도와 검토 범위

[감사 목차](README.md) · [앱별 결함](07-apps.md) · [검증 결과](06-validation.md)

기준은 로컬 `main`의 `da426dcb05be29befba70d3c86ed83cca51727d6`이다. `origin/main`은 로컬 추적 참조다. 네트워크 조회 없이 감사 시작 시 ahead 1, 변경 파일 없음으로 확인했다. H는 `harness/brain/`, S는 `harness/brain/src/`다. 표의 위치는 이 커밋에서의 줄 번호다.

## 1. 사용자가 시작한 작업은 어디에서 실행되는가

|표면|실제 연결|상태 소유와 확인할 경계|
|---|---|---|
|CLI|루트 `bin/brain.js:2` → `H/bin/brain.js:13–68` → `S/main.ts:1` → `S/cli/main.ts:10–11,239–285,400`. 루트 `package.json:18`의 start는 H의 index.ts를 거친다.|일회성 run·슬래시 명령·대화 루프의 종료 지점이 다르다. 일회성 flushAndClose와 A06 대체 실행을 분리해 본다.|
|앱 위임|`H/scripts/app-launcher.js:35–76,98–124,156–170`에서 serve/web은 API, gateway는 별도 스크립트, cockpit·live-control·yongyeon은 각각의 엔트리를 선택한다.|설치본 bundled 경로와 workspace dist/src 우선순위가 다르다. Live Control은 이 레지스트리에서 workspaceSrc만 가진다. 설치본 지원 여부는 별도 확인 대상이다.|
|조립과 파사드|`S/runtime.ts:3–9,203–225` → `S/composition/bootstrap.ts:158–202` → `S/composition/brain-runtime.ts:22–53`. kernel의 수명주기·도구·runner 계약을 통해 결합한다.|initialize는 순차, shutdown은 뒤집힌 배열을 Promise.allSettled로 동시에 처리한다. 등록 순서의 역순 완료는 보장되지 않는다. 등록된 dispose 대상은 MCP·plugin·desktop이다. DB·worker·HTTP 종료는 각 호스트 책임이다.|
|API|`apps/api/src/server.ts:6–9,58–78` → `api-server.ts:155–190,311–373,430–460,502–510`. 기본 인증과 custom auth 경로, 공개 경로를 구분한다.|일반 `routes/session-routes.ts:137–168,206–217,229–231,307,335–360`은 chat·broadcast·진행 SSE·승인을 담당한다. broadcast 전용 profile과 명령 제한이 있다. 별도 리스너는 공유 런타임의 중복 종료를 피해야 한다.|
|OpenAI 호환 및 SaaS|`apps/api/src/routes/openai-compat-routes.ts:256–284,429–445`의 direct/agent와 `saas/index.ts:54–80`의 선택형 job backend는 다른 경로다.|direct는 도구 루프를 거치지 않는다. agent는 actor 기반 세션명, SaaS는 자체 tenant/job과 세션 연결이 있다. 서로의 격리 또는 승인 보장을 대신하지 않는다. A01–A04, M03–M06 참조.|
|Gateway|`apps/gateway/src/daemon.ts:82,100–125,163–211,266–295,339–355,373,569,635–666` → `session-queue.ts:52–99` → runner. Telegram·Slack·Discord를 처리한다.|채널/스레드 키와 취소 epoch로 대기 작업을 무효화한다. 활성 호출은 별도 kill signal을 사용한다. `daemon.ts:692–715`의 내장 API는 같은 runtime을 주입받는다. 별도 프로세스의 Map은 공유되지 않는다.|
|Web·실시간|`apps/cockpit/src/server.js:71–119`는 API와 SSE를 프록시한다. `public/store.js:176–189`는 이벤트를 구독한다. `apps/live-control/src/live-orchestrator.ts:126–137,238–278`은 별도 실시간 콜백을 다룬다.|일반 CUA의 관측·사람 개입·결과 재확인과 Live의 안전 게이트는 구현이 다르다. 프록시의 연결 해제와 upstream 계산 중단은 각각 시험한다.|
|용연 연계|`apps/yongyeon/src/bridge/brain-bridge.js:82–132,216–251,262–275,310–360` → API snapshot, chat, broadcast, event stream. `src/server/bridge-lifecycle.js:48–71,108–118`이 동기화와 해제를 관리한다.|API·선택적 local-db-mirror·standalone 출처를 나눈다. 조회 재연결과 POST 재전송을 구분한다. 45초 클라이언트 제한 후 로컬 대화 응답이 가능하므로 원격 취소로 해석하면 안 된다. 용연 내부 모델링은 범위 밖이다.|

## 2. 턴 안에서 실제로 일어나는 일

1. **진입과 잠금** — `S/core/engine/runner.ts:218–265`가 조립을 확인하고 `core/session/session-runtime.ts:57–92`의 세션별 대기열과 재진입 범위 안에서 입력을 검사한다. `core/session/turn-scope.ts:79–90`은 signal을 연결한다. 일반 핸들러와 직접 /plan 명령은 공통 beforeTurn 이전에 반환할 수 있다. 재개 역시 별도 경로다.
2. **기억과 호출 준비** — runner:275–305에서 preturnMemoryRouter → runBeforeTurn → engine.run. `core/memory/preturn-router.ts:75–117`은 기본 5개, 1200ms 의미 검색 후 일반 조회로 대체하고 현재 세션을 제외한 기본 48시간·4개 이벤트를 받을 수 있다. profile의 읽기 범위와 소유 주체의 권한은 각각 확인해야 한다. `core/engine/turn-pipeline.ts:28–56`의 훅 예외는 격리되므로 필수 보안 판정을 관측 훅 하나에 의존해서는 안 된다.
3. **일반과 계획 분기** — `core/engine/engine.ts:128–178,390–420`은 명시 선택·전문화·plan 여부를 반영한다. 일반은 AdaptiveExecutionPolicy를 사용하는 runStep으로, 계획은 `plan-coordinator.ts:93–125,197–245,259–346`의 planner → 순차 worker → verifier와 조건부 REWORK로 간다. 단계 파싱 실패 시 원래 요청 단일 단계로 대체한다. 계획 산출물, 도구 배치, 별도 장기 프로젝트 큐는 서로 다른 순서 규칙을 가진다.
4. **입력과 모델** — `S/harness/index.ts:115–166,176–201`에서 모델 상태를 확인하고 prompt와 budget을 계산한 뒤 generate와 출력 검사를 거친다. `models/index.ts:897–907,927–934` → `models/execution-engine.ts:46–104` → `models/fallback-router.ts:109–124,227–248` 순으로 설정·비용·제외 목록·교차 공급자 조건·비전·창 크기·쿼터·복구 후보를 반영한다. 호출별 메타데이터와 최종 사용량은 [모델 계약](04-model-context.md)에 정리했다.
5. **반복과 종료** — `core/engine/agent-loop.ts:106–146,182–196,314,450–475,512–581`에서 반복 한도, 피로, 중단, 파싱·가드와 도구 피드백을 다룬다. 최종 응답에서 soft landing이 아니면 방법론 게이트를 검사한다. `core/methodology/gate.ts:211–229`는 제한 횟수 뒤 unverified_after_retry를 허용한다. `core/engine/methodology-loop-bridge.ts:124–169`는 재검증 입력·주의 문구를 구성한다. 이 주의 문구는 업무 성공 상태와 함께 읽어야 한다.
6. **효과와 중단** — dispatcher가 ID와 정책을 결정하고 승인형은 session.interrupted에 저장한다. 일반 실행은 middleware → profile·path → journal → skillRegistry → 결과·관측으로 이어진다. `core/engine/engine.ts:184–217,273–315,351–384`가 승인 후 재개하고 필요하면 planContinuation을 잇는다. `plan-coordinator.ts:220–230`의 추가 저장은 최초 승인 요청과 별도이며 재개 정보 유실 시험이 필요하다.
7. **정산과 기억** — `core/engine/runner.ts:154–184,330–382,420–493,522–543`에서 완료·중단 구분, 히스토리·누계·비동기 교훈·에피소드를 처리한다. `core/context/fact-ledger.ts:81,266`의 구조화 사실, chat_summary, profile atom, DomainLibrary는 별개다. `core/memory/profile-memory-compaction.ts:141–199`은 프로필별 동시 압축을 억제하고 최신 레코드를 다시 읽어 증가분을 보존한다. 동수 교체·삭제 경쟁과 다중 프로세스 일관성은 추가 검증 대상이다.

## 3. 저장소와 복구 단위

|기록|현재 근거|복구 시 알아야 할 점|
|---|---|---|
|세션·승인|`S/infra/state/index.ts:223–236,269–352,359–432`|일반 대화는 지연 snapshot, 승인 claim·clear는 별도 DB 검사다. 메모리상 성공, DB 저장, 외부 실행은 서로 다른 시점이다.|
|도구 저널·영수증|`S/infra/tool-execution-journal.ts:218–286,338–384`, `infra/execution-receipt.ts:72–136`|호출 ID, 재시도 연결, 결과 요약을 대조한다. 기록이 없는 경우 미실행으로 확정하지 않는다.|
|assistant·cron·SaaS|`S/modules/tasks/task-store.ts:321–368`, `worker.ts:87–132`, `apps/api/src/saas/queue/job-worker.ts:73–113`|선점, 소유 세대, cron 회차, job 승인은 분리한다. PID만으로 늦은 실행을 차단하기 어렵다.|
|비용·기억|`S/core/budget/cost-ledger.ts:100–164`, `core/memory/domain-library.ts:205–216`|토큰 측정 출처, 업무 소유자, 보존 기간을 따로 확인한다. 대화 삭제가 파생 기억 삭제까지 보장하는지는 미확인이다.|
|Git·RSI|`S/core/checkpoints/checkpoint-manager.ts:121–190`, `modules/rsi/promoter.ts:219–249,276–358`|파일 복원, 코드 승격, 사용자 overlay 교체, 프로세스 건강은 다른 복구 단위다. DB 백업이나 외부 효과 취소를 대신하지 못한다.|

## 4. 정적 검사 범위

Git 추적 JS/TS 계열 파일을 설치된 TypeScript 5.9.3의 createSourceFile로 읽었다. 구문 진단이 나온 파일은 0개다. 아래 줄 수는 각 파일의 끝 공백·빈 줄을 제거한 뒤 내부 빈 줄을 포함한다. 총 665개, 151,487줄이다. 테스트 열은 파일명 기준이며 테스트 케이스 수와 다르다.

|범위|파일|줄|테스트 파일|
|---|---:|---:|---:|
|apps/api|43|11,284|9|
|apps/cockpit|21|8,657|2|
|apps/gateway|22|6,723|7|
|apps/live-control|20|2,995|2|
|용연 연계 2개 파일|2|516|0|
|루트 bin|2|4|0|
|H 기타 진입점·스크립트 등|18|3,211|0|
|H/src|383|89,227|0|
|H/tests|112|24,310|110|
|plugins|40|4,199|13|
|루트 scripts|2|361|0|

### 코어의 직접 테스트 참조 분포

`H/tests`의 112개 파일에서 상대 경로 import·재내보내기·문자열 dynamic import를 해석했다. 383개 중 197개가 직접 참조된다. 타입과 helper도 포함하며 alias·간접 실행·앱 테스트는 포함하지 않는다. **실행 커버리지 수치로 사용할 수 없다.**

|S 아래 영역|소스|테스트 트리에서 직접 참조한 파일|
|---|---:|---:|
|agent-tools|21|15|
|cli|4|3|
|commands|30|11|
|composition|4|3|
|core|80|45|
|guards|18|12|
|harness|2|1|
|infra|67|28|
|kernel|21|5|
|main.ts|1|0|
|models|38|24|
|modules|68|34|
|plugins|8|5|
|prompts|3|2|
|protocol|6|5|
|runtime.ts|1|1|
|types|6|1|
|wizards|5|2|

코어 상대 파일 간 중복 제거 방향 간선은 1635개다. JS 확장자는 대응 TS로 해석했고 JSON 13건은 그래프에서 제외했다. 1,000줄 이상은 0개, 700줄 이상은 14개다.

- `agent-tools/self/index.ts`
- `agent-tools/skill/index.ts`
- `agent-tools/voice/index.ts`
- `core/context/budget/compactor.ts`
- `core/engine/engine.ts`
- `core/engine/response-dispatcher.ts`
- `core/skills/orchestrator.ts`
- `guards/rsi-boundary.ts`
- `infra/state/index.ts`
- `models/index.ts`
- `modules/desktop/desktop-driver.ts`
- `modules/desktop/windows-bridge-script.ts`
- `modules/dolls/doll-store.ts`
- `plugins/mcp/mcp-client.ts`

## 5. 기존 계획과 이력의 해석

|내용|현재 판정과 권고|
|---|---|
|[모듈화 계획](../HARNESS_MODULARIZATION_PLAN.md) §8–9, `1d5767c`, `b5e10b8`|당시 431개와 상호 의존 0은 시점 기록이다. 현재 기존 architecture-fitness의 파일 SCC는 0이다. 별도 정적+문자열 동적 간선 집계에서 디렉터리 쌍은 아래 두 개다. 지표 정의와 측정 시점이 달라 단순 회귀로 단정하지 않는다.|
|core ↔ plugins|`S/core/engine/runner.ts:115,128`의 지연 로딩과 `S/plugins/loader.ts:13`, `plugins/mcp/mcp-transport.ts:6`의 역방향 참조다. 조립 단계에 확장 초기화 계약을 두는 안이 기존 hook 전략과 일치한다. 새 전역 레지스트리 도입은 중복이다.|
|core ↔ modules|runner:374에서 assistant를 가져오며 `S/modules/tasks/task-executor.ts:72,115` 등이 core에 의존한다. 기존 runner facade를 유지하고 승인 동기화 콜백을 조립 시 주입하는 안을 검토한다. 두 쌍은 명시적 type-only import를 제외한 재검사에서도 보였다.|
|PPC 삭제 `4f15087`|과거 Propose–Probe–Compose 래퍼는 제거됐다. 남은 도메인 교훈·현행 Plan·방법론 gate를 별개로 문서화한다. 과거 PPC 재도입은 본 감사의 권고가 아니다. [기존 소개](../../harness/brain/README.ko.md)와 [자기 참조 문서](../../harness/brain/BRAIN.md)의 차이는 D01 참조.|
|앱 추출 `02d5336`, `1749734`, `e9c1fc8`|과거 src/server·src/gateway를 다시 만드는 작업은 현재 구조와 충돌한다. API DTO와 수명주기 계약만 좁게 공유하고 앱별 처리와 전송은 앱에 둔다.|
|기억·방법론 `d0b252f`, `da09112`, `23ed4cc`|기존 CacheManager 복원이나 검증 루프 추가보다 현재 gate의 결과를 상태로 전달하는 E03/A04를 우선한다. [Elastic Context](../../harness/brain/docs/ELASTIC_CONTEXT.md) 5,89–93행과 [후속 제안](../../harness/brain/docs/ADAPTIVE_CONTEXT_POLICY.md)을 구분한다.|
|압력 테스트 `65a014c`, 호스트 텔레메트리 `0b3a5cb`|환경 의존 테스트 안정화다. high/critical 입력 손실의 해소 증거로 확대하지 않는다.|
|용연 연계 `da426dc`|이전 연결 단절 문제에 대해 snapshot 성공 후 SSE 재시도를 추가했다. `apps/yongyeon/tests/mcp-experience.test.mjs:459–500`에는 재연결·chat 중복 방지 사례가 있다. 테스트 존재만 확인했다. 연결 단절 중 이벤트 순서와 누락분 재구성은 별도 검증 대상이다.|

모든 열거 파일을 구문 검사했으며 세부 검토는 위 호출 경로와 각 이슈의 증거에 집중했다. CSS·이미지·번역 전체, 생성 번들, 외부 SDK 내부, 실제 DB·토큰·서비스 설정, 운영자별 권한, 용연의 독립 도메인, 웹사이트 구현은 정밀 검토 대상에서 제외했다. 소스 전 줄에 대한 의미 검증이나 결함 부재를 주장하지 않는다.

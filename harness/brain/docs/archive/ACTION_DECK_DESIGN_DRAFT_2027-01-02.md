> **Archived design snapshot (2027-01-02).** Initial plan, not a description of shipped behavior. See [current architecture](../ACTION_DECK_ARCHITECTURE.md) and [command registry](../COMMAND_REGISTRY.md).

# Brain Action Deck — 등록형 즉시 실행 아키텍처 (Draft)

> **상태:** 설계 초안 · 미구현 · 배포 일정 미정
> **기준:** Brain 2.2.1, 로컬 `00f0352` (2027-01-02 KST)
> **핵심 결정:** 반복적이고 의도가 이미 확정된 직접 실행은 무모델로, 설계 보조와 해석이 필요한 명시적 자동화에만 LLM을 사용한다.
> 작업명은 Action Deck(액션 덱). Stream Deck의 사용자 경험을 참고하되 특정 하드웨어나 상업 제품에 의존하지 않는다.

## 1. 문제 정의 및 결정

현재 메신저에서 Brain에 자연어로 "서버 상태 보여줘", "이 앱 실행해", "등록된 테스트 돌려줘"라고 요청하면, 단순한 작업도 대화 턴·모델 선택·프롬프트·도구 호출을 거칠 수 있다. 사용자 의도가 고정 버튼 하나로 충분히 표현된다면 모델의 해석은 비용이자 불확실성이다. 명령을 추가할 때마다 소스를 고치는 것도 반복 작업의 효율성을 해친다.

Action Deck은 **사람이 명시적으로 등록하고 선택한 액션을 결정적으로 실행하는 조작 계층**이다. 메신저 버튼, Cockpit, 용연, CLI, 나중에는 실제 하드웨어가 동일한 액션을 표시한다. 실행은 기존 Brain의 하위 기능으로 위임한다.

- 등록, 수정, 활성/비활성, 해제, 삭제, 배치·프로필 전환, 이력 조회는 LLM 없이도 완결 가능하다. 등록·수정에서 사용자가 원하는 기능을 설명하거나 복잡한 설정을 조합해야 할 때는 LLM이 검토 가능한 초안을 제안할 수 있다.
- 직접 실행 버튼은 같은 액션 ID·버전·입력에 동일한 실행 계획을 만든다. 모델·XML 파서·대화 메모리·자동 추론을 호출하지 않는다. 명시적으로 LLM 실행형으로 등록된 버튼만 기존 모델/하네스 실행을 요청한다.
- 단순 액션이 실패했다고 자연어 턴, 모델 폴백, 임의 셸 명령으로 전환하지 않는다.
- 등록은 실행 권한의 무제한 위임이 아니다. 실제 실행 직전 정책과 권한을 판정하며 필요한 승인은 그대로 적용한다.
- 명시적인 "에이전트에게 맡기기" 또는 "모델로 요약·분류하기" 같은 LLM 자동화는 별도 실행 종류로 지원한다. 직접 실행과 동일한 실패 폴백을 공유하지 않으며, 실행 종류를 명확히 표시한다.
- 기존 slash command, skills, cron, webhook, task queue 및 Doll/Bot을 대체하지 않는다. 덱은 반복 행위에 대한 수동 시작점이며, 명시적으로 등록한 자동화는 기존 스케줄/이벤트 실행에 연결할 수 있다. 인간의 의도가 필요한 순간에 모델을 건너뛰는 **결정적 반사 경로**이지 새로운 인지 엔진이 아니다.

### 사례

| 버튼 | 구현 종류 | 응답 | 모델 호출 |
| --- | --- | --- | --- |
| Gateway 상태 | 내장 상태 조회 | 버전, 정상/오류, 연결 상태, 시각 | 0 |
| 작업 목록 | 내장 조회 | 본인에게 허용된 실행 상태 | 0 |
| 프로젝트 테스트 | 등록된 고정 명령 템플릿 | 진행 → 종료 코드, 요약, 실행 ID | 0 |
| 로컬 앱 열기 | 등록된 데스크톱 실행 템플릿 | 실행 요청의 확인 결과 | 0 |
| 지정 서비스 시작/중지 | 내장 수명주기 계약 | 성공/실패/불확실, 필요시 승인 | 0 |
| 중지 | 기존 kill-switch·해당 실행 취소 | 취소 결과(완료와 구분) | 0 |
| 지정 로그 요약 | 등록된 LLM 요약 템플릿 | 구조화된 요약 및 출처, 사용량 | 있음 |
| 검토 요청 등 개방형 과제 | 명시적 에이전트 요청 | 기존 추론·승인 흐름 | 있음 |
| '테스트 버튼을 만들어줘' | LLM 등록 보조 (초안만) | handler·인자·권한 미리보기, 확인 후 등록 | 보조 요청 시만 |

상태 조회나 고정 테스트는 첫 버전부터 가능하도록 설계하되 로컬 앱·프로세스 제어는 운영 환경에 따라 권한과 지원 여부가 다르다. 앱 열기 성공은 프로세스 생성과 사용자 화면에서 실제 열림을 구분한다.

## 2. 현행 소스와 연결 지점

아래는 기준 커밋에서 확인한 코드이며, 덱 영역 및 API는 신규 제안이다. 인증·승인이 안전하다고 전제하지 않는다.

| 기존 경계 (레포 기준) | 확인 사항 및 설계 영향 |
| --- | --- |
| `apps/gateway/src/gateway-core.ts` | `registerTelegramHandlers`, `handleTelegramCallback`, `handleCallbackEvent`가 승인/거절·kill-switch를 처리한다. 덱 버튼은 전용 callback 분기와 검증을 추가하고 기존 gateId 의미를 덱 ID로 덮어쓰지 않는다. |
| `apps/gateway/src/providers/{telegram,slack,discord}.ts`, `providers/types.ts` | 메시지·callback·발신자/채널 컨텍스트가 이미 정규화된다. 현재 Telegram callback 전달부에는 스레드·메시지·interaction 식별자가 모두 전파되지 않으므로 덱 전용 이벤트에서 이를 명시적으로 보완한다. |
| `apps/gateway/src/daemon.ts`, `session-queue.ts` | 기존 승인·kill-switch 처리와 세션 큐를 연결한다. 덱 실행은 일반 대화 큐와 분리하되 동일 자원에 대한 실행 충돌은 공유 락으로 막는다. |
| `harness/brain/src/core/engine/slash-commands.ts`, `commands/registry.ts` | `executeSlashCommand`와 `CommandRegistry`가 명령 등록·해제를 지원한다. 기존 명령 중 결정적이며 부작용이 명확한 것만 덱 handler로 등록한다. 모든 slash 명령을 원격 exec로 노출하지 않는다. |
| `harness/brain/src/core/engine/response-dispatcher.ts`, `engine.ts`, `kernel/tool-facade.ts` | 도구 호출의 정규화, RBAC, grants/HITL, 저널 및 실행 파이프라인이 존재한다. `toolFacade.run` 또는 `_executeTool` 단독 호출은 동등한 승인 경계를 보장하지 않으므로 금지. 공통 정책 실행 계약을 추출·공유하고 기존 모델 경로의 회귀를 검증한 뒤 덱에서 사용한다. |
| `harness/brain/src/guards/rbac.ts`, `approval-grants.ts`, `policies/shell-policy.ts` | 현재 RBAC 미설정 시 admin 호환 기본값, Telegram `isChatAllowed`는 allowlist가 비면 통과하는 코드가 있다. 덱 원격 접속에는 이 기본값을 그대로 권한 근거로 쓰지 않고 **명시적 소유자·채널·기기 매핑**을 요구한다. |
| `harness/brain/src/infra/tool-execution-journal.ts`, `audit-logger.ts`, `execution-receipt.ts` | 실행 결과·승인·불확실 상태 및 감사 로그 기반이 있다. 액션 실행 ID와 도구 저널 ID를 연결하며 별도 진실 원천을 중복 생성하지 않는다. 현재 저널의 args 해시에는 깊이/폴백/축약 특성이 있으므로 보안 경계용 액션 fingerprint는 엄격한 재귀 canonical JSON 및 전체 SHA-256으로 정의한다. |
| `apps/api/src/middleware/auth.ts`, `endpoint-registry.ts` | API 등록·인증 구조를 이용한다. 로컬 사용자 덱과 SaaS 테넌트의 호스트 권한은 분리. SaaS에서 임의 호스트 실행 기능을 제공하지 않는다. |

## 3. 구조와 의존 방향

```mermaid
flowchart TD
  U[Human operator] --> T[Telegram / Slack / Discord]
  U --> W[Cockpit / Yongyeon / CLI]
  U --> H[Optional hardware adapter]
  T --> G[Gateway: verified actor and callback]
  W --> A[Authenticated local API / IPC]
  H --> A
  G --> D[Action Deck application service]
  A --> D
  D --> R[Registry and layout / revisions]
  D -->|Explicit request to draft| F[Existing LLM: draft proposal only]
  F -->|Schema validation and human confirmation| R
  D --> P[Shared deterministic policy boundary]
  P --> Q{Decision}
  Q -->|Denied| E[Typed outcome]
  Q -->|Requires approval| I[Existing approval infrastructure]
  I -->|Approved and revalidated| X[Execution claim]
  Q -->|Permitted| X
  X --> M{Execution kind}
  M -->|Direct| V[Existing tool / service adapters]
  M -->|Explicit model automation| B[Existing Brain model / runner / task queue]
  V --> J[Journal and audit]
  B --> J
  J --> E
  E --> T
  E --> W
  E --> H
```

**제안 경계** (정확한 파일명은 구현 시 Code Owners 및 의존성 검사에 따라 확정).

| 책임 | 제안 위치 |
| --- | --- |
| 불변 요청·응답 타입, 액션 handler 계약, 식별자 | `harness/brain/src/kernel/contracts/action-deck.ts` |
| 액션 CRUD, layout, policy/dispatch, 실행 상태 | `harness/brain/src/modules/action-deck/` |
| 영속 저장, 원격 event reservation, callback ticket, 감사 연계 | `harness/brain/src/infra/action-deck/` |
| 기존 하위 실행 기능을 연결하는 명시적 adapter | harness composition root에서 등록 (Zone A 역의존 금지) |
| 메신저 DTO/메시지 렌더링 | `apps/gateway/src/` (액션 수행·권한 진실 원천 없음) |
| 로컬 API routes | `apps/api/src/` (runtime 공개 계약을 호출) |
| Deck UI | Cockpit, 용연 Work 영역 (신규 호출 계약만 사용) |

별도 LLM, 모델 상태, 별도 BrainRunner 인스턴스, 별도 장기기억을 두지 않는다. 기존 패키지 경계에 맞게 core public runtime contract를 노출하고 각 앱이 다른 앱의 소스를 직접 import하지 않는다. Kernel은 인프라/앱을 import하지 않는다. 하위 정책의 공유가 어려우면 먼저 **내장 전용 handler**에 한정하며 범용 원격 셸을 위한 우회 경로는 만들지 않는다.

### Doll / Bot과의 관계

덱은 **사용자의 직접 의사 표시**이다. Doll의 자아·욕구·자율적인 계획과 독립적이며 화면 표현만 공유한다. 하나의 Doll을 여러 Bot이 쓰는 구조에서 덱은 소유자·Bot·채널의 명시적인 바인딩으로 제공된다. Bot의 역할/허용 도구·워크스페이스가 덱 권한을 높일 수 없고, 덱 권한은 Doll 자율 실행에 자동 승계되지 않는다. Doll 비활성 시에도 소유자의 등록형 기능은 작동해야 한다. 실행 결과는 구조화된 관측에 한정하며 명시적인 선택 없이 대화 기억이나 세계관에 넣지 않는다.

## 4. 액션 정의와 등록 / 해제 생명주기

액션은 로컬 영속 레지스트리에 저장된 **변경 불가능한 실행 revision**으로 식별한다. UI 배치와 실행 권한은 분리한다.

```ts
// Proposed contracts; pseudocode, not current exports.
type DeckActionDefinition = {
  id: string;
  revision: number;
  ownerId: string;
  display: { label: string; iconKey?: string; description?: string };
  executionKind: 'direct' | 'model' | 'agent'; // discriminated union in production
  handlerId: string;         // server-owned catalogue id, not a function name from the client
  handlerVersion: string;
  input: Readonly<Record<string, unknown>>; // strict schema and fixed values
  workspaceId?: string;     // server-side resolvable workspace reference, not ambient cwd
  resourceKeys: readonly string[];
  accessPolicyId: string;
  approvalMode: 'policy' | 'always_confirm'; // never a force-allow flag
  timeoutMs: number;
  state: 'draft' | 'enabled' | 'disabled' | 'revoked';
};
type DeckTile = { id: string; actionId: string; actionRevision: number; row: number; col: number };
type DeckProfile = { id: string; ownerId: string; revision: number; label: string; tiles: readonly DeckTile[] };
// Principal, policy, risk, handler and workspace are authoritative server-side values.
type DeckInvokeRequest = { actionId: string; revision: number; invocationId: string; input?: unknown };
```

- **등록:** 소유자 또는 명시적 관리 권한자가 타입/대상/고정 인자/워크스페이스/공개 채널/timeout/부작용과 현재 정책 판정을 확인한다. 위험한 변경은 별도 확인. 설치된 handler 카탈로그에서만 선택한다.
- **수정:** 실행 의미를 변경하면 revision 증가, 기존 ticket·승인·저장된 자동 허가 만료. 사용자가 새 대상/인자를 검토하기 전까지 draft. 라벨·아이콘·배치만 수정하는 경우 별도 presentation revision 가능.
- **활성/비활성:** 로컬 admin이 등록 완료 액션을 활성화. 일시 비활성은 새 호출과 pending claim을 차단. 즉시 비활성 전파(서버 진실 원천을 매번 검증).
- **해제:** 등록된 액션을 revoked로 전환하고 활성 프로필에서 제거, 미사용 ticket·대기 승인 무효화; 과거 실행/감사 기록은 보존. 이미 외부 실행 중인 작업은 안전하게 취소 요청하되 취소 성공을 추측하지 않는다. 영구 철회된 ID를 재사용하지 않는다.
- **배치 해제:** 특정 프로필의 tile만 제거하는 것과 액션 자체 폐기를 구분한다. 이전 UI ticket은 해당 배치에서 더 이상 유효하지 않다.
- **삭제:** draft 등의 비활성 데이터만 관리자가 정리 가능; tombstone·실행 참조·감사 및 멱등 키는 보존 정책을 따름.
- **복구/이동:** 프로필 JSON은 표현·설정의 이동 단위이다. export에서 secrets 및 실행 자격을 제외. import는 draft로 시작하고 새 호스트·소유자·권한·handler 버전을 확인한다. 자동 재활성화 금지.

### 등록 가능한 handler의 종류

1. `builtin.read` — 상태, 허용 작업 목록, 로그 요약 등 서버가 타입으로 제공하는 읽기 기능.
2. `builtin.control` — 기존 작업 취소·서비스 수명주기 기능 중 적합한 전용 메서드. 대상 리소스·상태 전이·권한·중복 실행 의미 고정.
3. `local.command-template` — 후속 단계. Admin이 신뢰된 로컬 UI/CLI에서 고정 실행 파일과 argv 배열, 대상 절대 경로, CWD, 허용 환경 변수, timeout, 결과 정책을 등록. 실행 파일·스크립트 해시 및 승인 revision을 결합하고 교체 시 차단. 셸 해석, 텍스트 치환, 평가, 파이프, 임의 사용자 문자열, PATH 기반 실체 변경은 기본 금지. Windows 스크립트 등 해석기 필요 형식은 별도 검증된 adapter로만 허용. Symlink/junction 포함 realpath와 작업 경계 검증, 실제 실행 직전 변경 방지; TOCTOU를 제거할 수 없는 유형은 등록 금지. 기존 sandbox·shell/PathGuard·정책 및 위험도 적용.
4. `approved.tool` — 이후 검토. 외부 도구/플러그인/MCP는 schema, side effect, identity, 정책 및 영속 승인 계약이 검증된 함수의 고정 인자만. 외부 도구의 LLM 내장 비용/동작을 모르면 직접 액션 카탈로그에서 제외.
5. `sequence` — 이후 검토. 유한 길이의 버전 고정 액션 배열 또는 조건이 명시된 DAG. 각 step에 권한·결과·timeout·보상 정책, 실패 시 stop. 자동 추론·임의 분기·순환·재시도 금지. 안전한 보상 액션이 없으면 "부분 성공"을 표시한다.

6. `model.transform` / `agent.task` — 명시적으로 모델 호출이 필요한 액션. 아래 4.1–4.2 계약을 따르며 직접 실행 카탈로그와 UI에서 구분한다. 모델 실행이 포함된 sequence는 전체를 LLM 포함으로 분류하고 단계별 비용·승인을 표시한다.

비밀번호/API key를 등록된 payload·callback·메신저 로그에 넣지 않는다. 이후 필요성이 확인되면 서버 측 credential reference를 사용하되 사용 범위·주입 시점·redaction을 별도 설계한다.

### 4.1 등록·수정 보조 (LLM-assisted authoring)

수동 폼/CLI는 항상 존재해야 한다. 사용자가 원할 때만 "AI로 만들기 / AI로 수정하기"를 호출한다. 예를 들어 사용자가 “매일 쓰는 Brain 상태 확인과 프로젝트 테스트 버튼을 만들어줘”라고 하면, 기존 설치된 handler 카탈로그에서 가능한 후보와 제약을 찾아 **draft + diff**를 제안한다. LLM은 의도를 구조화하는 도우미이지 등록 권한자·실행자·승인자가 아니다.

1. Local admin이 자연어 또는 선택한 기존 액션과 변경 요청을 제출한다. 필요한 descriptor·허용 workspace 목록·schema만 LLM 컨텍스트에 제공하며 credential, 불필요한 로그/파일/저널은 제외한다. 외부 provider 사용과 비용을 사전에 표시한다.
2. 기존 모델 게이트웨이를 사용해 구조화된 제안만 생성한다. 모델 출력은 외부 입력과 동일하게 다루며 실행하지 않는다. unknown handler, 위험 인자, 존재하지 않는 workspace, 임의 코드/새 도구 설치, 권한 확대는 검증 결과에 표시하고 거절한다.
3. 서버가 schema와 실행 종류, 실제 대상/인자·부작용·현재 예상 위험도·권한·출력/비용 전망을 결정적으로 계산한다. LLM이 작성한 위험도나 safety flag는 신뢰하지 않는다. 조건이 모호하면 사용자에게 명시적인 선택을 요구.
4. 등록/수정 diff와 변경되는 승인 범위를 보여 주고, 사용자가 검토하고 확정하면 일반 CRUD 서비스가 새 revision을 기록한다. 마감 확인 및 필요 HITL은 기존 정책에 따른다. AI draft만 만들었을 때 register/enable/execute/network side effect는 0이어야 한다. 편집 보조 실패는 수동 편집을 방해하지 않는다.
5. 제안 생성 자체는 기존 모델 사용량에 산입하며 감사에는 actor·draft id·definition revision·모델 identifier·검증 결과를 연결한다. 한도/timeout이 지나면 초안만 만료되고 기존 활성 액션은 그대로 둔다.

### 4.2 명시적 LLM 자동화 (등록된 추론 액션)

Action Deck은 단순한 버튼 모음에 그치지 않고 미리 정한 LLM 작업도 실행할 수 있다. **LLM을 사용할지 여부는 등록 시 확정된 실행 종류**가 결정한다. 예: 지정된 로그의 이슈 요약, 지정 파일의 번역·분류, 승인된 workspace의 코드 검토 요청. 첫 두 사례는 constrained transformation, 마지막은 기존 BrainRunner의 도구·승인 경로를 사용하는 agent task이다.

```ts
type ModelAutomationSpec = {
  kind: 'model' | 'agent';
  templateId: string; revision: number;
  inputSchemaId: string; // strict validated input bindings
  contextRefs: readonly string[]; // explicitly authorized data scope, not entire memory
  providerPolicyId: string; // honors explicit provider/model, no unauthorized fallback
  outputSchemaId?: string; // e.g. summary/issues records
  maxInputTokens: number; maxOutputTokens: number;
  maxCost?: number; maxToolCalls?: number; maxSteps?: number;
  timeoutMs: number;
  allowedTools: readonly string[]; // empty for pure model mode
  resultPolicyId: string;
};
```

- 순수 model 종류는 고정 템플릿·고정 입력 스키마·명시된 데이터 범위 내 변환만 수행하며 도구 실행 권한은 없다. 반환은 구조화된 결과, 근거/오류, 입력·출력 토큰과 비용/모델 식별자. 모델 결과를 직접 명령·권한·스크립트로 해석하지 않는다.
- agent 종류는 기존 task/runner를 호출하되 액션 revision, 사용자 주체, workspace, profile/tool/path/domain scope, timeout, token/step/tool call/cost 제한을 전달한다. 요청자·등록 정책·현재 역할의 교집합만 허용. 정책·HITL·agent journal/receipt는 기존 하네스가 담당한다. 모델의 추가 권한 요구는 승인 전 중지한다.
- 모델 공급자/템플릿/데이터·도구 범위 변경 시 새 revision 검토·승인. 모델이 비활성·한도 부족·실패면 명시 실패, 모델 비용이 발생한 실행을 zero-token으로 표시하지 않는다. 직접 실행 오류가 이 경로를 호출하는 것은 금지.
- 사용자가 버튼을 누르는 수동 시작은 1차 LLM 포함 기능. 일정·이벤트 기반 자동화는 후속으로 기존 cron/task/webhook 기능에 action ID/revision을 명시적으로 참조시키고 trigger owner·scope·횟수·기간·비용·취소 등을 승인받는다. 덱에 별도 스케줄러를 만들지 않는다. 모델 등록만으로 실행 예약, 주기 실행 또는 자동으로 더 많은 작업을 생성하지 않는다. 자동화가 revoke/disable된 액션을 시작할 수 없어야 하며 provider/비용 제한을 적용한다.
- **LLM 자동화가 없는 직접 실행의 실패 시 자동 모델 전환은 절대 없다.** 향후 sequence에 LLM이 포함되면 각 단계가 직접/모델/에이전트로 구분되고 모델 단계만 리소스를 사용한다. 외부 실행 부작용과 LLM 비용이 발생한 경우 자동 재시도하지 않으며 결과를 모르면 uncertain으로 관리한다.

## 5. 권한과 승인: 등록·실행·취소를 별개로 판정

**등록한 버튼을 누르는 것은 호출 의도에 대한 증거이지 모든 실행을 무조건 승인하는 증표가 아니다.**

| 역할 | 목록/실행 | 등록·수정·해제 |
| --- | --- | --- |
| owner/admin (명시적 principal 매핑) | 해당 scope 정책 범위에서 호출·필요한 승인 | 허용된 관리 범위에서 가능 |
| operator | 소유자가 공유한 지정 액션, 허용 위험 tier 및 자원만 | 기본 불가 |
| viewer | 공유된 읽기 액션만 | 불가 |
| 매핑되지 않은 발신자·기기/채널 | 거절, 목록도 노출하지 않음 | 불가 |
| Doll/Bot 자율 실행·미확인 자동화 | 초기 버전은 호출 불가 | 불가 |

권한은 transport 인증 ∧ explicit actor mapping ∧ channel/thread binding ∧ tenant/owner/workspace scope ∧ handler/args tier policy ∧ resource/effect guard ∧ 실행 상태의 교집합이다. 등록 시와 호출 시 정책은 다를 수 있다. 관리자라 해도 Hardline·리소스 경계·kill-switch를 생략하지 않는다. viewer에 출력이 민감한 상태 조회를 공유할 때 범위/마스킹을 별도로 적용한다. Superseded/revoked 정책 및 미설정은 fail closed.

- 낮은 위험의 정확히 등록된 읽기·승인된 고정 동작은 즉시 실행한다. Tier 4, 불가역, 민감도 높은 동작은 기존 HITL 기준을 만족해야 한다.
- 등록 화면에서 별도의 persistent authorization 기능을 제공하더라도 대상/재실행 범위/정책·버전·파라미터 fingerprint를 명시한다. 기존 승인 정책이 허용하는 범위만 허용하며 신규 광역 shell grant를 발급하지 않는다.
- 승인은 invocation ID + principal + action revision + canonical input/handler/workspace/정책 fingerprint에 결합한다. 만료·거절·권한 변경·취소·해제 후에는 실행하지 않는다. 실행 전 같은 검증을 재수행한다.
- 새 deck 호출·승인·취소의 idempotency key를 서로 분리한다. callback data는 opaque ticket; ID나 서명을 알고 있는 것 자체는 권한이 아니다. 메신저 출처, 발신자, 채널/스레드, 원본 메시지, bot installation, ticket 만료를 모두 서버에서 검증한다. API에는 CSRF/session origin 통제, 엄격한 schema, rate limit과 사용자가 실제로 누른 idempotency key가 필요하다. 입력 길이·중첩 깊이·프로토타입 오염 방어 및 canonical JSON 직렬화를 적용한다.
- 정책 실패 시 실행 없음, secret scrubbed audit. 보안 결정을 LLM에 위임하거나 실패 시 기존 대화 큐로 우회하지 않는다.

## 6. 실행 상태·내구성·중복 방지

```mermaid
stateDiagram-v2
  [*] --> received
  received --> blocked: validation or policy denied
  received --> awaiting_approval: HITL required
  received --> queued: authorized
  awaiting_approval --> rejected: deny or expire
  awaiting_approval --> queued: verified approval
  queued --> blocked: stale revision or policy
  queued --> cancelled: revoke/stop before claim
  queued --> executing: atomic claim / resource lock
  executing --> succeeded: verified result
  executing --> failed: definitive outcome
  executing --> uncertain: lost result / host crash
  executing --> cancelling: cancel requested
  cancelling --> cancelled: confirmed stop
  cancelling --> succeeded: completed before stop
  cancelling --> failed: verified failure
  cancelling --> uncertain: stop not confirmed
```

### 상태 및 수명 주기 세부 규칙

- 실행 요청 수락부터 결과 반환까지 별도 invocation ID를 사용한다. 메신저 재전송은 같은 provider event ID/동일 fingerprint로 원래 ID를 찾아 기존 상태를 반환한다. 새로운 클릭 이벤트는 새로운 invocation이 될 수 있으나 버튼을 연타하는 실행은 자원 락/쿨다운/실행 상태에 따라 억제한다. 상태 조회는 캐시/갱신을 허용하며 중복 제어와 별개다.
- DB의 UNIQUE(actor, transport installation, inbound event key) 및 UNIQUE(owner, client idempotency key)와 payload fingerprint를 비교한다. 키 충돌과 다른 payload는 거절. ticket은 일정 TTL의 view/action 권한 스냅샷; **실제 클릭 event는 별도의 invocation**이다. 네트워크 retry와 새로운 의도적 클릭을 구분한다.
- 한 트랜잭션에서 reservation 및 정책·revision 재검증·execution claim을 처리한다. 분산 프로세스는 동시 claim을 막는 조건부 update와 fencing token 사용. DB를 잡고 외부 I/O하지 않는다. 승인된 delegate는 claim 성공 이후에만 부작용을 일으킨다. 이미 실행 중인 외부 호출에 대한 해제는 즉시 완료를 보장하지 않는다.
- 외부 부작용 발생 후 결과 저장 전 crash는 uncertain. 확실한 비수락과 결과 미확정을 구분하고, HTTP 상태 하나나 timeout만으로 실패 확정하지 않는다. uncertain 상태의 동일 자원 후속 변경을 제한하고 운영자가 실제 상태 확인 후 reconcile한다. 부분 성공/외부 호출의 자동 exactly-once를 약속하지 않는다. 조회형 액션만 검증된 retry 정책 사용 가능.
- 이미 실행된 작업을 취소하거나 해제해도 과거 결과·전송·부작용이 자동 롤백되지 않는다. 상태 전이의 실제 결과를 확인하고 취소 요청과 취소 확정을 구분한다.
- Gateway 종료/자체 재시작 버튼은 해당 Gateway가 단독으로 응답을 완결할 수 없다. supervisor/daemon 외부 확인, 재기동 후 health + 수신 channel 확인을 별도 handoff로 증명해야 한다. 초기 버전에서는 제외하고 먼저 상태 조회를 제공한다.

### 데이터 저장 제안

기존 local backend 데이터 디렉터리 하위 `action_deck.db` SQLite WAL를 검토한다. 하나의 소유 서비스가 lazy-init/migration 및 동시성 제어를 담당한다. import 시 network/host side effect 수행 금지. read-only migrate 전 백업, 이전 스키마에 대한 중단·복구 테스트 필요.

| 테이블(초안) | 핵심 |
| --- | --- |
| deck_actions | immutable revision, owner, handler/mode, canonical definition, state, definition hash, created/updated/revoked timestamp |
| deck_profiles / deck_tiles | owner, revision, action revision reference, order, rows/columns |
| deck_bindings | profile ↔ actor/tenant/bot installation/platform/channel/thread/device, allowed role, enabled, timestamps |
| deck_invocations | immutable request fingerprint, event key/unique owner key, approval ref, claim/fence, outcome, tool journal refs, created/settled timestamps |
| deck_tickets | opaque token hash, binding/view scope, message and action revision, expiry, revoked flag |

실행 원장은 이벤트 수락·최종 상태의 기준; 실제 도구 호출은 기존 ToolExecutionJournal 및 AuditLogger에 연결하여 재시도 연결, 실행 시간, 정책 판정, exit code/검증 증거를 남긴다. Audit과 action ledger가 서로 다른 DB이면 동일 트랜잭션으로 완결되었다고 가정하지 않는다. 최소한 durable claim을 우선하고 감사 전송 실패를 별도 degraded 상태/outbox로 운영한다. 재실행 방지에 필요한 UNIQUE 키·tombstone 및 미확정 레코드는 임의 TTL 삭제 금지. 정리할 때 output blob만 보존 기간에 맞게 정리 가능. UI 표시에는 민감 경로·원시 환경·stdout 전체를 기본 노출하지 않는다.

## 7. 인터페이스

### 공통 사용자 흐름
- 관리자가 로컬 Cockpit 또는 CLI에서 "등록" → handler 선택 → 제목/고정 인자/워크스페이스 → 정책 미리보기 → 확인 → 활성화 → 프로필 배치/공유.
- 메신저에서 `/deck`으로 배정된 덱을 열고 "프로젝트 테스트"를 탭하면 즉시 처리 중 상태/실행 ID를 표시. 외부 실행 후 편집 또는 지정 채널에 결과를 갱신한다. 긴 stdout 대신 짧은 결과·시간·exit code·상세 제한 조회. 승인 필요시 기존 HITL 카드를 연결한다.
- 덱 전용 ingress/command는 일반 LLM 입력보다 먼저 결정적으로 분기한다. 잘못된 액션 이름은 오류로 끝난다. 일반 자연어, 사용자가 요청한 AI 초안 생성, 명시적으로 등록된 모델/에이전트 액션만 각 명확한 LLM 경로를 사용한다.
- 공개 그룹에서는 민감 결과를 보내지 않고 접근 허용된 DM 또는 인증된 Cockpit 상세 보기로 유도. 상대 채널에 결과를 보내는 액션 자체는 별도 명시 권한 필요.
- 등록 해제 즉시 새 클릭 거절. 기존 키보드를 제거/편집하는 작업은 UX 개선이며 플랫폼 전송 실패가 권한 철회 실패를 뜻하지 않는다.

| 인터페이스 (초안) | 제공 기능 |
| --- | --- |
| `brain deck list / show / register / disable / enable / unregister / run / history` | 로컬 완전 관리, schema 기반 입력·dry-run 후 확정 |
| `/deck`, `/deck list`, `/deck run <slug>`, `/deck status <id>` | 메신저의 안전한 등록 액션 조회/호출; 초기 관리 행위는 로컬로 유도 |
| Telegram | 전용 inline keyboard, 페이지·프로필 전환, 짧은 opaque callback ticket, 빠른 ACK 이후 비동기 상태 갱신, 채널/스레드 보존 |
| Slack/Discord | 이후 기존 interactive callback adapter의 검증된 매핑 확장 |
| Cockpit | 카드형 반응형 그리드, 검색·폴더·드래그 배치, 관리 CRUD, 상태 badge 및 승인·취소 |
| 용연 | Work 화면에서 동일 프로필을 표시, Play·Doll 자아와 분리 |
| Hardware | 이후 공식 하드웨어 adapter가 로컬 API/IPC로 등록된 액션 호출. 버튼마다 인증된 상태 구독, 장치별 최소 권한. vendor SDK를 코어에 넣지 않는다. |

### 로컬 API 제안 (기존 API 아님)

| Method & route | 의미 |
| --- | --- |
| GET /v1/deck/profiles | 해당 principal에 배정된 덱/액션 목록 |
| POST /v1/deck/actions | 새 draft 등록 (관리자) |
| POST /v1/deck/action-drafts/assist | 선택적 AI 등록·수정 보조; 유효한 초안 및 diff만 반환, 실행/활성화 없음 |
| PATCH /v1/deck/actions/:id | revision 조건부 갱신 또는 enable/disable |
| DELETE /v1/deck/actions/:id | 폐기(tombstone), 새 요청·대기 승인 차단 |
| PUT /v1/deck/profiles/:id | layout revision 조건부 갱신, scope/visibility 검증 |
| POST /v1/deck/actions/:id/invocations | 엄격한 body, idempotency key; 202는 수락 상태이지 성공이 아님 |
| GET /v1/deck/invocations/:id | 접근 권한이 있는 실행 결과 |
| POST /v1/deck/invocations/:id/cancel | 명시적 실행 취소 요청 |
| GET /v1/deck/events | 권한별 SSE 상태 갱신, 다시 연결 시 서버 snapshot 조회 |

404/403에 대한 정보 누출 최소화; 409는 revision/idempotency conflict; 422는 입력 스키마 오류; 429는 제한. 오류 응답에는 stable machine-readable code 및 locale 메시지 (예: ACTION_REVOKED, ACTOR_UNBOUND, RESOURCE_BUSY, APPROVAL_REQUIRED, OUTCOME_UNKNOWN). 승인 endpoint는 기존 HITL 서비스와 연결해 같은 권한·수명 주기 검증을 수행하고, 세션 승인 토큰의 무조건 reuse는 하지 않는다. API 기본값은 로컬 인증 사용자, 웹 세션과 메신저 principal은 명시 매핑만 허용, SaaS backend에는 비활성 default.

## 8. UI 방향
PC 4–6열/모바일 2–3열의 작은 버튼, 즐겨찾기와 프로필, 검색 및 그룹 구성. 상태·아이콘·문구 및 키보드 접근성, 상태 badge 및 지속시간. 실행 중인 버튼은 중복 클릭 가능 여부를 명시하고 중지는 별개 버튼으로 분리. 수정 UI에서 액션 유형/대상/위험 범위/채널/최근 실행/승인 필요를 명확히 보여 준다. 무모델/LLM/Agent 표시, 선택적인 AI 초안·수정 diff, 모델 자동화 예상 비용/제한 확인을 제공한다. 한 화면의 단순 작업은 1~2 클릭, 고위험만 상세 확인. 화면이 달라도 레지스트리와 권한은 동일하다. UI 리소스는 기존 디자인 시스템을 사용하며 서버 JSON과 명확한 i18n 키에 맞춘다.

## 9. 구현 단계 (분리 가능한 PR / checkpoint)

| 단계 | 작업 | 진입·완료 조건 |
| --- | --- | --- |
| 0. 경계 확정 | 기존 slash/guard/tool dispatch와 audit ownership 검토, `/deck` 전용 route spec, principal mapping, handler allowlist | 공통 실행 경계와 제로 모델 호출 기준 승인; 기존 callback/path 계층 문제 재현 |
| 1. 로컬 MVP | typed built-in read handlers + SQLite registry·CRUD·revision·로컬 CLI | 등록/해제/재시작/동시 요청·권한 테스트, 모델 spy 0 |
| 2. Gateway | Telegram 덱/opaque ticket/ACK/결과, role+channel+thread 검증, idempotency | 위조·재전송·다른 발신자/토픽·재시작·오류 test, 기존 HITL/kill-switch 회귀 없음 |
| 3. 실행 제어 | 공통 정책·HITL·ToolExecutionJournal 추출/연결, 승인된 고정 제어부터; 명시적 failure/uncertain/취소·자원 락 | mutation과 기존 agent tool의 정책 동등성, crash/reconcile, fail-closed 검증 |
| 4. UI 및 확장 | Cockpit 관리/실행 UI, 용연·Slack·Discord adapter, 안전한 고정 명령템플릿 | CPU/권한/리소스 검증, UI 접근성, sandbox·command-template 경계 테스트 |
| 5. 선택적 LLM 확장 | 등록·수정 초안 보조, model.transform, agent.task, 기존 cron/task/event 연결 | draft에서 실행·활성화 0, 직접 실행 모델 호출 0, scope·비용·HITL·철회 검증 |
| 6. 후속 | 하드웨어, sequence (LLM 단계 포함 가능), 장치별 profile sync | 실기기·가변 SDK 검증 및 별도 threat model |

초기 출시 목표 = 1–2단계의 **등록·해제 가능한 내장 읽기/안전한 액션 덱**. 단순한 서비스 제어부터 3단계에서 확대하고 고위험 원격명령·DAG·하드웨어를 한 PR에 넣지 않는다. 각 단계 문서, 테스트, 커밋/CI와 롤백 기준을 마련한다. 이 문서 자체는 기능 릴리즈 노트를 변경하지 않는다.

## 10. 검증 및 운영 기준

- **제로 LLM:** 모든 직접 액션 성공·오류·timeout·승인 거절·invalid callback에서 model gateway/provider spy 호출 0, token ledger 증가 0, conversation turn/memory 생성 0. 명시적인 모델/에이전트 자동화와 AI 초안 보조는 별도 비용·추적 계약으로 검증하며, 직접 실행의 제로 LLM 기준을 약화하지 않는다.
- **LLM 보조/자동화:** draft만 생성하면 상태/권한/등록 활성화/실행 변경 0; 출력 injection·unknown handler·권한 상승 제안 거절; 사용자의 확정 후에만 CRUD. 등록된 LLM 실행은 지정된 모델/비용/도구/컨텍스트·timeout 경계와 허용 scope, 출력 schema 검증, 반복 이벤트/철회·취소, 실패 시 무단 provider fallback 없음. 직접 실행과 혼용 시 direct step 모델 호출 0.
- **권한 행렬:** owner/operator/viewer/unmapped × 허용/비허용 채널·thread·테넌트·기기·workspace × 위험 tier. 기존 no-RBAC admin 기본값·빈 allowlist·알 수 없는 sender·cross-bot callback·그룹 스푸핑에서 원격 실행 0.
- **등록/해제:** 등록 및 수정 후 revision 검증, 재시작 후 목록 일치. disable/revoke 직후 이전 ticket/approval, queued claim은 실패. 동시 revoke/claim의 정의된 선후관계 재현. 실행 중 revoke는 취소 요청/결과 확인.
- **멱등성:** 동일 callback event 100회 중 mutation 1회 이하, 동일 키 다른 인자 거절, 새 클릭을 잘못 dedupe하지 않음; 다른 채널/설치/owner key 격리. 인자 객체 키 재정렬도 동일한 hash. crash 전/후 예약/실행/결과 및 expiry 경계 검사.
- **부작용·정책:** 승인 없거나 scope가 틀린 요청 실행 0; middleware redirect/handler revision/manifest 변경 또는 path realpath 변경 시 재검증. shell/Path/egress/sandbox 등 기존 방어선 우회 없음. 출력·에러·로그의 credential redaction.
- **동시성:** 동일 서비스/워크스페이스 충돌 시 락/쿨다운, 읽기 병렬 한도, 액션 중 일반 대화/기존 Gateway kill-switch 지연이 허용 범위에 있는지 측정. 요청/실행/결과 구간별 latency 및 zero-token 측정, 하드웨어/네트워크를 고려한 baseline부터 수립하고 성능 수치 미리 보장하지 않음.
- **운영:** 정상/실패/uncertain·부분 성공의 구별, health 재확인, stale ack 방어, 대화 메모리 오염 방지. 장시간 테스트 취소 시 실제 프로세스 종료/미확정 구별. 기존 Gateway 승인 카드 및 음성/세션 회귀.
- **UI:** 모바일/PC, 2개 지원 로케일, 키보드·스크린리더, 좁은 화면, 네트워크 재연결, 프로필 변경 중 stale 버튼, 다중 클릭. 실제 Telegram 테스트 채널은 사용자의 승인된 테스트 환경에서 최소 액션으로 확인하고 운영 서비스 제어는 별도 검증.
- **직접 실행 추적:** invocation별 manifest revision, 실제 발신자/대상·workspace, tool journal ref, grant/decision, 결과 근거, 소요 시간. 감사·보안 실패를 숨기지 않으며 결과가 미확정이면 UI에도 그대로 표시한다.

## 11. 아직 결정하지 않은 것

- 내장 handler 초기 목록의 구체적 allowlist와 raw command template 편집 허용 범위.
- 공식 덱 프로필 공유 범위, 등록/해제를 원격 메신저에서도 허용할지 (초기 로컬 전용).
- 실제 기기(Elgato 등)의 SDK/라이선스/연결 방식 및 지원 플랫폼은 별도 조사. 현 설계는 하드웨어 없이 독립 실행한다.
- 로그·결과 payload 보존 기간, 프로필 접근 권한과 바운딩 정책, 비동기 daemon/supervisor의 안전한 제어 수명주기.
- 직접 액션 공통 서비스 추출의 구현 범위는 Phase 0에서 코드·회귀로 확정한다.

### 관련 문서

[Core architecture](../CORE_ARCHITECTURE.md) · [Core rules](../CORE_RULES.md) · [Gateway](../GATEWAY.md) · [Guards](../GUARDS.md) · [Interfaces](../INTERFACES.md) · [Doll/Bot 초안](../doll-bot/README.md) · [인지 방법론 초안](../methodology/README.md).

이 설계의 기준은 **사람의 명확한 의도는 직접 실행하고, 해석과 판단이 필요한 일만 모델을 사용한다**는 것이다. 사용자 경험과 비용을 개선하되 기존 Brain 보안 경계를 약화하지 않는다.

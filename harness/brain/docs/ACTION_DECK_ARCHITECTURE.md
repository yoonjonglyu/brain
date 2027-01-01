# Brain Action Deck — 등록형 즉시 실행 아키텍처

**상태:** 2.2.1 이후 개발 브랜치의 Phase 1–5 구현과 명령 통합 검증 (2027-01-02 KST). npm 릴리즈/운영 Gateway 재시작 전.
**정본:** 실행·등록·도움말 합성 규칙은 [COMMAND_REGISTRY.md](COMMAND_REGISTRY.md). 초기 설계와 장기 로드맵은 [아카이브 초안](archive/ACTION_DECK_DESIGN_DRAFT_2027-01-02.md)에 보존한다.

## 1. 실행 원칙

반복되는 명확한 작업은 미리 등록된 typed action으로 실행한다. Direct 경로는 LLM이 필요하지 않다. 생성·해석을 필요로 하는 작업은 사용자가 별도로 선택한 model/agent handler나 명시적 draft assist로 수행한다. 임의 shell, 일반 slash 명령의 무제한 원격 실행, 자동 provider fallback을 직접 액션으로 허용하지 않는다.

~~~mermaid
flowchart LR
  CLI[CLI registry] --> Deck[ActionDeckService]
  GW[Telegram / Slack / Discord] --> Ticket[Gateway principal + opaque ticket] --> Deck
  UI[Cockpit] --> API[Authenticated local API] --> Deck
  Deck --> Store[(SQLite WAL action_deck.db)]
  Deck --> Typed[Versioned typed handlers]
  Deck --> Journal[(ToolExecutionJournal)]
  Typed --> Read[Direct read/control]
  Typed --> Agent[Explicit model / agent]
~~~

## 2. 구현 경계

| 책임 | 현재 구현 |
| --- | --- |
| 계약 | harness/brain/src/kernel/contracts/action-deck.ts: action, revision, invocation, principal, handler descriptor, ticket |
| 저장 및 실행 | infra/action-deck/store.ts, modules/action-deck/service.ts: WAL / revision, 멱등 예약, resource lock, 상태 전이, recovery, journal 연결 |
| 핸들러 | builtin-handlers.ts, llm-handlers.ts: 명시적으로 등록된 direct, model.transform, agent.task |
| 명령 | commands/deck.ts, commands/registry.ts: 단일 descriptor 및 실행 콜백, 동적 help, 구조화된 인자 |
| 메신저 | apps/gateway/src/action-deck-adapter.ts: Telegram inline keyboard, Slack Block Kit, Discord action row, opaque ticket, 빠른 ACK |
| HTTP/웹 | apps/api/src/routes/deck-routes.ts, endpoint-registry.ts, apps/cockpit/public/cockpit-deck.js: local API 및 Cockpit Action Deck |

## 3. 사용 및 등록

~~~text
brain deck handlers
brain help deck
brain deck register host-status builtin.read.system-status --label "Host status" --enable
brain deck run host-status --rev 1 --key host-check-001
brain deck list
brain deck assist "Check voice status" --kind direct
~~~

/help deck, brain help deck, brain deck help는 고정 복제 목록 대신 실제 descriptor로 생성한다. /deck handlers는 현재 설치된 handler 목록이다. --input JSON 및 구조화 옵션은 등록된 parser에서 관리하며 draft는 자동 활성화하지 않는다.

로컬 관리자/owner가 actor를 바인딩한다. 실제 사용자·채널·thread는 Gateway ingress에서 검증되어야 한다. 예를 들어 brain deck bind telegram <actorId> --channel <chatId> --role operator 형태로 필요한 스코프를 지정한다. 원격에서 /deck은 버튼 패널, /deck list, history, status, help는 허용된 조회만 수행한다. 원격 직접 run, register, bind, approve는 공개되지 않는다. Slack의 앱 명령 설정은 별도 플랫폼 관리 영역이며 나머지 두 메신저는 registry 변경에 따라 메뉴를 자동 갱신한다.

## 4. HTTP 계약 (현행)

deck은 local/all 프리셋의 인증된 로컬 관리 그룹이다; SaaS/OpenAI 전용 프리셋에 자동 포함하지 않는다.

| 메서드/경로 | 책임 |
| --- | --- |
| GET /v1/deck/handlers | 등록된 handler descriptor 발견 |
| GET/POST /v1/deck/actions | 액션 조회 및 새 draft 등록 |
| GET/PATCH/DELETE /v1/deck/actions/:id | 정의 조회, expectedRevision 수정, 상태 전환 또는 폐기 |
| POST /v1/deck/action-drafts/assist | 읽기 전용 추천 draft/diff |
| POST /v1/deck/actions/:id/invocations | 실행 요청 및 멱등성 키 |
| GET /v1/deck/invocations 및 /:id | 실행 원장 및 상세 |
| POST /v1/deck/invocations/:id/{approve,reject,cancel,reconcile} | 로컬 관리 제어 |
| GET/POST /v1/deck/bindings, DELETE /v1/deck/bindings/:id | 원격 actor 바인딩 등록/폐기 |

성공/수락/승인 대기/충돌은 서로 다른 상태다. HTTP 202만으로 실제 효과 성공을 의미하지 않는다. UI는 invocation 상태와 receipt를 기준으로 표시한다.

## 5. 권한 및 실패 경계

- 정의의 semantic revision과 presentation revision은 분리한다. 실행 종류, handler 버전, 승인 정책 및 preview input이 바뀌면 현재 registration/revision을 검증한다.
- 메신저 권한은 기존 gateway RBAC와 actor binding의 교집합, ticket의 actor/transport/channel/thread/action/revision/message ref로 검증한다. 메뉴 노출은 인가가 아니다. 원격 action scope를 넘는 목록과 다른 actor 이력은 거절한다.
- Direct handler는 모델/에이전트/등록 보조를 기본 호출하지 않는다. Model handler는 명시적으로 설정된 maxTokens 및 fallback 정책을 사용하며 agent handler는 위험 tier 4 승인 대상이다. Assist는 제안 및 diff만 반환한다.
- 승인-required 액션에서 등록되지 않은 runtime override는 아직 영속적인 승인 input snapshot이 없으므로 실행하지 않는다. pending fingerprint와 승인 시 정의/handler가 다르면 거절한다. 필요한 변경은 로컬 Cockpit/API에서 revision을 수정한 후 재활성화한다.
- SQLite invocation 예약, event/idempotency key, exclusive resource lock, journal, cancel signal, uncertain outcome 및 reconciliation을 이용한다. 타임아웃/취소/외부 부작용의 결과를 확정할 수 없으면 무단 재실행하지 않는다.

## 6. 검증 및 남은 운영 확인

2027-01-02 검증: 전체 harness 118 스위트 실행 (초기 CLI locale·desktop help 계약 2건은 수정 후 해당 테스트 재실행 성공), Action Deck 3개 및 command catalog 신규 회귀, Gateway 9개, API 14개, Cockpit 2개 검증을 수행했다. 전체 생산 build와 배포 CLI smoke에서 실제 격리 등록·JSON 보존·실행·멱등 재호출·폐기 확인. 기본 local API 프리셋에서 인증된 HTTP 경로 접근도 회귀 검사에서 확인했다. CLI/Cockpit 한영 전환 및 UI 동적 문자열 escaping을 포함하고 strict i18n audit을 통과했다.

실제 텔레그램/슬랙/디스코드 토큰 호출, 실사용 모델 비용, 사용자 장치, 운영 Gateway 재시작 및 npm 배포는 이 검증에 포함하지 않았다. 하드웨어 Stream Deck 어댑터, 용연 별도 덱 UI, 프로필 공유/드래그 레이아웃, DAG/복합 액션 및 전용 이벤트 스트림은 초기 설계의 후속 로드맵이다. 기존 구현 및 테스트 결과로 오인하지 않는다.

관련: [명령 등록](COMMAND_REGISTRY.md) · [인터페이스](INTERFACES.md) · [게이트웨이](GATEWAY.md) · [Guards](GUARDS.md) · [원래 설계·로드맵](archive/ACTION_DECK_DESIGN_DRAFT_2027-01-02.md).

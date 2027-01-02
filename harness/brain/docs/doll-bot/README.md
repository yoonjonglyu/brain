# Doll & Bot architecture — Single Self, Many Bounded Roles (R1–R7)

> Status: **Implemented R1–R7** (R1–R2 & R7 active; R3–R6 gated behind default-OFF opt-in feature flags)
> Decision: **one mounted self, many bounded roles and channel endpoints.**

## 읽는 순서

1. [Doll architecture: 정체성 및 안정성 개선](DOLL_ARCHITECTURE.md)
2. [Bot architecture: 동일한 자아의 다중 역할 및 채널](BOT_ARCHITECTURE.md)
3. [Implementation roadmap: 이관·검증·출시 단계](ROADMAP.md)

기존 [DOLLS_ARCHITECTURE](../DOLLS_ARCHITECTURE.md), [DOLL_EMBODIMENT](../DOLL_EMBODIMENT.md), [GATEWAY](../GATEWAY.md), [CORE_ARCHITECTURE](../CORE_ARCHITECTURE.md) 및 [인지 방법론 후속 초안](../methodology/README.md)을 계승한다.

### 구현 인벤토리

- **코어 도메인 (`harness/brain/src/modules/dolls/`)**: `store-integrity.ts`, `event-classifier.ts`, `bot-role-types.ts`, `bot-role-store.ts`, `bot-role-service.ts`, `bot-inbound-coordinator.ts`, `bot-budget-ledger.ts`, `bot-connection-registry.ts`, `bot-proactive-service.ts`, `verified-experience.ts`
- **런타임 · CLI · API · UI 배선**:
  - Gateway 데몬 런타임: `apps/gateway/src/doll-bot-role-adapter.ts`, `apps/gateway/src/doll-bot-role-runtime.ts` (`daemon.ts` 통합, 기본 OFF)
  - CLI 명령: `harness/brain/src/commands/doll.ts`, `harness/brain/src/commands/doll-bot-subcommands.ts` (`/doll roles|bindings|budget|proactive|experience`)
  - REST API: `apps/api/src/routes/doll-routes.ts` (`/v1/dolls/*`)
  - Web Cockpit UI: `apps/cockpit/public/doll-view.js`, `apps/cockpit/public/doll-bots-panel.js` (역할 · 연결 상태 · 이중 예산 · Outbox reconcile · 경험 후보 승인/취소)
- **회귀 테스트**: `tests/harness/dolls-{integrity,r3-roles,r4-inbound,r5-multirole,r6-proactive,r7-experience,cli-bot-roles}.test.ts`, `apps/gateway/tests/doll-bot-role-runtime.test.ts`

## 설계 결정

Doll을 여러 봇의 공통 데이터베이스로 축소하거나 Bot을 복수의 독립 인격으로 만들지 않는다. Brain의 기존 단일 Mounted Self라는 목적을 지킨다. Bot은 동일한 Doll의 사회적 역할을 실행하는 인터페이스이며, 개별 역할의 기억과 권한을 구분하되 정체성의 주체는 하나다.

| 계층 | 책임 | 소유하지 않는 것 |
| --- | --- | --- |
| Doll | 단일 자아, 가치·신념·장기 자율 의도, 진화 이력 | 플랫폼 인증·세션 라우팅·별도 실행기 |
| Bot | 역할, 업무 범위, 표현, 대상별 채널 연결, 역할의 제한된 상태 | 독자적인 자아·전역 신념·자율 권한 확장 |
| Harness | Runner, 도구, 정책, HITL, 비용, 체크포인트, 실행 증거 | 채널별 인격 구현 |
| Gateway | 인증된 수신/발신, 프로바이더 연결, 전달 상태 | 정체성과 권한의 결정 |
| Embodiment (Yongyeon/Cockpit) | 동일 자아 및 선택한 역할의 표현·관측 | 별도 기억·실행·승인 엔진 |

```mermaid
flowchart TD
  Owner[Owner policy and consent] --> D[One active Doll: self and revision]
  D --> I[Scoped identity projection]
  I --> R1[Development Bot]
  I --> R2[Community Bot]
  I --> R3[Personal Bot]
  R1 --> H[Shared BrainRunner and guardrails]
  R2 --> H
  R3 --> H
  H --> E[Verified execution evidence]
  E --> D
  G[Gateway adapters] <--> R1
  G <--> R2
  G <--> R3
  D --> UI[Yongyeon and Cockpit]
```

**다중 역할은 다중 자아가 아니다.** 외부 사용자에게 같은 이름이나 동일한 비밀을 공개하는 것 또한 동일 자아의 필수 조건이 아니다. 공개 역할에서 전역 인격의 공개 허용 속성만 투영하며, 역할 간 권한·대화·사용자 관계는 합쳐지지 않는다. Doll 미활성 시 기존 Brain 직무/캐릭터 프로파일은 기존대로 작동하며 Doll 연결 Bot은 기본적으로 실행을 보류한다. 별도 자아 유형을 만들지 않는다.

## 개발 순서의 핵심

먼저 기존 Doll 정체성·임대·권한·진화 결함을 해결한 뒤 Bot 모델을 확장한다. 초기에는 읽기 전용으로 역할 투영을 검증하고, 수신 한 개 → 독립 연결 여러 개 → 제한된 자율 발신 순으로 늘린다. 다른 인지 방법론 초안 전체를 선행 구현할 필요는 없다. 실제 운영 전에는 사용자의 명시적인 대상·연결·권한 승인이 필요하다.

## Companion Mode (Dot / Muse 스타일 재사용 청사진)

> Status: **Phase 2 Implemented (Configurable, Default OFF)** — `companion.*` 설정 스키마, `SelfConfigRegistry`, `companion-mode.ts`, `/doll companion|incognito|drawer`, `/v1/dolls/companion*`, `/v1/sessions/:id/incognito`, Live Control resolver, Cockpit 설정 패널·Memory Drawer·Incognito 토글, Yongyeon `/mobile` Companion 바 배선 완료.

별도의 신규 DB·스케줄러·음성 엔진을 중복 구축하지 않고, 이미 구현된 Brain 하위 시스템을 얇은 접착(Wiring)으로 묶어 동반자 경험을 제공한다.

| 체감 요소 | 재사용하는 기존 모듈 | Phase 2 구현 (얇은 접착) |
| --- | --- | --- |
| 생활 기억 & 먼저 떠올리기 | `Memory(L0–L5)`, `ProfileMemory`, `Chronicle`, `Doll(beliefs/journal/intentions)`, `R7 VerifiedExperience` | `buildConversationalRecallCue` (`<user>` 전용 `<companion_cue>`, `<=480`자), `incognito` 무저장 게이트(`runner.ts`), Memory Drawer (`/doll drawer`, `/v1/dolls/companion/memory-drawer`, Cockpit) |
| 눈치 있는 선톡 & 리듬 | `DollHeartbeatEngine`, `DollStateMachine`, `R6 BotProactiveService`, `should_ping_user` | `buildConversationalHeartbeatAddon` (`warm` / `concise` / `playful`), `shouldDeferProactiveByCadence` (`cadence_deferred`) |
| 미니멀 컴패니언 UI | `apps/yongyeon`(`/mobile` PWA), `apps/cockpit`, `apps/api` SSE | Cockpit `companion-settings.js` (8개 토글/선택·도구 로그 접기 `<details>`), `#btn-incognito-toggle`, Yongyeon `/mobile` Companion 상태 & Incognito 버튼 |
| 실시간 음성 & 표현 | `apps/live-control`(barge-in), `apps/yongyeon`(VRM/2D·립싱크·표정), `DollExpressionMapper` | `buildLiveCompanionInstruction`, `LiveStreamBridge.setSystemInstructionResolver`, `POST /v1/live/sessions` `companionMode` |
| 보이지 않는 손 (실행력) | `BrainRunner`, `Action Deck`, `Tasks/Cron`, `HITL` | `companion.collapseToolLogsInUi`로 채팅 내 `<tool_call>` 카드를 기본 접힘으로 표시 |
| 개인↔외부 역할 분리 | `R3–R6 BotRole/Registry`, `doll-bot-role-runtime.ts`, `/doll roles`, Cockpit 패널 | 운영자 opt-in 플래그 활성화 및 실제 테스트 채널 샌드박스 검증 |

### Companion Mode 설정 키 (`settings.json` / `SelfConfigRegistry`)

| 키 | 기본값 | 설명 |
| --- | --- | --- |
| `companion.enabled` | `false` | Companion Mode 마스터 스위치 |
| `companion.incognitoDefault` | `false` | 턴 기본 인코그니토(메모리·에피소드·교훈·Doll 상태 저장 생략) |
| `companion.recallCuesEnabled` | `true` | 동적 `<user>` 프롬프트에 `<companion_cue>` 주입 (`<system>` 바이트 불변) |
| `companion.conversationalHeartbeat` | `true` | 자율 하트비트에서 보고서 톤 대신 1~2문장 대화형 오프닝 사용 |
| `companion.cadenceAdaptive` | `true` | 미응답 핑이 있을 때 적응형 백오프(`cadence_deferred`) 적용 |
| `companion.openingStyle` | `'warm'` | `'warm' \| 'concise' \| 'playful'` |
| `companion.liveBindDoll` | `true` | Live Control 음성 세션에 장착된 Doll 말투·기억 단서 바인딩 |
| `companion.collapseToolLogsInUi` | `true` | Cockpit 채팅의 `<tool_call>` 카드를 요약 `<details>`로 접기 |

### Doll 자율 실행 & 하트비트 예산 (`/doll autonomy` · `/v1/dolls/autonomy`)

- `dailyTokenBudget`: 기본값 **`120,000`** (`0` = 무제한 — `dollRunTokenBudget` 상한 미적용)
- `maxDailyAutonomousRuns`: 기본값 `6` (`0` = 무제한)
- `quietHoursEnabled`: 기본값 **`false`**. `true`로 켜면 비강제(`force: false`) 정기 하트비트는 방해 금지 시간대에 실행 자체를 건너뛰어(`quiet_hours_paused`) 낮 예산을 보존합니다.
- 관리 경로: `/doll autonomy [show|budget <0|토큰>|runs <0|횟수>|interval <분>|pings <횟수>|quiet <on|off|HH-HH>|tz <IANA|auto>]`, `GET|PUT /v1/dolls/autonomy`, Cockpit **Dolls Identity** 패널.

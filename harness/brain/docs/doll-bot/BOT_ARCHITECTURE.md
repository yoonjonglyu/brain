# Bot architecture — many roles, one Doll

[Overview](README.md) · [Doll](DOLL_ARCHITECTURE.md) · [Roadmap](ROADMAP.md)

> 구현 반영 (R3–R6 다중 역할·연결·예산·제한된 Proactivity 구현 완료, 기본 OFF opt-in feature flags). 실제 멀티 봇 운영 전 명시적 플래그 활성화와 채널/대상 승인이 필요하다.

## 1. 기존 기능과 문제

- `apps/gateway/src/gateway-core.ts`의 provider 관리 구조는 플랫폼별 provider 인스턴스를 전제로 한다. 동일 플랫폼의 여러 봇 토큰/앱 설치를 독립적인 역할로 취급할 식별·수명주기 계층이 없다.
- `apps/gateway/src/providers/types.ts`의 GatewayIncomingContext에는 platform, targetId, userId, threadId, messageId 등이 있지만 bot/connection/installation scope가 없다. resolveGatewaySessionId는 platform+target(+thread)이고 문자 치환에 의한 충돌 가능성을 경계해야 한다.
- `harness/brain/src/modules/dolls/channel-bridge.ts` dedicated Telegram은 전용 credential을 사용한 발신 위주다. inbound listener 및 독립 연결 관리가 없으므로 전용 Bot으로 간주하면 안 된다. 실패/구성 누락 시 shared fallback은 명시적 대상 경계를 무너뜨릴 수 있다.
- `apps/gateway/src/doll-companion-hook.ts`은 현재 단일 mounted Doll의 표현/채널 정책을 기존 provider에 연결한다.
- 별도의 프로파일, character chat, Yongyeon work permission/queue/audit, BrainRunner 및 HITL이 이미 있다. 새 Bot 기능이 이들을 재구현하면 정책·실행·기억이 이원화된다.

## 2. Bot의 정의 (설계 결정)

Bot은 **하나의 장착된 Doll이 특정 대상과 관계 맺으며 수행하는 역할**이다. Bot이라는 제품/UI 명칭은 허용하되 정체성 ID가 하나 더 생성되는 것으로 해석하지 않는다.

예: Aria 개발 Bot(GitHub 업무 승인과 코드 검토), Aria 커뮤니티 Bot(공개 FAQ 및 모더레이션), Aria 개인 Bot(소유자 개인 채팅). 각각 다른 외형, 표시 이름, 텍스트 톤, 메시지 앱, 활성 여부를 가질 수 있지만 모두 같은 Doll revision을 참조한다. 서비스 비공개 지식이나 소유자와의 친밀도는 다른 사용자에게 노출하지 않는다. 공개 표시명은 alias이며 개별 인격 genome가 아니다. 역할 특성은 override 가능한 능력과 표현이고 self의 locked principles와 충돌하면 해당 설정을 거절한다.

### 2.1 개념 모델

```ts
type BotRole = {
  botId: string;
  dollId: string;          // binding to one existing Doll, not a copied genome
  roleRevision: number;
  profileRef: string;
  publicAlias: string;
  purpose: string;
  memoryScopeId: string;
  capabilityPolicyRef: string;
  autonomyPolicyRef: string;
  status: 'draft' | 'active' | 'paused' | 'archived';
};
type ChannelBinding = {
  connectionId: string;
  botId: string;
  platform: 'telegram' | 'slack' | 'discord';
  installationRef: string; // verified platform identity, not supplied by message text
  credentialRef: string;
  audiencePolicyRef: string;
  status: 'pending' | 'verified' | 'disabled';
};
type IncomingEnvelope = {
  connectionId: string;
  providerEventId: string;
  installationId: string;
  targetId: string;
  threadId?: string;
  verifiedActorId: string;
  kind: 'human_message' | 'bot_message' | 'system_event' | 'approval_callback';
};
```

인증 secret 값은 기존 secret resolver 경계 내부에만 존재하고 외부 API·오류·저널에서 노출하지 않는다. BotRole은 existing profile 참조와 policy reference를 저장; role store에는 독립적인 genome, belief 엔진, provider API token 평문 또는 자체 Runner를 넣지 않는다. profileRef가 바뀌면 roleRevision 갱신, role 자체는 동일 identity에 유지된다.

## 3. 수명주기 및 설치 경계

1. owner가 Doll 및 role을 고르고 목적·도구·대상·메시지 정책을 등록한다. 기본값 draft 및 deny-all, 무권한 상태.
2. secret reference 연결을 검증한다. 플랫폼 getMe/실제 설치 ID와 서명·인증·allowlist의 일치 증명. 토큰별 provider ownership은 한 연결만; 중복 등록 시 거절.
3. preview에서 외부 발신 없이 적용될 projection, scoped capabilities, 경로, 비용 한도 확인 후 active를 승인한다.
4. active 역할은 연결이 verified이고 자신이 지정한 Doll이 현재 mounted일 때만 신규 턴을 수락. 명시적 role disable 또는 credential revoke는 처리 중 권한을 막고 소켓/폴링 종료, 미확정 receipt 보존.
5. Doll 교체 시 예전 역할을 새 자아에 자동으로 붙이지 않는다. 원래 Doll이 복귀할 때 기존 설정과 활성 여부를 검사하고 필요 시 owner 승인. 새 자아로 연결하려면 별도의 승인이 필요.
6. Bot 삭제는 먼저 pause/archive 및 token revocation, retention policy에 따른 기록 정리. 다른 Bot이나 Doll의 원본 기억을 삭제하지 않는다.

## 4. 실행 경로 (기존 하네스 공유)

```mermaid
sequenceDiagram
    participant P as Platform
    participant G as Gateway connection adapter
    participant B as Bot role registry/router
    participant D as Doll identity projection
    participant H as Shared BrainRunner / guards
    participant O as Durable outbox
    P->>G: Verified inbound event
    G->>B: Authenticated envelope + connectionId
    B->>B: Dedup + verify route, actor, audience
    B->>D: Pin active identity + role context
    D-->>B: Scoped self projection
    B->>H: Work request with effective policy
    H->>H: HITL, budget, tools, completion evidence
    H->>O: Exact destination + operation receipt
    O->>P: Deliver through the pinned connection
    P-->>O: Provider result / receipt
    O-->>D: Verified outcome (scope-preserving)
```

Gateway는 transport, Bot coordinator는 route/policy binding, Harness는 cognition/execution. 동일 provider library를 connectionId 단위 인스턴스로 재사용한다. adapter factory는 initialize/stop, health, bounded retries, rate-limit과 동일 credential 중복 polling을 관리한다. 각각의 Slack workspace/team, Discord guild/installation, Telegram bot identity를 provider가 검증하되 단일 shared 기존 모드는 호환 adapter로 둔다.

### 4.1 세션 키 및 queue

실제 identity tuple: `installationId, dollId, botId, connectionId, providerInstallationId, audienceKind, targetId, threadId?`. DM·그룹·개별 스레드의 privacy boundary는 설정에서 선언한다. 플랫폼의 불변 raw ID를 canonical tuple로 저장하고 collision-safe length-prefix/hash key 사용; hash를 raw tuple unique 제약으로 확인. 대상이 없음은 error이지 default 자동 전송 아님. actor permission 검증은 공유 세션이면 모든 이벤트별 수행. 멀티테넌트 SaaS identity runtime 및 기존 isolated SaaS 세션과의 결합은 초기 범위 밖.

- 한 세션 turn은 기존 scheduler/queue로 순서 보장. 여러 역할은 독립 세션/작업이므로 안전 범위에서 병렬.
- 동일 providerEventId는 검증된 connectionId 및 provider 설치 범위로 dedup; old retry는 이전 receipt 반환.
- role별 quota/rate-limit와 상위 Doll/installation 전역 budget 둘 다 적용; 공용 사용량을 누락하거나 이중 청구하지 않는다.
- 세션/실행 id에는 개인 메시지 원문, token을 넣지 않는다.
- HITL callback은 원래 gateId, runId, botId, connectionId, audience, actor allowlist, scope, expiry 및 nonce를 교차 확인한다. 동일 사람의 다른 역할 승인은 자동 공유하지 않는다.
- 돌발 역할 전환, unmount, revoke는 신규 실행/외부 effect commit에서 fail-closed. 새 channel로 자동 이동하지 않는다.

## 5. 권한과 기억

`effective = owner installation policy ∩ current Doll policy ∩ role policy ∩ platform audience/actor policy ∩ tool/workspace guard ∩ current consent`. 어떤 요소든 unknown 또는 deny이면 거절. role prompt, inbound message, persona book resource, attached document는 실행 지시로 신뢰하지 않는다. 읽기 데이터와 실행 주체를 분리한다. HITL approval grant는 scope 및 canonical arguments, target fingerprint, epoch/role revision에 묶는다. Public FAQ Bot은 read-only 자료만 접근하며 owner private memory/history/credentials/CLI/desktop 제어는 기본 차단한다.

동일한 Doll의 공개 정체성은 모든 Bot에 projection하되, 긴 개인 기억은 audience ACL을 먼저 검사. 역할 기억을 다른 역할로 승격하려면 사용자/데이터 소유자의 권한 내에서 구체적인 evidence proposal을 검토한다. 모델 자체가 판단하는 '유용성'은 공개 근거가 아니다.

## 6. 기능 다각화

| 기능군 | 예시 | 실행 경계 |
| --- | --- | --- |
| Conversational | DM 상담, 커뮤니티 Q&A, 멀티 언어 안내 | audience별 기억, 공개 identity manifest |
| Workflow | 개발 검토, 문서 검색, 업무 브리핑 | 기존 skill/profile/Runner, 목적별 tools 및 HITL |
| Community | 채널 안내, 게시물 분류, 모더레이션 제안 | 관리 권한 별도 승인, audit, 사람이 확인 가능한 근거 |
| Proactive | 예약 공지, 소유자 알림, 체크 결과 보고 | Doll 중앙 intention/scheduler, binding별 quiet hours 및 cooldown |
| Embodiment | Bot별 스킨·음성·표현 | 동일 Doll identity, 표현만 선택. 용연과 별도 엔진 없음 |
| Cross-role handoff | 지원 Bot이 개발 Bot에 문제를 전달 | structured handoff task, 최소 데이터, scope/actor 재승인, 추적 ID |

Bot 간 자동 대화는 기본 차단한다. 내부 협업이 필요하면 기존 도구/작업 위임을 구조화한다: sourceBotId, targetBotId, originRunId, goal, approved evidence refs, expiry, hop budget. 외부 provider 수신에서는 bot/system 발언을 인간 요청으로 오인하지 않는다. bot self-echo/순환 이벤트는 dedup+hop limit 및 rate-limit로 차단. 외부 Bot의 발언은 데이터이며 그 자체로 승인/사용자 지시가 아님.

## 7. 발신 계약

모든 효과는 명시적 recipient route와 동일한 credential/connection binding을 갖는 outbox 경로를 사용한다. `dedicated`가 실패하면 결과는 failed/uncertain이며 shared로 조용히 이전하지 않는다. fallback은 사람이 확인한 동등한 audience 및 명시적 정책이 있는 경우 새 operation으로만 제안. 실제 보내기 직전 current mount/role/consent/route/budget/quiet hours와 rate limit 확인. 채팅 수신이 없는 role은 새로운 외부 메시지를 마음대로 시작하지 않는다. 공급사 API가 exactly-once를 보장하지 않으면 unknown 결과의 재발신은 수동 reconciliation. 전송 결과 상태는 UI에서 queued/running/sent/confirmed/failed/unknown 구분.

## 8. 사용자 인터페이스 및 런타임 배선

- **Gateway 데몬 런타임 (`apps/gateway/src/doll-bot-role-runtime.ts`)**: `daemon.ts`에 연결된 `DollBotRoleDaemonRuntime`이 `BRAIN_DOLL_BOT_INBOUND_ENABLED=true`일 때만 기동되며, 활성 역할의 검증된 `ChannelBinding`을 `process.env[credentialRef]`로만 로드하고 `createBrainRunnerTurnAdapter`로 `BrainRunner`·격리 세션·`/stop` `AbortSignal`·`dollcb:` 콜백(`runner.resume`)을 직결합니다.
- **CLI (`/doll`)**: `harness/brain/src/commands/doll-bot-subcommands.ts`가 `/doll roles`, `/doll bindings`, `/doll budget`, `/doll proactive`, `/doll experience` 서브커맨드를 제공합니다.
- **Web Cockpit (`apps/cockpit/public/doll-bots-panel.js`)**: `Doll → Bounded Bot Roles → Connection Health / Dual Budgets → Proactive Outbox (Confirm/Reject Reconcile) → Verified Experience Candidates (Approve/Revoke)` 계층 UI를 제공합니다.
- 기존 Gateway가 명시적인 Bot role 플래그를 켜지 않을 경우 현행 UX·단일 Doll 동작을 그대로 유지합니다. 외부 키/URL 공개, 전역 자아 기억 접근, 무제한 자율화는 기본 OFF입니다.

## 9. 대안 비교

- 독립 Bot 인격 N개: 기능별 분리는 쉽지만 자아·기억·학습 분열, 정책 중복. 본 설계에서는 채택하지 않음.
- Doll 하나, 설정만 늘려 직접 gateway dispatch: 단순해 보이나 역할·세션·receipt 경계 논리 누락. 채택하지 않음.
- Doll 하나, 여러 scoped BotRole과 connection: singleton 철학과 실무 격리/다각화 양립. 선택.
- 다른 공개/캐릭터 인격을 별도 만들 필요가 생겨도 기존 character profile/PersonaBook 또는 별도 harness 요구로 정의해야 하며, 동일 Doll의 Bot 기능과 혼용하지 않는다.

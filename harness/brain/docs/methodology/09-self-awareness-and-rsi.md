# 09 — 자기 상태 인식·실행 증거·RSI 폐루프 고도화

> Stage A/B/C foundation implemented in dev branch (2027-01-02) · Stage D/E remaining · 기준 Brain 2.2.1 개발 HEAD `a51f902`
> 상위 규격: [RSI 아키텍처](../RSI_ARCHITECTURE.md), [인지 방법론](../COGNITIVE_METHODOLOGY.md), [04 런타임 조율](04-runtime-and-module-orchestration.md), [05 증거와 복구](05-working-memory-and-evidence.md).

## 1. 발견한 문제와 목표

사용자 실기기 관찰: 로컬 음성 응답은 정상화되었으나, 메신저 발화 설정을 켜지 않은 상태에서 Brain이 음성 메시지를 보냈다고 답했다. 실제 전송의 성공·실패와 모델이 인식한 결과가 일치하지 않는 유형이다. 해당 턴의 원본 영수증/대화는 아직 독립 재현하지 않았으므로 특정 장애 원인은 가설과 구분한다.

사용자의 핵심 문제 제기: 하네스가 자기 구조·기능·설정·실행 상태를 충분히 알지 못하고, 이를 근거로 능동적으로 진단하고 개선하지 못한다. 도구 수를 늘리는 문제라기보다 **자기 인식/자기 조정/자가 개선의 폐루프**를 완성하는 문제다.

목표는 현재 상태에 근거한 판단, 실행 결과와 주장 간 정합성, 사람에게 설명 가능한 변경 및 비회귀 검증이다. 인간적 의식의 구현을 주장하지 않으며, 권한 경계의 자동 변경이나 애초에 허가받지 않은 활성화를 목표로 삼지 않는다.

## 2. 현재 코드 기준선

| 현 구현(코드 확인) | 관찰된 간극 |
|---|---|
| [self 도구](../../src/agent-tools/self/skill.json): `inspectSelfAsync`, `describeCapabilitiesAsync`, `readHarnessDocAsync`, `getSettingAsync`, `applySettingAsync`, `revertSettingAsync`, `proposePatchAsync` | 설정·도구·문서의 조회와 통제 수단은 존재한다. 그러나 의도별 적시 관측/판단 의무는 별개이며, 모델이 해당 도구를 스스로 호출할 것이라 가정하면 누락될 수 있다. |
| [설정 레지스트리](../../src/infra/config/self-registry.ts)와 [descriptor](../../src/infra/config/self-registry-descriptors.ts) | 설정 원천·검증·권한·이력·롤백을 활용할 수 있다. 설정값과 실제 실행 가능 상태(채널 연결, 필요한 의존성, 요청별 권한, 반영 시점)는 동일하지 않다. |
| [gateway daemon](../../../../apps/gateway/src/daemon.ts) | `runner.run`으로 모델 답변이 완성된 뒤 `replyWithVoiceIfEnabled`를 호출한다. `unconfirmed`는 경고 로그를 남기고 `runRes`를 반환한다. 전송 결과를 모델의 기존 주장에 연결하는 처리 부재. |
| [gateway core](../../../../apps/gateway/src/gateway-core.ts) | `skipped / sent / unconfirmed`로 결과를 분리한다. disabled 정책은 발화를 건너뛴다. 공급자 응답에 따른 sent는 전송 서비스 수락을 뜻하며, 사용자가 실제로 들었음을 증명하지 않는다. |
| [진단 관찰자](../../src/modules/rsi/diagnosis-observer.ts) | `turn:completed` 실패의 정규화된 signature를 모아 기본 3회 도달 시 진단 대기열에 기록한다. 성공·대화·중단 등은 제외한다. 따라서 성공으로 표기된 실행 불일치나 턴 종료 이후 효과를 놓칠 수 있다. |
| [RSI 기존 설계](../RSI_ARCHITECTURE.md) | 격리 worktree, Tier 0–3, 비회귀 검사, HITL 승격·롤백의 기본 틀은 유지하고 개선 후보의 발견·판단·증거 연결을 보강한다. |

위 표는 정적 구조 확인이며, 이번 작성에서는 실제 음성 전송 재현이나 수정·테스트·배포를 실시하지 않았다.

## 3. 자기 인식 계약 (Self State Projection)

단일 진실 원천을 유지한다. 명령 레지스트리, tool/plugin/MCP registry, 설정 descriptor, provider/capability registry, 런타임 health/receipt를 사용한다. 임의 프롬프트에 모든 설정을 복제하거나 각 채널에 별도의 capability 표를 하드코딩하지 않는다.

- **정적 가능성**: 패키지/빌드 revision, 등록된 기능과 버전·스키마, 소유 모듈, 지원 플랫폼.
- **동적 가능성**: effective setting, 원천, config revision, provider readiness, 해당 session/actor scope의 실효 권한, 필요한 승인·반영/재시작 필요 여부, 관측 시각·신선도.
- **실제 발생**: 요청/호출/수락/완료/미확정/취소 상태를 증거 참조로 제공한다. capability가 있다고 실행한 것이 아니다.
- **인지의 한계**: 접근 불가·결측·오래된 상태는 unknown/stale로 전달하고, 비밀값은 절대로 넣지 않는다. 필요한 사실만 적시에 읽는 JIT projection을 이용한다.

제안 계약(실제 코드 아님):

~~~ts
type SelfCapabilitySnapshot = {
  capabilityId: string;
  runtimeRevision: string;
  configRevision: string;
  scopeRef: string; // tenant, principal, session/channel 등 권한 경계
  observedAt: string;
  availability: 'ready' | 'disabled' | 'unavailable' | 'unknown';
  authority: 'allowed' | 'approval_required' | 'denied' | 'unknown';
  evidenceRefs: string[];
  changePolicyRef?: string; // 기존 설정/RSI 정책에 연결, 권한 자체가 아님
};
~~~

의도에 따른 관측 의무는 기능 등록 메타데이터와 methodology gate가 결정한다. 예를 들어 음성 전송은 채널의 실효 설정·provider readiness·필요 권한을 확인해야 한다. 일반 텍스트 대화는 불필요한 전역 조회 없이 기존 fast path를 유지한다. 명시적 설정 변경 요청과 단순 사용 요청을 구분하고, 변경 요청이 없는 상태에서 설정을 켜지 않는다.

## 4. 실행 사실과 사용자 응답의 결합 (Effect Receipt)

모델의 자연어 주장과 실제 부작용을 분리한다. 기존 ToolExecutionJournal/ExecutionReceipt/FactLedger를 우선 재사용하고, 어댑터별 정규화된 증거를 연결한다. 사용자의 의도가 없는 실행을 생성하는 계층이 아니다.

~~~ts
type EffectOutcome = {
  operationId: string; turnId: string; idempotencyKey: string;
  capabilityId: string; scopeRef: string; runtimeRevision: string;
  state: 'not_requested' | 'blocked' | 'skipped' | 'pending' |
    'accepted' | 'confirmed' | 'failed' | 'uncertain' | 'cancelled';
  reasonCode?: string; observedAt: string;
  evidenceRefs: string[];
};
~~~

- 논리적으로 `requested AND enabled AND authorized AND ready`가 만족되어도 **실행 가능**일 뿐 실행 성공은 아니다.
- 모델의 출력은 초안 또는 콘텐츠이고, 실제 효과가 필요한 경우 완료 주장에는 해당 operation의 증거가 필요하다. 외부 결과 확인 전에는 예정/시도 중으로만 표현한다.
- 최종 사용자 전달 경로에서 typed outcome을 반영한다. 구조화된 효과 이벤트가 우선이며 자연어 키워드 분석은 보조 진단/보호에만 사용한다. 텍스트 답변을 재생성할 필요가 없는 경우 deterministic status 문장으로 결과를 표현한다.
- 턴 종료와 외부 효과 종료를 별도 이벤트로 연결하고, 효과 발생의 불명확성은 실패와 구분한다. 불명확하면 idempotency/조회 계약 없이는 자동 재전송하지 않는다.
- 재시작 복구, 취소 fencing, 중복 이벤트, 다른 session의 늦은 결과와 함께 테스트한다. 전송 서비스 수락은 실제 수신·청취 확인과 구분한다.

### 음성 사례의 목표 흐름

1. 사용자가 현재 채널에서 음성 답변을 요청한다.
2. 설정·권한·연결 상태의 증거를 조회한다.
3. disabled이면 TTS/전송 없음; `blocked` 또는 `skipped(reason=policy_disabled)`를 반환하고 **음성 전송이 꺼져 있음**을 전달한다. 설정 변경 권한을 암묵적으로 부여하지 않는다.
4. 허용되고 가능할 때만 기존 TTS/전송 경로를 호출한다. 오디오 합성 완료와 전송 서비스 수락은 별도의 사실이다.
5. 확정 실패/불명확/취소/전송 서비스 수락을 구분해 사용자에게 결과를 알린다.
6. 주장과 outcome이 충돌하면 성공 턴이라도 정합성 진단 이벤트를 생성한다. 기존 메시지의 수신 확인이 없으면 수신을 보장하지 않는다.

## 5. 인지 방법론과 RSI 연결

기존 방법론의 인식→개념화→판단→실행→검증을 하네스 자신에도 적용한다.

| 단계 | 책임 | 산출물 |
|---|---|---|
| 감성/관측 | registry, config, adapter, journal | 자기 상태 projection + 관측 근거 |
| 오성/개념화 | 상태/원인/의도 분류 | 결측·불일치·가설, 적용 가능한 기능 |
| 판단 | 형식논리 gate와 기존 권한 정책 | 가능/불가능/미확정 + 행동/증거 의무 |
| 실행 | 기존 도구 및 channel adapter | 실제 효과 및 영수증 |
| 검증 | outcome/목표/주장 대조 | 성공, 부분, 차단, 실패, 미확정 |
| 학습/자가 개선 | RSI observer·proposal pipeline | 원인 후보, 독립 검증, 승인 또는 롤백 |

Zone B 원자 기능은 결정론적으로 처리하고 Zone A는 관찰/진단/조율을 맡는다. 실패 뿐 아니라 잘못된 성공 주장, 반복적 수동 조정, 확인 없는 설정 추정, health와 실제 기능 상태의 불일치도 진단 후보로 고려한다.

## 6. 개선의 분류와 권한

1. **정보 부족/오인**: 관측·증거 검색·상태 표기를 개선한다. 설정/코드 변경 불필요.
2. **사용자 요청이 있는 설정 문제**: 기존 SelfConfigRegistry의 schema, dry-run, risk/HITL, 감사, revision, 롤백을 사용한다. 요청 범위 밖의 활성화/권한 확장 금지.
3. **작업 방법론 문제**: 재현 데이터와 적용 범위를 정의하고 평가한 후 기존 방법론 승격 규칙으로 검토한다.
4. **하네스 코드 결함**: 기존 RSI 진단 큐에 증거 참조를 넣고, 독립 재현 및 격리 worktree 패치, 불변 오라클과 비회귀 gate, 해당 Tier/HITL 요건을 적용한다.

Tier 0/경계·평가 기준·보안 규칙·권한을 모델이 자체 수정하거나 승인 경로를 우회할 수 없다. 권한 요구는 실행 권한이 아니며, 진단 이벤트는 변경 허가가 아니다. 비용·횟수·쿨다운을 적용하고 새로운 raw transcript나 비밀을 영구 저장하지 않는다. 실패 사례의 원본은 권한/보존 정책을 따르는 참조로 연결한다. 실패를 숨기거나 성공 기준을 낮춰 개선 지표를 올리는 행위를 차단한다.

## 7. 단계별 도입 및 검증 계획

| 단계 | 변경 범위 | 완료 조건 |
|---|---|---|
| A. 관측/증거 정합 | voice 정책과 adapter 결과부터 typed outcome 도입(읽기·상태 전달 우선) | off 상태에서 발송 0회, 성공 주장 0회; 합성 성공 ≠ 전송 성공, 미확정/취소 구분; 기존 음성 정상 경로 비회귀 |
| B. 공통 투영 | 기존 registry·SelfConfig 기반 의도별 capability snapshot, JIT 관측 의무 | Telegram/Slack/Discord/Cockpit/Yongyeon별 권한·설정·ready 상태를 동일 계약으로 구분, 누락·stale 시 fail-closed |
| C. 진단 | 턴 성공 플래그에 독립적인 effect settled/claim mismatch 진단, 기존 RSI queue 활용 | 성공 오판도 감지, duplicate/late event 및 cross-session 격리, raw secrets 미기록, 정상 흐름 오탐 억제 |
| D. 개선 | 설정 preview/승인/롤백, 기존 RSI 격리 제안 및 독립 비회귀 연동 | 변경 전후 evidence, 권한 검증, 승인·복구, protected 경계 거부, 평가 약화 금지 |
| E. 확장 | 다른 외부 효과(파일, 배포, 결제, 메시지 등)별 실제 영수증 계약 | 도구 성공과 사용자 목표 성공 분리, 확인 없는 효과 재실행 금지, transport별 검증 |

우선순위: A → B → C → D. 전역 구조를 한 번에 갈아엎지 않는다. 동일 테스트 fixture로 disabled/ready, denied, synthesis-only, accepted, lost response, duplicate, cancel, stale snapshot, 다른 session, 실패 회복을 비교한다. 독립 suite로 false completion rate, 유효 관측 누락률, 불확실 전송 중복률, 단순 질의의 추가 비용 및 지연을 평가한다. 수치 목표는 기준선 측정 뒤 정한다.

별개 장기 연구: [10 모델 학습 연구](10-model-training-research.md). 모델 학습과 하네스 변경은 서로 다른 수명주기이며, 어떠한 학습 모델도 실행 승인이나 사실 증거를 대체할 수 없다.

## 8. 구현 현황 (2027-01-02)

- **Stage A (음성 효과 정합)**: `kernel/contracts/self-awareness.ts` (`EffectOutcome`, `SelfCapabilitySnapshot`, `EffectClaimMismatchPayload`), Gateway `replyWithVoiceDetailed()`의 typed `reasonCode`, `apps/gateway/src/voice-effect-guard.ts`의 확정 안내(`gw.voice.policyDisabled` / `synthesisFailed` / `unconfirmed`) 및 `effect:claim_mismatch` 발행.
- **Stage B (공통 투영)**: `core/self-awareness/capability-projector.ts` (`projectVoiceCapability`, `projectDeckCapability`, `projectSelfCapabilities`), `self.getSelfCapabilitiesAsync()`, `self.inspectSelfAsync('voice'|'deck')`, `voice.getVoiceStatusAsync()` 스냅샷, `PromptBook`의 `<system>` 불변 JIT `<runtime_environment>` 및 요청 시 `<self_awareness>` 지시.
- **Stage C (진단 연결)**: `modules/rsi/diagnosis-observer.ts`가 `turn:completed` 성공 여부와 무관하게 `effect:claim_mismatch`를 구독하고 `operationId` 기반 중복 제거 후 `self-awareness:<hash>` 진단으로 큐잉.
- **남은 범위**: Stage D(설정 preview/승인/롤백·RSI 격리 제안 자동 연계) 및 Stage E(파일/배포/결제/타 메시지 효과 영수증 확장), 실기기/실메신저 전송 검증.

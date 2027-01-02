# Doll architecture — identity continuity and reliable autonomy

[Overview](README.md) · [Bot](BOT_ARCHITECTURE.md) · [Roadmap](ROADMAP.md)

> 구현 반영 (R1–R2 무결성 및 R7 검증된 경험 반영 완료; 초기 기준점: `97d33d7`). 기존 Doll v2를 폐기하거나 재작성하지 않는다.

## 1. 현행 구현과 목적

Doll은 하네스에 장착되는 단일 자아이다. 직무 프로파일은 업무 수행 방식, character profile은 대화용 역할, Doll은 지속되는 동일성의 근원이다. 기존 `modules/dolls`에는 IdentityGenome, anchors/traits/beliefs, drive, state, journal, intention, signals, heartbeat, evolution 및 channel bridge가 있다. Assistant worker가 heartbeat를 호출하며 실제 실행은 기존 BrainRunner, workspace guard 및 CostLedger를 사용한다. XML 실행 프로토콜, 유저 승인, local sovereignty, Two-Zone 구조를 변경하지 않는다.

용연·Cockpit은 자아를 표현하고 관측하는 인터페이스다. 봇용 정체성을 별도 DB/LLM 루프로 복제하면 기존 목적과 충돌한다. Bot을 통해 획득한 경험은 명시적으로 검증·분류하여 같은 Doll에게 귀속시킬 수 있지만, 모든 대화가 곧 경험의 증거나 정체성 학습은 아니다.

## 2. 현재 점검 결과 (2026-12-31)

기존 회귀 5개 스위트 (`tests/harness/dolls-core.test.ts`, `dolls-heartbeat.test.ts`, `dolls-evolution.test.ts`, `dolls-v2.test.ts`, `doll-sanctuary-interact.test.ts`)를 격리 환경에서 실행하여 통과했다. 추가로 임시 DB에서 다음 4개 위험을 재현했다. 외부 실제 전송/LLM 호출은 하지 않았으며, 다음 항목 중 재현 결과와 코드 관찰을 구분한다. 우선순위는 본 설계에서 제안하는 순서다.

| ID | 등급 | 상태/원인 | 피해와 개선 |
| --- | --- | --- | --- |
| D-01 | P0 | **재현**: `doll-store.ts:getMountedDoll/setEnabled`는 enabled 후보를 latest updated_at 순으로 선택. 두 자아 활성 이후 이전 자아 수정만으로 mounted 변경. | 역할과 관계없이 자아가 바뀜. 실제 mount pointer와 epoch 도입. 상태 조회와 턴 정체성 컴파일 일치. |
| D-02 | P0 | **재현**: `channel-bridge.ts:setChannelMode`에서 모드 전환 시 density/quiet/sticker/target 등 기존 설정 유실. **관찰**: dedicated 실패/누락 시 shared fallback, 타깃 환경값 사용. | 수신 대상/권한 혼동·정책 손실. patch update, 명시된 연결/대상으로만 발신, 모드/대상별 fail-closed. |
| D-03 | P0 | **재현**: `evolution-engine.ts:rollback`이 genome 복원 후 승격된 belief는 active 유지. 정책과 genome snapshot 경계 혼합. | 자아의 진화 이력 불일치 및 오래된 권한/채널 정책이 복원될 위험. revision+belief atomic, 라이브 권한/비밀 제외. |
| D-04 | P0 | **재현**: 30분 만료 전후 두 heartbeat lease claim 성공. 이전 작업의 fencing 없음. **관찰**: 외부 발신 후 기록, intention 종료·상태 저장 별도. | 오래된 worker의 결과 반영/중복 발신 위험. generation fencing, renewal, durable receipt/outbox, 상태 원자화. |
| D-05 | P1 | **관찰**: `index.ts` turn:completed listener가 일부 제외 조건 외 완료 결과를 사용자 상호작용으로 취급. registerIdentityProvider가 mounted를 다시 조회. | 백그라운드/다른 대상의 결과가 attachment, curiosity, missed-ping 상태를 바꿀 수 있음. typed verified events 및 턴 시작 context pinning. |
| D-06 | P1 | **관찰**: `parseAutonomousResponse`의 일부 잘못된 JSON outcome을 complete로 처리할 수 있고 checkpoint 변경 여부가 효과 입증은 아님. | 의도 완료·학습을 허위로 판단. type/schema·receipt 기준 완료, invalid는 blocked/unknown. |
| D-07 | P1 | **관찰**: 진화 호출은 명시적 CLI/API 경로 중심, evidence sourceId 재전송 방어는 있지만 독립 출처·신뢰의 검증을 보장하지 않음. | 반복 모델 텍스트가 신념으로 굳어질 위험. 검증된 provenance, 중복/인과 판단, 승인 단계. |
| D-08 | P1 | **관찰**: 자아 이벤트는 프로세스 내부 event bus 중심. 별도 API·Gateway·CLI·Cockpit 간 전달 보장을 동일하게 가정할 수 없음. | 유실/중복/순서 역전. durable sequence + 소비 checkpoint, UI는 projection. |
| D-09 | P2 | **관찰**: 기존 아키텍처 문서의 v2 unreleased 표현은 2.2.1 기준과 불일치. | 구현/미구현 구분 명확화. 후속 구현 시 문서 갱신. |

D-02의 실제 외부 오발신, D-04의 실제 중복 전송, D-05의 멀티테넌트 정보 유출은 재현하지 않았다. 현행 프롬프트는 isolated SaaS/character 경로에 Doll을 의도적으로 주입하지 않는 경계가 있다. 설계는 이 장벽을 완화하지 않는다. 추가 보완 시 기존 안전 계약을 유지해야 한다.

## 3. 단일 자아의 불변조건

- 하나의 로컬 harness installation에 0 또는 1개의 활성 mount만 존재한다. 등록/보관된 Doll은 여러 개여도 된다.
- `enabled`(후보 등록/사용 가능)와 `mounted`(현재 자아)의 의미를 분리한다. 수정 시각/기분/프로파일 선택은 mount를 변경하지 않는다.
- mount/unmount/switch는 소유자가 명시적으로 승인한 동작이며, 단일 트랜잭션에서 monotonic epoch와 current identity revision을 갱신한다.
- 자아의 구조 버전, 활성 mount epoch, 라이브 권한 revision은 독립이다. 역할/표현 수정은 Doll ID를 변경하지 않는다.
- turn 시작 시 승인된 자아 projection과 `dollId, mountEpoch, identityRevision, botId, roleRevision, scopeId`를 pin한다. 실행 중 새 mount는 기존 턴에 섞이지 않는다.
- 오래된 epoch/role revision의 실행은 외부 쓰기·승인·전역 학습 경계에서 중단한다. 이미 외부에서 실행한 효과는 되돌렸다고 주장하지 않고 receipt reconciliation로 처리한다.
- lock/timeout 등 정책 변경, 자아 변경, 사용자의 중지 요청은 in-flight 작업을 fail-closed하도록 한다. 과거 snapshot으로 권한을 넓히지 않는다.
- 모델의 문장이나 prompt가 identity, 권한, mount를 수정할 수 없다. 자아 동일성은 구현의 식별자와 검증된 정책이지 의식의 과학적 증명이 아니다.

### 3.1 제안 계약 (개념, 현행 타입 아님)

```ts
type MountedSelf = {
  dollId: string;
  mountEpoch: number;
  identityRevision: number;
};
type SelfProjection = {
  mount: MountedSelf;
  audienceScopeId: string;
  policyRevision: number;
  publicIdentity: Readonly<IdentityManifest>;
  allowedPrinciples: ReadonlyArray<Principle>;
};
type SubjectContext = {
  installationId: string;
  dollId: string;
  mountEpoch: number;
  identityRevision: number;
  botId?: string;
  roleRevision?: number;
  audienceScopeId: string;
  actorId: string;
  policyRevision: number;
};
```

`IdentityManifest`와 `Principle`은 설계상 이름이며 실제 데이터 타입은 구현 단계에서 기존 genome/schema에 매핑한다. SelfProjection은 pure Zone B (결정적 projection 및 validation), mount/store/event dispatch는 Zone A coordinator다. 각 LLM 호출에서 사용 가능한 projection은 pin된 내용과 현재 deny 정책의 교집합만 허용. user-controlled anchor의 필수 의미는 압축 때 제거하지 않되 외부 역할에서 공개 금지 속성을 문자열에 포함하지 않는다.

## 4. 기억·신념·권한 세 평면

| 범위 | 예 | 읽기/쓰기 규칙 |
| --- | --- | --- |
| Self/public | 공개명, 공통 말투 원칙, 사용자 승인된 가치·공통 지식 | 모든 승인된 Doll 역할에 최소 투영, 모델은 직접 수정 불가 |
| Self/private | 개인 관계, 소유자 선호, 비공개 anchors, 장기 목표 | owner/명시 허용된 역할만. 외부 봇에는 기본 비공개 |
| Role knowledge | 문서 설명, 업무 규칙, 승인된 FAQ | 해당 역할만. 다른 역할에는 공개/공유 승격 후 제공 |
| Session/audience | 개별 대화, DM, 그룹 스레드, 도구 결과 | actor·audience·installation으로 제한; 원문 전역 공유 금지 |
| Evidence/Judgment | 확인된 결과, 출처, 조건, 상충 증거 | scope/purpose/provenance 기록; 후보는 원본 범위 유지 |
| Authority | credential ref, tool allow-list, consent/HITL, kill switch | 보안 도메인 독립. 진화·요약·복원 대상 아님 |

공용 자아 상태는 정체성의 연속성을 위한 것이지 모든 Bot 간 정보 공유 허가가 아니다. memory retrieval은 scope filter 후 검색/임베딩 및 compaction, 모델 prompt injection 이전에 적용. ACL이 다른 원문을 요약하거나 임베딩으로 우회해 공개하지 않는다. 전역 상태/기억을 변경하는 Bot 행위는 직접 write 대신 출처가 붙은 proposal을 생성한다.

## 5. 자율성 및 실행 안정화

### 5.1 중앙 자율 의도, 제한된 역할 위임

Doll이 장기 의도와 drive를 소유하며 Bot 스케줄·알림·워크플로우는 역할 실행 계획이다. 기존 AssistantEngine을 계속 사용; Bot마다 독립 무한 heartbeat를 만들지 않는다. scheduler는 공통 queue에 scope가 명시된 WorkRequest를 전달한다. 기존 budget/approval 경계를 넘지 않는다. 읽기 전용/공개 채널을 사용하는 역할에 개인 작업 수행을 위임하지 않는다.

### 5.2 durable intention / lease / receipt

상태: proposed → ready → running → awaiting_approval / blocked / uncertain → ready 또는 completed / failed / cancelled. 완료는 검증 가능한 효과를 기준으로 한다. `uncertain`은 외부 수락 여부 미확정 상태이며 자동 재전송 금지. HTTP 4xx라도 거절의 의미를 실제 계약/구조화된 receipt로 확인해야 한다. 단순 status나 LLM summary로 안전한 실패 여부를 판정하지 않는다.

- DB에는 intentionId/runId/attempt/epoch/lease generation/expiration/heartbeat와 checkpoint 보존.
- acquire/renew/claim/release/commit는 owner+generation+epoch 조건의 CAS. 오래된 작업은 커밋, outbox 생산, 새 tool 효과를 거절한다.
- 외부 효과 전 policy 재확인과 durable outbox row 예약. DB 트랜잭션 내부 네트워크 호출 금지. 동일 operation key로 provider idempotency 기능 사용(있는 경우).
- receipt 상태 pending/sent/confirmed/definitively_rejected/uncertain, 실제 provider message ID 기록. 전송 후 로컬 crash의 exactly-once는 플랫폼 보장 없이는 불가능하며 수동/조회로 정리한다.
- DB 기록은 동일 트랜잭션에서 receipt+intention+quota+state event를 settle 가능한 경계로 묶는다. CostLedger를 중복 구현하지 말고 예약/정산/미관측 사용량 대응을 연계한다.
- 스케줄 체크 재생성/재시작에 안전하며, 장기 작업은 lease 갱신 종료와 일관된 복구 규칙을 갖는다.

## 6. 진화 및 검증된 경험

IdentityRevision을 불변 snapshot으로 생성하고 현재 포인터로 선택한다. 기존 genome와 belief row/evidence/version을 같은 저장소의 transaction boundary에서 승격. 정책·credential·채널 config는 snapshot에 포함하지 않는다. 롤백은 해당 revision의 identity와 활성 belief projection만 복원하며 출처와 감사 이력은 append-only. rollback 후 신규 revision 이벤트가 발행된다.

입력 evidence는 source kind, stable ID, scope, observedAt, hash, verifier, confidence basis, causal link, outcome을 갖는다. 동일 증거/동일 실행 재시도는 독립 근거가 아니다. 사용자 직접 교정, 검증된 tool 결과, 외부 데이터의 신뢰는 구분한다. 개인정보나 외부 사용자 발언으로 소유자의 선호·자아 원칙을 자동 수정하지 않는다. 원칙 변경은 승인 대상. 자아의 진화와 RSI 코드 변경은 별개다.

인지 방법론 초안의 논리 게이트와 연결: truth/support unknown/conflicting의 구분, evidence gate, action gate, completion gate. 아직 부재한 방법론 엔진에 강제 의존하지 말고 작고 결정적인 계약을 먼저 도입한다. 차후 동일 evidence contract를 방법론에 연결한다.

## 7. 이벤트·표현·관측

`owner.interaction.verified`, `audience.interaction.verified`, `task.outcome.verified`, `background.tick`, `delivery.confirmed`, `identity.changed` 등 출처가 분명한 이벤트로 분리. owner의 상호작용만 owner 관계 지표를 갱신. 업무 결과는 craft 관련 증거로 분류할 수 있지만 감정/친밀도 증가와 동일시하지 않는다. 다중 프로세스는 DB outbox/sequence, 중복 제거 및 consumer cursor로 재시작 복구. UI의 단일 mount status, active roles, 각 작업/연결의 상태는 읽기 전용 projection으로 구별한다. 실제 표현은 기존 sticker/avatar/voice adapter를 재사용한다.

## 8. 기존 코드 접점

| 위치 | 구현 상태 / 역할 |
| --- | --- |
| `harness/brain/src/modules/dolls/doll-store.ts`, `store-integrity.ts` | ✅ 단일 mount 포인터, monotonic epoch, legacy migration, fenced lease, outbox, monotonic event log |
| `harness/brain/src/modules/dolls/index.ts`, `identity-compiler.ts`, `event-classifier.ts` | ✅ 턴 시작 identity pinning, 출처별 이벤트 분류/중복 제거 |
| `harness/brain/src/modules/dolls/heartbeat-engine.ts`, `intention-engine.ts` | ✅ generation fencing, 엄격 JSON 스키마, outbox 중복 차단 |
| `harness/brain/src/modules/dolls/evolution-engine.ts`, `verified-experience.ts` | ✅ atomic revision/belief rollback(정책 보존), typed evidence/provenance/비파괴 교정·취소 |
| `harness/brain/src/modules/dolls/channel-bridge.ts`, `interaction-policy.ts` | ✅ patch 보존, fail-closed dedicated 발신(shared fallback 제거) |
| `apps/api/src/routes/doll-routes.ts`, `harness/brain/src/commands/doll*.ts` | ✅ R1–R7 전체 REST API 및 `/doll roles\|bindings\|budget\|proactive\|experience` CLI |
| `apps/cockpit/public/doll-view.js`, `doll-bots-panel.js`, `apps/yongyeon/src/bridge/local-mirror.js` | ✅ 단일 자아 + 역할/연결/예산/Outbox reconcile/경험 후보 UI, mount state mirror |

정확한 파일 분리와 API 명칭은 코드 변경 단계에서 확정한다. 기존 아키텍처의 정책 경계를 우회하는 새 실행 엔진은 금지.

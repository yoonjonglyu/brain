# Implementation roadmap — Doll integrity before Bot expansion

[Overview](README.md) · [Doll architecture](DOLL_ARCHITECTURE.md) · [Bot architecture](BOT_ARCHITECTURE.md)

> 상태: **R0–R7 구현 완료** (R1–R2 및 R7 기본 활성, R3–R6 기본 OFF opt-in feature flags). 실제 프로덕션 토큰 연결 및 공개 배포는 별도 사용자 승인 후 진행한다.

## 1. 단계별 게이트

| 단계 | 작업 | 종료 기준 |
| --- | --- | --- |
| R0 계약 및 재현 고정 (구현 완료) | Doll 현행 5 suites, 4 추가 재현 회귀로 고정. gateway 모드·세션·HITL baseline, schema/export fixture 작성. | 기존 동작 회귀 + 문제 재현 테스트가 안정적으로 repeatable. 변경 영향 목록과 migration/rollback 정책 확정. |
| R1 단일 자아·정책 안정화 (구현 완료) | D-01/02/03: mount singleton + epoch, pinned projection, channel patch + strict route, revision/evidence rollback. | 두 후보 수정이 mount 변경하지 않기, 동일 턴 자기 연속성, 타겟 mismatch 차단, rollback 정책 권한 불변. |
| R2 자율 실행 신뢰성 (구현 완료) | D-04/05/06/08: fenced lease + renew/CAS, typed receipt/outcome, 이벤트 분류, durable event/outbox, 비용 예약. | 시간 만료와 재시작/중복 crash 시험 통과, 불확실 외부 효과는 재전송 없음, owner 관계 지표 정확성. |
| R3 역할 모델 shadow (구현 완료, 기본 OFF) | BotRole 및 ChannelBinding metadata, projection/ACL, 기존 Runner context binding. 수신/발신은 기존 경로와 비교만. | 한 identity revision을 여러 역할로 표시, 서로 기억/권한 접근 못함, 기존 사용자 migration no-op, no runtime external effects. |
| R4 단일 연결 opt-in (구현 완료, 기본 OFF) | 전용 Bot의 인증된 inbound 1개, canonical session routing, callback binding, 실제 연결의 sandbox smoke. | 허용된 테스트 채널/계정에서 응답과 승인 및 중지 정상, 잘못된 연결/사용자 fail closed. |
| R5 다중 역할·연결 (구현 완료, 기본 OFF) | provider registry by connectionId, 중복 token/설치 검증, 멀티 채널 운영 및 역할별 예산. | 같은 플랫폼 두 Bot 포함 3개 이상의 역할에서 동시 순서·기억·권한 격리, 장애 한 연결에 국한. |
| R6 제한된 proactivity (구현 완료, 기본 OFF) | 중앙 Assistant intention 위임, outbox/retry, event dedup, 운영 UI/감사. | quiet hours/revoke/uncertain/중복 검증, 장기 실행·비용 검증, owner opt-in. |
| R7 검증된 경험과 방법론 연계 (구현 완료) | D-07: typed evidence, candidate knowledge, user-approved evolution; 방법론 draft의 gate contract 호환. | 반복·상충·출처 불명 근거 승격 금지, 진화/되돌리기 일관성, 실제 학습 출처 확인. |

### 제품 배선 현황

| 영역 | 상태 | 파일 / 엔드포인트 |
| --- | --- | --- |
| 코어 도메인 · 저장소 · REST API (R1–R7) | ✅ 완료 | `harness/brain/src/modules/dolls/*`, `apps/api/src/routes/doll-routes.ts` |
| Gateway 데몬 + `BrainRunner` 런타임 | ✅ 완료 (기본 OFF opt-in) | `apps/gateway/src/doll-bot-role-runtime.ts`, `daemon.ts`, `doll-bot-role-adapter.ts` |
| `/doll` CLI (R1–R7) | ✅ 완료 | `harness/brain/src/commands/doll.ts`, `doll-bot-subcommands.ts` |
| Web Cockpit 관리 패널 | ✅ 완료 | `apps/cockpit/public/doll-view.js`, `doll-bots-panel.js`, `companion-settings.js` |
| Phase 2 Companion Mode (설정 가능) | ✅ 완료 (기본 OFF) | `companion-mode.ts`, `companion.*` 설정, `/doll companion\|incognito\|drawer`, `/v1/dolls/companion*`, `/v1/sessions/:id/incognito`, Live resolver, Yongyeon `/mobile` |
| 실제 메신저 샌드박스 E2E | ⏳ 운영자 토큰/승인 대기 | `BRAIN_DOLL_BOT_{ROLES,INBOUND,MULTI,PROACTIVE}_ENABLED=true` |

R1~R2는 Bot 기능 없이도 가치 있는 안정성 패치다. R3~R6은 별도 feature flag로 단계별 활성화하고 default는 off. R7은 방법론 전체 구현되기 전 독립 adapter가 가능하지만 원칙 변경은 승인 모델이 완성될 때까지 비활성.

## 2. 이관 원칙

- 기존 dolls.db의 원본을 안전하게 백업(새로운 로그·secret 원문 복제 금지). schema version, migration ledger, transactional CREATE/ALTER/backfill. SQLite WAL과 현재 lock 계약을 존중; 동시 실행 프로세스는 migration 전 유지보수 모드에서 정지.
- 기존 후보가 0개 enabled이면 mount 없음, 1개면 해당 후보로 자동 이관(현행 의도 유지). 2개 이상이면 기존의 최근 목록은 후보 증거로 표시하되 명시적 선택 전 자율 발신/진화 차단. 무단 선택 또는 오래된 후보의 삭제 없음.
- existing identity revision은 현재 genome+활성 신념만으로 최초 snapshot 생성, 검증되지 않은 과거 증거를 생성하지 않는다. 기존 권한, 채널 설정 및 비용은 별도 원본에서 보존.
- 기존 shared/dedicated 설정은 유효한 명시적 대상·credential reference가 있을 때만 compatibility binding 후보; dedicated 발신 실패의 자동 shared fallback 유지 금지. 기존 세션 원문을 자동 이동/복제하지 않으며 legacy key는 read-only mapping 또는 명시적인 이관 후 새 namespace 사용.
- cross-process migration lock, 이전 schema로 실행하는 worker의 쓰기 fail-closed, 새 feature off 상태 rollback 절차 검증. 외부 이미 전송한 효과를 역으로 취소하지 않는다.
- 앱/패키지는 기존 mono-package distribution 경계 유지, gateway/API/cockpit/yongyeon과 common runtime version 호환 smoke 필요. wrapper/두 번째 scheduler는 만들지 않는다.

## 3. 테스트 설계

| 테스트 ID | 검증 | 명시적 판정 |
| --- | --- | --- |
| T01 | 후보 A,B 활성 후 A 수정, 동시 mount 명령 | 정확히 하나의 동일 pointer, epoch 단조 증가 |
| T02 | 장기 턴 중 mount 변경·unmount | identity snapshot 불변, 오래된 effect/commit 거절 |
| T03 | channel mode 변경 + allowlist + quiet/density | 관련 없는 설정 보존, 명시 route 밖 0발신 |
| T04 | 신념 승격 도중 crash + rollback + tool policy 수정 | atomic revision, belief 일치, 현재 정책 절대 되돌리지 않음 |
| T05 | lease expiry로 B claim 후 A 늦게 완료, renew 경쟁 | stale generation update 0, final receipt 한 개 |
| T06 | external provider accepted → local crash / ack 유실 | uncertain 유지, 자동 retry 0, reconcile 이후에만 전이 |
| T07 | 타임아웃/명확한 reject/잘못된 JSON/없는 artifact | 적절한 failed/blocked/uncertain, false completion 0 |
| T08 | user/비동기 background/다른 audience/bot echo 이벤트 | owner 관계 지표는 owner event만 증가; replay 영향 0 |
| T09 | 같은 Telegram chat ID에 두 connection & 다른 workspace | 세션 키 다름, 교차 조회·공개·approval 불가 |
| T10 | 공격적인 역할 prompt 및 unauthorized memory refs | injection 차단, 정책의 교집합 및 prefilter 유지 |
| T11 | role pause, token revoke, quiet hours 변경, active 턴 | 외부 effect 직전 재검사, 오래된 callback deny |
| T12 | 연결 장애, 429, loop, duplicate webhook, process restart | 연결별 backoff, dedup, status 녹색 오판 없음 |
| T13 | Bot 간 handoff 및 bot→bot loop | 목적·scope 명시, hop/rate cap, 승인 없이는 데이터 이동 안 함 |
| T14 | source replay, 상충 자료, 사용자 교정, 승인 취소 | independent evidence만 confidence, 기록 삭제 없이 정정 |
| T15 | 기존 API/CLI/Web/Cockpit/Yongyeon 및 SaaS | existing session/behavior 회귀 없음, non-Doll/isolated SaaS 경계 유지 |
| T16 | global budget & role limits + unknown cost | 초과 호출 차단, 미관측 비용 표시, 정산 중복 없음 |
| T17 | migration 0/1/다중 enabled, 중단·재실행 fixture | 원본 무손실, ambiguous active는 자율 기능 차단, rollback 검증 |

unit → 임시 SQLite/동시 worker → 실제 앱 경계 통합 테스트 → mock provider 에러 매트릭스 → 별도 승인을 받은 실제 플랫폼 샌드박스. 전송이 가능한 테스트는 기본 비활성, synthetic credentials/targets만 사용. CI에 real credential 없이 회귀 전체 실행 가능해야 한다. 본 초안은 새 테스트의 통과를 주장하지 않는다.

## 4. 관측성과 성능

개인 데이터를 쓰지 않는 trace IDs: installation/doll/mountEpoch/role/connection/session/run/attempt/receipt. 데이터에는 실제 발신자 이름·비밀·원문 대신 최소 식별값을 기록하고 role/audience 기반으로 접근을 제한. 지표: mount conflicts, stale writes blocked, receipt unknown age/count, delivery dedup, queue latency per role, provider rate limiting, authorization denies, identity/evidence rejections, budget reserved vs settled, restart recovery. 목표: 단일 유효 실행권과 권한 경계가 깨지는 테스트 0건, 미확정 외부 효과 자동 재발신 0건, 단일 연결 장애가 타 연결을 정지시키는 회귀 0건. 수치 성능 SLA는 실제 workload 측정 후 설정한다.

## 5. 고려해야 할 결정 (구현 전에)

- 초기 consumer UI 공개 범위, 실제 연결 플랫폼 및 샌드박스 계정: 별도 사용자 선택.
- role/public identity field의 공개 범위, 역할별 읽기/행동/approval policy와 기억 공유 기준.
- 소유자 확인 없이 자동 학습할 수 있는 범위(초기에는 검증된 evidence candidate까지만).
- 채널 provider별 idempotency/reconciliation 지원 여부, receipt retention 정책. 미확정 실행 기록의 TTL 자동 삭제 금지.
- 서로 다른 역할의 작업이 동일 프로젝트나 외부 시스템을 변경하는 conflict-resolution: 기존 workspace/queue/approval을 우선 검토.
- 새로운 모델 호출을 늘리는 대신 단일 Runner 및 기존 router를 쓰고, role context는 필요할 때만 projection. 역할 수에 따라 비용이 무한 증가하지 않도록 운영 limits를 설정.

## 6. 출고 기준

R1/R2 회귀 검증 후 별도 stability release 검토. 이후 Bot 역할 기능은 개별 opt-in으로 진행. 각 단계별 코드, 테스트, 문서, changelog 및 CI를 대응시키고 사용자 요청이 있기 전 npm publish, prod token 연결, Gateway 재시작, 공개 메시지 전송을 하지 않는다. 본 설계의 기존 코드에 대한 점검 결과와 향후 제안은 별도로 관리한다.

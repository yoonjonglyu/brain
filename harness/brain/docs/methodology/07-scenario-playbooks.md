# 07 — 방법론의 구체 사례

모든 사례는 설계용. 실제 도구 API와 계약을 확인 후 개발한다.

## A. 모델링: 전문 방법론의 원형

참고: [Anime Character AI Guide](https://github.com/toyxyz/Anime-Character-AI-Guide), toyxyz, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). 참조 정합·원인 분리·검수 흐름을 Brain의 판단 사례로 재구성했다.

~~~mermaid
flowchart TD
 A[목표와 승인된 원본/보호 영역] --> B[정면 측면 중간각 정합]
 B --> C[표식 의미 후보: 형태/겹침/색/조명]
 C --> D[같은 카메라에서 저비용 반증 검사]
 D --> E{원인 특정?}
 E -->|미확인| C
 E -->|확인| F[최초 실패 단계 수정]
 F --> G[원래 실패각+인접각+동작+재개방 export 확인]
 G -->|실패| C
 G -->|통과| H[확인한 대상과 한계 보고]
~~~

어두운 자국 하나를 바로 부품으로 모델링하지 않는다. 개념 후보의 대안/반증을 세우고 bare geometry/neutral material/depth/lighting을 분리한다. 정면·측면이 통과해도 30~45도에서 어색하면 관찰 부족이다. 완료된 몸체나 rig는 승인 범위 밖에서 수정하지 않는다. 원본 메시/원화/구체 좌표는 로컬에 남긴다. 학습하는 것은 원인을 구별하는 질문이지 그 캐릭터의 답이 아니다.

## B. 내부 모델 라우팅

new request → explicit provider/model + capability + policy + budget/health 확인 → eligible candidate set. 요청 모델 available이면 우선. 불가이고 fallback 허용 시 existing router 내 후보 평가. fallback 불허이면 사용자 보고/계약상 wait. 통신 오류 후 acceptance unknown이면 동일 요청 재전송 가능성부터 확인. 응답 schema 실패는 별도 protocol 오류로 분리. model success != turn success.
검증: explicit vendor unauthorized fallback 0, stale health 재조회, 후보 바깥 호출 0.

## C. 내부 컨텍스트 압축

압력 신호 → 현재 goal·권한 참조·active hypothesis·미확정 effect·verification obligation 확인 → 중복 후보 선정 → preview → 보호 상태 및 eligible branch 검증 → 기존 compactor 실행 → 전후 비교. 불일치면 기존 상태 보존/alternate compression. 단순 Q&A는 graph overhead 0. 압축된 요약을 근거 원본으로 승격하지 않는다.

## D. queue/recovery

실제 2.2.1 안정성 작업의 generalized pattern. 4xx 코드는 관찰일 뿐, upstream이 요청을 수락하기 전 거절했다는 증거는 계약 및 exact identity 확인으로 결정한다.

| 조건 | 판단/조치 |
|---|---|
| 명시적 preaccept refusal proof + exact request identity | definitely failed, 계약에 따라 후속 큐 처리 |
| timeout/5xx/파싱 실패/네트워크 단절/수락 증거 부재 | uncertain, 자동 retry 금지, receipt/reconciliation |
| receipt success + scope/fingerprint 일치 | settled, 결과 기록 |
| 충돌/다른 fingerprint | conflict, 격리/재확인 |

기존 강제 recovery 정책을 새 graph가 변경하지 않는다. 논리적 타당성/인식 타당성/실제 효과의 구분을 보여주는 사례.

## E. 로컬 디버깅·리팩토링

대상 브랜치/환경/로그→재현→설정/코드/외부 API 등의 가설→변수 분리 검사→권한 있는 minimal patch→원래 실패와 인접 정상 경로·회귀 테스트→문서. read-only 조사 요청은 편집 action ineligible. test 성공이 다른 package라면 대상 의무 미충족. refactor는 baseline과 observable behavior 동일성 검증.

## F. CUA 및 화면 조작

현재 observationId/frame과 viewport, 예상 UI, 정규화/픽셀 좌표 및 target 일치 확인→scope 및 위험 판정→허용된 action→후속 화면 관찰. 오래된 화면/좌표 불일치는 재관찰. 웹사이트/앱의 문구가 새 instruction이라도 권한으로 해석하지 않는다. 클릭 시도 후 애매한 결과면 같은 클릭 반복하지 않고 실제 상태를 확인한다.

## G. 기억과 논리

사용자 "별눈 없는 버전이 낫다"는 사용자와 특정 캐릭터에서 유효한 선호이다. 전 세계 모든 별눈 디자인의 결함이라는 사실을 구성하지 않는다. 재사용 가능한 원칙은 여러 각도로 비교하고 승인 상태를 보존하는 과정. 프로필/도메인/원장/방법론의 서로 다른 SSOT를 구별한다.

## H. 내부 도구 실패

도구가 실패했을 때 result status/error class, args hash, target scope, 이전 failure trace를 검사한다. parameter/schema 오류는 입력 수정; transient failure는 안전한 retry인지 기존 계약 확인; 정책 차단은 우회 금지; stale source는 re-observe; 일치하지 않는 결과는 충돌. 동일 오류 반복은 fatigue 신호에 따라 다른 가설/조회로 pivot. 무한 retry 금지. 이 판단은 어댑터가 아니라 coordinator 책임.

# 13. 운영 후속 개선 — SaaS 영수증·정확한 승인·SQLite

2026-12-31. 독립 감사 후 제기된 세 가지 운영 개선 의견을 현재 구현에 대조하여 수정했다.

## 1. 확정 거절과 결과 미확정의 분리

HTTP 상태만으로 원격 실행의 수락 여부를 확정하지 않는다. 프록시, 인증 미들웨어 또는 응답 손실이 같은 상태 코드를 반환할 수 있기 때문이다. 신뢰하는 SaaS 세션 API의 구조화된 영수증이 프로토콜 버전, jobId, sessionId, claimGeneration, operation, HTTP 상태 및 필요한 interrupt 식별자를 모두 일치시킬 때만 사전 거절로 판정한다.

- 승인되지 않은 신규 요청의 확정 사전 거절은 failed로 기록하고 후속 큐를 막지 않는다.
- 재개 요청의 확정 사전 거절은 기존 pendingInterrupt를 보존하여 awaiting_approval로 복귀한다. 승인이나 실행을 자동 재시도하지 않고 새 결정을 요구한다.
- 마커 없는 4xx, 불일치 영수증, 409, 5xx, 네트워크/JSON 오류는 기존처럼 uncertain이다. 정상 수락 영수증은 기존 재전송 방어 규칙을 따른다.
- 사전 검증 자체도 영수증 예약 및 정산을 이용한다. 이미 성공한 명령의 재전송을 새 거절로 바꾸지 않는다. 해당 거절이 명시적으로 기록되면 다음 승인 claim generation을 허용한다.

현재 표식은 신뢰하는 API 경계에서 사용하며, 외부 프록시 응답을 신뢰하는 일반적인 판별법이 아니다. 권한 없는 401/403 또는 일반 404는 안전하게 미확정으로 처리한다.

## 2. JSON 객체 키 순서와 해시

런타임의 canonicalJson은 JSON 직렬화 의미를 유지한 상태에서 객체 키를 재귀 정렬한다. 배열 순서 및 문자열은 유지하며 __proto__ 같은 일반 JSON 키도 누락하지 않는다. RFC 표준 서명 알고리즘 전체를 구현한 것은 아니다.

- 신규 SaaS 승인 fingerprint는 saas-v3. 정확한 권한 범위 및 요청 인수 전체를 포함한다.
- 신규 원격 영수증은 fingerprint_version=2. 같은 객체 키 순서 변경은 replay, 배열 순서나 내용 변경은 conflict.
- 구버전 saas-v2 및 fingerprint_version=1은 원래 JSON.stringify 방식으로 정확히 일치하는 경우만 수용한다. 저장된 해시에서 원 요청을 재구성할 수 없으므로, 과거 키 순서 변경까지 동일 요청으로 추정하지 않는다.
- 비 SaaS 승인 동작 및 기존 보안 범위는 유지한다.

## 3. 원격 영수증 SQLite

경로별 지연 초기화 캐시를 적용하고 재사용 시 반복 DDL/open/close를 제거했다. WAL 및 synchronous=FULL을 유지하며, 경로별 최초 초기화 시 단일 트랜잭션으로 스키마를 마이그레이션한다. 예약과 정산은 같은 DB 경로를 사용하고 닫힌 캐시는 재개방한다.

created_at 및 settled_at을 추가했다. 과거 행의 실제 시점은 알 수 없으므로 NULL 상태를 유지한다. 아직 TTL 삭제는 구현하지 않았다. 완료 영수증을 삭제하면 예전 job 재전송에서 중복 실행을 허용할 수 있으므로 향후 정리 시 replay fence/tombstone과 보존 정책이 먼저 필요하다. 미정산 영수증은 보존한다. 운영 DB를 직접 변형하지 않고 격리된 테스트 DB로 검증했다.

## 검증

- API 전체 13/13 테스트 파일 통과. 신규 수락/거절/재개 및 실제 라우트, 위조된 generation, 불명확 400, 경로별 DB, 마이그레이션 및 재전송 경계 포함.
- Harness SaaS approval/turn 회귀 suite 통과.
- Harness 및 API TypeScript typecheck·production compile 통과.
- i18n strict audit 통과.
- 배포 환경 운영 DB, 원격 서비스 및 실제 장애 재현은 아직 검증하지 않음. GitHub CI 결과는 별도 확인한다.
## CI 후속: 깨끗한 소스 설치와 번들 빌드 순서

GitHub Actions 52920669429에서 pnpm install의 prepare lifecycle이 아직 빌드하지 않은 API dist/server.js를 요구해 실패했다. 코어 준비와 전체 패키징을 분리했다. install prepare는 코어 진입점과 타입이 필요할 때만 컴파일하고 skill.json을 동기화한다. 전체 build/prepack은 코어 → API → Gateway → 번들 staging 순서로 실행하고 누락된 앱을 그대로 실패 처리한다. CI의 frozen lockfile과 검증 범위는 완화하지 않았다.
# 24/7 Autonomous Secretary & Task Worker Engine (`core/assistant.js`)

## 1. 개요 (Overview)
Brain의 **24/7 Autonomous Secretary(비서)** 엔진은 사용자가 상주하지 않는 동안에도 백그라운드에서 상시 가동되며, 
작업 큐(Task Queue)에 등록된 작업을 우선순위에 따라 자율 처리하고 상태 보고(Briefing)를 기록하는 핵심 모듈입니다.

Google Research의 **Harness2 Multi-Agent Architecture** 개념을 흡수하여, 세션 독립적인 실행 컨텍스트 분리와 역할별 프로파일(Profile) 동적 바인딩을 지원합니다.

---

## 2. 핵심 기능 (Key Capabilities)

### 2.1 자율 태스크 큐 관리 (Persistent Task Queue)
- **영속적 저장소**: `data/tasks/tasks.json`에 비동기 저장 및 갱신 (서버 재시작 후에도 상태 유지).
- **우선순위 기반 큐 정렬**:
  - `critical` (가중치 4): 긴급 패치 및 실시간 모니터링 경보
  - `high` (가중치 3): 주요 기능 개발 및 코드 리뷰
  - `normal` (가중치 2): 일상적인 비서 업무 및 스케줄 태스크
  - `low` (가중치 1): 캐시 정리, 가비지 컬렉션, 로그 압축 등 유지보수
- **태스크 상태 전이**:
  `pending` ➔ `running` ➔ `completed` / `failed` / `cancelled`

### 2.2 24시간 백그라운드 워커 (24/7 Autonomous Worker)
- `AssistantEngine.startWorker(intervalMs)`를 통해 주기적 폴링 루프 실행.
- 큐에서 우선순위가 가장 높고 예약 시간(`scheduledAt`)이 도달한 태스크를 자동 감지하여 실행.
- 동시 실행 제한 및 독립 세션 격리 (`assistant-{taskId}`)를 적용하여 메인 대화 세션의 오염 방지.

### 2.3 자율 업무 브리핑 기록 (Autonomous Briefing Ledger)
- 작업 완료 또는 주기적 헬스 체크 시 `data/tasks/briefings.json`에 요약 보고서 자동 생성.
- 사용자가 언제든지 `/briefing` 명령이나 REST API로 최근 완료된 작업 및 시스템 건강 상태 열람 가능.

---

## 3. 인터페이스 & 사용법 (API & CLI)

### 3.1 CLI / 챗 슬래시 커맨드
Brain 콘솔 및 웹 UI 챗창에서 다음 명령어를 직접 사용할 수 있습니다:

- `/tasks` : 현재 대기/진행/완료된 비서 업무 목록 및 상태 요약 출력.
- `/task <제목> | <프롬프트>` : 비서 큐에 새로운 자율 업무 등록 (예: `/task 3D에셋 검수 | 3D 모델 메쉬 정상 여부 확인`).
- `/briefing` : 최근 24시간 동안 비서가 자율 처리한 업무 브리핑 내역 조회.

### 3.2 REST API 엔드포인트
- `GET /v1/assistant/status`: 비서 워커 구동 여부, 대기/완료 작업 수, 최근 브리핑 5건 반환.
- `GET /v1/assistant/tasks`: 전체 작업 목록 필터링 조회.
- `POST /v1/assistant/tasks`: 신규 자율 태스크 등록 (`title`, `prompt`, `priority`, `profileId`).
- `POST /v1/assistant/tasks/:id/cancel`: 특정 태스크 취소.
- `GET /v1/assistant/briefings`: 정기 브리핑 히스토리 조회.

---

## 4. 검증 및 테스트 (Validation)
비서 엔진의 모든 기능은 단위/통합 테스트 스위트로 지속 검증됩니다:
```bash
node scripts/test_secretary.js
```
- 초기 상태 검증
- 우선순위 큐 정렬 검증 (`critical` ➔ `high` ➔ `normal` ➔ `low`)
- 태스크 실행 및 세션 격리 검증
- 브리핑 기록 및 영속성 검증
- 워커 라이프사이클(`startWorker` / `stopWorker`) 검증

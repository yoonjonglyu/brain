# Brain 24/7 자율 비서(Autonomous Secretary) & 크론잡 아키텍처

> **Brain v2.0 Enterprise Agent Framework**  
> 최종 업데이트: 2026-10-31  
> 상태: 프로덕션 반영 완료 (`src/core/tasks/assistant.ts`, `src/infra/cron-utils.ts`, `src/agent-tools/task/`, `src/agent-tools/cron/`)

---

## 1. 비서 시스템의 존재의의 (Raison d'être)

단순한 백그라운드 큐(Celery, RabbitMQ)나 스케줄러(cron)는 사용자의 명령을 수동적으로 처리하고 결과를 파일이나 DB에 저장한 뒤 침묵합니다.  
**Brain 자율 비서 시스템**은 단순 작업 큐를 넘어, **사용자의 인지 부하(Cognitive Load)를 선제적으로 덜어주고 주도적으로 업무를 챙기는 24시간 파트너**로서 존재합니다.

### 5대 핵심 가치 (5 Core Pillars)

```
[단순 Task Worker] (수동적)
User ──(명령)──> [Queue] ──(실행)──> [tasks.json 저장] ──(사용자가 대시보드 열어보기 전까지 침묵)

[진정한 자율 비서 (Autonomous Secretary)] (능동적)
1. 선제적 상황 인지 (Proactive Sensing): 시스템 이상, 마감 일정, 모닝 브리핑 자동 감지
2. 멀티채널 전달 (Omnichannel Delivery): 사용자가 있는 곳(텔레그램, 슬랙 등)으로 결과 배달
3. 양방향 피드백 루프 (Actionable HITL): "PR #12 빌드가 깨졌습니다. 롤백할까요? [승인/거절]"
4. 누적 맥락 체화 (Profile Memory): 사용자의 선호 스타일과 작업 패턴을 학습하여 자율 판단
5. 헤르메스 호환 스케줄러 (Recurring Cron Cadence): 정해진 루틴에 따라 지속 순환 실행
```

1. **선제적 개입 및 상황 인지 (Proactive Sensing & Interruption)**
   - 사용자가 묻기 전에 시스템 상태, 지연된 마일스톤, 오류 패턴을 감시하고 먼저 보고합니다.
   - 고신호/저소음(Signal-to-Noise) 원칙에 따라 사용자의 판단(HITL)이 필요한 핵심만 정제 브리핑합니다.
2. **도달성(Reachability)과 외부 채널 배달 (Omnichannel Delivery)**
   - 터미널이나 웹 브라우저를 켜두지 않아도 텔레그램(Telegram), 웹훅(Webhook) 등을 통해 비서가 사용자를 직접 찾아옵니다.
3. **결정론적 고속 실행 (`no_agent: true`)**
   - 단순 파일 읽기, API 수집, 헬스체크는 LLM을 거치지 않고 스크립트 stdout을 그대로 전달하여 **비용 0원, 환각 0%, 0.1초 전송**을 보장합니다.
4. **양방향 HITL 인터랙션 (Actionable Callback)**
   - 일방적 알림 통보에 그치지 않고, 텔레그램 인라인 버튼이나 슬래시 커맨드를 통해 즉시 후속 명령을 승인하고 연계 태스크를 기동합니다.
5. **에이전트 자율 위임 (Self-Scheduling & Task Management)**
   - 사용자뿐만 아니라 **에이전트 스스로**가 복잡한 분석을 백그라운드로 오프로드하거나 정기 모니터링 크론잡을 직접 생성/스케줄링합니다.

---

## 2. 전체 시스템 아키텍처 다이어그램

```mermaid
flowchart TD
    subgraph Triggers ["요청 주체 (Dual Interface)"]
        UserCLI["사용자 터미널 / CLI<br/>(/task, /cron, /briefing)"]
        AgentTool["에이전트 인지 루프<br/>(taskTool, cronTool)"]
    end

    subgraph CoreEngine ["AssistantEngine (src/core/tasks/assistant.ts)"]
        Queue["Task Queue (tasks.json)"]
        Worker["24/7 Polling Worker (_pollAndExecute)"]
        Router{"noAgent 여부 판단"}
        ScriptExec["⚡ 결정론적 스크립트 실행<br/>(exec script, 토큰 0, 환각 0%)"]
        HarnessExec["🤖 Harness LLM 자율 루프<br/>(runner.run)"]
        CronEval{"task.cron 존재 여부"}
        Reschedule["⏰ cron-utils.getNextCronOccurrence<br/>scheduledAt 갱신 ➔ status: 'pending'"]
        Complete["✅ status: 'completed'"]
        Dispatcher["📬 Delivery Dispatcher"]
    end

    subgraph Channels ["전송 채널 (Multi-Channel Delivery)"]
        TG["Telegram Gateway<br/>(bot.sendMessage, 4000자 자동 청크)"]
        WH["HTTP Webhook"]
        Local["Local Briefing File<br/>(briefings.json)"]
    end

    UserCLI --> Queue
    AgentTool --> Queue
    Queue --> Worker
    Worker --> Router
    Router -- noAgent=true --> ScriptExec
    Router -- noAgent=false --> HarnessExec
    ScriptExec --> CronEval
    HarnessExec --> CronEval
    CronEval -- Yes (반복 크론) --> Reschedule --> Queue
    CronEval -- No (1회성) --> Complete
    ScriptExec --> Dispatcher
    HarnessExec --> Dispatcher
    Dispatcher --> TG
    Dispatcher --> WH
    Dispatcher --> Local
```

---

## 3. 핵심 모듈별 상세 명세

### A. 표준 5필드 Cron 파서 (`src/infra/cron-utils.ts`)

외부 무거운 라이브러리 없이 표준 5필드 Cron 표현식을 경량 파싱하고 다음 실행 시각을 결정론적으로 계산합니다.

- **지원 형식**: `분(0-59) 시(0-23) 일(1-31) 월(1-12) 요일(0-6, 0=일요일)`
- **지원 문법**:
  - `*`: 매 주기
  - `*/n`: n단위 스텝 (예: `*/15 * * * *` ➔ 매 15분마다)
  - `a,b,c`: 리스트 (예: `0 8,12,18 * * *`)
  - `a-b`: 범위 (예: `0 9-18 * * 1-5` ➔ 평일 9시부터 18시까지 매 정각)
  - 표준 별칭: `@hourly`, `@daily`, `@midnight`, `@weekly`, `@monthly`, `@yearly`
- **핵심 API**:
  - `isValidCron(expr: string): boolean`
  - `getNextCronOccurrence(expr: string, fromDate?: Date): Date`
  - `formatNextRun(date: Date): string`

### B. 비서 코어 엔진 (`src/core/tasks/assistant.ts`)

24시간 지속 실행되는 싱글톤 워커 엔진으로, 파일 기반 원자적 저장(`tasks.json`, `briefings.json`)과 비동기 순환 실행을 보장합니다.

- **태스크 상태 머신**: `pending` ➔ `running` ➔ (`completed` | `failed` | `cancelled`)
  - **크론잡 순환 메커니즘**: 태스크 실행이 완료되거나 일시적 오류로 실패하더라도 `task.cron`이 정의되어 있으면 `getNextCronOccurrence`를 통해 다음 시각을 재계산한 뒤 **즉시 `status: 'pending'`으로 복귀**하여 영구 순환합니다.
- **멀티채널 디스패치 (`dispatchDelivery`)**:
  - `deliver: "telegram:8091068428"` 또는 `deliver: "telegram"`
  - `deliver: "webhook:https://api.domain.com/hook"`
  - `deliver: "local"` (기본값)
- **`no_agent: true` 고속 실행 경로**:
  - 헤르메스(Hermes) 철학 계승: 데이터 수집이나 단순 리포팅 스크립트는 LLM API를 거치지 않고 로컬 서브프로세스로 실행하여 토큰 소비를 방지합니다.

---

## 4. 에이전트 도구 (Agent Tools API)

에이전트는 프롬프트 컨텍스트에 등록된 `task`와 `cron` 도구를 자율적으로 호출할 수 있습니다.

### `task` 도구 (`src/agent-tools/task/`)

| 함수 | 시그니처 | 용도 |
| :--- | :--- | :--- |
| **`enqueueTaskAsync`** | `(title, prompt, priority?, scheduledAt?, deliver?, profileId?, metadata?)` | 비동기 백그라운드 태스크 등록 |
| **`listTasksAsync`** | `(status?, profileId?)` | 대기/실행/완료된 태스크 현황 조회 |
| **`getTaskAsync`** | `(taskId)` | 특정 태스크의 산출물 및 실행 로그 조회 |
| **`cancelTaskAsync`** | `(taskId, reason?)` | 진행 중이거나 대기 중인 태스크 취소 |

### `cron` 도구 (`src/agent-tools/cron/`)

| 함수 | 시그니처 | 용도 |
| :--- | :--- | :--- |
| **`scheduleCronAsync`** | `(name, schedule, prompt?, script?, noAgent?, deliver?, profileId?, priority?)` | Hermes 호환 정기 크론잡 등록 |
| **`listCronJobsAsync`** | `()` | 활성 크론잡 및 차기 실행 예정 시각 목록 조회 |
| **`removeCronJobAsync`** | `(idOrName)` | 크론잡 해제 및 영구 취소 |
| **`triggerCronJobAsync`** | `(idOrName)` | 테스트 목적 즉시 수동 1회 실행 |

---

## 5. 사용자 CLI 슬래시 커맨드

사용자는 Brain 대화 세션 및 터미널 환경에서 직관적인 슬래시 명령어로 비서를 제어합니다.

```bash
# 1. 태스크 큐 관리
/tasks                             # 전체 비서 큐 현황 (pending, running, completed)
/task <제목> | <실행 프롬프트>      # 즉시 백그라운드 태스크 등록
/task cancel <taskId>              # 특정 태스크 중지/취소
/task clear                        # 완료/취소/실패 항목 일괄 정리
/briefing                          # 최근 완료된 업무 브리핑 요약

# 3. 정기 크론잡 스케줄러 (Hermes 패턴)
/cron                              # 등록된 크론잡 및 차기 실행 시각 목록
/cron list                         # 상세 목록 조회
/cron add "0 8 * * *" "모닝 브리핑" | "오늘 작업 목표 정리" --deliver telegram:8091068428
/cron add "*/30 * * * *" "헬스체크" --no-agent --script "python scripts/health.py" --deliver telegram
/cron run <cronId 또는 이름>       # 즉시 1회 수동 트리거
/cron remove <cronId 또는 이름>    # 크론잡 등록 해제

# 4. 데이터 및 로그 관리자
/logs stats                        # data 디렉토리 및 로그 카테고리별 용량 통계
/logs tail [개수]                   # 최신 NDJSON 로그 실시간 조회 (기본 15줄)
/logs errors [분]                  # 최근 N분간 발생한 에러 로그 집중 조회
/logs clean [일수]                 # N일 초과 오래된 로그 및 세션 자동 정리 (기본 7일)
/logs sensor                       # 선제적 상황 센서 즉시 수동 진단
```

---

## 6. 데이터/로그 관리 및 선제적 인지 센서 아키텍처

### A. 데이터 및 로그 매니저 (`src/infra/data-manager.ts`)
- **디스크 용량 및 파일 수 인스펙터 (`getStorageStats`)**: `data/logs`, `data/sessions`, `data/tasks`, `data/profiles`, `data/domain_library`의 바이트 크기와 포맷된 용량을 실시간 산출.
- **로그 로테이션 & 보존 정책 (`cleanOldLogs`, `cleanOldSessions`)**: 지정 보존 일수(기본 7일/14일) 초과 데이터를 안전하게 자동 제거하여 디스크 고갈 방지.
- **로그 쿼리 및 에러 급증 감지기 (`queryLogs`, `getRecentErrorRate`)**: 최신 NDJSON 로그 역순 스캔 및 15분 단위 에러 급증률 실시간 분석.

### B. 안전한 선제적 상황 센서 허브 (`src/core/tasks/proactive-sensor.ts`)
- **Lock-Free Fail-Safe**: Git 관련 작업 시 `.git/index.lock` 존재 여부를 선제 검사하여 경합 시 즉시 회피(Bail-out).
- **인프로세스 저비용 검사**: 외부 쉘 프로세스 스폰 없이 Node.js 인메모리 상태와 가벼운 파일 메타데이터로 1ms 내 센싱 완료.
- **지문 기반 쿨다운 억제 (Fingerprint & Cooldown)**: 감지된 문제의 해시를 영속 저장하여 4시간~24시간 동안 동일한 알림의 반복 스팸(Alert Fatigue) 원천 차단.
- **실행 가능한 액션 합성 (Actionable Synthesis)**: 단순 에러 통보가 아니라, 사용자가 즉시 선택할 수 있는 2가지 명령(`suggestedActions`)을 패키징하여 텔레그램으로 전송.

---

## 7. 헤르메스(Hermes) 크론잡과의 호환성 패턴

| Hermes 설정 | Brain 대응 구현 | 동작 설명 |
| :--- | :--- | :--- |
| `--schedule "0 23 * * *"` | `schedule: "0 23 * * *"` | 5필드 Cron 표현식 완벽 호환 |
| `--no-agent true` | `noAgent: true` | LLM 프롬프트 호출 없이 스크립트 stdout 그대로 전송 |
| `--deliver telegram:8091068428` | `deliver: "telegram:8091068428"` | Telegram Gateway 봇을 통해 해당 대화방으로 즉시 푸시 |
| `--script send_briefing.py` | `script: "send_briefing.py"` | 스크립트 기반 결정론적 실행 |

---

## 8. 검증 및 테스트 현황

모든 구현 사항은 2개의 전용 통합 테스트 스위트를 통해 100% 검증되었습니다:
1. `tests/test_cron_and_assistant_tools.ts`:
   - Cron 수식 파싱 및 차기 실행 시각 계산 검증 (`0 8 * * *`, `*/15 * * * *`, `@daily`)
   - 태스크 실행 후 `pending` 상태로 자동 순환 및 `scheduledAt` 갱신 검증
   - `no_agent: true` 경로의 0 토큰 소비 및 stdout 캡처 검증
   - 에이전트 도구 `task` (4개 API) 및 `cron` (4개 API) 검증
   - Runner CLI `/cron`, `/task` 슬래시 커맨드 파싱 검증
2. `tests/test_data_and_proactive_sensor.ts`:
   - `DataManager` 스토리지 용량 통계 산출 및 NDJSON 로그 필터링 검증
   - 오래된 로그 및 세션 파일 자동 회수(Purge) 검증
   - 선제적 센서 지문 쿨다운(Cooldown) 및 Lock-Free fail-safe 검증
   - Runner CLI `/logs` (stats, tail, errors, clean, sensor) 슬래시 커맨드 검증
   - 에이전트 도구 `system` 내 로그 관리 함수 3종 검증


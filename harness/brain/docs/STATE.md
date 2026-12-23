# Brain State & Context Subsystem Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Enterprise State & Session Architecture)
- **대상 레이어**: `src/infra/state/` (Session Management) & `src/core/context/`
- **상위 연계**: [`docs/HARNESS.md`](./HARNESS.md) & [`docs/APP.md`](./APP.md)
- **핵심 목표**: 세션 수명주기 관리, 3단계 메모리 계층(Working / Context Layer / History), 원자적 영속화, 동시성 제어 및 저장소 추상화
---

## 1. 개요 및 설계 철학 (Overview & Foundational Paradigm)

Brain State Subsystem은 다단계 자율 ReAct 루프 및 대화형 멀티 턴 에이전트가 **과거 맥락과 작업 진행 상태를 유실 없이 보존·동기화**할 수 있도록 보증하는 세션 저장소 프레임워크입니다.

### 1.1 핵심 설계 원칙
1. **Separation of Volatility (휘발도 분리)**: 단일 턴 내부의 일시적 추론 과정(Transient), 세션 수명주기 동안 유지되는 작업 메모리(Session), 영구 보존되는 메타데이터(Persistent)를 물리적으로 격리합니다.
2. **Atomic Persistence (원자적 저장)**: 비정상 종료, 충돌, 전원 차단 시에도 상태가 손상(Corruption)되지 않도록 **SQLite WAL(`data/sessions.db`, `data/profiles.db`, `data/chronicle.db`)**을 기본 영속 스토리지로 사용하며, JSON 설정/백업 파일에는 임시 파일 기록 후 `atomic rename` 기법을 적용합니다.
3. **Storage Engine Independence & Migration**: SQLite WAL(`SQLiteStateAdapter`)을 기본 백엔드로 구동하면서 레거시 JSON 세션(`data/sessions/*.json`) 자동 마이그레이션을 지원하며, Redis/외부 스토어로 확장 가능한 드라이버 어댑터 인터페이스를 유지합니다.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Brain Application Engine                        │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ session.update() / load()
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                      StateManager (Orchestrator)                       │
│ ────────────────────────────────────────────────────────────────────── │
│  • Memory Hierarchy Manager (Working Memory vs History vs Cache)       │
│  • Concurrency Mutex & Debounced Flush Queue                           │
│  • Schema Migration Engine (v1.0 -> v2.0 정규화)                       │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ driver operations
        ┌───────────────────────────┼───────────────────────────┐
        ▼                           ▼                           ▼
┌──────────────┐            ┌──────────────┐            ┌──────────────┐
│ FileAdapter  │            │ SQLiteAdapter│            │ RedisAdapter │
│ (data/sess/) │            │ (Optional)   │            │ (Optional)   │
└──────────────┘            └──────────────┘            └──────────────┘
```

---

## 2. 3계층 메모리 모델 (3-Tier Memory Architecture)

세션 내부의 컨텍스트는 토큰 효율성과 연속성을 극대화하기 위해 3개 계층으로 구조화됩니다.

```
┌────────────────────────────────────────────────────────────────────────┐
│ [Tier 1: Ephemeral History Window] (가변 슬라이딩 윈도우)              │
│  • 최근 5~10 턴의 <user> / <assistant> 대화 본문                       │
│  • 토큰 한계 도달 시 슬라이딩 및 요약 컴팩션 대상                      │
├────────────────────────────────────────────────────────────────────────┤
│ [Tier 2: Structured Context Layer] (핵심 상태 레이어 - 턴마다 갱신)    │
│  • chat_summary: 대화 전체의 누적 요약문 (1-2문장)                    │
│  • working_memory: 현재 태스크의 주요 결정사항, 블로커, 중간 메모      │
│  • active_plan: 다단계 태스크 해결을 위한 단계별 상태 (Step ID, done)  │
├────────────────────────────────────────────────────────────────────────┤
│ [Tier 3: Dynamic Knowledge Cache] (자산 및 발견 지식 캐시)             │
│  • taskGoal: 사용자의 근본적인 작업 목표                              │
│  • discoveredAssets: 탐색된 파일/경로/심볼 목록                        │
│  • processedAssets: 수정 및 처리 완료된 자산                           │
│  • findings: 도구 실행을 통해 도출된 핵심 사실 (Key-Value)             │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2.1 세션 외부 영속 기억 계층 (Cross-Session, Profile & Autobiographical Architecture)

세션 범위를 넘어 지속되는 지식, 프로필별 연속성, 그리고 **에이전트 자체의 고유한 개성과 자아 성장**을 위해 3개의 외부 영속화 시스템을 운영합니다:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ [Workspace Long-Term Memory] (.brain/memories.md)                                      │
│  • 범위: 워크스페이스 전역 규칙, 아키텍처 원칙, 검증된 기술 지식, 사용자 글로벌 선호   │
│  • 검색: 쿼리 연관도 점수 기반 동적 랭킹 주입 (buildXmlContext(query))                │
│  • 거버넌스: 중복 자동 제거, /forget 슬래시 명령 및 프로그래밍 방식 삭제 API           │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ [Profile Episodic & Work Context Memory] (data/profiles.db - SQLite WAL + FTS5)          │
│  • 대상: 엔지니어링 프로필(developer, architect 등) 및 캐릭터 페르소나(bori, elena 등)│
│  • 관리 항목: currentFocus, blockers, episodes (최근 작업/대화), relational (호감도,   │
│               기억한 사용자 특성, 공유된 약속)                                         │
│  • Micro-Header Capping: 초기 턴(iteration 0)에만 ~100 토큰(최대 300자) 마이크로 요약 │
│  • On-Demand Pull: 상세 내역은 에이전트 도구 `memory.recallAsync`를 통해 필요 시 호출 │
│  • 자동 압축: 에피소드가 20개 초과 시 오래된 내역을 1줄 요약으로 롤업하여 15개로 압축  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ [Agent Chronicle (여정 & 마일스톤 연대기)] (data/chronicle.db - SQLite WAL)            │
│  • 본질: 프로파일(역할/가면)과 완전히 분리된 에이전트 본체(Agent Identity)의 단일 연대기 │
│  • 대상: 인위적 내면 독백/철학 대신, 실제 수행된 사건(`event`)과 결과(`outcome`)의 실증 기록│
│  • 핵심 항목: 사건 내용, 작업 결과/산출물, 당시 역할(roleUsed), 중요도(significance)     │
│  • Zero-Prompt Ingestion: 프롬프트에 상시 주입하지 않고, ~20 토큰의 초경량 앵커       │
│    (<agent_chronicle entries="N" last_event="..."/>)만 유지                            │
│  • On-Demand Pull: 과거 협업 이력/마일스톤 회상 시 `memory.recallChronicleAsync` 호출    │
│  • 슬래시 커맨드: `/chronicle` (연대기 이력 조회), `/chronicle add` (마일스톤 수동 기록)│
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. 세션 스키마 규격 (`SessionSchema v2.0.0`)

```json
{
  "schemaVersion": "2.0.0",
  "sessionId": "sess-20261016-abc1234",
  "status": "active",
  
  "profile": {
    "profileId": "senior-fullstack-coder",
    "roleId": "coder",
    "currentTemplate": "code-edit"
  },

  "context": {
    "context_layer": {
      "user_answer": "인증 모듈의 JWT 토큰 만료 로직 수정",
      "chat_summary": "사용자가 auth.ts 리팩토링을 요청함. 리프레시 토큰 검증 단계 진행 중.",
      "working_memory": [
        "목표: src/auth.ts 내 verifyToken 함수 수정",
        "블로커: jest 테스트 커버리지 확인 필요"
      ],
      "active_plan": [
        { "id": 1, "description": "현재 토큰 흐름 분석", "done": true },
        { "id": 2, "description": "리프레시 로직 패치", "done": false }
      ]
    },
    "taskContext": {
      "taskGoal": "JWT 만료 로직 수정",
      "discoveredAssets": ["src/auth.ts", "test/auth.test.ts"],
      "processedAssets": ["src/auth.ts"],
      "findings": {
        "tokenExpiry": "기존 만료 시간이 1시간으로 고정되어 있음"
      }
    }
  },

  "history": [
    {
      "turn": 1,
      "input": "인증 모듈 확인해줘",
      "output": "<agent_response>...</agent_response>",
      "timestamp": "2026-10-16T05:00:00Z"
    }
  ],

  "interrupted": {
    "isInterrupted": false,
    "interruptId": null,
    "awaitingApproval": null
  },

  "metadata": {
    "createdAt": "2026-10-16T04:55:00Z",
    "lastActiveAt": "2026-10-16T05:15:00Z",
    "totalApiCalls": 4,
    "totalTokensUsed": 12450
  }
}
```

---

## 4. 원자적 I/O 및 동시성 락킹 (Concurrency & Atomic Flush)

세션 데이터가 턴 도중 또는 동시 요청으로 인해 깨지는 현상을 원천 방지합니다.

### 4.1 원자적 파일 교체 (Atomic Rename)
```
[Memory State Updated]
         │
         ▼
[Write to Temp File]: data/sessions/sess-123.tmp.json
         │
         ▼ (Write Flush & Sync Complete)
[Atomic Rename]: fs.renameSync(tempFile, targetFile)
         │
         ▼
[Guaranteed Integrity]: 세션 파일은 항상 온전한 JSON으로만 존재
```

### 4.2 비동기 디바운스 플러시 (Debounced Flush)
- 도구 실행 중 빈번한 상태 변경 시 매번 디스크 쓰기를 수행하지 않고, **100ms 디바운스 큐**를 통해 메모리 상에서 배칭(Batching) 후 단일 파일 쓰기로 압축.
- 프로세스 종료 신호(`SIGINT`, `SIGTERM`, `beforeExit`) 감지 시 큐에 남아있는 모든 세션 상태를 동기식(Sync)으로 즉각 플러시 보장.

---

## 5. 저장소 드라이버 인터페이스 (`IStateStorageAdapter`)

```typescript
export interface IStateStorageAdapter {
  init(): Promise<void>;
  hasSession(sessionId: string): Promise<boolean>;
  loadSession(sessionId: string): Promise<SessionData>;
  saveSession(session: SessionData): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
  listSessions(): Promise<Array<{ sessionId: string; lastActiveAt: string }>>;
}
```

---

## 6. 백업, 이전, 초기화 및 안전 제거 (`src/infra/backup/`)

외부 npm 의존성 없이 OS 내장 `tar`와 `better-sqlite3` 온라인 스냅샷(`srcDb.backup()`)을 사용해 단일 `.tar.gz` 아카이브 기반의 데이터 관리 수명주기를 제공합니다.

- **보안 정책**: `.env*`, `*.token`, `*.pid`, `*-wal`, `*-shm`, `*.key`, `*.pem`, `..` 및 절대 경로는 백업 대상에서 항상 제외(`isForbiddenBackupPath()`). 압축 해제 시 Zip-Slip 차단.
- **권한 분리**: 파괴적 작업(`restore`, `reset`, `uninstall`)은 로컬 **CLI 전용**으로만 허용하며, 슬래시(`/backup`)·Telegram·REST(`/v1/system/*`)는 안전한 `create`, `list`, `verify`, `storage`, `clean`만 노출합니다.
- **CLI 명령**: `brain backup <create|list|verify|restore|storage|clean>`, `brain data reset <scope>`, `brain uninstall [--purge-data]`.
  - `restore`: 검증(`verifyBackupArchive`) + `pre-restore-*.tar.gz` 자동 안전 백업 + WAL/SHM 정리 후 원자적 교체 + 홈 경로 JSON 이스케이프 재매핑.
  - `uninstall`: 게이트웨이 중지 및 등록된 스케줄 작업 제거 후 기본값으로 `~/.brain` 데이터를 보존(`--purge-data` + `DELETE` 확인 시에만 영구 삭제).

## HITL approval persistence (Unreleased)

- `StateManager.saveSessionSync(session, true)` fails closed on persistence errors at the approval boundary.
- `claimInterruptForExecution` reads the persisted interrupt inside an immediate SQLite transaction and records `executionPhase: executing` before side effects.
- `clearInterruptIfCurrent` compares the stored interrupt ID and phase; stale rejection or a superseding turn cannot discard another execution claim.
- A recovered `executing` marker means the external outcome is unknown. The engine blocks approval replay and new automated work until an operator checks the external result and explicitly clears the marker. This is not an exactly-once guarantee for every external action.

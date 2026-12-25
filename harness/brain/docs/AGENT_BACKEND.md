# Production AI Agent Backend Subsystem Specification (v2.4.0)

---
- **문서 버전**: 2.4.0 (Enterprise Modular Agent Backend Architecture)
- **대상 레이어**: `src/server/agent-backend/`, `src/core/sandbox/drivers/cloud-driver.ts`, `src/server/server.ts`
- **상위 연계**: [`README.md`](../README.md), [`BRAIN.md`](../BRAIN.md), [`docs/HARNESS.md`](./HARNESS.md), [`SECURITY.md`](../../../SECURITY.md)
- **핵심 목표**: 무중단 하위 호환성, 멀티테넌시 인증/쿼터 거버넌스, 내구성 비동기 작업 큐, 분산 텔레메트리 트레이싱, 무의존성 RFC 6455 양방향 WebSocket 게이트웨이
---

## 1. 개요 및 설계 철학 (Overview & Motivation)

Brain Harness는 본래 로컬 CLI 및 데스크톱 웹 대시보드 환경에서 동작하는 단일 사용자 중심의 AI 에이전트 실행 엔진으로 시작되었습니다. 그러나 대규모 B2B/B2C SaaS, 기업용 멀티테넌트 환경, 또는 클라우드 마이크로서비스로 배포될 때 다음과 같은 실무적 과제가 발생합니다:

1. **긴 턴 실행 시간과 HTTP 타임아웃**: 에이전트가 복합 도구(컴파일, 웹 스크랩, 리팩토링)를 수 분간 자율 실행할 때 일반 동기식 HTTP 요청은 프록시(Nginx/ALB) 60초 타임아웃에 의해 단절될 위험이 있습니다.
2. **멀티테넌트 보안 및 리소스 격리**: 여러 사용자가 동시에 호스트 파일시스템이나 쉘을 공유하면 심각한 데이터 탈취 위험이 존재합니다.
3. **분산 관측성 부재**: 프로덕션에서는 에이전트의 사고(`thought`), 도구 호출, 토큰 비용, 지연 시간을 단계별로 추적하고 Langfuse나 OpenTelemetry로 집계해야 합니다.

`agent-backend` 서브시스템은 기존의 11대 원자적 도구, XML 프로토콜, SQLite WAL 동시성, 가드레일 로직을 **단 한 줄도 손상시키지 않고**, 상위 계층에서 이 모든 요구사항을 완벽히 모듈화하여 해결합니다.

---

## 2. 전체 서브시스템 아키텍처 (Subsystem Architecture)

```mermaid
flowchart TD
    Client(["클라이언트 (Web / Mobile / SDK / CLI)"])

    subgraph Server ["BrainServer (src/server/server.ts)"]
        UpgradeHandler["HTTP Upgrade Handler (/v1/agent/ws)"]
        HttpHandler["HTTP Dispatcher (/v1/agent/*)"]
        LegacyHandler["Legacy REST API (/v1/health, /v1/chat, etc.)"]
        
        subgraph Subsystem ["src/server/agent-backend/"]
            Auth["AuthMiddleware<br/>(Bearer bk_live_..., Rate Limit, Quota)"]
            Router["AgentBackendRouter"]
            WsGateway["Native RFC 6455 WebSocket Gateway<br/>(Zero npm Dependencies)"]
            
            subgraph QueueLayer ["비동기 작업 큐 & 워커 풀"]
                JobQueue["JobQueue (Pub/Sub Event Bus)"]
                WorkerPool["JobWorkerPool (최대 동시성 제어 / HITL 보류)"]
                JobStore[("agent_jobs.db<br/>(SQLite WAL)")]
            end
            
            subgraph SecurityLayer ["테넌트 & 관측성 계층"]
                TenantStore[("tenants.db<br/>(SQLite WAL)")]
                Tracer[("traces.db<br/>(Langfuse / OTel)")]
            end
        end
    end

    subgraph CorePlane ["Brain Core Execution Engine"]
        Runner["BrainRunner (AgentLoop, PlanCoordinator, ResponseDispatcher)"]
        Sandbox["Pluggable Sandbox (CloudSandboxDriver / HostJailDriver)"]
    end

    Client -- "WebSocket (RFC 6455)" --> UpgradeHandler --> WsGateway
    Client -- "REST API" --> HttpHandler --> Auth --> Router
    Client -- "기존 단일 턴" --> LegacyHandler

    Router --> JobQueue
    WsGateway --> JobQueue
    JobQueue <--> JobStore
    JobQueue --> WorkerPool
    WorkerPool --> Runner
    Runner --> Sandbox
    WorkerPool --> Tracer
    Auth <--> TenantStore
```

---

## 3. 멀티테넌시 및 암호화 인증 모델 (`tenant/`)

### 3.1 테넌트 모델 및 티어 구조
모든 사용자와 조직은 `Tenant` 엔티티로 격리되며, 사용량 티어에 따라 엄격한 리소스 쿼터가 적용됩니다:

```typescript
export interface Tenant {
  tenantId: string;           // "tenant_..."
  name: string;               // 테넌트/조직 명칭
  tier: 'free' | 'pro' | 'enterprise';
  rateLimits: {
    requestsPerMinute: number; // RPM (분당 요청 제한)
    maxConcurrentJobs: number; // 동시 실행 가능한 최대 작업 수
  };
  quotas: {
    monthlyTokens: number;     // 월간 토큰 예산
    usedTokens: number;        // 현재까지 소비된 누적 토큰
  };
  metadata?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}
```

### 3.2 안전한 API Key 발급 및 암호화 검증
1. **키 생성 규격**: `bk_live_<24바이트 base64url>` 형식 (예: `bk_live_9aBcDeF...`).
2. **단방향 해시 저장**: 데이터베이스(`data/backend/tenants.db`)에는 원본 키를 저장하지 않고 **SHA-256 해시값**(`hashed_key`)만 저장합니다. DB가 외부에 유출되더라도 API Key 복원이 수학적으로 불가능합니다.
3. **접근 제어 스코프**: `scopes: ["chat", "jobs:write", "admin"]` 배열을 통해 세분화된 권한 검증 수행.

### 3.3 슬라이딩 윈도우 Rate Limiter
- 각 테넌트의 최근 60초간의 요청 타임스탬프를 링 버퍼에 기록.
- 제한 초과 시 `429 Too Many Requests` 상태 코드 및 `Retry-After: <초>` 응답 헤더를 자동으로 반환.

### 3.4 통합 인증 (`BRAIN_SERVER_TOKEN` / `bk_live_*`) 및 테넌트 소유권(IDOR) 격리
- **REST & WebSocket 단일 인증 파이프라인**: `/v1/agent/*` REST 엔드포인트와 `WS /v1/agent/ws`는 `Authorization: Bearer <token>` 또는 `X-API-Key: <token>` 헤더를 통해 서버 토큰(`BRAIN_SERVER_TOKEN`) 또는 테넌트 API 키(`bk_live_...`)를 검증하며, 임의의 `X-Tenant-ID` 헤더만으로 인증을 우회할 수 없습니다.
- **엄격한 테넌트 소유권 검증(IDOR 방어)**: 모든 작업 조회·취소·HITL 승인(`POST /v1/agent/jobs/:id/approve` 등) 및 웹소켓 구독 시 요청 테넌트가 해당 `job.tenantId`의 소유자인지 검증합니다.
- **로컬 무중단 개발 모드**: `BRAIN_REQUIRE_AUTH=true` 및 `BRAIN_SERVER_TOKEN`이 모두 미설정된 순수 로컬 개발 환경에서만 기본 시스템 테넌트(`tenant_default`)로 매핑됩니다.

---

## 4. 내구성 비동기 작업 큐 및 워커 풀 (`queue/`)

### 4.1 작업 수명주기 상태 머신 (Job Lifecycle State Machine)

```mermaid
stateDiagram-v2
    [*] --> queued: POST /v1/agent/jobs
    queued --> running: JobWorkerPool 슬롯 할당
    
    state running {
        [*] --> thinking: <thinking> 블록 스트리밍
        thinking --> tool_call: <tool_call> 감지
        tool_call --> tool_result: 도구 실행 완료
        tool_result --> thinking: 추가 추론 루프
    }

    running --> awaiting_approval: Tier 4 고위험 도구 감지 (세션 동결)
    awaiting_approval --> queued: POST /v1/agent/jobs/:id/approve (승인 재개)
    awaiting_approval --> cancelled: POST /v1/agent/jobs/:id/reject (거절 종료)

    running --> completed: 최종 목표 달성 (결과 영속화)
    running --> failed: 복구 불가능한 런타임 오류
    running --> cancelled: POST /v1/agent/jobs/:id/cancel
    
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

### 4.2 내구성 스토리지 (`agent_jobs.db`)
- SQLite WAL 모드 기반으로 다중 프로세스에서 안전하게 원자적 트랜잭션을 보장합니다.
- 서버가 예기치 않게 재시작되어도 `queued` 상태의 작업이 소멸되지 않고 재개됩니다.

### 4.3 비동기 Human-In-The-Loop (HITL) 처리
1. 에이전트 루프(`BrainRunner`) 실행 중 Tier 4 위험 도구(`file.deleteFileAsync`, `shell.executeCommandAsync` 내 파괴적 명령)가 감지되면 실행 루프가 즉시 중단됩니다.
2. 작업 상태가 `awaiting_approval`로 전이되며, `interrupt` 필드에 승인 대기 상세 정보가 기록됩니다.
3. 클라이언트는 웹 대시보드 모달, 슬랙 봇, 또는 `POST /v1/agent/jobs/:id/approve` 엔드포인트를 호출하여 작업을 안전하게 재개할 수 있습니다.

---

## 5. 분산 관측성 및 트레이싱 (`telemetry/`)

### 5.1 계층형 Trace & Span 아키텍처
에이전트가 1턴을 수행할 때 발생하는 모든 하위 단계가 트리 구조로 실시간 기록됩니다:

```
[Trace: trace_4a8b...] (agent_turn / duration: 1,420ms / tokens: 1,240 / cost: $0.000186)
  ├── [Span: span_1] (llm / gemma-4-31b / 820ms / promptTokens: 980 / completionTokens: 120)
  ├── [Span: span_2] (tool / file.readFileAsync / 15ms / args: { filePath: "src/main.ts" })
  ├── [Span: span_3] (llm / gemma-4-31b / 560ms / promptTokens: 1,100 / completionTokens: 140)
  └── [Span: span_4] (tool / editor.replaceLinesAsync / 25ms / args: { ... })
```

### 5.2 Langfuse Ingestion 연동 지원
- `GET /v1/agent/traces/:id?format=langfuse` 호출 시 Langfuse 플랫폼의 표준 인제스천 규격으로 즉시 변환되어 반환됩니다:
  - `GENERATION`: LLM 추론 스팬 (프롬프트, 완성, 토큰 수치 매핑)
  - `SPAN`: 도구 실행 및 컨텍스트 컴팩션 스팬

---

## 6. 무의존성 RFC 6455 Native WebSocket 게이트웨이 (`websocket/`)

### 6.1 구현 원리
일반적인 Node.js 프로젝트는 대규모 의존성인 `ws`나 `socket.io`를 설치하지만, Brain은 **Node.js 내장 `crypto` 및 `net.Socket`**만으로 RFC 6455 규격을 순수 구현했습니다:
- **핸드셰이크 계산**: `Sec-WebSocket-Key` + `258EAFA5-E914-47DA-95CA-C5AB0DC85B11` $\rightarrow$ SHA-1 $\rightarrow$ Base64 인코딩.
- **프레임 마스킹/언마스킹**: 4바이트 마스킹 키를 활용한 XOR 스트림 디코딩.
- **연결 유지**: Opcode `0x09`(Ping) 수신 시 즉시 Opcode `0x0A`(Pong) 응답 송신.

### 6.2 양방향 메시지 프로토콜 규격

#### Client $\rightarrow$ Server
```json
// 1. 대화 및 작업 제출
{ "action": "chat", "prompt": "코드 리팩토링 진행해줘", "profileId": "developer", "token": "bk_live_..." }

// 2. 기존 작업 이벤트 구독
{ "action": "subscribe", "jobId": "job_123456" }

// 3. HITL 승인 / 거절
{ "action": "approve", "jobId": "job_123456", "interruptId": "int_789" }
{ "action": "reject", "jobId": "job_123456", "interruptId": "int_789", "reason": "위험한 명령어 차단" }

// 4. 핑
{ "action": "ping" }
```

#### Server $\rightarrow$ Client
```json
// 실시간 생각 스트림
{ "event": "job:thought", "jobId": "job_123456", "data": { "thought": "AST를 분석 중입니다..." }, "timestamp": "..." }

// 도구 호출 알림
{ "event": "job:tool_call", "jobId": "job_123456", "data": { "tool": "editor.replaceInFileAsync", "args": { ... } }, "timestamp": "..." }

// HITL 승인 요청 (동결됨)
{ "event": "job:approval_required", "jobId": "job_123456", "data": { "interrupt": { "interruptId": "int_789", ... } }, "timestamp": "..." }

// 완료 결과
{ "event": "job:completed", "jobId": "job_123456", "data": { "result": { "output": "작업이 완료되었습니다.", "stats": { ... } } }, "timestamp": "..." }
```

---

## 7. 클라우드 샌드박스 격리 드라이버 (`src/core/sandbox/drivers/cloud-driver.ts`)

멀티테넌트 환경에서 개별 사용자의 도구 실행을 호스트 머신에서 완전히 격리하기 위한 드라이버입니다:
- **`CloudSandboxDriver`**: E2B, Modal, Firecracker MicroVM 또는 사내 격리 컨테이너 REST 엔드포인트를 호출.
- **환경 변수 구성**:
  - `BRAIN_CLOUD_SANDBOX_URL`: 원격 샌드박스 실행기 URL (예: `https://sandbox.internal.corp/exec`)
  - `BRAIN_CLOUD_SANDBOX_KEY`: 원격 샌드박스 인증 토큰
- 미설정 시 자동으로 안전한 로컬 `HostJailDriver`로 폴백됩니다.

---

## 8. REST API 레퍼런스 (API Reference)

### 8.1 에이전트 작업 관리

#### `POST /v1/agent/jobs` (비동기 작업 생성)
- **요청 본문**:
  ```json
  {
    "prompt": "src/core/engine.ts 파일의 복잡도를 낮추도록 리팩토링해줘",
    "sessionId": "sess_custom_id", // 선택 (미지정 시 자동 생성)
    "profileId": "developer",       // 선택 (기본: "developer")
    "metadata": { "userId": "usr_99" }
  }
  ```
- **응답 (HTTP 202 Accepted)**:
  ```json
  {
    "success": true,
    "jobId": "job_a1b2c3d4e5f67890",
    "status": "queued",
    "eventStreamUrl": "/v1/agent/jobs/job_a1b2c3d4e5f67890/events",
    "job": { ... }
  }
  ```

#### `GET /v1/agent/jobs/:id/events` (실시간 SSE 스트림)
- 클라이언트는 브라우저 `EventSource` 또는 HTTP 스트리밍 클라이언트로 실시간 이벤트를 수신합니다.
- 초기 스냅샷(`snapshot`), 생각(`job:thought`), 도구 호출(`job:tool_call`), 결과(`job:tool_result`), 최종 완료(`done`)가 실시간 전송되며 작업 종료 시 스트림이 자동 종료됩니다.

#### `POST /v1/agent/jobs/:id/approve` (HITL 승인)
- **요청 본문**: `{ "interruptId": "interrupt_123" }`
- **응답 (HTTP 200)**: `{ "success": true, "message": "Action approved. Job resumed." }`

---

## 9. 클라이언트 통합 예제 (Client Integration Guide)

### 9.1 cURL을 통한 비동기 제출 및 SSE 스트리밍 구독
```bash
# 1. 비동기 작업 제출
JOB_ID=$(curl -s -X POST http://localhost:3199/v1/agent/jobs \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer bk_live_your_token_here" \
  -d '{"prompt": "프로젝트 구조 분석해줘"}' | jq -r '.jobId')

echo "Enqueued Job: $JOB_ID"

# 2. 실시간 이벤트 스트림 구독 (SSE)
curl -N http://localhost:3199/v1/agent/jobs/$JOB_ID/events \
  -H "Authorization: Bearer bk_live_your_token_here"
```

### 9.2 TypeScript / JavaScript SDK 통합
```typescript
import { EventSource } from 'eventsource';

async function runAgent(prompt: string, apiKey: string) {
  // 1. 작업 등록
  const res = await fetch('http://localhost:3199/v1/agent/jobs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ prompt, profileId: 'developer' }),
  });
  const { jobId, eventStreamUrl } = await res.json();

  // 2. 실시간 SSE 스트림 구독
  const sse = new EventSource(`http://localhost:3199${eventStreamUrl}`, {
    headers: { 'Authorization': `Bearer ${apiKey}` },
  });

  sse.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.type === 'job:thought') {
      console.log('🤖 [Thinking]:', data.payload.thought);
    } else if (data.type === 'job:tool_call') {
      console.log('🛠️ [Tool]:', data.payload.tool);
    } else if (data.type === 'job:completed') {
      console.log('🎉 [Result]:', data.payload.result.output);
      sse.close();
    }
  };
}
```

### 9.3 Python 클라이언트 예제
```python
import requests
import json
import sseclient

BASE_URL = "http://localhost:3199"
HEADERS = {"Authorization": "Bearer bk_live_your_token_here"}

# 1. 비동기 작업 제출
resp = requests.post(
    f"{BASE_URL}/v1/agent/jobs",
    headers=HEADERS,
    json={"prompt": "코드 보안 검토 진행해줘", "profileId": "reviewer"},
)
job_info = resp.json()
job_id = job_info["jobId"]
print(f"Job Enqueued: {job_id}")

# 2. SSE 스트림 수신
stream_resp = requests.get(
    f"{BASE_URL}/v1/agent/jobs/{job_id}/events",
    headers=HEADERS,
    stream=True,
)
client = sseclient.SSEClient(stream_resp)
for event in client.events():
    data = json.loads(event.data)
    if data.get("type") == "job:thought":
        print(f"Thinking: {data['payload']['thought']}")
    elif data.get("type") == "done":
        print("Completed!")
        break
```


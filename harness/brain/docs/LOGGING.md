# Brain Logging & Observability Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Enterprise Observability & Audit Architecture)
- **대상 레이어**: `src/infra/log/` (Structured Logger & Telemetry)
- **상위 연계**: [`docs/HARNESS.md`](./HARNESS.md) & [`docs/APP.md`](./APP.md)
- **핵심 목표**: 분산 추적(Distributed Tracing), 정형 NDJSON 로깅, 보안 감사 추적(Audit Trail), 실시간 메트릭 및 결정론적 리플레이 연동
---

## 1. 개요 및 설계 철학 (Overview & Foundational Paradigm)

Brain Observability Subsystem은 단순한 디버깅 콘솔 출력을 넘어, 비결정적 에이전트의 모든 행동(사고, 판단, 도구 호출, 보안 차단, 모델 지연시간)을 **완전하게 추적하고(Traceable), 측정하며(Measurable), 감사할 수 있는(Auditable)** 엔터프라이즈 관측성 플랫폼입니다.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Brain Application Engine                        │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Event / Log Emission
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        Observability Pipeline                          │
│ ────────────────────────────────────────────────────────────────────── │
│  • Distributed Context Binding (TraceId, SpanId, TurnId, SessionId)    │
│  • Secret Redaction Filter (API Key, 토큰, 비밀번호 자동 마스킹)        │
│  • Log Level & Destination Router                                      │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ formatted stream
        ┌───────────────────────────┼───────────────────────────┐
        ▼                           ▼                           ▼
┌──────────────┐            ┌──────────────┐            ┌──────────────┐
│ app.ndjson   │            │ audit.ndjson │            │ metrics      │
│ (전체 정형)  │            │ (보안 감사)  │            │ (Prometheus) │
└──────────────┘            └──────────────┘            └──────────────┘
```

---

## 2. 분산 추적 및 정형 로그 스키마 (Telemetry Schema)

모든 로그 엔트리는 단일 텍스트 문자열이 아닌, 검색 및 집계가 가능한 **정규화된 NDJSON(JSON Lines)** 포맷으로 기록됩니다.

### 2.1 로그 공통 필드 명세
```typescript
export interface LogEntry {
  timestamp: string;          // ISO-8601 UTC
  level: 'debug' | 'info' | 'warn' | 'error' | 'audit';
  traceId: string;            // 사용자 요청 전체 라이프사이클 ID
  spanId: string;             // 개별 단계 (ModelCall, ToolExecution 등) 고유 ID
  sessionId: string;          // 세션 ID
  turnIndex: number;          // 대화 턴 번호
  iteration: number;          // ReAct 루프 스텝 번호
  roleId: string;             // 현재 실행 중인 에이전트 역할
  category: 'HARNESS' | 'TOOL' | 'MODEL' | 'GUARDRAIL' | 'ENGINE' | 'GATEWAY';
  message: string;            // 사람이 읽을 수 있는 요약 메시지
  metadata?: Record<string, any>; // 세부 구조화 데이터
  error?: {
    name: string;
    message: string;
    stack?: string;
  };
}
```

### 2.2 실제 로그 출력 예시 (Tool Call Execution)
```json
{
  "timestamp": "2026-10-16T05:20:00.123Z",
  "level": "info",
  "traceId": "tr-abc9876",
  "spanId": "sp-tool-01",
  "sessionId": "sess-user-42",
  "turnIndex": 2,
  "iteration": 1,
  "roleId": "coder",
  "category": "TOOL",
  "message": "Tool executed: file.readFileAsync",
  "metadata": {
    "skill": "file",
    "skillName": "readFileAsync",
    "args": { "filePath": "src/auth.ts" },
    "durationMs": 4.2,
    "success": true,
    "outputBytes": 1240
  }
}
```

---

## 3. 보안 감사 추적 분리 (Security Audit Trail)

보안 가드레일 위반, 쉘 명령어 실행, 파일 삭제, 권한 승인/거절 내역은 일반 개발용 로그와 분리되어 **독립된 감사 로그(`logs/audit.ndjson`)**에 영구 보존됩니다.

### 3.1 감사 기록 대상 이벤트
1. **인바운드/아웃바운드 가드레일 차단**: 탈옥 키워드 검출, 금지 커맨드(`rm -rf`, `chmod 777` 등) 차단 내역.
2. **Tier 4 고위험 도구 호출**: 실제 실행된 위험 파라미터.
3. **HITL 사용자 결정**: 승인자 정보, 승인/거절 시각, 전달된 사유.
4. **접근 권한 위반**: 프로젝트 루트 외부 디렉토리 접근 시도(`assertSafePath` 예외).

---

## 4. 민감정보 자동 마스킹 (Secret Redaction Filter)

로그 파이프라인은 디스크에 기록되거나 콘솔에 출력되기 전, 정규표현식 기반의 **시크릿 마스킹 필터**를 거칩니다:
- `AIza[0-9A-Za-z-_]{35}` (Google API Keys) $\rightarrow$ `AIza***`
- `sk-[a-zA-Z0-9]{32,}` (OpenAI Keys) $\rightarrow$ `sk-***`
- `ANTHROPIC_API_KEY`, `DATABASE_URL` 및 패스워드 패턴 자동 마스킹.

---

## 5. 실시간 메트릭 (Real-time Metrics)

모니터링 및 성능 최적화를 위해 다음 핵심 지표를 메모리 내 집계기(Metrics Collector)에 유지합니다:

| 메트릭 키 | 타입 | 설명 |
| :--- | :---: | :--- |
| `harness_turn_duration_ms` | Histogram | 단일 턴 실행 총 소요 시간 (p50, p95, p99) |
| `harness_time_to_first_token_ms` | Histogram | 모델 스트리밍 첫 청크 도달 시간 (TTFT) |
| `harness_tokens_total` | Counter | 입출력 및 캐시 히트 누적 토큰 수 |
| `harness_guardrail_breaches_total` | Counter | 가드레일 위반 발생 횟수 (사유별 라벨링) |
| `harness_model_fallback_total` | Counter | 1차 모델 장애로 보조 모델 전환된 횟수 |
| `harness_circuit_breaker_state` | Gauge | 서킷 브레이커 상태 (0: Closed, 1: Open) |
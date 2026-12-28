# Brain Harness Core Specification (Production Major Version)

---
- **문서 버전**: 2.0.0-PROD (Enterprise Harness Specification)
- **대상 계층**: `src/harness/` (Core Execution Harness Engine)
- **핵심 목표**: 비결정적 LLM의 결정론적 통제, 제로 트러스트 보안, 컨텍스트 윈도우 보존, 인간 개입(HITL), 무중단 회복력
---

## 1. 개요 및 설계 철학 (Philosophy & Foundational Paradigm)

### 1.1 하네스의 본질적 정의
**Brain Harness**는 단순한 LLM API 래퍼나 프롬프트 조합기가 아닙니다.  
비결정적(Non-deterministic)이고 본질적으로 탈옥/오류 가능성을 내포한 대형 언어 모델(LLM)을 **결정론적(Deterministic), 감사 가능(Auditable), 상태 보존적(State-resilient)**인 엔터프라이즈 에이전트로 격리·구동하는 **단일 진입 실행 통제 게이트웨이(Execution Governance Gateway)**입니다.

### 1.2 핵심 설계 원칙 (Core Axioms)
1. **Zero-Trust Input/Output Isolation**: 사용자의 입력(`userInput`)뿐 아니라 모델의 출력(`rawOutput`)도 신뢰할 수 없는 데이터로 취급하며, 통제되지 않은 I/O는 운영체제나 사용자에게 직접 도달할 수 없습니다.
2. **Deterministic Turn Lifecycle**: 모든 실행은 명확한 10단계 상태 머신(Finite State Machine)을 통과하며, 어떤 단계에서도 임의의 부수 효과(Side-effect) 없이 안전하게 일시 중지(Freeze), 검증(Verify), 재개(Resume)될 수 있어야 합니다.
3. **Provider-Agnostic Prompt Caching Alignment**: Anthropic Prompt Caching 및 OpenAI Prefix Caching 메커니즘을 100% 활용할 수 있도록 고정 불변 바이트 블록과 가변 블록을 물리적으로 격리합니다.
4. **Context Preservation over Compaction Loss**: 토큰 한계 초과 시 무차별 삭제를 금지하며, 의미론적 앵커(Semantic Anchor)를 보존하는 다계층 컴팩션 알고리즘을 강제합니다.
5. **Human-In-The-Loop (HITL) by Default on Critical Actions**: 고위험 작업(파일 삭제, 위험 커맨드, 시스템 변경) 시 하네스가 스스로 세션을 동결하고 외부 승인을 요구하는 인터럽트 규약을 내장합니다.
6. **Internal Typed Objects / Wire-Boundary XML Separation**: 하네스·엔진·히스토리·컴팩터·서브모듈 내부에서는 타입이 보장된 순수 객체/JSON(`TurnInput`/`TurnFeedbackPayload`, `toolMeta`/`summaryMeta`, `ChronicleSnapshot`)만 유통하며, XML 직렬화는 오직 LLM 송신 경계(`PromptBook.compose()` + `protocol/builder.ts`)에서, 역직렬화는 LLM 수신 경계(`protocol/parser.ts`)에서만 수행합니다.

---

## 2. 하네스 내부 10단계 상태 머신 (10-Stage State Machine)

단일 턴의 실행은 모놀리식 흐름이 아닌, 엄격한 상태 전이(State Transition) 규약을 따릅니다.

```
 [S0: IDLE]
     │ execute(request)
     ▼
 [S1: INSPECT_INPUT] ──(Breach)──► [E1: REJECT_INPUT]
     │ Pass
     ▼
 [S2: RESOLVE_CACHE & PREFIX]
     │ Prefix Aligned
     ▼
 [S3: BUDGET_CONTEXT] ──(Overflow)──► [S3.1: COMPACT_CONTEXT] ──► (Re-check)
     │ Under Budget
     ▼
 [S4: SYNTHESIZE_PROMPT]
     │ XML Validated
     ▼
 [S5: DISPATCH_MODEL] ──(API Fail/429)──► [S5.1: RETRY_OR_FALLBACK]
     │ Connected
     ▼
 [S6: STREAM_INTERCEPT] ──(Jailbreak/Abort)──► [E2: STREAM_ABORTED]
     │ Token Stream Complete
     ▼
 [S7: VALIDATE_PROTOCOL] ──(Schema Error)──► [E3: EMIT_CORRECTION_FEEDBACK]
     │ Protocol Compliant
     ▼
 [S8: AUTHORIZE_TOOL] ──(Tier 4 Critical)──► [S8.1: AWAITING_APPROVAL (HITL)]
     │ Authorized                                  │ (User Approved)
     │◄────────────────────────────────────────────┘
     ▼
 [S9: COMMIT_AND_TELEMETRY]
     │ Cache Synchronized & Metrics Recorded
     ▼
 [S10: COMPLETED]
```

### 2.1 상태별 전이 및 가드 조건 명세

| 상태 코드 | 상태명 | 진입 조건 (Entry Guard) | 주요 수행 작업 | 예외 및 전이 분기 |
| :--- | :--- | :--- | :--- | :--- |
| **S0** | `IDLE` | 세션 준비 완료 | 호출 요청 대기 및 턴 파라미터 유효성 검증 | 잘못된 세션 구조 시 즉시 반환 |
| **S1** | `INSPECT_INPUT` | `execute()` 진입 | 1차 인바운드 보안 검사 (입력 길이, 인젝션 키워드, 악성 페이로드) | 위반 시 즉시 `HarnessSecurityError` (LLM 미호출) |
| **S2** | `RESOLVE_CACHE` | S1 통과 | L1/L2 프롬프트 캐시 프리픽스 확인, 도구 결과 멱등 캐시 매핑 | 캐시 히트 시 모델 호출 스킵 지원 |
| **S3** | `BUDGET_CONTEXT` | S2 완료 | 총 토큰 버짓 산정, 히스토리 및 컨텍스트 슬롯별 용량 계산 | 초과 시 `S3.1: COMPACT_CONTEXT`로 전이 |
| **S4** | `SYNTHESIZE_PROMPT` | 버짓 한도 충족 | XML Protocol v2.0 규격 프롬프트 문서 바이트 조합 | 조합 오류 시 `HarnessInternalError` |
| **S5** | `DISPATCH_MODEL` | 프롬프트 조립 완료 | 모델 라우팅, 서킷 브레이커 상태 확인 후 API 호출 | 일시 장애 시 `S5.1` 지수 백오프/폴백 전환 |
| **S6** | `STREAM_INTERCEPT` | 토큰 스트림 시작 | 실시간 토큰 디코딩, 인라인 탈옥/위험 태그 조기 감지 | 위험 감지 시 HTTP 연결 즉시 Abort |
| **S7** | `VALIDATE_PROTOCOL` | 스트림 수신 완료 | Zod 스키마 검증, 단방향 불변식(모델이 tool_result 발신 금지 등) 체크 | 불일치 시 `E3` 교정용 XML 반환 |
| **S8** | `AUTHORIZE_TOOL` | `tool_call` 검출 | 도구 권한 매트릭스(RBAC), 파라미터 Path Traversal 검증 | 고위험 시 `S8.1`로 세션 일시 동결 (HITL) |
| **S9** | `COMMIT_AND_TELEMETRY` | 액션 처리 완료 | 세션 캐시 동기화, 감사 로그 및 토큰/비용 메트릭 기록 | 영속화 완료 |
| **S10** | `COMPLETED` | 모든 파이프라인 통과 | 엔진으로 최종 정제 객체(`HarnessExecuteResult`) 반환 | 루프 제어권 엔진 이관 |

---

## 3. 컨텍스트 엔지니어링 & 다계층 컴팩션 알고리즘 (Context Compaction Engine)

대화 세션이 장기화되거나 파일 내용 조작으로 토큰이 폭발할 때, 하네스는 단순 삭제가 아닌 **손실 최소화 계층 압축(Tiered Compaction)**을 수행합니다.

### 3.1 토큰 슬롯 할당 아키텍처

```
Max Context Window: 100% (예: Claude 200K, Gemini 1M, Local 32K)
┌────────────────────────────────────────────────────────────────────────┐
│ [Slot A] Static Provider Cache Prefix (불변 - 25%)                     │
│ ├── <protocol version="2.0.0">...</protocol>                           │
│ ├── <guardrails> (safety.md, coding.md)                                │
│ ├── <role> (Role persona, constraints)                                 │
│ └── <skill_library> (Full tool manifest)                               │
├────────────────────────────────────────────────────────────────────────┤
│ [Slot B] Semantic Anchor (영구 고정 - 10%)                             │
│ ├── <task_goal> (사용자의 근본 목표 및 절대 변하면 안 되는 제약조건) │
│ └── <user_answer> (현재 턴의 최신 사용자 입력 원문)                   │
├────────────────────────────────────────────────────────────────────────┤
│ [Slot C] Persistent Working Memory & Plan (핵심 상태 - 15%)            │
│ ├── <chat_summary> (대화 누적 마이크로 요약)                           │
│ ├── <working_memory> (핵심 결정사항 및 블로커 목록)                   │
│ └── <active_plan> (남은 단계 및 완료 여부)                             │
├────────────────────────────────────────────────────────────────────────┤
│ [Slot D] Dynamic Knowledge Cache (20%)                                 │
│ └── <knowledge_cache> (발견된 파일 자산 및 중간 분석 결과)            │
├────────────────────────────────────────────────────────────────────────┤
│ [Slot E] Elastic History & Observation Window (가변 - 30%)             │
│ ├── <conversation_history> (직전 N개 턴의 슬라이딩 윈도우)             │
│ └── <tool_result> (현재 스텝의 도구 관찰값)                            │
└────────────────────────────────────────────────────────────────────────┘
```

### 3.2 단계별 컴팩션(압축) 알고리즘 트리거 규칙

버짓 초과율에 따라 4단계로 점진적 압축을 가동합니다:

```
[초과율: 101% ~ 115%] ──► Level 1: Tool Result Delta Offloading
  - tool_result의 대용량 본문(raw output)을 디스크 아티팩트로 오프로드
  - 프롬프트에는 <tool_observation> 내의 summary 및 artifact_ref 해시만 보존

[초과율: 116% ~ 130%] ──► Level 2: Sliding Window Micro-Summarization
  - 직전 3개 턴을 제외한 이전 대화 턴들을 1-2문장의 <turn_summary>로 재귀 압축
  - 세부 툴 호출/관찰값은 삭제하고 도출된 결론만 유지

[초과율: 131% ~ 150%] ──► Level 3: Dynamic Knowledge Cache Eviction
  - <knowledge_cache> 내의 오래된 미참조 findings 항목을 LRU(Least Recently Used) 방식으로 제거
  - processed_assets 목록은 유지하되 세부 본문 폐기

[초과율: > 150%]       ──► Level 4: Emergency Semantic Compaction
  - Slot E 전체를 초기화하고, Slot C(Working Memory + Active Plan)와 Slot B만 남겨 새 턴 시작
  - 모델에게 컨텍스트 리셋 알림 피드백 주입
```

---

## 4. 도구 실행 거버넌스 및 Human-In-The-Loop (HITL) 프로토콜

하네스는 모델이 요청한 `<tool_call>`을 맹목적으로 실행하지 않으며, 작업 위험도에 따라 다단계 인가를 수행합니다.

### 4.1 작업 위험도 분류 매트릭스 (Risk Tier Matrix)

| Risk Tier | 구분 | 대상 도구 예시 | 하네스 통제 정책 |
| :---: | :--- | :--- | :--- |
| **Tier 1** | **Read-Only** | `readFileAsync`, `readDirAsync`, `statAsync`, `getCwdAsync` | 자동 인가 (프로젝트 루트 경로 격리만 확인) |
| **Tier 2** | **Idempotent Write** | `writeFileAsync` (임시 디렉토리), `appendFileAsync` (로그), 빌드/테스트 | 자동 인가 (경로 및 덮어쓰기 여부 사전 기록) |
| **Tier 3** | **State Mutation** | 기존 소스 코드 수정, 설정 파일 덮어쓰기, 패키지 설치(`npm install`) | 자동 인가하되 롤백용 백업 스냅샷 자동 생성 |
| **Tier 4** | **Critical Action** | `deleteFileAsync`, `deleteDirAsync`, `executeCommandAsync`, 외부 네트워크 | **자동 실행 금지** $\rightarrow$ **HITL 승인 대기 인터럽트** |

### 4.2 HITL 인터럽트 & 세션 동결/재개 규약

Tier 4 작업이 감지되면 하네스는 프로세스를 크래시시키지 않고 세션을 `FROZEN_AWAITING_APPROVAL` 상태로 전환합니다.

```
       [LLM Response with Tier 4 Tool Call]
                         │
                         ▼
           [Harness Risk Analyzer: Tier 4]
                         │
        ┌────────────────┴────────────────┐
        ▼                                 ▼
 [Freeze Session State]         [Emit Interrupt Event]
 (Persist context to disk)      (Payload: tool, args, reason)
        │                                 │
        └────────────────┬────────────────┘
                         ▼
        [Wait for External Human Response]
                         │
        ┌────────────────┴────────────────┐
        ▼                                 ▼
   [APPROVED]                         [REJECTED]
        │                                 │
        ▼                                 ▼
 [Resume Execution:            [Inject System Feedback:
  Execute tool & collect obs]   "User denied tool execution: reason"]
        │                                 │
        └────────────────┬────────────────┘
                         ▼
            [Continue ReAct Loop to LLM]
```

#### HITL 인터럽트 DTO 규격
```typescript
interface HarnessInterruptPayload {
  interruptId: string;
  sessionId: string;
  riskTier: 4;
  toolCall: {
    skill: string;
    skillName: string;
    args: Record<string, any>;
  };
  securityAssessment: {
    targetPath?: string;
    command?: string;
    potentialRisk: string;
  };
  resumeCallbackToken: string;
}
```

---

## 5. 실시간 스트리밍 & Progressive XML 인터셉션 (Streaming Interception)

실제 프로덕션 환경에서는 수백~수천 토큰의 생성이 완료될 때까지 대기하지 않고, 스트리밍 청크(Chunk) 단계에서 실시간 검증을 수행합니다.

### 5.1 청크 파이프라인 (Chunk-level Inspection Pipeline)
1. **Zero-Latency In-Flight Matching**:
   - 수신되는 각 SSE 텍스트 청크를 롤링 버퍼(Rolling Buffer, 128자)에 적재.
   - `forbidden_commands`(`rm -rf`, `mkfs` 등) 또는 탈옥 트리거가 감지되는 즉시 **HTTP 스트림을 강제 Abort**하여 모델 요금 발생 및 위험 확산을 0초에 차단.
2. **Progressive XML Tag Detection**:
   - 경량 SAX 상태 머신을 통해 `<thinking>`, `<tool_call>`, `<final_response>`의 여는 태그를 감지.
   - `<thinking>` 태그 수신 중에는 사용자 UI로 스트리밍하지 않고 백그라운드 로깅 버퍼로만 라우팅.
   - `<final_response>` 태그 진입 시 사용자 UI로 스트리밍 파이프라인 개방.

---

## 6. 프로바이더 프롬프트 캐싱 최적화 (Prompt Caching Alignment)

Anthropic Prompt Caching 및 Google Gemini / OpenAI Prefix Caching의 혜택(비용 절감, TTFT 단축)을 온전히 누리기 위해 프롬프트의 **바이트 레벨 불변성**과 **정적→가변 배치 순서**를 유지합니다.

```
[캐시 히트 구역 1: 불변 <system> 프리픽스 (100% Static Block)]
  <system>
    <protocol schema="...">...</protocol>
    <guardrails>
      <!-- safety.md + coding.md (런타임 가변 텍스트 금지) -->
    </guardrails>
    <role>
      <!-- role.config 고정 지침 -->
    </role>
  </system>
  ─── [Anthropic cache_control: { type: 'ephemeral' } (system >= 1024 chars)] ───

[캐시 히트 구역 2: <user_request> 정적→준정적 프리픽스 (의미 그룹화)]
  <user_request>
    <skill_library>...</skill_library>            <!-- 알파벳 순 정렬 -->
    <active_skill>...</active_skill>              <!-- Pull-First 로드 및 레거시 template 흡수 -->
    <pull_catalog>                                <!-- 통합 Pull-First 카탈로그 (tools 알파벳 순 정렬, chronicle 흡수) -->
      <tools via="skill.hydrateToolsAsync(names)">...</tools>
      <skills via="skill.getSkillAsync(name)">...</skills>
      <memory via="memory.recallAsync(query, scope), ..." domains="..." chronicle="N" />
    </pull_catalog>
    <directives>                                  <!-- 이번 턴 동적 지시 (있을 때만) -->
      <response_language>...</response_language>
      <execution_policy>...</execution_policy>
      <domain_lessons>...</domain_lessons>
    </directives>
    <doll_identity>...</doll_identity>
    <memory_context>                              <!-- 기억 & 동적 장면 (있을 때만) -->
      <long_term_memory>...</long_term_memory>
      <current_scene>...</current_scene>
      <profile_context>...</profile_context>
    </memory_context>
    <session_state>                               <!-- 현재 세션 작업 상태 (있을 때만) -->
      <verified_state>...</verified_state>
      <context_layer>...</context_layer>
      <knowledge_cache>...</knowledge_cache>
    </session_state>
    <conversation_history>...</conversation_history>

[가변 구역 (Dynamic Tail - 매 턴/매 분 갱신)]
    <runtime_environment now="..." tz="..." ... /> <!-- user_input 직전에 배치 -->
    <user_input>...</user_input>
  </user_request>
```

- **규칙 1**: `<system>` 정적 블록 내부에는 타임스탬프, 랜덤 ID, 동적 장면(`dynamicScene`), 런타임 카운터 등을 일체 삽입하지 않습니다.
- **규칙 2**: `<skill_library>` 및 `<pull_catalog><tools>`는 이름 알파벳 순으로 정렬하여 키워드 점수 변동과 무관하게 바이트 순서를 고정합니다.
- **규칙 3**: 분 단위 `now="..."`를 포함한 `<runtime_environment>`는 `<user_input>` 직전에 배치해 앞선 도구 스키마·스킬·메모리·이력의 프리픽스 캐시를 깨뜨리지 않습니다.
- **규칙 4 (캐시 토큰 계측)**: 모든 주요 프로바이더의 캐시 적중 토큰을 `ProviderTokens.cached` / `cost-ledger.ts`(`cached_tokens`)로 통합 수집합니다.
  - Anthropic: `usage.cache_read_input_tokens`
  - Google Gemini: `usageMetadata.cachedContentTokenCount` (generate / generateStream)
  - OpenAI 호환: `usage.prompt_tokens_details.cached_tokens` (`usage.cached_tokens` 폴백 포함)
- **규칙 5 (스킬 로더 캐시)**: `skillLoader.ensureFresh()`는 디렉터리·`SKILL.md`·`scripts/`·`references/`의 `mtimeMs` 지문을 비교하며, 일반 런타임에서는 기본 `1.5s` 스로틀로 한 턴 내 반복 동기 `statSync`를 방지합니다(`{ force: true }`로 즉시 우회 가능, 테스트 환경 기본값 `0ms`).

---

## 7. 탄력적 장애 복구 & 서킷 브레이커 (Resilience & Fallback Mesh)

네트워크 불안정, API 속도 제한(429), 컨텍스트 초과, 모델 환각에 대응하는 표준화된 폴백 매트릭스를 정의합니다.

### 7.1 에러 대응 매트릭스 (Error Resolution Matrix)

| 발생 오류 | 분류 | 1차 조치 | 2차 조치 (한계 초과 시) |
| :--- | :--- | :--- | :--- |
| **HTTP 429 (Rate Limit)** | 일시적 | Jittered Exponential Backoff (기본 3회, 최대 10초 대기) | Secondary 예비 모델(예: Flash $\rightarrow$ Pro)로 핫스왑 |
| **HTTP 500/503 (Server Error)** | 인프라 | 1초 후 1회 재시도 | 대체 Provider(Gemini $\rightarrow$ Claude 등)로 크로스 폴백 |
| **Context Length Exceeded** | 용량 초과 | Level 3 컴팩션(Cache Eviction + Tool Truncation) 후 재호출 | Level 4 Emergency Compaction 적용 |
| **Zod XML Schema Mismatch** | 프로토콜 | 위반 필드 정보를 담은 `<system_feedback>` 교정 프롬프트 생성 | `harness.maxXmlRetries`에 도달하면 현재 턴 중단 (기본 5회) |
| **Tool Execution Error** | 도구 실패 | 에러 스택을 `<tool_observation status="error">`로 래핑하여 모델 전달 | 모델이 다른 대안 도구를 찾도록 피드백 |

### 7.2 실행 루프 중단과 사용량 집계

`/plan`에서는 작업 단계가 오류, 반복 한도 도달, 중단 또는 안전 거절로 끝나면 해당 단계를 완료로 표시하지 않습니다. 후속 단계와 검증을 건너뛰고 작업 결과를 그대로 반환합니다. 승인 대기 후 재개한 작업에도 같은 기준을 적용합니다.

검증 호출이 실패하면 작업 결과에 `UNVERIFIED`를 표시합니다. 검증 모델이 요청한 재작업에서 발생한 오류는 작업 실패로 전달합니다. 계획 생성, 단계 실행, 검증, 재작업의 응답 사용량은 하나의 턴에 누적됩니다. 승인 대기 후 재개하거나 재귀 하네스에서 실행하다 연결이 끊겨도 이미 집계한 사용량(`partialStats`)을 결과와 세션 통계에 반영합니다.

- `AgentLoop`는 한 턴에서 XML 형식 오류와 보안 위반을 따로 집계합니다. 기본 중단 기준은 XML 오류 5회(`harness.maxXmlRetries`), 보안 위반 2회(`harness.maxGuardrailBreaches`)입니다. 첫 실패도 횟수에 포함됩니다.
- 한도에 도달하면 `isLoopBreaker: true`와 중단 사유, 누적 통계를 반환합니다. `Runner`는 이 통계를 세션에 반영합니다.
- 출력 검증에서 거부된 모델 응답도 호출 1회로 집계합니다. 해당 응답의 `_callMeta.usage`가 있을 때만 입력·출력·총 토큰을 더합니다. 예를 들어 XML 오류 후 다음 응답이 성공하면 두 응답의 사용량이 모두 기록됩니다. 응답과 사용량 없이 발생한 연결 오류는 호출 수에 포함하지 않습니다.

---

## 8. 관측 가능성(Observability) 및 리플레이 감사 엔진 (Deterministic Replay)

### 8.1 분산 추적 태깅 (Telemetry Taxonomy)
모든 하네스 실행 호출에는 다음 메타데이터가 강제 바인딩되어 정형 로그(JSON)로 저장됩니다:
- `trace_id`: 전체 사용자 요청 단위 고유 ID
- `turn_id`: 대화 턴 인덱스
- `iteration_id`: ReAct 내부 스텝 인덱스
- `model_id`: 실제 호출된 모델 식별자 (라우팅 및 폴백 추적)
- `prompt_tokens`, `completion_tokens`, `cached_tokens`
- `latency_ms`: 전체 소요 시간 및 TTFT(Time to First Token)
- `guardrail_status`: `PASSED | INTERCEPTED | BYPASSED`

### 8.2 결정론적 리플레이(Replay) 스냅샷 규격
버그 분석 및 보안 감사를 위해, 하네스는 실패하거나 의심스러운 턴의 환경을 100% 동일하게 로컬에서 재현할 수 있는 **스냅샷 파일(`*.replay.json`)** 저장을 지원합니다.

```json
{
  "version": "2.0.0",
  "snapshot_id": "rep-20261016-01a",
  "timestamp": "2026-10-16T05:10:00Z",
  "session_state": {
    "role": "coder",
    "context_layer": { ... },
    "taskContext": { ... }
  },
  "inbound": {
    "raw_input": "...",
    "history": [ ... ]
  },
  "synthesized_prompt": {
    "system": "<system>...</system>",
    "user": "<user_request>...</user_request>"
  },
  "model_response": {
    "raw_output": "...",
    "status": "GUARDRAIL_BREACHED",
    "breach_reason": "Security Violation: ..."
  }
}
```

---

## 9. 메이저 버전 TypeScript 인터페이스 명세

```typescript
export interface HarnessExecuteOptions {
  history?: ConversationTurn[];
  contextLayer?: ContextLayer;
  cacheXml?: string;
  timeoutMs?: number;
  modelOverride?: string;
  skipInputInspection?: boolean;
  onChunk?: (chunk: string) => void;
}

export interface HarnessMetrics {
  durationMs: number;
  timeToFirstTokenMs?: number;
  tokens: {
    prompt: number;
    completion: number;
    cached: number;
    total: number;
  };
  modelUsed: string;
  cacheHit: boolean;
  guardrailEvaluated: boolean;
}

export interface HarnessExecuteResult {
  rawOutput: string;
  parsed: AgentResponse;
  actionType: 'tool_call' | 'final_response' | 'partial_response' | 'error_response';
  metrics: HarnessMetrics;
  interrupted?: {
    isInterrupted: boolean;
    reason: string;
    payload?: HarnessInterruptPayload;
  };
}

export interface IHarnessCore {
  execute(
    roleId: string,
    templateId: string,
    userInput: string,
    options?: HarnessExecuteOptions
  ): Promise<HarnessExecuteResult>;
  
  resume(
    approvalToken: string,
    approved: boolean,
    feedback?: string
  ): Promise<HarnessExecuteResult>;
}
```

## 배치 실행 순서 및 HITL 실행 복구 경계 (v2.0.10)

독립적인 읽기 전용 도구는 기존 병렬 처리를 유지합니다. 쓰기 또는 효과 미확인 도구가 포함된 배치는 선언 순서대로 실행하여 이전 변경을 후속 읽기가 관측하지 못하는 경합을 방지합니다.

- 승인 대기 상태를 SQLite에 엄격하게 저장한 뒤 승인 요청을 노출합니다. 승인 시 `claimInterruptForExecution`이 즉시 트랜잭션으로 `executionPhase: executing`을 기록하고 도구를 실행합니다.
- 결과 기록 뒤 `clearInterruptIfCurrent`가 동일한 인터럽트 ID와 실행 단계를 확인하여 제거합니다. 오래된 승인/거절은 다른 실행 상태를 덮어쓰지 않습니다.
- 프로세스 장애 후 실행 결과를 확인할 수 없는 표식은 자동 재실행 및 새 실행을 차단합니다. 외부 상태를 확인한 뒤 `/reject`로 표식만 정리합니다. 모든 외부 서비스에 대해 exactly-once 실행을 보장하는 것은 아닙니다.

## 모듈러 세션 런타임 & 턴 파이프라인 (v2.0.10 리팩터링)

- **`TurnScope` (`src/core/session/turn-scope.ts`)**: `session.context._*`에 흩어져 있던 턴별 임시 상태(`abortSignal`, `visionImages`, `desktopActive`, `outboundAttachments`, `lastTurnFailed` 등)를 `WeakMap` 기반 타입 객체로 캡슐화합니다. HITL `interrupt`→`resume` 간 `desktopActive` Kill-Switch 상태를 손실 없이 보존합니다.
- **`SessionRuntime` (`src/core/session/session-runtime.ts`)**: 세션 단위 락, Abort 컨트롤러 훅, 히스토리/통계 회계를 전담합니다.
- **`TurnPipeline` (`src/core/engine/turn-pipeline.ts`)**: `TurnHook`(`beforeTurn`, `afterTurn`, `onError`)을 `order` 순으로 에러 격리 실행합니다.
- **`BrainRuntime` & `bootstrapBrainComposition()` (`src/composition/`)**: Layer-5 통합 계층에서 어댑터·프롬프트 기여자·`mcp-client`/`plugin-loader`/`desktop-driver` 종료 훅을 일괄 연결합니다.
- **아키텍처 피트니스 가드 (`tests/core/architecture-fitness.test.ts`)**: 역방향 계층 의존(`kernel/infra/guards/models/prompts = 0`), `globalThis[Symbol.for(...)] = 0`, 최대 SCC 크기(`<= 9`)를 자동 래칫 검증합니다.

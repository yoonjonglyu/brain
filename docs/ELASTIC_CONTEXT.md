# Elastic Context Engine & Local Model Optimization (v2.2.0)

This document specifies Brain Harness's **Elastic Context Engine** and **Context Governance Architecture**.

---

## 🎯 Motivation & Goals

Monolithic prompting approaches transmit 8,000~9,000 tokens of static specifications (entire guardrail mandates, full schema catalogues, long-term memories, and task templates) on every single turn regardless of query complexity.

This creates critical bottlenecks:
1. **Local Model (Ollama Gemma/Llama) Latency**: High TTFT (Time To First Token) and VRAM pressure.
2. **Cloud Free-Tier Quota Exhaustion**: Google AI Studio's Gemma 4 Free Tier limit (16,000 tokens/min) drains after 1~2 consecutive calls (`429 RESOURCE_EXHAUSTED`).
3. **Inference Server Transient Failures**: Massive tool outputs (e.g. hundreds of file lines) overload context buffers, causing `500 Internal error` or `503 UNAVAILABLE`.

The **Elastic Context Engine** solves this by dynamically adapting prompt structure, history depth, and tool spec density based on **query intent, execution iteration, and active profile**.

---

## 🏛️ 5 Core Pillars

```mermaid
flowchart TD
    UserQuery["사용자 입력 / 스텝 이벤트"] --> Router["src/core/context/context-router.ts<br/>(의도 & 티어 판별)"]
    
    Router -->|Tier 0: 일상 대화/단순 질문| Micro["Tier 0: Micro Context (~800 토큰)<br/>스킬 명세 생략, 최소 프로토콜만 주입"]
    Router -->|Tier 1: 파일/명령 단일 작업| Focused["Tier 1: Focused Context (~2,300 토큰)<br/>키워드 매칭된 핵심 스킬만 JIT 주입"]
    Router -->|Tier 2: 복합 플랜/리팩토링| Agentic["Tier 2: Agentic Context (~3,400 토큰)<br/>전체 스킬 + 플랜 + 장기 기억 주입"]

    Micro & Focused & Agentic --> Delta["스텝 델타 필터링<br/>(iteration > 0 시 LTM, Profile Micro-Header 및 정적 템플릿 생략)"]
    Delta --> AutoDecay["도구 결과 시간차 자동 감쇠 (Auto-Decay)<br/>(2턴 이상 지난 도구 출력 1줄 요약 치환)"]
    Delta --> ProfileHeader["프로필 에피소딕 마이크로 헤더 (Micro-Header Capping)<br/>(data/profiles/*.json 요약본을 ~100 토큰 엄격 상한 주입)"]
    ProfileHeader --> SemanticCap["도구 출력 시맨틱 캡 (Semantic Cap)<br/>(출력 최대 2,000자 상한 및 Head-Tail 보존)"]
    SemanticCap --> SoftBudget["Soft-Budget 거버넌스<br/>(로컬/Gemma 모델 3,500 토큰 상한 강제)"]
    SoftBudget --> LLM["LLM 인퍼런스 호출 (최적 속도 & 0 쿼터 초과)"]
```

### 1. Intent-Based 3-Tier Context Strategy
[`src/core/context/context-router.ts`](file:///e:/withc/Documents/coding/brain/src/core/context/context-router.ts) analyzes the query, turn count, and session context:

| Tier | Trigger Condition | Injected Components | History Turns | Token Size |
| :--- | :--- | :--- | :---: | :---: |
| **Tier 0 (Micro)** | Conversational greetings, help, casual/character chat | Minimal protocol + Profile core + Scenario/Examples (No LTM) | **8 turns (chat)** / 2 turns (base) | **~700 - 950** |
| **Tier 1 (Focused)** | Single file ops, terminal command, quick edit | Compact protocol + **Keyword-matched active skills** | 3 turns | **~2,300** |
| **Tier 2 (Agentic)** | Multi-step plan (`[plan]`), active tasks, complex refactor | Compact protocol + All skills + Active Plan + LTM + Cache | 5 turns | **~3,400** |

### 2. Dynamic Skill Routing & JIT Mounting
- Instead of serializing all tool specifications (`file`, `shell`, `editor`, `git`, `system`, `web`, `memory`) on every call, the router injects `<fn .../>` definitions only for skills matching user intent.
- Inactive skills are summarized in a one-line index (`<available_skill_index>`), allowing the model to mount them on demand without wasting token budget.
- The `memory` atomic tool provides on-demand recall (`recallAsync`), episode recording (`rememberAsync`), and context updates (`updateFocusAsync`, `updateRelationalAsync`) so the full memory database never clutters the initial prompt.

### 3. Iteration-Aware Delta Prompting & Profile Micro-Header
- **`iteration === 0` (Initial Request)**: Transmits full task instructions, query-relevant long-term memory (`longTermMemory.buildXmlContext(query)`), and profile episodic micro-header (`<profile_context>`).
  - **Micro-Header Capping**: Profile context (`data/profiles/{profileId}.json`) is capped strictly to ~100 tokens (max 300 characters) showing only active focus and top-3 recent episodes. Detailed memory retrieval is delegated to the on-demand `memory.recallAsync` tool.
- **`iteration > 0` (Subsequent Tool Execution Loop)**: Since the objective is already committed to `<context_layer>`, static templates, long-term memory, and profile micro-headers are omitted. The prompt focuses strictly on **current state + latest `<tool_result>`**, reducing token consumption by up to 40% per step.

### 4. Tool Observation Auto-Decay
- Implemented in [`src/core/context/budget.ts`](file:///e:/withc/Documents/coding/brain/src/core/context/budget.ts):
- Retains raw output only for the single most recent tool invocation. Observations older than 2 turns are automatically compressed into a single-line summary (`[Decayed Observation: ...]`).
- Prevents history runaway even during deep iterative file scans.

### 5. Semantic Output Cap
- Implemented in [`src/protocol/builder.ts`](file:///e:/withc/Documents/coding/brain/src/protocol/builder.ts):
- Caps tool results at 2,000 characters using head-and-tail preservation to ensure critical error messages and file summaries remain visible without blowing the token budget.

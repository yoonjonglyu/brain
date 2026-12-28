# Elastic Context Engine & Local Model Optimization (v2.0.10)

This document specifies Brain Harness's **Elastic Context Engine** and **Context Governance Architecture**.

For the proposed next policy and its calibration plan, see [Adaptive Context Policy and Monorepo Boundaries](ADAPTIVE_CONTEXT_POLICY.md). The proposal does not change current runtime behavior.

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

    Micro & Focused & Agentic --> Delta["스텝 델타 필터링<br/>(iteration > 0 시 LTM·정적 템플릿 생략, Profile/Domain 컨텍스트는 stateless 루프 유지)"]
    Delta --> AutoDecay["도구 결과 시간차 자동 감쇠 (Auto-Decay)<br/>(2턴 이상 지난 도구 출력 1줄 요약 치환)"]
    Delta --> ProfileHeader["프로필 에피소딕 마이크로 헤더 (Micro-Header Capping)<br/>(data/profiles/*.json 요약본을 ~100 토큰 엄격 상한 주입)"]
    ProfileHeader --> SemanticCap["도구 출력 시맨틱 캡 (Semantic Cap)<br/>(출력 최대 2,000자 상한 및 Head-Tail 보존)"]
    SemanticCap --> SoftBudget["모델 기반 유동 Soft-Budget 거버넌스<br/>(contextWindow / tpmLimit / capacityClass 비례 자동 산출)"]
    SoftBudget --> LLM["LLM 인퍼런스 호출 (최적 속도 & 0 쿼터 초과)"]
```

### 1. Intent-Based 3-Tier Context Strategy
[`src/core/context/context-router.ts`](../src/core/context/context-router.ts) analyzes the query, turn count, and session context:

| Tier | Trigger Condition | Injected Components | History Turns | Token Size |
| :--- | :--- | :--- | :---: | :---: |
| **Tier 0 (Micro)** | Conversational greetings, help, casual/character chat, zero-tool fallback | Minimal protocol + Profile core + compact `<pull_catalog>` (No LTM) | **8 turns (chat)** / 2–3 turns (base) | **~500 - 900** |
| **Tier 1 (Focused)** | Single file ops, terminal command, quick edit | Compact protocol + **Keyword-matched active skills** + expanded `<pull_catalog>` | 3 turns | **~2,000** |
| **Tier 2 (Agentic)** | Multi-step plan (`[plan]`), active tasks, complex refactor | Compact protocol + allowed core and matched/hydrated tools + Active Plan + LTM + Cache | 5 turns | **~3,100** |

### 2. Dynamic Skill Routing & JIT Mounting
- Instead of serializing all tool specifications (`file`, `shell`, `editor`, `git`, `system`, `web`, `memory`) on every call, the router injects `<fn .../>` definitions only for skills matching user intent.
- Dormant tools, workflow skills, and memory domains are consolidated into a single `<pull_catalog>` (`<tools>`, `<skills>`, `<memory>`), allowing the model to mount them on demand without wasting token budget.
- The `memory` atomic tool provides on-demand recall (`recallAsync`), episode recording (`rememberAsync`), and context updates (`updateFocusAsync`, `updateRelationalAsync`) so the full memory database never clutters the initial prompt.

#### Partial hydration and schema lifetime (v2.0.10)

- `skill.hydrateToolsAsync(names)` accepts a namespace or canonical `namespace.function` (e.g. `web.searchWebAsync` or `cron.scheduleCronAsync`). It returns compact status and function names only; `<skill_library>` is the single source of mounted schemas. Unknown functions report `missing` rather than mounting arbitrary names.
- The router preserves allowed mounted functions, with full / params / signature schema density driven by the context budget. Up to four hydration entries are kept; unused entries expire after five unused user turns. Expiration applies to every iteration, not only the initial prompt. The turn boundary and task completion prune expired entries and associated metadata; recent entries remain warm. Explicit /clear or /init resets hydration entirely.
- Pure conversational Tier 0 omits filesystem path attributes from the dynamic runtime metadata. Operational requests, tool pull-catalog requests, and follow-up iterations retain home/workspace/scratch paths so long checkout paths do not consume the greeting budget.
- Hydration changes prompt visibility, **not authorization**. The execution engine still enforces the active profile and existing explicit pull-read/dynamic extension rules, path and risk guards. An absent or expired schema is not a permission revocation for an otherwise authorized tool.

### 3. Iteration-Aware Delta Prompting & Profile Micro-Header
- **`iteration === 0` (Initial Request)**: Transmits full task instructions, `<pull_catalog>`, query-relevant long-term memory (when pushed), and profile episodic micro-header (`<profile_context>`).
  - **Micro-Header Capping**: Profile context (`data/profiles/{profileId}.json`) is capped strictly showing active focus and recent episodes. Detailed memory retrieval is delegated to the on-demand `memory.recallAsync` tool.
- **`iteration > 0` (Subsequent Tool Execution Loop)**: Static templates, full `<long_term_memory>`, and expanded `<pull_catalog>` descriptions are omitted; `<skill_library>` auto-downgrades from `full` to `params` density, `<conversation_history>` is capped to `<= 2` turns with distance-based output decay (`1,500/2,500` chars on the latest turn, `600/900` on older turns), and `<verified_state>` skips the last action already carried in `<tool_feedback>`. Meanwhile, `<profile_context>` (without re-touching recall counters or duplicating `<runtime_environment>`'s `local_time`), `<domain_lessons>`, and `<harness_guidance>` are retained so stateless mid-loop iterations preserve grounding. Empty `<context_layer>` blocks without structured state are omitted, and Tier 0 `<runtime_environment>` emits only minimal channel/time attributes.

### 4. Tool Observation Auto-Decay
- Implemented in [`src/core/context/budget.ts`](../src/core/context/budget.ts):
- Retains raw output only for the single most recent tool invocation. Observations older than 2 turns are automatically compressed into a single-line summary (`[Decayed Observation: ...]`).
- Prevents history runaway even during deep iterative file scans.

### 5. Semantic Output Cap, Unidirectional Feedback & Wire-Boundary XML Separation
- Implemented across [`src/types/session.ts`](../src/types/session.ts), [`src/protocol/builder.ts`](../src/protocol/builder.ts), and [`src/prompts/index.ts`](../src/prompts/index.ts):
- **Internal Pure Typed Objects → LLM Wire-Boundary XML Only**: Engine loops, dispatchers, history compactor, runner reflection, chronicle snapshots, and cache state exchange typed objects (`TurnInput`/`TurnFeedbackPayload`, `ConversationHistoryItem.toolMeta`/`summaryMeta`, `ChronicleSnapshot`) internally without building or regex-parsing XML strings. XML is serialized strictly at the LLM outbound boundary (`PromptBook.compose()` + `serializeTurnInputToXml()`) and deserialized at the inbound boundary (`protocol/parser.ts`), keeping legacy XML string fallbacks only for older persisted sessions.
- Caps `<tool_result>` outputs at 5,000 characters by default using head-and-tail preservation, drops telemetry fields (`tokens_used`, `execution_ms`) and redundant `<summary>` when `<output>` is present, and wraps harness feedback in unidirectional `<tool_feedback>` / `<system_feedback>` tags (never reusing `<agent_response>`).

---

## 6. Dynamic Model-Metadata Context Boundaries & Compaction Hardening

Instead of relying on static capacity tiers alone, [`src/models/capabilities.ts`](../src/models/capabilities.ts), [`src/core/context/budget/slot-inspector.ts`](../src/core/context/budget/slot-inspector.ts), [`src/core/context/budget/compactor-helpers.ts`](../src/core/context/budget/compactor-helpers.ts), and [`src/core/context/budget.ts`](../src/core/context/budget.ts) derive context and compaction boundaries dynamically from each model's verified metadata and live provider telemetry:

1. **Static + Live Capability Resolution (`resolveModelCapabilities`)**:
   - Combines catalog metadata (`contextWindow`, `maxOutputTokens`, `tpmLimit`, `rpmLimit`) with live observed provider rate limits from `modelHealthStore.getObservedRateLimits(modelId)`.
   - Explicit `userOverrides` for `tpmLimit` take precedence; otherwise, when both static and observed limits are positive, `Math.min(static, observed)` is used.
   - If the effective live TPM is `<= 32,000`, `capacityClass` automatically downgrades to `'compact'` so prompt density and compaction tighten before `429` throttling occurs.
2. **Output-Aware Usable Window & Universal TPM Ceiling (`resolveSoftBudget`)**:
   - Computes `usableInputWindow` by reserving output headroom (`maxOutputTokens`, capped at 35% of `contextWindow`, or a 15% default when unspecified) and clamps `hardwareLimit` to `Math.min(Math.floor(maxWindow * hardwareBudgetRatio), usableInputWindow)`.
   - Applies a 45% `tpmCeiling` across **all** positive `tpmLimit` values (not only `<= 32,000`) so higher-tier rate limits still pace multi-turn agent loops safely.
3. **Budget-Proportional Progressive Compaction (`resolveModelCompactionPolicy`)**:
   - Dynamically scales L1 observation offload length, L2 preserved turns and summary input budget, L3 long-term memory cap (up to 4,800 chars), and L4 preserved user turns and max output length proportionally to `targetBudget`.
   - Both async `enforceBudgetAsync()` and sync `enforceBudget()` compute and apply the same policy.
4. **Non-Destructive Compaction State Sync (`budget.ts`)**:
   - `_cloneWorkingState()` clones and binds `workingSession.context.layer` and `workingOptions.contextLayer` to the same reference so L2/L4 `chat_summary` and `EMERGENCY_NOTICE` updates appear immediately in recomposed prompts without mutating the caller's original state on failure.
   - L3/L4 `evictUnusedHydratedTools` invalidates `workingOptions.contextPlan` whenever hydrated tools are evicted, and `_applyLevel3And4Stages()` reuses the current prompt to avoid redundant recomposition when already within budget.

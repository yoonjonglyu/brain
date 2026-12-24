# Adaptive Context Policy and Monorepo Boundaries (Proposal)

Status: design proposal; these context budget/density contracts are not implemented. The separate adaptive BASIC model selection is implemented and documented in [Models](MODELS.md); it does not implement this context policy. Proposal baseline: v2.0.9, commit `b36e655`.

## 1. Why change the decision model?

Brain already has a model-aware context router, five-slot budget, progressive compaction, a verified-state ledger, and pull-first tool hydration. However, `src/models/capabilities.ts` infers `capacityClass` partly from local deployment, TPM, model tier and context window, and that class controls both budget and compression in `src/core/context/budget.ts` and `src/core/context/budget/compactor.ts`. Consequently, serving cost and the model's ability to reconstruct missing information are coupled without empirical evidence.

Keep the existing immutable system prefix and safety boundaries. Decouple three decisions:

1. Execution envelope: what physically fits and what the provider permits.
2. Semantic quality floor: the minimum information an agent needs to act correctly.
3. Economic target: what is desirable for latency, token cost and quota pressure.

Optimize **resolved tasks per total tokens and elapsed time**, not input tokens per invocation. A smaller prompt that triggers tool retries, repeated reads, or task drift is not an improvement.

## 2. Proposed contracts

Place the first implementation inside `src/core/context/policy/` as pure functions, without importing singleton state managers, models, or UI. The names below are proposed, not existing runtime exports.

```ts
type SchemaDensity = 'full' | 'params' | 'signature';
type PolicyMode = 'legacy' | 'shadow' | 'adaptive';
type ProfileEvidence = 'unknown' | 'declared' | 'measured';

interface ModelExecutionEnvelope {
  modelKey: string; // exact provider/model/revision and quantization, when known
  declaredContextWindow: number;
  testedContextLimit?: number; // hardware/runtime-specific; never infer from provider name
  completionReserve: number;
  protocolOverheadReserve: number;
  tpmHeadroom?: number; // available rate-limit budget, not context capacity
  latencyTargetMs?: number;
}

interface ModelQualityProfile {
  evidence: ProfileEvidence;
  minimumActiveSchemaDensity: SchemaDensity;
  observationRecallFloor: number;
  maxAllowedLossyLevel: 0 | 1 | 2 | 3 | 4;
  calibratedAt?: string;
}

interface ContextComponent {
  id: string;
  kind: 'guardrail' | 'goal' | 'plan' | 'pendingApproval' | 'toolSchema'
      | 'latestObservation' | 'verifiedFact' | 'history' | 'memory' | 'catalog';
  priority: 'protected' | 'important' | 'optional';
  estimatedTokens: number;
  sourceRef?: string; // only a real, retrievable reference qualifies for lossless offload
}

interface ContextDecision {
  hardInputLimit: number;
  softTarget: number;
  protectedFloor: number;
  activeSchemaDensity: SchemaDensity;
  action: 'compose' | 'expand' | 'compact' | 'reroute' | 'capacity_insufficient';
  reasons: string[];
}
```

Compute hard input capacity from the effective context window minus completion and protocol reserves. Let the soft target depend on configured economic policy and measured headroom. Measure the protected floor independently. Clamp the target upward to the floor only if it fits within the hard capacity; otherwise reroute to a compatible model or stop with a clear capacity error. Never trim the guardrails, original user constraints, unresolved HITL request, or required execution data to make a numerical limit look satisfied.

## 3. State representation and compaction order

Preserve facts rather than narratives. The authoritative task anchor, active plan/status, outstanding approval, active tool schema, recent result/error and stable references should survive any projection of the history.

- **Protected:** system/guards, current user objective and constraints, plan identity/status, pending approval, required tool argument names/types and selected tool's latest result. A large result may be represented by a usable artifact reference plus a verified excerpt, never by an unrecoverable hash alone.
- **Important:** verified identifiers, paths, facts, unresolved error evidence, relevant prior decisions, recent outputs needed by the next action.
- **Optional:** repetitive observations, dormant tool descriptions, broad long-term memory, older unrelated transcript and already-verified intermediate outputs.

Prefer deterministic deduplication, exact structured facts, and lazy loading before model-written summaries. The existing L1 `artifact_ref="hash-..."` should not be treated as a retrievable artifact unless its data is actually persisted and a read tool can resolve it. Keep the full trace outside the prompt when available, separate from the projected context.

Keep active schemas explicit on uncalibrated or low-compliance models. Compact inactive catalogs first. The current available-token-ratio selection of full/params/signature should be bounded by the quality profile and task needs, not just by remaining space.

## 4. Adaptive controller

```
Model selector -> ExecutionEnvelope + QualityProfile
                    |
Task / verified state / previous observations
                    |
             Context policy decision
                    |
  Router + composer -> projection -> model -> validator/tools
                    ^                               |
                    +------- bounded feedback -------+
```

Use a pure `decide(input)` and a separate `observe(outcome)` step. Counters and reason codes live in per-session/task state; the policy itself must not mutate a Session or decide authorization.

- On schema mismatch, missing required arguments, an unexpectedly repeated read, or suspected lost task facts: restore the missing information first. A bounded retry can promote schema density or observation retention if evidence indicates context loss.
- On successful, useful tool calls with no drift: after several successes, allow one conservative reduction; use hysteresis/cooldown to prevent oscillation.
- On model fallback: re-evaluate both envelope and quality profile for the newly selected model. Do not reuse a larger model's compression tolerance.
- On security denial, capability mismatch, provider failure, or conflicting user instructions: do not treat these as ordinary context loss. Preserve the original authorization policy and stop/reroute as appropriate.
- Do not automatically raise ceilings indefinitely. If the protected floor cannot fit or a bounded repair fails, return an explicit reason and preserve task state.

Initially run `shadow` mode: produce and record proposed decisions but continue sending the legacy prompt. Compare against legacy traces before introducing opt-in `adaptive` mode. Until measured, use conservative defaults; never label local performance as verified.

## 5. Evaluation plan

### Phase A: deterministic replay (no paid model calls)
Extend the current `evals/golden-tasks.json` / `scripts/run_golden_eval.ts` with scripted 30–50-iteration traces, mocked tool outputs, long paths, missing arguments, interruptions, model fallback and repeated history compaction. Validate that protected facts survive, expired hydration stays expired, decisions are bounded, and a proposed artifact reference resolves. Record the projected token estimate separately from observed provider usage.

### Phase B: hosted-model quality experiment
Use the same smaller open-weight model identifier for each policy where possible; compare 4K, 8K and 16K input budgets where supported against a legacy/no-lossy-compaction control. Use a small set of reproducible tasks with objectively verified outcomes, repeat across identical fixtures and report outcome counts rather than overstating significance.

Required telemetry per task/model/policy:
- externally verified completion, incorrect/blocked action count, goal/plan integrity;
- actual prompt/completion/cached tokens where the provider reports them and total estimated cost;
- calls, invalid XML or arguments, retries/repeated reads, time-to-first-token, elapsed time;
- compaction decisions, schema density, restore attempts and evidence retained.

Select the Pareto frontier of completion rate vs total tokens/time. A smaller prompt is not a pass criterion. Hosted-model results establish a semantic proxy only, not local quantized-model or hardware performance. Do not run paid tests without an agreed budget.

### Phase C: local hardware calibration
When hardware is available, benchmark the exact model, quantization, runtime build, KV-cache configuration and device at several depths. Measure peak RAM/VRAM, prefill throughput, generation throughput and latency; repeat runs. Keep device profiles separate from model quality evidence. `llama-bench` measures prompt processing and generation at specified context depths, but not end-to-end application latency. See [llama.cpp benchmark documentation](https://github.com/ggml-org/llama.cpp/tree/master/tools/llama-bench).

Relevant research: [Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/) demonstrates why information placement matters; [Beyond Token Savings](https://arxiv.org/abs/2609.32961) reports that lower token use can increase agent execution time and that compression effects vary by model/task. These are motivation, not results for Brain.

## 6. Monorepo migration: modularize before moving files

> Historical architecture option, superseded for repository layout: Brain now remains one harness in `harness/brain`, with separately versioned plugins and future apps. Context-policy modularization remains an internal design option, not a requirement to split the harness into packages. See the root [workspace guide](../../../docs/MONOREPO.md).

Brain is already a modular monolith. A read-only static import scan of the current checkout found approximately 82 core-to-infra imports and 10 infra-to-core imports; models/infra and core/models also have bidirectional coupling. Counts include type imports and are not proof of runtime cycles, but moving these folders into packages now would move coupling rather than remove it.

Recommended initial boundary:

```
packages/
  contracts/       # TypeScript contracts, protocol/schema + serialization
  context-policy/  # pure policy, budget decision, telemetry types, deterministic fixtures
  runtime/         # existing harness, agent loop, tool dispatcher, memory orchestration
  adapters/        # provider/tool/state ports and implementations (extract later)
apps/
  cli/
  gateway/
  web/
```

Do not create a package per existing folder. Keep `ryuis-brain`, the current CLI binaries, runtime data layout, install scripts and release process compatible. Initially extract only pure policy and contracts after proving that they have no runtime dependencies on models/infra. Runtime can call injected policy ports; adapters implement persistence, provider calls, and logging. Extract CLI/gateway/web later, only when their interfaces are stable.

Before changing paths, audit `tsconfig` ESM aliases, npm package `files` and `dist` layout, bundled manifests/web assets, installer/updater, dynamic loader, RSI path boundaries, checkpoint/worktree behavior and tests. Preserve existing self-config and guardrail/approval invariants. Add a package import-boundary check, production build/smoke tests, and migration dry run. No runtime restructuring or publishing is part of this proposal.

## 7. Implementation sequence

1. Introduce pure policy types and decision function; add deterministic replay/contract tests and data-only telemetry in shadow mode.
2. Add emitted/actual token, success and repair metrics to existing execution loop; compare with legacy at matched workloads.
3. Add opt-in adaptive policy, measured profiles and bounded recovery. Retain explicit rollback to legacy.
4. Only after a successful vertical slice, extract contracts/context-policy into the first workspace packages. Keep the rest of the monolith and published CLI stable during transition.

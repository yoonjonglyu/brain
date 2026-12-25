# Yongyeon Virtual Office (design proposal)

Status: **proposed, not implemented**. Start with read-only observation, then add real communication and collaboration through existing execution boundaries. Keep Yongyeon a companion and world model rather than creating a second execution engine.

## Goal

Let users see their Brain agents working together in a virtual office, grounded in actual tasks and events. Aria may represent the DOLL companion; desks represent active work, a board represents queued/blocked work, and a quiet room represents idle or resting agents. Appearance and spatial movement are projections, not evidence of progress on their own. An offline or stale source is shown as unknown, not as working.

## Authority and data flow

```text
Brain runtime (task scheduler, agent sessions, DOLL, HITL, budgets)
  -> sanitized read-only snapshot/events (existing bridge, extend additively)
  -> OfficeProjection (pure mapping, bounded and deduplicated)
  -> virtual office state (Yongyeon renderer, 2D first; 3D optional)
```

Brain continues to own assignment, execution, permissions, approval, scheduling and persistence. The projection must not run model calls, dispatch work, approve gates, reserve budgets or create simulated "employees" that imply separate running agents. World simulation and decorative avatars remain explicitly labeled as world-local.

## Phase 1: evidence-backed view

- Start with existing dashboard/task snapshots and DOLL status, and the bridge's read-only mirror when the API is disabled. Add a narrow sanitized read-only projection DTO if the existing snapshots do not carry enough provenance.
- Represent agents by stable opaque IDs, actual configured profile/role and source session ID if available. Do not invent additional agents from tasks or assign role names that do not exist.
- Work cards expose bounded sanitized title, actual task status, agent/profile reference when present, timestamps, and approval-needed/error summary without logs, prompts, tokens, paths or private content.
- Map queued to backlog, running to desk, needs_input to approval board, succeeded to completed, failed to blocked/error, and unknown to unknown. DOLL's own mounted/energy/intention state is independent of task state.
- Show connection and snapshot time. Deduplicate by ID/revision; reconnect reloads a complete snapshot. A stale source must never imply a freshly running task.

## Phase 2: lightweight activity timeline

- Consume existing task transitions, agent/session state and DOLL events as notifications, with stable event ID, source revision and timestamp. Use bounded replay/reconciliation from a fresh snapshot when sequencing gaps occur.
- Show start, actual tool/result checkpoint when sanitized and supported, waiting for input and finish as events. No raw tool arguments or intermediate model output. Limit event count, rate and payload size.

## Phase 3: authenticated interaction and collaboration (separate implementation milestone)

- Add a typed, persisted collaboration envelope, not a shared system prompt: event ID, kind (message, help_requested, task_proposed, task_assigned, artifact_shared, result_reported, acknowledge), sender identity, recipient/room, task/session reference, timestamp, bounded payload and correlation ID. Use idempotent message delivery and acknowledgments. A proposed assignment is not execution authorization.
- The actual user, Aria/DOLL and Brain agents can exchange conversations, request help and collaborate around real tasks through the existing Brain session/task machinery. Separate conversational replies from work requests; only the existing scheduler can accept executable tasks. External side effects still require the receiving agent's own permissions and HITL. No user impersonation or approval propagation.
- Integrate other assistants such as Merry or Gemini only through an authenticated, explicitly configured adapter after capabilities and actual API/tool access are verified. Do not presume external services provide bidirectional messaging, persistent identities, or delegated execution. Unsupported peers are marked unavailable; adapters may offer only the capabilities they actually have.
- Each participant keeps its own memory, credentials, profile, tool permissions and budgets. Share explicitly authorized bounded context or artifacts through typed messages, never a raw memory database, secret keys or system prompts. Human approval remains local to the action-owning harness; a peer's approval is not a grant of wider access.
- Derive expressions and animation from actual task state, conversation context and optional self-reported stylistic intent. Treat affect as a presentation choice, not evidence of subjective feelings or independent consciousness. Keep decorative world activity separate from actual task progress.
- Interaction is event-driven; ordinary messages and assigned work can elicit replies through the receiving harness. Idle presence, movement and animation require no model calls. Apply per-room throttling, per-agent budget and bounded retries/turn counts to avoid loops, unsolicited cross-agent work and token burn.

## Phase 4: optional navigation and visual polish

- Clicking a task opens its detail in the existing Brain interface, not a duplicate work scheduler. Existing HITL UI and runtime are authoritative; an office approval control, if ever introduced, must use that exact permission path.
- Adapt the existing 2D renderer first; 3D avatar motion can be layered without changing semantics. Use real activity events to drive a few animation states. No invented progress percentages; no polling storm or additional idle model usage.

## Acceptance and rollout

1. Pure projection tests for stable IDs, real status mapping, missing data, deduplication, stale/disconnected state and redaction.
2. Integration fixture using synthetic task/session/DOLL events; prove projection never writes to Brain state or sends external messages.
3. Accessible 2D view on desktop/mobile; optional 3D enhancement degrades to the same data view offline.
4. Validate no increase in model calls from idle projection; only then consider exposing it as an optional Brain companion feature.
5. For the interaction milestone, test authenticated identity/capability negotiation, replay protection, duplicate messages, redaction, mutual permission isolation, cancellation, offline delivery status, explicit approval gates and loop/budget limits. Start with synthetic adapters before connecting any actual outside service.

No new service, database, scheduler or agent-token budget is needed for the first phase.

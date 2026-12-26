# PromptBook System

The `prompts` system is the integration layer that orchestrates the **Profile**, **Guardrails**, **Domain Lessons**, and **Task Instructions / Skills** to construct a final 100% XML-native prompt for the LLM. It facilitates autonomous multi-step reasoning through a standardized protocol.

## Directory Structure
```text
src/prompts/
├── index.ts          # PromptBook: Orchestrator class
└── templates/        # Legacy / fallback task-specific prompt templates (.txt)
    └── [task-name].txt
```

## How it works
The `PromptBook` acts as a facade, consuming dependencies from `config/profiles/` (via `ProfileOrchestrator`), `config/guards/` (`guardManager`), and `core/memory/domain-library` (`DomainLibrary`) to build a clean prompt structure.

- **`compose(profileId, templateName, guards, userInput, options)`**: Merges components into an object optimized for LLM API structures (`system` + `user` messages) adhering to the Brain Agent XML Protocol.
- **Skill Library Integration**: Mounts active functions in `<skill_library>` and exposes optional tools, skills and memory through a unified `<pull_catalog>`, according to the Elastic Context Router plan and permissions.
- **Domain Guidance Injection**: Places runtime domain lessons inside `<user_request><directives>`, not the static system prefix.
- **Typed wire boundary**: The engine passes `TurnInput` and `TurnFeedbackPayload` objects; `PromptBook.compose()` delegates serialization to `protocol/builder.ts`. Tool feedback uses `<tool_feedback>`; correction, partial acknowledgement and guardrail interception use `<system_feedback>`, never model-output `<agent_response>`. Legacy persisted XML remains supported.

The user message orders active skills, pull catalog, directives, Doll identity, memory context, session state, history, runtime environment and user input; empty optional groups are omitted. Dynamic scene belongs to `<memory_context><current_scene>`. Runtime time is placed just before user input so earlier stable content can be reused by provider prefix caches. See [Core Architecture](CORE_ARCHITECTURE.md) and [Elastic Context](ELASTIC_CONTEXT.md).

## Usage
```typescript
import promptBook from './prompts';

// Compose a final prompt for an engineering task
const promptResult = promptBook.compose(
  'developer',            // Profile ID (e.g. developer, architect, chat)
  'code-edit',            // Template / Skill name
  ['agent', 'coding', 'safety'], // Active guardrail names
  'Analyze src/main.ts and apply clean architecture refactoring.'
);

console.log(promptResult.system);
console.log(promptResult.user);
```

## Why this structure?
- **Context Separation:** Keep `<system>` stable for a given profile and guard configuration (Protocol + Guardrails + Role); put active skills, dynamic directives, memory, session state and turn input in `<user_request>`. This separates static policy from changing context and supports prefix caching.
- **Single Source of Truth:** Relies on centralized `orchestrator` and `guardManager` for consistency.
- **Zero-Turn JIT Assembly:** Swapping profiles, mounting active skills, or injecting dynamic domain lessons requires zero hardcoded prompt strings.

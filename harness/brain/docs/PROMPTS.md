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
- **Skill Library Integration**: Dynamically mounts and serializes `<skill_library>` functions along with an inactive skills index based on the Elastic Context Router plan.
- **Domain Guidance Injection**: Injects Google Research Harness² domain-specific experiential lessons into `<system>` for continuous self-improvement.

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
- **Context Separation:** Separating `<system>` (Profile + Protocol + Guardrails + Skills + Domain Guidance) from `<user>` (Context Layer + Dynamic Plan + Turn Input) significantly improves instruction following.
- **Single Source of Truth:** Relies on centralized `orchestrator` and `guardManager` for consistency.
- **Zero-Turn JIT Assembly:** Swapping profiles, mounting active skills, or injecting dynamic domain lessons requires zero hardcoded prompt strings.

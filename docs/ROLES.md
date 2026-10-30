# Unified Profile & Role System

In Brain v2.2+, the legacy `Role` concept has been completely consolidated into the **`Profile`** architecture.
Agent identities, instructions, toolsets, and execution constraints are centrally managed in `config/profiles/`.

The `src/roles/RoleManager` remains available as a lightweight backward-compatibility facade mapping legacy roles (`coder`, `manager`, `tester`, `designer`) to the unified profile registry.

## Directory Structure
```text
config/profiles/      # Single declarative source of truth for agent profiles
├── architect.json    # System architecture & agile planning (formerly manager)
├── chat.json         # Conversational technical advisory
├── developer.json    # Fullstack engineering & patching (formerly coder)
├── game-developer.json # 3D graphics & engine development
└── reviewer.json     # QA verification & code auditor (formerly tester)

src/core/skills/orchestrator.ts # ProfileOrchestrator: profile loader & runtime switching
src/roles/index.ts              # RoleManager: backward-compatibility facade
```

## Adding or Modifying a Profile
1. Create or edit a `[profile-id].json` file in `config/profiles/` (e.g., `analyst.json`).
2. Define the self-contained profile structure:
   ```json
   {
     "profileId": "analyst",
     "name": "Data Analyst Agent",
     "version": "1.0.0",
     "description": "데이터 분석 및 지표 인사이트 도출 전문 서비스",
     "instruction": "너는 시니어 데이터 분석가다. 통계적 사고와 비판적 검증을 바탕으로 데이터를 해석하라.",
     "context": "트렌드 분석, 이상치 탐지 및 명확한 시각화 제안에 집중하라.",
     "tools": ["file", "shell", "web"],
     "skills": ["file", "shell", "web"],
     "standardSkills": ["system-diagnostics"],
     "defaultSkill": "system-diagnostics",
     "guards": ["agent"],
     "constraints": [
       "추측 대신 객관적 데이터 지표에 근거하여 결론을 도출하라."
     ],
     "traits": {
       "tone": "analytical, objective, clear",
       "language": "ko",
       "thinkingStyle": "statistical-inference"
     },
     "runtime": {
       "maxIterations": 15,
       "temperature": 0.2,
       "streamEnabled": true
     }
   }
   ```

## Usage
```javascript
const roleManager = require('./roles');

// Get the full role object
const coderRole = roleManager.getRole('coder');
console.log(coderRole.instruction);

// Get just the instruction string
const instruction = roleManager.getInstruction('coder');
```

## How it works
- **JSON Serialization:** Uses JSON files to store instructions, allowing for complex metadata (like `context`, `skills`) alongside the core `instruction`.
- **Modularity:** Each role is isolated, making it easy to swap personas based on the task (e.g., switching from 'Coder' to 'Reviewer').
- **Separation:** Keeps the persona logic out of your main codebase, allowing non-developers to edit role behaviors easily.

## Best Practices
- **Atomic Instructions:** Keep the `instruction` field focused on the specific behavior of the role.
- **Contextual Meta:** Use the `context` field to store environmental rules or style guides that the role should follow.
- **Skills:** Use the `skills` field to store the skills that the role has.
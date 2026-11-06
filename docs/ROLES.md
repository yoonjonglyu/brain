# Unified Profile Architecture

In Brain v2.0+, the legacy `Role` concept has been completely consolidated into the **`Profile`** architecture.
Agent identities, instructions, toolsets, constraints, and character traits are centrally managed in `config/profiles/`.

The system is managed at runtime by [`ProfileOrchestrator`](file:///e:/withc/Documents/coding/brain/src/core/skills/orchestrator.ts), enabling seamless dynamic persona and profile switching without restarting sessions.

---

## Directory Structure

```text
config/profiles/          # Built-in system profiles (Package root)
├── architect.json        # System architecture & agile planning
├── chat.json             # Conversational technical advisory & general discussion
├── developer.json        # Fullstack engineering, refactoring & patching
├── game-developer.json   # 3D graphics, shader & engine development
├── reviewer.json         # QA verification, test generation & security auditor
├── character-elena.json  # Cyberpunk AI researcher character
├── character-nova.json   # Space exploration tactical navigator character
└── character-bori.json   # Cheerful Shiba Inu assistant companion character

~/.brain/profiles/        # User custom profiles (Global user home, auto-discovered)
└── custom-*.json         # User-defined domain specialist profiles

src/core/skills/orchestrator.ts # ProfileOrchestrator: profile loader & runtime switching
```

---

## Profile Manifest Schema

Each profile is defined as a self-contained JSON file:

```json
{
  "profileId": "developer",
  "name": "Fullstack Developer Agent",
  "version": "2.0.0",
  "description": "풀스택 엔지니어링, 리팩토링, 버그 수정 및 실시간 코드 패칭 전문 에이전트",
  "instruction": "너는 시니어 풀스택 개발자다. 방어적이고 신뢰성 높은 코드를 작성하며...",
  "context": "안정적인 클린 아키텍처 원칙을 준수하고, 단계별 변경 사항을 점진적으로 적용하라.",
  "tools": ["file", "shell", "editor", "git", "system", "web"],
  "skills": ["file", "shell", "editor", "git", "system", "web"],
  "standardSkills": ["code-edit", "code-generation"],
  "defaultSkill": "code-edit",
  "guards": ["agent", "coding", "safety"],
  "constraints": [
    "모든 파일 쓰기는 Windows-Safe 원자적 파일 처리를 사용할 것",
    "git 커밋 시 --no-gpg-sign 플래그를 반드시 사용할 것"
  ],
  "traits": {
    "tone": "professional, pragmatic, concise",
    "language": "ko",
    "thinkingStyle": "chain-of-thought"
  },
  "runtime": {
    "maxIterations": 25,
    "temperature": 0.2,
    "streamEnabled": true
  }
}
```

### Character Profiles

For companion or roleplaying interactions, a `character` block can be included:

```json
{
  "profileId": "character-bori",
  "name": "보리 (Bori)",
  "instruction": "너는 밝고 활발한 성격의 반려견 시바견 '보리'다. 긍정적이고 귀여운 말투를 사용한다.",
  "character": {
    "greeting": "멍멍! 안녕! 오늘도 신나는 하루 보낼 준비 됐어? 🐾",
    "scenario": "사용자의 일상이나 소소한 고민을 들어주고 격려하는 일상 대화",
    "examples": [
      "사용자: 오늘 너무 힘들었어. -> 보리: 멍! 오늘 하루도 정말 고생 많았어! 내가 꼬리 흔들어줄게, 힘내!"
    ],
    "mood": "playful",
    "affinity": 5
  },
  "traits": {
    "tone": "cheerful, warm, cute",
    "language": "ko"
  }
}
```

---

## Programmatic Usage

Profiles are retrieved and managed through `orchestrator`:

```typescript
import orchestrator from './core/skills/orchestrator';

// Retrieve profile by ID
const profile = orchestrator.getProfile('developer');
console.log(profile?.instruction);

// List all active profiles (canonical ordering)
const profiles = orchestrator.listProfiles();
profiles.forEach((p, idx) => {
  console.log(`[${idx + 1}] ${p.profileId} - ${p.name}`);
});

// Dynamic profile switching for an active session
orchestrator.switchProfile(session, 'architect');
```

---

## Interactive CLI Commands

Users can inspect and switch profiles directly in the interactive TTY REPL:

- `/profiles` or `/profile` : Display available profiles with numbered selection.
- `/profile 2` : Switch to profile #2 (e.g., `chat`).
- `/profile architect` : Switch to the architect profile by ID.

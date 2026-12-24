# Unified Profile Architecture

In Brain v2.0+, the legacy `Role` concept has been completely consolidated into the **`Profile`** architecture.
Agent identities, instructions, toolsets, constraints, and character traits are centrally managed in `config/profiles/`.

The system is managed at runtime by [`ProfileOrchestrator`](../src/core/skills/orchestrator.ts), enabling seamless dynamic persona and profile switching without restarting sessions.

---

## Directory Structure

```text
config/profiles/          # Built-in system profiles (Package root)
├── architect.json        # System architecture & agile planning
├── chat.json             # Conversational technical advisory & general discussion
├── developer.json        # Fullstack engineering, refactoring & patching
├── game-developer.json   # 3D graphics, shader & engine development
├── reviewer.json         # QA verification, test generation & security auditor
├── character-elena.json  # Fantasy academy apprentice mage
├── character-nova.json   # Cyberpunk tactical operator
├── character-bori.json   # Cozy teahouse barista
├── character-seorin.json # Reflective mountain archivist
├── character-iris.json   # Floating-city inventor
├── character-mira.json   # Coastal travel writer
├── character-taego-cheonga.json  # Taego / Mount Hua
├── character-taego-unhyeon.json  # Taego / Wudang
├── character-taego-namyeon.json  # Taego / Demonic Sect
└── character-taego-hyewol.json   # Taego / Emei

~/.brain/profiles/        # User custom profiles (Global user home, auto-discovered)
└── custom-*.json         # User-defined domain specialist profiles

src/core/skills/orchestrator.ts # ProfileOrchestrator: profile loader & runtime switching
```

---

## Built-in voice and character seeds

Current shipped seeds: 5 operational profiles and 10 character profiles (3 initial original personas, 3 additional originals, 4 Taego). See [Voice architecture](LIVE_VOICE_CONTROL_ARCHITECTURE.md) for Phase 1 versus Phase 2 status.

Work profiles (developer, chat, architect, reviewer, game-developer) include the optional `voice` tool and `voice-control` standard skill. Voice input and spoken output remain explicitly requested/opt-in, and desktop permissions are unchanged (chat does not gain the system tool). Character defaults are text-only and do not run proactive tasks.

New character defaults: `character-seorin` (reflective mountain archivist), `character-iris` (playful floating-city inventor), and `character-mira` (coastal travel writer). Use `/profile list` to list available profiles or `/profile character-seorin` (or the other ID) to switch.

### Taego (태고선맥) character defaults

Four fictional characters based on the author's original setting are available as independent, Korean-language dialogue personas. Their ages use the early-story relationship-matrix stage (protagonist Hyeon is 15), rather than earlier ages in individual character notes. All four profiles portray adults and do not assume that the user is Hyeon or a romantic partner.

| Profile ID | Persona (adult age) | Distinctive traits |
| :--- | :--- | :--- |
| `character-taego-cheonga` | 청아 (24), 화산파 / 칠봉 1봉 | Proud, disciplined swordswoman; quietly kind |
| `character-taego-unhyeon` | 운현 (25), 무당파 / 칠봉 3봉 | Logical strategist, balance and wisdom |
| `character-taego-namyeon` | 남연 (28), 마교 / 사대천왕 南 | Sweet-toned, cynical strategist, hidden wounds |
| `character-taego-hyewol` | 혜월 (26), 아미파 / 칠봉 2봉 | Compassionate mentor, politically astute |

Select any by ID, for example `/profile character-taego-cheonga`. These profiles have no tool access, no autonomous heartbeat, no voice activation, and isolated conversation history.

The JSON files in `config/profiles/` are package seeds, copied to the home profile directory on an empty first-run installation. The loader also reads shipped JSON directly, ignoring stale built-in home mirrors; an explicit Brain update adds missing seeds and refreshes built-in copies while preserving profiles marked `isUserCustom: true`. Customized work profiles need voice added manually if desired. No profile database migration or automatic microphone activation is required. On an already running local checkout, `/profile show character-seorin` triggers a cache reload when that new ID is missing, without modifying the session or merging model/policy settings. Then `/profile show developer` verifies the voice capability. A regular `/update sync` also refreshes built-in mirrors and reloads profile definitions.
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

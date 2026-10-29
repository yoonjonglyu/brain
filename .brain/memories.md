# Brain Long-Term Project Memory

## Project Overview & Architecture
- System: Brain Agentic CLI & Autonomous Multi-Agent Harness
- Core Stack: Node.js, ANSI Terminal UI, Zod XML Protocol, Dual-Level Harness
- Artifact Strategy: Antigravity-style transient file artifacts (.brain/plans, .brain/scratch) with zero memory bloat

## User Preferences & Guidelines
- Knowledge-1793291540961: Test knowledge point
- Rule-1793291540910: Always run regression tests before deployment
- Knowledge-1793290942642: Test knowledge point
- Rule-1793290942593: Always run regression tests before deployment
- Knowledge-1793290924963: Test knowledge point
- Rule-1793290924920: Always run regression tests before deployment
- Rule-1793290822467: Always run regression tests before deployment
- Knowledge-1793176020601: Test knowledge point
- Rule-1793176020486: Always run regression tests before deployment
- Commits: Always use `--no-gpg-sign` for git operations
- Security: Strictly protect OS system folders (Windows/System32, Program Files, /etc) while permitting cross-drive developer workspaces
- UI: Use Claude Code & Hermes style clean ANSI outputs with live spinner & progress indicators
- Artifacts: Avoid holding heavy plans/scratchpads in memory; create transient markdown/scratch files and clean up after task completion

## Lessons Learned & Key Patterns
- Context Management: Keep short-term conversation sliding window compact while retaining long-term knowledge here
- Model Guardrails: Maintain robust feedback loops for self-correction on XML schema errors
- Semantic Truncation: Preserve head/tail and errors in tool observation logs rather than raw character slicing

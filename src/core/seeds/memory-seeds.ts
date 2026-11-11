// src/core/seeds/memory-seeds.ts
// Baseline seed template for Project Long-Term Memory (.brain/memories.md)

export const INITIAL_LTM_TEMPLATE = `# Brain Long-Term Project Memory

## Project Overview & Architecture
- System: Brain Agentic CLI & Autonomous Multi-Agent Harness
- Core Stack: Pure TypeScript (Node.js), ANSI Terminal UI, Zod XML Protocol, Dual-Level Harness
- Storage Strategy: Persistent runtime state in \`data/\`, project configuration in \`config/\`, dynamic artifacts in \`.brain/\`

## User Preferences & Guidelines
- Commits: Always use \`--no-gpg-sign\` for git operations
- Testing: Ensure all test suites (\`pnpm run test:all\`) pass 100% and \`pnpm run typecheck\` produces 0 errors before commits
- Documentation: Maintain documentation integrity and synchronize changes with \`docs/\` and \`BRAIN.md\`
- Security: Strictly protect OS system folders (Windows/System32, Program Files, /etc) while permitting cross-drive developer workspaces
- UI: Use Claude Code & Hermes style clean ANSI outputs with live spinner & progress indicators
- Artifacts: Avoid holding heavy plans/scratchpads in memory; create transient markdown/scratch files in \`.brain/\` and clean up after task completion

## Operational Guidelines & Constraints
- Context Management: Keep short-term conversation sliding window compact while retaining long-term knowledge here
- Model Guardrails: Maintain robust feedback loops for self-correction on XML schema errors
- Semantic Truncation: Preserve head/tail and errors in tool observation logs rather than raw character slicing
`;


## Description
Please include a summary of the change and which issue it fixes. Also include relevant context and motivation.

Fixes #(issue number)

## Type of Change
- [ ] Bug fix (non-breaking change which fixes an issue)
- [ ] New feature (non-breaking change which adds functionality)
- [ ] Breaking change (fix or feature that would cause existing functionality to not work as expected)
- [ ] Documentation update / Refactoring

## Architectural Compliance
- [ ] Pure TypeScript in `src/` (no loose configs, Markdown rules, or type folders inside `src/`)
- [ ] Used `PATHS` from `src/infra/paths.ts` instead of hardcoded relative paths
- [ ] Used `fs-utils.ts` (`writeJsonAtomic`, `readJson`) for file persistence
- [ ] If adding an agent tool, co-located `skill.json` alongside implementation in `src/agent-tools/<tool>/`
- [ ] Kept global types in root `types/`

## Testing Checklist
- [ ] `pnpm run typecheck` passes with 0 errors
- [ ] `pnpm run test:ts` passes cleanly
- [ ] `pnpm run test:all` (all 9 integration suites) passes 100%


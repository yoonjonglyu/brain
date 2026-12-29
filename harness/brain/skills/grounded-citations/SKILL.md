---
name: grounded-citations
version: 2.1.0
description: Source-grounded research and citation ledger workflow to verify claims and prevent fabricated URLs or quotes
tools: [web, file, shell]
tags: [citations, research, sources, bibliography, verification, references]
---

# Grounded Citations

Back every external claim with an inline numbered citation (`[n]`) and a mechanically rendered `Sources:` list tracked via `skills/grounded-citations/scripts/sources.py`.

## Check First
- Determine whether the task requires provenance (multi-source reports, comparisons, fact-checks, quoted docs); skip formal ledgers for trivial syntax lookups.
- Reset the ledger (`.brain/cache/citations/ledger.json` or custom `--ledger`) at the start of a new report.
- Register every URL immediately at retrieval time — never reconstruct links afterward from memory.

## Refuse Shortcuts
- Never attach a citation ID unless the retrieved source actually supports that exact sentence.
- Never quote paraphrased wording as an exact quote; verify verbatim text with `sources.py quote`.
- Never silently omit `[unverified]` markers on unsourced model-knowledge claims in grounded reports.

## Workflow
1. `sources.py reset` → retrieve pages → `sources.py add "<url>" --title "..."`.
2. Optional exact quote check: `sources.py quote 1 --text "..." --from <file>`.
3. Draft with inline `[n]` (max 3 IDs/sentence), render via `sources.py render --cited-in <file>`.
4. Verify before delivery: `sources.py verify <file> --strict --min-coverage 0.5`.

## Required Evidence
- Ledger verification output (`sources.py verify`) and coverage score.
- Mechanically rendered `Sources:` section matching retrieved ledger entries.

See `references/brain-tool-examples.md` for Brain-specific tool call snippets.

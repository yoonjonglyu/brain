---
name: grounded-citations
version: 2.0.0
description: Source-grounded research and citation ledger workflow to verify claims and prevent fabricated URLs or quotes
tools: [web, file, shell]
tags: [citations, research, sources, bibliography, verification, 출처, 인용, 레퍼런스, 검증]
---

# Grounded Citations

Every claim taken from an external source gets an inline numbered citation (`[1]`) and a verified `Sources:` list backed by a local citation ledger script (`skills/grounded-citations/scripts/sources.py`). Numbers and URLs come strictly from retrieved sources, never from memory.

## When to Use
- Multi-source research reports, technical comparisons, or fact-checking tasks
- Written markdown deliverables that quote or paraphrase external documentation
- High-stakes factual queries where users need verifiable provenance

Skip formal citation ledgers for casual conversation or trivial syntax lookups.

## Tooling Integration (Brain Agent v2.0)
- **Web Search & Fetch**: Use `web.searchWebAsync` and `web.fetchUrlContentAsync`.
- **Ledger CLI**: Run `python skills/grounded-citations/scripts/sources.py ...` via `shell.executeCommandAsync`.
- **Default Ledger Path**: `.brain/cache/citations/ledger.json` (override with `--ledger .brain/scratch/ledger.json`).

## Ledger Commands
```bash
python skills/grounded-citations/scripts/sources.py reset
python skills/grounded-citations/scripts/sources.py add "https://example.com/a" --title "Source A"
python skills/grounded-citations/scripts/sources.py quote 1 --text "exact wording" --from .brain/scratch/page1.txt
python skills/grounded-citations/scripts/sources.py list
python skills/grounded-citations/scripts/sources.py render --cited-in report.md
python skills/grounded-citations/scripts/sources.py verify report.md --strict --min-coverage 0.5
```

## Procedure
1. **Reset the ledger** at the start of a new grounded research task (`sources.py reset`).
2. **Register every source immediately at retrieval time**: After `web.searchWebAsync` or `web.fetchUrlContentAsync`, add the verified URL(s) via `sources.py add`.
3. **Cite while drafting**: Attach `[n]` immediately after sentences supported by source `n` (max 3 IDs per sentence; mark unsourced model-knowledge claims with `[unverified]`).
4. **Render the Sources block**: Use `sources.py render --only <ids>` or `sources.py render --replace-in <draft>` so URLs match the ledger mechanically.
5. **Verify drafts**: Run `sources.py verify <draft>` before delivering written reports.

## Example Tool Call
```xml
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command": "python skills/grounded-citations/scripts/sources.py reset"}</args>
</tool_call>
```

---
name: web-research
version: 2.1.0
description: Search the live web, extract webpage contents, browse documentation, and synthesize structured research summaries.
tools: [web, file, editor]
tags: [web, search, url, browse, scrape, research, fetch, download, docs, summary]
---

# Web Research & Online Information Retrieval Skill

## Check First
- Prefer official documentation, specs, release notes, and primary sources over secondary summaries.
- Check publication/version dates when researching APIs, libraries, or fast-moving tools.
- Confirm you actually have retrieved URLs and page text before quoting or comparing facts.

## Refuse Shortcuts
- Never guess URLs or fabricate facts from memory when search/fetch tools are available.
- Never falsely claim you lack web access when `web.searchWebAsync` / `web.fetchUrlContentAsync` are enabled.
- Never treat a CAPTCHA/login/403 interstitial as valid page content.

## Workflow
1. Search with targeted queries and collect primary candidate URLs.
2. Fetch and read authoritative pages; cross-verify disputed or version-sensitive details.
3. Synthesize objectively with inline markdown source links; report access blocks plainly.

## Required Evidence
- Direct retrieved URLs for every major factual claim.
- Version/date context for technical specifications.
- Explicit disclosure of paywalled, blocked, or unverified points.

See `references/brain-tool-examples.md` for Brain-specific tool call snippets.

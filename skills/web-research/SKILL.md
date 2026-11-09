---
name: web-research
version: 2.0.0
description: Search the live web, extract webpage contents, browse documentation, and synthesize structured research summaries.
tools: [web, file, editor]
tags: [web, search, url, browse, scrape, research, fetch, download, 검색, 웹, 웹사이트, 사이트, 인터넷, 문서, 리서치, 찾아, 요약]
---

# Web Research & Online Information Retrieval Skill

## Operational Workflow
1. **[Search]**: When user asks to find, search, or research an online topic, website, library, or API, use `web.searchWebAsync` to retrieve candidate URLs and snippets.
2. **[Inspect & Extract]**: For the most relevant URL(s), use `web.fetchUrlContentAsync` to fetch and parse the textual content.
3. **[Synthesize & Answer]**:
   - Synthesize the gathered facts into an accurate, objective, and well-structured summary.
   - Include direct markdown links to the sources (`[Site Name](https://...)`).
   - If user requests technical specifications, code examples, or documentation, verify them directly against the fetched official documentation.
4. **[Conclude]**: Present the synthesized findings clearly in `<final_response>`.

## Mandates
- Always prioritize official documentation and authoritative primary sources.
- Never guess URLs when you can search and verify them via `web.searchWebAsync`.
- If a target URL requires authentication or fails with bot-protection, clearly inform the user and suggest alternative verified sources.


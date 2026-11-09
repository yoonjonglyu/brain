---
name: web-research
version: 2.0.0
description: Search the live web, extract webpage contents, browse documentation, and synthesize structured research summaries.
tools: [web, file, editor]
tags: [web, search, url, browse, scrape, research, fetch, download, 검색, 웹, 웹사이트, 사이트, 인터넷, 문서, 리서치, 찾아, 요약]
---

# Web Research & Online Information Retrieval Skill

## Operational Workflow
1. **[Search]**: When user asks to find, search, or research an online topic, website, library, or API, you MUST call `web.searchWebAsync` in Pattern A (Execution Mode). Do NOT refuse or say you lack permission.
2. **[Inspect & Extract]**: For the most relevant candidate URL(s), call `web.fetchUrlContentAsync` to fetch and parse the textual content.
3. **[Synthesize & Answer]**:
   - Synthesize the gathered facts into an accurate, objective, and well-structured summary.
   - Include direct markdown links to the sources (`[Site Name](https://...)`).
   - If user requests technical specifications, code examples, or documentation, verify them directly against the fetched official documentation.
4. **[Conclude]**: Present the synthesized findings clearly in `<final_response>`.

## Concrete Tool Calling XML Patterns
Search the web:
```xml
<tool_call>
  <skill>web</skill>
  <skillName>searchWebAsync</skillName>
  <args>{"query": "ryuislabs", "limit": 5}</args>
</tool_call>
```

Fetch webpage contents:
```xml
<tool_call>
  <skill>web</skill>
  <skillName>fetchUrlContentAsync</skillName>
  <args>{"url": "https://ryuislabs.com", "maxLength": 4000}</args>
</tool_call>
```

## Mandates
- You HAVE full permission and active tools (`web.searchWebAsync`, `web.fetchUrlContentAsync`) to access and browse the web. Never claim you lack permission or network access when asked to search or summarize an online URL.
- Always prioritize official documentation and authoritative primary sources.
- Never guess URLs when you can search and verify them via `web.searchWebAsync`.
- If a target URL requires authentication or fails with bot-protection, clearly inform the user and suggest alternative verified sources.


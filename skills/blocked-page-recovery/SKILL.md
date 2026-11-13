---
name: blocked-page-recovery
version: 2.0.0
description: Recover HTTP 403/429 or paywalled web pages via Wayback Machine, archive.today snapshots, or public JSON APIs
tools: [web, shell, file]
tags: [web, 403, paywall, archive, wayback, recovery, 웹차단, 아카이브, 페이지복구]
---

# Blocked-Page Recovery

When `web.fetchUrlContentAsync` fails with HTTP 403/429, a bot-detection interstitial ("Just a moment..."), or a paywall, do **not** loop on the same blocked URL. Recover archived or alternative copies in order from cheapest to heaviest.

## Recovery Ladder
1. **Wayback Machine** — `archive.org/wayback/available` API (dated snapshot + timestamp)
2. **archive.today** — Domain rotation (`archive.ph` → `archive.md` → `archive.li` → `archive.is`)
3. **Jina Reader** — Only if `JINA_API_KEY` is configured (`https://r.jina.ai/{URL}`)
4. **API-First Pivot** — Check `/api/...`, `/graphql`, `.json`, `/feed`, `/rss`, or `/sitemap.xml` on the target host

Run the bundled Python 3 helper via `shell.executeCommandAsync`:
```bash
python skills/blocked-page-recovery/scripts/recover_page.py "https://example.com/blocked-article" --json --out .brain/scratch/recovered.html
```

## Example Brain Agent v2.0 Tool Call
```xml
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command": "python skills/blocked-page-recovery/scripts/recover_page.py \"https://example.com/article\" --json"}</args>
</tool_call>
```

## Provenance Rules
| Route | Provenance | How to Cite |
|---|---|---|
| Wayback / archive.today | `snapshot` | Explicitly include the snapshot timestamp/date (never present a snapshot as live). |
| Jina Reader / API JSON | `live` | Cite normally as live content. |

## Fake-Success Warnings
- **Google Cache (`webcache.googleusercontent.com`)** is dead and returns an interstitial. Never use it.
- **AMP caches (`*.cdn.ampproject.org`)** often return a redirect stub back to the blocked host.
- Always verify recovered body content with `file.readFileAsync` rather than trusting HTTP 200 alone.

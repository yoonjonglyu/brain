---
name: blocked-page-recovery
version: 2.1.0
description: Recover HTTP 403/429 or paywalled web pages via Wayback Machine, archive.today snapshots, or public JSON APIs
tools: [web, shell, file]
tags: [web, 403, paywall, archive, wayback, recovery, page-recovery]
---

# Blocked-Page Recovery

When a fetch hits HTTP 403/429, a bot-check interstitial, or a paywall, pivot through legitimate cached/public alternatives instead of looping on the blocked URL.

## Check First
- Confirm whether the failure is a rate limit, bot challenge, auth wall, or dead link before escalating.
- Try the cheapest legitimate alternative first: Wayback Machine → archive.today → configured Jina Reader → official public API/feed/JSON/sitemap.
- Verify recovered body text on disk rather than trusting HTTP 200 alone.

## Refuse Shortcuts
- Never attempt to bypass, solve, or automate CAPTCHAs or anti-bot challenges.
- Never use dead Google Cache (`webcache.googleusercontent.com`) or AMP stub redirects as valid fetches.
- Never cite an archived snapshot as live current content without its snapshot timestamp.

## Workflow
1. Run `python skills/blocked-page-recovery/scripts/recover_page.py "<url>" --json --out .brain/scratch/recovered.html`.
2. Inspect the recovered file to confirm actual article/doc body was captured.
3. Label provenance explicitly (`snapshot` with date vs. `live` API/reader).

## Required Evidence
- Exact recovery route used, HTTP status, and snapshot timestamp (if archived).
- Snippet or structural confirmation that the body is real content, not an interstitial.

See `references/brain-tool-examples.md` for Brain-specific tool call snippets.

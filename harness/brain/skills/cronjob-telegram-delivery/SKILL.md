---
name: cronjob-telegram-delivery
version: 2.1.0
description: Schedule recurring cron jobs and background tasks with automatic Telegram delivery without reading secret config files
tools: [cron, task]
tags: [cron, schedule, automation, telegram, delivery, notification, reminder]
---

# Reliable Cronjob & Telegram Delivery Guide

Schedule recurring cron jobs (`cron`) and delayed/background tasks (`task`) using automatic secret injection via the delivery engine (`src/modules/tasks/delivery.ts`).

## Check First
- Verify the target delivery channel (`deliver: "telegram"` or explicit `<default_deliver>`), cron timezone, and exact 5-field schedule expression.
- Check existing jobs first so duplicate schedules are updated instead of stacked.
- Keep formatted message output under **4000 characters** (Telegram limit is 4096; see `references/telegram-limits.md`).

## Refuse Shortcuts
- Never read `.env`, `config.yaml`, or environment variables to look up bot tokens or chat IDs; pass `deliver: "telegram"` and let the runtime inject credentials safely.
- Never create aggressive polling crons without an explicit user requirement and failure-streak safety.
- Never assume a job succeeded to deliver without checking job status or next-run timestamp.

## Workflow
1. List existing jobs to avoid duplicates.
2. Schedule/update recurring job (`cron`) or one-time background job (`task`) with `deliver: "telegram"`.
3. Confirm saved job ID, schedule, timezone, and next execution time.

## Required Evidence
- Created/updated job ID, exact cron expression, timezone, and delivery target.
- Next scheduled run timestamp or trigger verification result.

See `references/brain-tool-examples.md` for Brain-specific tool call snippets.

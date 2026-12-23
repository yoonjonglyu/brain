---
name: cronjob-telegram-delivery
version: 2.0.0
description: Schedule recurring cron jobs and background tasks with automatic Telegram delivery without reading secret config files
tools: [cron, task]
tags: [cron, schedule, automation, telegram, delivery, notification, reminder]
---

# Reliable Cronjob & Telegram Delivery Guide

This skill documents the canonical Brain Agent v2.0 patterns for scheduling recurring cron jobs (`cron`) and background/delayed tasks (`task`) with automatic Telegram delivery.

## Core Architectural Principles: Automatic Secret Injection

> [!IMPORTANT]
> **Never attempt to read `.env`, `config.yaml`, or system environment variables to find Telegram bot tokens or chat IDs.**
> The Brain delivery engine (`src/modules/tasks/delivery.ts`) automatically loads `gateway.telegram.botToken` and resolves active chat IDs securely from system configuration.
> Simply pass `deliver: "telegram"` (or `"telegram:<chat_id>"` if explicitly provided in `<runtime_environment default_deliver="..."/>`) in your `<args>`. Security guardrails (`path-guard`) strictly forbid reading `.env`.

| Parameter | Value | Rationale |
| :--- | :--- | :--- |
| `deliver` | `"telegram"` or `<default_deliver>` | Automatically binds system bot token and delivers output to Telegram without exposing credentials. |
| `schedule` | Standard 5-field cron (e.g. `"0 8 * * *"`) | Defines recurring execution schedule. |
| `prompt` | Clear autonomous instruction | Instruction executed by the background worker on schedule. |
| `script` | Optional script path | Deterministic execution option for fixed scripts. |

## Valid Brain Agent v2.0 Tool Call Patterns

### 1. Recurring Cron Job (`cron.scheduleCronAsync`)
```xml
<tool_call>
  <skill>cron</skill>
  <skillName>scheduleCronAsync</skillName>
  <args>{"name": "morning-briefing", "schedule": "0 8 * * *", "prompt": "Summarize today's key schedule and to-do items.", "deliver": "telegram"}</args>
</tool_call>
```

### 2. One-Time Delayed or Background Task (`task.enqueueTaskAsync`)
```xml
<tool_call>
  <skill>task</skill>
  <skillName>enqueueTaskAsync</skillName>
  <args>{"title": "Daily Summary Report", "prompt": "Summarize and report today's completed tasks.", "deliver": "telegram"}</args>
</tool_call>
```

### 3. Inspect, Update, or Remove Existing Cron Jobs
- List jobs: `<tool_call><skill>cron</skill><skillName>listCronJobsAsync</skillName><args>{}</args></tool_call>`
- Update job: `<tool_call><skill>cron</skill><skillName>updateCronJobAsync</skillName><args>{"idOrName": "<id-or-name>", "profileId": "chat"}</args></tool_call>`
- Trigger now: `<tool_call><skill>cron</skill><skillName>triggerCronJobAsync</skillName><args>{"idOrName": "<id-or-name>"}</args></tool_call>`
- Remove job: `<tool_call><skill>cron</skill><skillName>removeCronJobAsync</skillName><args>{"idOrName": "<id-or-name>"}</args></tool_call>`

## Telegram Formatting Constraints
- Maximum single Telegram message length is **4096 characters** (aim for <= 4000 characters or split cleanly). See `references/telegram-limits.md` for details.

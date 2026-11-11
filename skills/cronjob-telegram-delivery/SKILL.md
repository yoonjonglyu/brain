---
name: cronjob-telegram-delivery
version: 2.0.0
description: Configuration patterns, script authoring guidelines, and troubleshooting procedures for reliable Hermes cronjob delivery to Telegram.
tools: [cron, shell, task]
tags: [cron, telegram, scheduler, delivery, notification, script]
---

# Reliable Cronjob Telegram Delivery Guide

This skill documents proven patterns to ensure Hermes cronjobs (`cron` / `task` tools) **reliably deliver messages** to Telegram channels and private chats. It addresses encoding, thread isolation, length limits, and execution routing in headless environments.

## Core Architectural Principles: `no_agent: true` + Automatic Secret Injection

> [!IMPORTANT]
> **Never attempt to read `.env` or secret files to find the Telegram Bot Token.**
> The Brain delivery engine (`src/modules/tasks/delivery.ts`) already loads `gateway.telegram.botToken` securely from the system config.
> Simply specify `deliver: 'telegram'` or `deliver: 'telegram:<chat_id>'` in `cron.scheduleCronAsync`. Security guardrails (`path-guard`) strictly forbid reading `.env`.

| Setting | Value | Rationale |
| :--- | :--- | :--- |
| `deliver` | `'telegram'` or `'telegram:${CHAT_ID}'` | Automatically binds system bot tokens and dispatches via Telegram without exposing credentials. |
| `no_agent` | `true` | The script's stdout becomes the **exact message body** without LLM post-processing. Avoids encoding issues (e.g. cp949/utf-8) and prompt hallucinations. |
| `script` | `.py` or `.js` file | Uses **deterministic scripts** instead of conversational prompts. Fully reproducible, testable, and debuggable. |

## Tool Call Pattern: Scheduling with `cron.scheduleCronAsync`

When registering a recurring cron job for Telegram notifications, invoke the tool directly:

```xml
<tool_call>
  <tool_name>cron.scheduleCronAsync</tool_name>
  <parameters>
    <name>daily-briefing</name>
    <schedule>0 8 * * *</schedule>
    <prompt>오늘의 주요 일정과 핵심 개발 현황을 명확하게 요약해줘.</prompt>
    <deliver>telegram</deliver>
  </parameters>
</tool_call>
```

## Script Authoring Patterns

### 1. Basic Structure
```python
#!/usr/bin/env python3
import sys
import os
from pathlib import Path
from datetime import datetime, timezone, timedelta

UTC = timezone.utc

def truncate_for_telegram(text: str, max_len: int = 4000) -> str:
    """Safe truncation adhering to Telegram's 4096-character limit."""
    if len(text) <= max_len:
        return text
    return text[:max_len] + f"\n\n... (Truncated {len(text)} characters, see full file)"

def main():
    # 1. Collect or generate content
    content = "Scheduled automated report generated successfully."
    # 2. Enforce length limits
    content = truncate_for_telegram(content)
    # 3. stdout output = Telegram message payload
    print(content)

if __name__ == "__main__":
    main()
```

### 2. File-Reading Pattern (Daily Briefing)
```python
#!/usr/bin/env python3
import os
from pathlib import Path
from datetime import datetime

DIARY_DIR = Path(os.getenv("DIARY_DIR", "./reports"))
TODAY_STR = datetime.now().strftime("%Y-%m-%d")
BRIEFING_FILE = DIARY_DIR / f"{TODAY_STR}.md"

def main():
    if not BRIEFING_FILE.exists():
        print(f"Report file not found for today: {BRIEFING_FILE}")
        return
    with open(BRIEFING_FILE, "r", encoding="utf-8") as f:
        print(f.read().strip())

if __name__ == "__main__":
    main()
```

## Cronjob Creation & Management

```bash
# 1. Test script execution locally
python scripts/daily_briefing.py

# 2. Register scheduled cronjob
brain cron add \
  --name "daily-briefing" \
  --schedule "0 9 * * *" \
  --script "daily_briefing.py" \
  --no-agent true \
  --deliver "telegram:${TELEGRAM_CHAT_ID}"
```

# Brain XML Tool Call Examples (`cronjob-telegram-delivery`)

## Recurring Cron Job
```xml
<tool_call>
  <skill>cron</skill>
  <skillName>scheduleCronAsync</skillName>
  <args>{"name": "morning-briefing", "schedule": "0 8 * * *", "prompt": "Summarize today's key schedule and to-do items.", "deliver": "telegram"}</args>
</tool_call>
```

## One-Time Background Task
```xml
<tool_call>
  <skill>task</skill>
  <skillName>enqueueTaskAsync</skillName>
  <args>{"title": "Daily Summary Report", "prompt": "Summarize and report today's completed tasks.", "deliver": "telegram"}</args>
</tool_call>
```

## Manage Existing Jobs
- List jobs: `<tool_call><skill>cron</skill><skillName>listCronJobsAsync</skillName><args>{}</args></tool_call>`
- Update job: `<tool_call><skill>cron</skill><skillName>updateCronJobAsync</skillName><args>{"idOrName": "<id-or-name>", "profileId": "chat"}</args></tool_call>`
- Trigger now: `<tool_call><skill>cron</skill><skillName>triggerCronJobAsync</skillName><args>{"idOrName": "<id-or-name>"}</args></tool_call>`
- Remove job: `<tool_call><skill>cron</skill><skillName>removeCronJobAsync</skillName><args>{"idOrName": "<id-or-name>"}</args></tool_call>`

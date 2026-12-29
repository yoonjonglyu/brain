# Brain XML Tool Call Examples (`blocked-page-recovery`)

Run the bundled recovery helper:
```xml
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command": "python skills/blocked-page-recovery/scripts/recover_page.py \"https://example.com/article\" --json --out .brain/scratch/recovered.html"}</args>
</tool_call>
```

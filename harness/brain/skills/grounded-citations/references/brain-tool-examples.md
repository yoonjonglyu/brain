# Brain XML Tool Call Examples (`grounded-citations`)

Reset or inspect the citation ledger:
```xml
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command": "python skills/grounded-citations/scripts/sources.py reset"}</args>
</tool_call>
```

Verify a drafted report:
```xml
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command": "python skills/grounded-citations/scripts/sources.py verify report.md --strict --min-coverage 0.5"}</args>
</tool_call>
```

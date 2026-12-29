# Brain XML Tool Call Examples (`workflow-skill-creator`)

Create a new skill:
```xml
<tool_call>
  <skill>skill</skill>
  <skillName>createSkillAsync</skillName>
  <args>{"name": "my-workflow", "description": "Short trigger summary", "instructions": "..."}</args>
</tool_call>
```

Attach a bundled CLI helper script:
```xml
<tool_call>
  <skill>skill</skill>
  <skillName>writeSkillScriptAsync</skillName>
  <args>{"skillName": "my-workflow", "scriptName": "cli.py", "content": "..."}</args>
</tool_call>
```

Smoke-test the bundled script:
```xml
<tool_call>
  <skill>skill</skill>
  <skillName>runSkillScriptAsync</skillName>
  <args>{"skillName": "my-workflow", "scriptName": "cli.py", "args": ["--help"]}</args>
</tool_call>
```

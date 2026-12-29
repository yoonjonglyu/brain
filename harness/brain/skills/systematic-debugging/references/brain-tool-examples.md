# Brain XML Tool Call Examples (`systematic-debugging`)

Search call sites:
```xml
<tool_call>
  <skill>editor</skill>
  <skillName>grepSearchAsync</skillName>
  <args>{"query": "targetFunction", "searchPath": "src"}</args>
</tool_call>
```

Run verification command:
```xml
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command": "pnpm test"}</args>
</tool_call>
```

Patch targeted lines:
```xml
<tool_call>
  <skill>editor</skill>
  <skillName>replaceInFileAsync</skillName>
  <args>{"filePath": "src/example.ts", "targetContent": "oldLine", "replacementContent": "newLine"}</args>
</tool_call>
```

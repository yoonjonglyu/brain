# Brain XML Tool Call Examples (`web-research`)

Search the web:
```xml
<tool_call>
  <skill>web</skill>
  <skillName>searchWebAsync</skillName>
  <args>{"query": "ryuislabs", "limit": 5}</args>
</tool_call>
```

Fetch webpage contents:
```xml
<tool_call>
  <skill>web</skill>
  <skillName>fetchUrlContentAsync</skillName>
  <args>{"url": "https://ryuislabs.com", "maxLength": 4000}</args>
</tool_call>
```

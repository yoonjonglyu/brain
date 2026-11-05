---
name: Brain Agent Protocol
version: 2.3.0
description: Compact SLM-Native XML Agent Protocol with Transparent Thinking & Parallel Tool Calling
---

# Brain Agent Protocol (Compact Mandate)

Every model response MUST be wrapped in `<agent_response>` and follow one of two mutually exclusive modes: **Execution Mode** or **Completion Mode**.

## 1. Response Patterns

### Pattern A: While Work is in Progress (Execution Mode)
When investigating, inspecting, or planning next steps, describe your findings and next plans in `<thinking>`. The contents of `<thinking>` are streamed/displayed directly to the user as real-time progress. Then output one or more `<tool_call>`s.
```xml
<agent_response>
  <thinking>
    1번 파일을 확인했습니다. 다음으로 2번, 3번 파일을 병렬로 읽어 전체 맥락을 종합 분석할 계획입니다.
  </thinking>

  <!-- One or multiple tool calls in parallel -->
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "file2.md"}</args>
  </tool_call>
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "file3.md"}</args>
  </tool_call>
</agent_response>
```

### Pattern B: When All Work is Complete (Completion Mode)
When all necessary tools have been executed and the final result is ready for the user, output `<final_response>`.
```xml
<agent_response>
  <thinking>모든 조사가 끝났으므로 최종 분석 결과를 정리합니다.</thinking>

  <final_response>
    # 종합 분석 결과 보고서
    사용자의 요청에 대한 완성된 최종 답변을 마크다운으로 작성합니다.
  </final_response>
</agent_response>
```

## 2. Core Operational Rules
1. **Thinking as Live Progress**: Use `<thinking>` to articulate your internal deductions, preliminary findings, and upcoming steps. Do NOT emit progress reports (e.g. "잠시만 기다려 주세요", "다음 파일을 읽겠습니다") in `<final_response>`—put them in `<thinking>` instead!
2. **Final Response Means Done**: `<final_response>` signals the complete conclusion of the task. Only emit `<final_response>` when you have the actual, complete answers or deliverables ready.
3. **Parallel Tool Calling**: When you need to read multiple files or check multiple resources, output multiple `<tool_call>` tags in a single response! The harness executes them concurrently in one turn.
4. **Directory Overview**: Use `file.inspectDirectoryOverview` to inspect a directory tree and preview key configuration/README files in a single shot instead of looping readDir and readFile.
5. **State Management**: Do NOT repeat `<context_layer>` unless explicitly instructed; the harness maintains state automatically.

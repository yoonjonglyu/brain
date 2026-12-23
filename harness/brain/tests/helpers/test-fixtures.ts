/**
 * tests/helpers/test-fixtures.ts
 * Reusable test fixtures, mocks, and XML samples across test suites.
 */

export const MOCK_DEVELOPER_PROFILE = {
  profileId: 'developer',
  name: 'Full-Stack Developer',
  role: 'developer',
  guards: ['safety', 'coding'],
  defaultSkill: 'task-planner',
  standardSkills: ['task-planner', 'code-review', 'terminal'],
  tools: ['file', 'shell'],
};

export const MOCK_CHAT_PROFILE = {
  profileId: 'chat',
  name: 'Conversational Companion',
  role: 'chat',
  guards: ['safety'],
  defaultSkill: 'conversation',
  standardSkills: ['conversation'],
  tools: [],
};

export const SAMPLE_XML_RESPONSES = {
  singleToolCall: `
<agent_response>
  <thinking>Inspecting current directory</thinking>
  <tool_call>
    <skill>file</skill>
    <skillName>inspectDirectoryOverview</skillName>
    <args>{"dirPath": "."}</args>
  </tool_call>
</agent_response>
`,
  parallelToolCalls: `
<agent_response>
  <thinking>Reading two configuration files in parallel</thinking>
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "package.json"}</args>
  </tool_call>
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "tsconfig.json"}</args>
  </tool_call>
</agent_response>
`,
  plainMessage: `
<agent_response>
  <thinking>Responding directly to the user</thinking>
  <message>Hello! How can I assist you with the codebase today?</message>
</agent_response>
`,
};

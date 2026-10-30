// types/skill.d.ts
// Antigravity & Claude Code 표준 스킬 패키지 및 코어 아토믹 도구 타입 선언

export interface StandardSkillMetadata {
  name?: string;
  description?: string;
  version?: string;
  tools?: string[];
  tags?: string[];
  [key: string]: any;
}

export interface StandardSkill {
  name: string;
  description: string;
  version: string;
  tools: string[];
  tags: string[];
  instructions: string;
  skillDir: string;
  filePath: string;
}

export interface CoreToolParameterProperty {
  type: string;
  description?: string;
  enum?: string[];
  [key: string]: any;
}

export interface CoreToolParameters {
  type?: 'object';
  properties: Record<string, CoreToolParameterProperty>;
  required?: string[];
}

export interface CoreToolFunction {
  name: string;
  description: string;
  parameters: CoreToolParameters;
  handler?: (...args: any[]) => Promise<any> | any;
}

export interface CoreTool {
  name: string;
  description: string;
  functions: CoreToolFunction[];
}

export interface ToolResult {
  request_id?: string;
  skill: string;
  skillName: string;
  success: boolean;
  output: string;
  summary?: string;
  errorType?: string;
  error?: string;
  hint?: string;
  tokens_used?: number;
  execution_ms?: number;
}

export interface ToolCall {
  skill: string;
  skillName: string;
  parameters: Record<string, any>;
  requestId?: string;
}


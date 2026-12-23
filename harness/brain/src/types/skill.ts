// src/types/skill.ts
// Standard Skill Packages & Core Atomic Tool Types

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
  scripts?: string[];
  references?: string[];
  extraMetadata?: Record<string, any>;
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

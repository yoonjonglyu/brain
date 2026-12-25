// src/core/engine/harness2-spec.ts
// Google Research Harness² Architecture: 8 Editable Harness Components (c1..c8)
// & "Omitted-is-Inherited" Differential Inheritance Engine

import { escapeXml } from '../../protocol/parser.js';
import type { AgentProfile, SessionContext } from 'types';

export interface HarnessSpecData {
  c1_prompt?: string;
  c2_guards?: string[];
  c3_memory?: Record<string, any>;
  c4_skills?: string[];
  c5_tool_guidance?: string;
  c6_scripts?: string[];
  c7_subagents?: string[];
  c8_plugins?: string[];
  metadata?: Record<string, any>;
}

export class HarnessSpec {
  public c1_prompt: string;
  public c2_guards: string[];
  public c3_memory: Record<string, any>;
  public c4_skills: string[];
  public c5_tool_guidance: string;
  public c6_scripts: string[];
  public c7_subagents: string[];
  public c8_plugins: string[];
  public metadata: Record<string, any>;

  public static SUPPORTED_COMPONENTS: string[] = [
    'c1_prompt',
    'c2_guards',
    'c3_memory',
    'c4_skills',
    'c5_tool_guidance',
    'c6_scripts',
    'c7_subagents',
    'c8_plugins',
  ];

  constructor(data: HarnessSpecData = {}) {
    this.c1_prompt = data.c1_prompt || '';
    this.c2_guards = Array.isArray(data.c2_guards) ? [...data.c2_guards] : [];
    this.c3_memory = data.c3_memory ? { ...data.c3_memory } : { working_memory: [], chat_summary: '' };
    this.c4_skills = Array.isArray(data.c4_skills) ? [...data.c4_skills] : [];
    this.c5_tool_guidance = data.c5_tool_guidance || '';
    this.c6_scripts = Array.isArray(data.c6_scripts) ? [...data.c6_scripts] : [];
    this.c7_subagents = Array.isArray(data.c7_subagents) ? [...data.c7_subagents] : [];
    this.c8_plugins = Array.isArray(data.c8_plugins) ? [...data.c8_plugins] : [];
    this.metadata = data.metadata ? { ...data.metadata } : { version: '2.0.0', scope: 'base' };
  }

  /**
   * Converts an existing Brain Profile object into a HarnessSpec.
   */
  static fromProfile(profile: Partial<AgentProfile> = {}, context: Partial<SessionContext> = {}): HarnessSpec {
    return new HarnessSpec({
      c1_prompt: profile.description || 'Enterprise Assistant Agent',
      c2_guards: profile.guards || ['agent'],
      c3_memory: context.layer || { working_memory: [], chat_summary: '' },
      c4_skills: profile.skills || ['file', 'shell'],
      c5_tool_guidance: 'Prefer safe, non-destructive tool calls. Inspect parameters before execution.',
      c6_scripts: [],
      c7_subagents: [],
      c8_plugins: ['output-interceptor'],
      metadata: {
        profileId: profile.profileId || 'developer',
        role: profile.role || profile.profileId || 'developer',
        scope: 'base',
        inheritedAt: new Date().toISOString(),
      },
    });
  }

  /**
   * Composes a delta onto the base harness following the "Omitted-is-Inherited" principle.
   * Components omitted from the delta inherit directly from the base harness.
   */
  static inherit(baseSpec?: HarnessSpec, delta: HarnessSpecData = {}): HarnessSpec {
    const base = baseSpec || new HarnessSpec();

    const merged = new HarnessSpec({
      c1_prompt: delta.c1_prompt !== undefined ? delta.c1_prompt : base.c1_prompt,
      c2_guards: delta.c2_guards !== undefined
        ? Array.from(new Set([...base.c2_guards, ...delta.c2_guards]))
        : [...base.c2_guards],
      c3_memory: delta.c3_memory !== undefined
        ? { ...base.c3_memory, ...delta.c3_memory }
        : { ...base.c3_memory },
      c4_skills: delta.c4_skills !== undefined
        ? Array.from(new Set([...base.c4_skills, ...delta.c4_skills]))
        : [...base.c4_skills],
      c5_tool_guidance: delta.c5_tool_guidance !== undefined
        ? `${base.c5_tool_guidance}\n${delta.c5_tool_guidance}`.trim()
        : base.c5_tool_guidance,
      c6_scripts: delta.c6_scripts !== undefined
        ? [...base.c6_scripts, ...delta.c6_scripts]
        : [...base.c6_scripts],
      c7_subagents: delta.c7_subagents !== undefined
        ? [...base.c7_subagents, ...delta.c7_subagents]
        : [...base.c7_subagents],
      c8_plugins: delta.c8_plugins !== undefined
        ? Array.from(new Set([...base.c8_plugins, ...delta.c8_plugins]))
        : [...base.c8_plugins],
      metadata: {
        ...base.metadata,
        ...(delta.metadata || {}),
        scope: delta.metadata?.scope || 'refined',
        derivedAt: new Date().toISOString(),
      },
    });

    return merged;
  }

  /**
   * Serializes into standard guideline XML text for LLM prompt injection.
   */
  toSystemPromptSection(): string {
    let section = `\n<harness2_specification version="${escapeXml(String(this.metadata?.version || '2.0.0'))}">\n`;
    if (this.c1_prompt) {
      section += `  <system_role>${escapeXml(this.c1_prompt)}</system_role>\n`;
    }
    if (this.c2_guards.length > 0) {
      section += `  <guardrails>${escapeXml(this.c2_guards.join(', '))}</guardrails>\n`;
    }
    if (this.c5_tool_guidance) {
      section += `  <tool_guidance>\n${escapeXml(this.c5_tool_guidance)}\n  </tool_guidance>\n`;
    }
    if (this.c4_skills.length > 0) {
      section += `  <available_skills>${escapeXml(this.c4_skills.join(', '))}</available_skills>\n`;
    }
    const workingMem = Array.isArray(this.c3_memory?.working_memory)
      ? this.c3_memory.working_memory.filter((m: unknown) => m !== null && m !== undefined && String(m).trim()).slice(0, 4)
      : [];
    if (workingMem.length > 0) {
      section += `  <memory_hints>\n${workingMem.map((m: unknown) => `    - ${escapeXml(String(m).slice(0, 140))}`).join('\n')}\n  </memory_hints>\n`;
    }
    if (this.c6_scripts.length > 0) {
      section += `  <scripts>${escapeXml(this.c6_scripts.join(', '))}</scripts>\n`;
    }
    if (this.c7_subagents.length > 0) {
      section += `  <subagents>${escapeXml(this.c7_subagents.join(', '))}</subagents>\n`;
    }
    if (this.c8_plugins.length > 0) {
      section += `  <plugins>${escapeXml(this.c8_plugins.join(', '))}</plugins>\n`;
    }
    section += `</harness2_specification>\n`;
    return section;
  }
}

export default HarnessSpec;

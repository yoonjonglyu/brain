// core/harness2-spec.js
// Google Research Harness² Architecture: 8 Editable Harness Components (c1..c8)
// & "Omitted-is-Inherited" Differential Inheritance Engine

'use strict';

/**
 * Harness² 8 Editable Components Specification:
 * - c1: System Prompt (시스템 지침 및 페르소나 정의)
 * - c2: Guardrails (보안, 제약 조건, 위험 작업 차단)
 * - c3: Memory (작업 지속성, 장기 메모리, 워킹 메모리)
 * - c4: Skills (실행 가능한 도구/스킬 모듈 집합)
 * - c5: Tool Guidance (도구 호출 요령 및 파라미터 지침)
 * - c6: Scripts (환경 전처리/후처리 실행 스크립트)
 * - c7: Subagents (위임 가능한 보조 에이전트 선언)
 * - c8: Plugins (실행 전후 라이프사이클 훅 및 인터셉터)
 */
class HarnessSpec {
  constructor(data = {}) {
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
   * Brain의 기존 프로파일(Profile) 객체로부터 HarnessSpec으로 변환합니다.
   * @param {Object} profile - profiles/*.json
   * @param {Object} context - 세션 컨텍스트
   */
  static fromProfile(profile = {}, context = {}) {
    return new HarnessSpec({
      c1_prompt: profile.description || 'Enterprise Assistant Agent',
      c2_guards: profile.guards || ['safety'],
      c3_memory: context.layer || { working_memory: [], chat_summary: '' },
      c4_skills: profile.skills || ['file', 'shell'],
      c5_tool_guidance: 'Prefer safe, non-destructive tool calls. Inspect parameters before execution.',
      c6_scripts: [],
      c7_subagents: [],
      c8_plugins: ['output-interceptor'],
      metadata: {
        profileId: profile.profileId || 'developer',
        role: profile.role || 'coder',
        scope: 'base',
        inheritedAt: new Date().toISOString(),
      },
    });
  }

  /**
   * "Omitted-is-Inherited" 원칙에 따라 베이스 하네스로부터 차분(Delta)을 합성합니다.
   * Delta에 명시되지 않은 컴포넌트는 베이스 하네스의 값을 그대로 상속합니다.
   *
   * @param {HarnessSpec} baseSpec - 상속할 원본 베이스 하네스
   * @param {Object} delta - 수정/오버라이드할 컴포넌트 정의
   * @returns {HarnessSpec} 정제 합성된 새 하네스 인스턴스
   */
  static inherit(baseSpec, delta = {}) {
    if (!baseSpec) baseSpec = new HarnessSpec();

    const merged = new HarnessSpec({
      c1_prompt: delta.c1_prompt !== undefined ? delta.c1_prompt : baseSpec.c1_prompt,
      c2_guards: delta.c2_guards !== undefined
        ? Array.from(new Set([...baseSpec.c2_guards, ...delta.c2_guards]))
        : [...baseSpec.c2_guards],
      c3_memory: delta.c3_memory !== undefined
        ? { ...baseSpec.c3_memory, ...delta.c3_memory }
        : { ...baseSpec.c3_memory },
      c4_skills: delta.c4_skills !== undefined
        ? Array.from(new Set([...baseSpec.c4_skills, ...delta.c4_skills]))
        : [...baseSpec.c4_skills],
      c5_tool_guidance: delta.c5_tool_guidance !== undefined
        ? `${baseSpec.c5_tool_guidance}\n${delta.c5_tool_guidance}`.trim()
        : baseSpec.c5_tool_guidance,
      c6_scripts: delta.c6_scripts !== undefined
        ? [...baseSpec.c6_scripts, ...delta.c6_scripts]
        : [...baseSpec.c6_scripts],
      c7_subagents: delta.c7_subagents !== undefined
        ? [...baseSpec.c7_subagents, ...delta.c7_subagents]
        : [...baseSpec.c7_subagents],
      c8_plugins: delta.c8_plugins !== undefined
        ? Array.from(new Set([...baseSpec.c8_plugins, ...delta.c8_plugins]))
        : [...baseSpec.c8_plugins],
      metadata: {
        ...baseSpec.metadata,
        ...(delta.metadata || {}),
        scope: delta.metadata?.scope || 'refined',
        derivedAt: new Date().toISOString(),
      },
    });

    return merged;
  }

  /**
   * LLM 프롬프트에 주입할 표준 가이드라인 텍스트로 직렬화합니다.
   */
  toSystemPromptSection() {
    let section = `\n<harness2_specification version="${this.metadata.version}">\n`;
    if (this.c1_prompt) {
      section += `  <system_role>${this.c1_prompt}</system_role>\n`;
    }
    if (this.c2_guards.length > 0) {
      section += `  <guardrails>${this.c2_guards.join(', ')}</guardrails>\n`;
    }
    if (this.c5_tool_guidance) {
      section += `  <tool_guidance>\n${this.c5_tool_guidance}\n  </tool_guidance>\n`;
    }
    if (this.c4_skills.length > 0) {
      section += `  <available_skills>${this.c4_skills.join(', ')}</available_skills>\n`;
    }
    section += `</harness2_specification>\n`;
    return section;
  }
}

HarnessSpec.SUPPORTED_COMPONENTS = [
  'c1_prompt',
  'c2_guards',
  'c3_memory',
  'c4_skills',
  'c5_tool_guidance',
  'c6_scripts',
  'c7_subagents',
  'c8_plugins',
];

HarnessSpec.HarnessSpec = HarnessSpec;
module.exports = HarnessSpec;

// core/harness2-loop.ts
// Google Research Harness² Architecture: Task-Level Recursion
// Propose - Probe - Compose (PPC) Contrastive Refinement Engine

import logger from '../../infra/log';
import HarnessSpec, { HarnessSpecData } from './harness2-spec';
import domainLibrary, { DomainLibrary } from '../memory/domain-library';
import type { Session, EngineResult } from 'types';

export interface ProposeResult {
  domain: string;
  invariantCandidate: HarnessSpec;
  domainCandidate: HarnessSpec;
}

export interface ProbeResult {
  candidateType: string;
  safetyScore: number;
  specificityScore: number;
  totalScore: number;
  evidence: string;
}

export type HarnessExecutorFn = (session: Session, refinedHarness: HarnessSpec, prompt: string) => Promise<EngineResult>;

export class Harness2Loop {
  public recursionDepth: number;
  public domainLibrary: DomainLibrary;

  constructor(options: { recursionDepth?: number } = {}) {
    this.recursionDepth = options.recursionDepth || 1; // k=1 (단일 스텝 기본)
    this.domainLibrary = domainLibrary;
  }

  /**
   * 1. Propose: 베이스 하네스로부터 Invariant(불변) 및 Domain(도메인 특화) 후보 하네스를 도출합니다.
   */
  propose(baseHarness: HarnessSpec, taskPrompt: string): ProposeResult {
    const domain = this.domainLibrary.detectDomain(taskPrompt);
    logger.info(`[Harness² Propose] Generating candidate harnesses for domain: [${domain}]`);

    // (A) Invariant Candidate: 안전성, 회귀 방지, 도구 에러 방어 강화
    const invariantDelta: HarnessSpecData = {
      c2_guards: ['safety', 'coding'],
      c5_tool_guidance: '[Invariant Rules] 1. Always inspect parameters before file write/execution. 2. Verify all outputs with assertions. 3. Avoid destructive actions.',
      metadata: {
        candidateType: 'invariant',
        domain,
      },
    };
    const invariantCandidate = HarnessSpec.inherit(baseHarness, invariantDelta);

    // (B) Domain-Specific Candidate: 도메인 라이브러리 교훈 및 도메인 특화 스킬 주입
    const domainGuidance = this.domainLibrary.exportToolGuidanceForHarness(domain);
    const domainDelta: HarnessSpecData = {
      c1_prompt: `${baseHarness.c1_prompt}\n(Domain Expert Focus: ${domain})`,
      c5_tool_guidance: domainGuidance || `[Domain Rules - ${domain}] Focus on robust idioms and best practices.`,
      metadata: {
        candidateType: 'domain',
        domain,
      },
    };

    if (domain === '3d-graphics') {
      domainDelta.c4_skills = ['blender', 'file', 'shell'];
    }

    const domainCandidate = HarnessSpec.inherit(baseHarness, domainDelta);

    return {
      domain,
      invariantCandidate,
      domainCandidate,
    };
  }

  /**
   * 2. Probe: 후보 하네스에 대한 사전 탐침(Pre-evaluation/Probe Rollout) 수행
   */
  probe(candidate: HarnessSpec, _taskPrompt: string): ProbeResult {
    let safetyScore = 0.5;
    let specificityScore = 0.5;

    // 가드레일 및 도구 지침 유무 평가
    if (candidate.c2_guards.length >= 2) safetyScore += 0.3;
    if (candidate.c5_tool_guidance.includes('Invariant Rules')) safetyScore += 0.2;

    // 도메인 지침 적합성 평가
    const domain = candidate.metadata.domain;
    if (candidate.c5_tool_guidance.includes(`Domain Lessons - ${domain}`)) {
      specificityScore += 0.4;
    }
    if (domain === '3d-graphics' && candidate.c4_skills.includes('blender')) {
      specificityScore += 0.3;
    }

    const totalScore = (safetyScore * 0.4) + (specificityScore * 0.6);

    logger.debug(`[Harness² Probe] Candidate [${candidate.metadata.candidateType}] evaluated: score=${totalScore.toFixed(2)}`);
    return {
      candidateType: candidate.metadata.candidateType,
      safetyScore,
      specificityScore,
      totalScore,
      evidence: `Probe rollout completed for ${candidate.metadata.candidateType}. Safety: ${safetyScore}, Specificity: ${specificityScore}`,
    };
  }

  /**
   * 3. Compose: 대조 기반 합성 (Contrastive Composition)
   */
  compose(
    baseHarness: HarnessSpec,
    invariantCandidate: HarnessSpec,
    domainCandidate: HarnessSpec,
    probeResults: Record<string, ProbeResult> = {}
  ): HarnessSpec {
    logger.info(`[Harness² Compose] Performing contrastive synthesis between Invariant and Domain candidates...`);

    const composedDelta: HarnessSpecData = {
      // Invariant의 가드레일 채택
      c2_guards: Array.from(new Set([...invariantCandidate.c2_guards, ...domainCandidate.c2_guards])),
      // Domain의 스킬 및 프롬프트 채택
      c1_prompt: domainCandidate.c1_prompt,
      c4_skills: Array.from(new Set([...invariantCandidate.c4_skills, ...domainCandidate.c4_skills])),
      // 도구 지침은 두 후보의 핵심 규칙을 결합
      c5_tool_guidance: `${invariantCandidate.c5_tool_guidance}\n\n${domainCandidate.c5_tool_guidance}`.trim(),
      metadata: {
        scope: 'harness2-composed',
        composedFrom: ['invariant', 'domain'],
        probeScores: probeResults,
        composedAt: new Date().toISOString(),
      },
    };

    const finalHarness = HarnessSpec.inherit(baseHarness, composedDelta);
    logger.info(`[Harness² Compose] Final refined harness successfully synthesized.`);
    return finalHarness;
  }

  /**
   * 엔드투엔드 Task-Level Recursion: Propose -> Probe -> Compose -> Run
   */
  async runWithRefinedHarness(session: Session, taskPrompt: string, executor: HarnessExecutorFn): Promise<EngineResult> {
    // 1. 세션의 기본 프로파일로부터 베이스 하네스 추출
    const baseHarness = HarnessSpec.fromProfile(session.profile, session.context);

    // 2. Propose (후보 생성)
    const { domain, invariantCandidate, domainCandidate } = this.propose(baseHarness, taskPrompt);

    // 3. Probe (탐침 평가)
    const probeInv = this.probe(invariantCandidate, taskPrompt);
    const probeDom = this.probe(domainCandidate, taskPrompt);

    // 4. Compose (대조 기반 합성)
    const refinedHarness = this.compose(baseHarness, invariantCandidate, domainCandidate, {
      invariant: probeInv,
      domain: probeDom,
    });

    // 5. 실행 (Harness 주입)
    const startTime = Date.now();
    let result: EngineResult;
    let toolExecutionLog: any[] = [];

    try {
      result = await executor(session, refinedHarness, taskPrompt);
      if (Array.isArray(result?.history)) {
        toolExecutionLog = result.history
          .filter((h: any) => typeof h.input === 'string' && h.input.includes('<tool_call'))
          .map((h: any) => ({
            input: h.input,
            output: h.output,
            success: typeof h.output === 'string' && h.output.includes('status="success"'),
          }));
      }
    } catch (err: any) {
      result = {
        output: `❌ 실행 오류: ${err.message}`,
        stats: { apiCalls: 0, tokens: 0 },
        error: err,
      };
    }

    // 6. Experience Reflector: 실행 결과를 도메인 라이브러리에 성찰 축적
    try {
      this.domainLibrary.reflect({
        taskPrompt,
        resultOutput: result.output || '',
        toolCalls: toolExecutionLog,
        success: !result.error,
        domain,
      });

      // Google Research Harness²: LLM 기반 생성적 귀납 성찰 백그라운드 수행
      if (typeof this.domainLibrary.reflectGenerativeAsync === 'function') {
        void this.domainLibrary.reflectGenerativeAsync({
          taskPrompt,
          resultOutput: result.output || '',
          toolCalls: toolExecutionLog,
          success: !result.error,
          domain,
        }).catch((err: any) => {
          logger.debug(`[Harness² Loop] Async generative reflection notice: ${err.message}`);
        });
      }
    } catch (reflectErr: any) {
      logger.warn(`[Harness² Loop] Reflection warning: ${reflectErr.message}`);
    }

    if (result.stats) {
      result.stats.harness2 = {
        domain,
        refined: true,
        durationMs: Date.now() - startTime,
      };
    }

    return result;
  }
}

const defaultHarnessLoop = new Harness2Loop();
(defaultHarnessLoop as any).default = defaultHarnessLoop;
(defaultHarnessLoop as any).Harness2Loop = Harness2Loop;
(defaultHarnessLoop as any).harness2Loop = defaultHarnessLoop;
export default defaultHarnessLoop;
module.exports = defaultHarnessLoop;

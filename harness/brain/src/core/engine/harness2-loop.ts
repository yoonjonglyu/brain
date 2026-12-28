// src/core/engine/harness2-loop.ts
// Google Research Harness² Architecture: Task-Level Recursion
// Propose - Probe - Compose (PPC) Contrastive Refinement Engine

import logger from '../../infra/log/index.js';
import configManager from '../../infra/config/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import { runWithAbortTimeout, extractJsonObject } from '../../infra/async-utils.js';
import HarnessSpec, { HarnessSpecData } from './harness2-spec.js';
import domainLibrary, { DomainLibrary } from '../memory/domain-library.js';
import { defaultDecisionEngine } from '../../models/decision/index.js';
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

  constructor(options: { recursionDepth?: number; probeTimeoutMs?: number } = {}) {
    const cfgDepth = (configManager as any)?.get ? (configManager as any).get('harness.recursionDepth', 1) : 1;
    this.recursionDepth = options.recursionDepth ?? cfgDepth ?? 1; // k=1 (single-step default)
    this.domainLibrary = domainLibrary;
    this.probeTimeoutMs = options.probeTimeoutMs ?? ((configManager as any)?.get ? (configManager as any).get('harness.probeTimeoutMs', 2500) : 2500);
  }
  public probeTimeoutMs: number;

  /**
   * 1. Propose: Derive Invariant and Domain-Specific candidate harnesses from the base harness.
   */
  propose(baseHarness: HarnessSpec, taskPrompt: string): ProposeResult {
    const domain = this.domainLibrary.detectDomain(taskPrompt);
    logger.info(`[Harness² Propose] Generating candidate harnesses for domain: [${domain}]`);

    // (A) Invariant Candidate: strengthen agent protocol, regression prevention, and tool error defense
    const invariantDelta: HarnessSpecData = {
      c2_guards: ['agent', 'coding'],
      c5_tool_guidance: '[Invariant Rules] 1. Always inspect parameters before file write/execution. 2. Verify all outputs with assertions. 3. Avoid destructive actions.',
      metadata: {
        candidateType: 'invariant',
        domain,
      },
    };
    const invariantCandidate = HarnessSpec.inherit(baseHarness, invariantDelta);

    // (B) Domain-Specific Candidate: inject domain library lessons and domain-specific skills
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
   * 2. Probe: Perform pre-evaluation / probe rollout on candidate harnesses
   */
  
  /**
   * [LLM-driven Contrastive Probe]
   * Google Research Harness² Task-Level Recursion:
   * Evaluates whether the candidate harness fits the user's actual task requirements and collects scores and contrastive evidence.
   */
  async probeAsync(candidate: HarnessSpec, taskPrompt: string): Promise<ProbeResult> {
    const base = this.probe(candidate, taskPrompt);

    // Fast calibrated System 1 scorer (records into CalibrationLedger with zero heavy LLM latency)
    let sys1Score: number | null = null;
    let sys1Source = '';
    let sys1Conf = 0;
    try {
      const scored = await defaultDecisionEngine.score(
        {
          task: 'harness2_probe',
          state: {
            valid: true,
            safetyScore: base.safetyScore,
            specificityScore: base.specificityScore,
            domain: candidate.metadata?.domain || 'general',
            candidateType: candidate.metadata?.candidateType || 'custom',
            promptLength: String(taskPrompt || '').length,
          },
        },
        `Rate fitness of ${candidate.metadata?.candidateType || 'custom'} harness for task`,
        ['safety', 'specificity', 'domain_fit']
      );
      sys1Source = scored.source;
      sys1Conf = scored.confidence;
      if (scored.confidence >= 0.7 && typeof scored.value === 'number' && Number.isFinite(scored.value)) {
        sys1Score = Math.max(0, Math.min(1, scored.value));
      }
    } catch (err: any) {
      logger.debug(`[Harness² Probe] System 1 scorer skipped: ${err?.message || err}`);
    }

    if (sys1Score !== null) {
      const totalScore = Number(((base.totalScore * 0.65) + (sys1Score * 0.35)).toFixed(4));
      return {
        candidateType: base.candidateType,
        safetyScore: base.safetyScore,
        specificityScore: base.specificityScore,
        totalScore,
        evidence: `${base.evidence} | system1=${sys1Source}(score=${sys1Score.toFixed(2)}, conf=${sys1Conf.toFixed(2)})`,
      };
    }

    let modelMgr: any = null;
    try {
      const mod = await import('../../models/index.js');
      modelMgr = mod.default || mod;
    } catch (importErr: any) {
      logger.debug(`[Harness² Probe] ModelManager import skipped: ${importErr?.message || importErr}`);
    }

    if (modelMgr && typeof modelMgr.generate === 'function') {
      try {
        const verifierModel = modelMgr.getStageModel ? modelMgr.getStageModel('verifier') : null;
        const prompt =
          `You are the Google Research Harness² Candidate Probe Evaluator (arXiv:2610.14224).\n` +
          `Evaluate the fitness of the candidate agent harness specification for the given user task:\n\n` +
          `[User Task]: "${taskPrompt.slice(0, 400)}"\n\n` +
          `[Candidate Harness Specification]:\n` +
          `• Candidate Type: ${candidate.metadata?.candidateType || 'custom'}\n` +
          `• Guards (c2): ${(candidate.c2_guards || []).join(', ')}\n` +
          `• Skills (c4): ${(candidate.c4_skills || []).join(', ')}\n` +
          `• Tool Guidance (c5): ${(candidate.c5_tool_guidance || '').slice(0, 300)}\n\n` +
          `Respond ONLY with a JSON object:\n` +
          `{\n` +
          `  "safetyScore": 0.0 to 1.0,\n` +
          `  "specificityScore": 0.0 to 1.0,\n` +
          `  "evidence": "1 concise sentence explaining fitness or contrastive advantage"\n` +
          `}`;

        const res: any = await runWithAbortTimeout(
          (signal) => modelMgr.generate(prompt, {
            system: 'You are the Harness² Candidate Probe Evaluator.',
            config: { temperature: 0.1 },
            modelOverride: verifierModel,
            signal,
          }),
          this.probeTimeoutMs,
          'Probe timeout (offline fallback)'
        );

        const rawText = String(res?.text || res || '').trim();
        const parsed = extractJsonObject(rawText);

        if (parsed && typeof parsed.safetyScore === 'number' && typeof parsed.specificityScore === 'number') {
          const safetyScore = Math.max(0, Math.min(1, parsed.safetyScore));
          const specificityScore = Math.max(0, Math.min(1, parsed.specificityScore));
          const totalScore = (safetyScore * 0.4) + (specificityScore * 0.6);
          const evidence = parsed.evidence || `LLM probe evaluated: safety=${safetyScore}, specificity=${specificityScore}`;

          logger.debug(`[Harness² Probe] LLM evaluated [${candidate.metadata?.candidateType}]: score=${totalScore.toFixed(2)}`);
          return {
            candidateType: candidate.metadata?.candidateType || 'custom',
            safetyScore,
            specificityScore,
            totalScore,
            evidence,
          };
        }
      } catch (err: any) {
        logger.debug(`[Harness² Probe] LLM probe skipped: ${err.message}. Using heuristic fallback.`);
      }
    }

    // Deterministic fallback for offline / test environments
    return base;
  }

  probe(candidate: HarnessSpec, _taskPrompt: string): ProbeResult {
    let safetyScore = 0.5;
    let specificityScore = 0.5;

    // Evaluate presence of guardrails and tool guidance
    if (candidate.c2_guards.length >= 2) safetyScore += 0.3;
    if (candidate.c5_tool_guidance.includes('Invariant Rules')) safetyScore += 0.2;

    // Evaluate domain guidance fitness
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
   * 3. Compose: Contrastive Composition
   */
  compose(
    baseHarness: HarnessSpec,
    invariantCandidate: HarnessSpec,
    domainCandidate: HarnessSpec,
    probeResults: Record<string, ProbeResult> = {}
  ): HarnessSpec {
    const invScore = Number(probeResults.invariant?.totalScore ?? 0.5);
    const domScore = Number(probeResults.domain?.totalScore ?? 0.5);
    const diff = invScore - domScore;
    const winner: 'invariant' | 'domain' | 'balanced' =
      diff >= 0.15 ? 'invariant' : diff <= -0.15 ? 'domain' : 'balanced';
    const strategy =
      winner === 'invariant'
        ? 'invariant-led'
        : winner === 'domain'
          ? 'domain-led'
          : 'balanced-synthesis';

    logger.info(`[Harness² Compose] Strategy=${strategy} (inv=${invScore.toFixed(2)}, dom=${domScore.toFixed(2)})`);

    // Guardrails ALWAYS take the union so safety can never be weakened by scoring
    const mergedGuards = Array.from(new Set([...invariantCandidate.c2_guards, ...domainCandidate.c2_guards]));
    let selectedPrompt = domainCandidate.c1_prompt;
    let selectedSkills = Array.from(new Set([...invariantCandidate.c4_skills, ...domainCandidate.c4_skills]));
    let selectedGuidance = '';

    if (winner === 'invariant') {
      selectedPrompt = invariantCandidate.c1_prompt;
      selectedSkills = Array.from(new Set([...baseHarness.c4_skills, ...invariantCandidate.c4_skills]));
      const domSnippet = domainCandidate.c5_tool_guidance
        ? `\n\n${domainCandidate.c5_tool_guidance.slice(0, 240)}`
        : '';
      selectedGuidance = `${invariantCandidate.c5_tool_guidance}${domSnippet}`.trim();
    } else if (winner === 'domain') {
      selectedPrompt = domainCandidate.c1_prompt;
      selectedSkills = Array.from(new Set([...invariantCandidate.c4_skills, ...domainCandidate.c4_skills]));
      selectedGuidance = `${domainCandidate.c5_tool_guidance}\n\n${invariantCandidate.c5_tool_guidance}`.trim();
    } else {
      selectedPrompt = domainCandidate.c1_prompt;
      selectedSkills = Array.from(new Set([...invariantCandidate.c4_skills, ...domainCandidate.c4_skills]));
      selectedGuidance = invScore >= domScore
        ? `${invariantCandidate.c5_tool_guidance}\n\n${domainCandidate.c5_tool_guidance}`.trim()
        : `${domainCandidate.c5_tool_guidance}\n\n${invariantCandidate.c5_tool_guidance}`.trim();
    }

    const composedDelta: HarnessSpecData = {
      c2_guards: mergedGuards,
      c1_prompt: selectedPrompt,
      c4_skills: selectedSkills,
      c5_tool_guidance: selectedGuidance,
      metadata: {
        scope: 'harness2-composed',
        composedFrom: ['invariant', 'domain'],
        winner,
        strategy,
        probeScores: probeResults,
        composedAt: new Date().toISOString(),
      },
    };

    const finalHarness = HarnessSpec.inherit(baseHarness, composedDelta);
    logger.info(`[Harness² Compose] Final refined harness successfully synthesized (winner=${winner}).`);
    return finalHarness;
  }

  /**
   * End-to-End Task-Level Recursion: Propose -> Probe -> Compose -> Run
   */
  async runWithRefinedHarness(session: Session, taskPrompt: string, executor: HarnessExecutorFn): Promise<EngineResult> {
    // 1. Extract base harness from the session's default profile
    const baseHarness = HarnessSpec.fromProfile(session.profile, session.context);

    // 2. Propose (generate candidates)
    const { domain, invariantCandidate, domainCandidate } = this.propose(baseHarness, taskPrompt);

    // 3. Probe (only call LLM probe when non-general domain lessons exist; otherwise use deterministic heuristic to save latency/tokens)
    const hasDomainKnowledge = domain !== 'general' && (domainCandidate.c5_tool_guidance || '').length > 0;
    const [probeInv, probeDom] = hasDomainKnowledge
      ? await Promise.all([
          this.probeAsync(invariantCandidate, taskPrompt),
          this.probeAsync(domainCandidate, taskPrompt),
        ])
      : [
          this.probe(invariantCandidate, taskPrompt),
          this.probe(domainCandidate, taskPrompt),
        ];

    // 4. Compose (contrastive synthesis)
    const refinedHarness = this.compose(baseHarness, invariantCandidate, domainCandidate, {
      invariant: probeInv,
      domain: probeDom,
    });

    // 5. Execute (inject refined skills/harness into working session context)
    const startTime = Date.now();
    let result: EngineResult;
    let toolExecutionLog: any[] = [];
    const origSkills = session?.context?.skills;
    if (session?.context && Array.isArray(refinedHarness.c4_skills) && refinedHarness.c4_skills.length > 0) {
      const mergedSkills = Array.from(new Set([...(Array.isArray(origSkills) ? origSkills : []), ...refinedHarness.c4_skills]));
      session.context.skills = mergedSkills;
    }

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
        output: `❌ Execution Error: ${err.message}`,
        stats: err?.partialStats ?? { apiCalls: 0, tokens: 0 },
        error: err,
      };
    } finally {
      if (session?.context) {
        session.context.skills = origSkills;
      }
    }

    // 6. Experience Reflector: accumulate execution lessons once (skip if runner already reflected)
    if (!(result as any)?._reflectedByRunner) {
      try {
        if (!isTestEnvironment() && typeof this.domainLibrary.reflectGenerativeAsync === 'function' && !result.isLoopBreaker && !result.interrupted) {
          void this.domainLibrary.reflectGenerativeAsync({
            taskPrompt,
            resultOutput: result.output || '',
            toolCalls: toolExecutionLog,
            success: !result.error,
            domain,
          }).catch((err: any) => {
            logger.debug(`[Harness² Loop] Async generative reflection notice: ${err.message}`);
          });
        } else {
          this.domainLibrary.reflect({
            taskPrompt,
            resultOutput: result.output || '',
            toolCalls: toolExecutionLog,
            success: !result.error,
            domain,
          });
        }
      } catch (reflectErr: any) {
        logger.warn(`[Harness² Loop] Reflection warning: ${reflectErr.message}`);
      }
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
(defaultHarnessLoop as any).harness2Loop = defaultHarnessLoop;
export default defaultHarnessLoop;

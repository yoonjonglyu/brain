// src/core/engine/harness2-loop.ts
// Google Research Harness² Architecture: Task-Level Recursion
// Propose - Probe - Compose (PPC) Contrastive Refinement Engine

import logger from '../../infra/log/index.js';
import configManager from '../../infra/config/index.js';
import HarnessSpec, { HarnessSpecData } from './harness2-spec.js';
import domainLibrary, { DomainLibrary } from '../memory/domain-library.js';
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

    // (A) Invariant Candidate: strengthen safety, regression prevention, and tool error defense
    const invariantDelta: HarnessSpecData = {
      c2_guards: ['safety', 'coding'],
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
    let modelMgr: any = null;
    try {
      const mod = await import('../../models/index.js');
      modelMgr = mod.default || mod;
    } catch (_) {}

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

        let probeTimer: NodeJS.Timeout | null = null;
        const timeoutPromise = new Promise((_, reject) => {
          probeTimer = setTimeout(() => reject(new Error('Probe timeout (offline fallback)')), this.probeTimeoutMs);
        });

        let res: any;
        try {
          res = await Promise.race([
            modelMgr.generate(prompt, {
              system: 'You are the Harness² Candidate Probe Evaluator.',
              config: { temperature: 0.1 },
              modelOverride: verifierModel,
            }),
            timeoutPromise,
          ]);
        } finally {
          if (probeTimer) clearTimeout(probeTimer);
        }

        const rawText = String(res?.text || res || '').trim();
        let parsed: any = null;
        try {
          parsed = JSON.parse(rawText);
        } catch (_) {
          const match = rawText.match(/\{[\s\S]*?\}/);
          if (match) {
            try { parsed = JSON.parse(match[0]); } catch (_) {}
          }
        }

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
    return this.probe(candidate, taskPrompt);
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
    logger.info(`[Harness² Compose] Performing contrastive synthesis between Invariant and Domain candidates...`);

    const composedDelta: HarnessSpecData = {
      // Adopt guardrails from Invariant
      c2_guards: Array.from(new Set([...invariantCandidate.c2_guards, ...domainCandidate.c2_guards])),
      // Adopt skills and prompt from Domain
      c1_prompt: domainCandidate.c1_prompt,
      c4_skills: Array.from(new Set([...invariantCandidate.c4_skills, ...domainCandidate.c4_skills])),
      // Combine core tool guidance rules from both candidates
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
        stats: { apiCalls: 0, tokens: 0 },
        error: err,
      };
    } finally {
      if (session?.context) {
        session.context.skills = origSkills;
      }
    }

    // 6. Experience Reflector: accumulate execution lessons into the domain library
    try {
      this.domainLibrary.reflect({
        taskPrompt,
        resultOutput: result.output || '',
        toolCalls: toolExecutionLog,
        success: !result.error,
        domain,
      });

      // Google Research Harness²: run LLM-based generative inductive reflection in background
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
(defaultHarnessLoop as any).harness2Loop = defaultHarnessLoop;
export default defaultHarnessLoop;

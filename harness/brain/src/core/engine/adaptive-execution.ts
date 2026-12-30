// Deterministic BASIC-mode quality routing. No inference calls or tool permissions are added here.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { DecisionModelAdapter } from '../../models/decision/types.js';
const explicitModelContext = new AsyncLocalStorage<boolean>();
const scopedModelContext = new AsyncLocalStorage<string | null>();
export const isExplicitModelOverride = () => explicitModelContext.getStore() === true;
export const getScopedModelOverride = (): string | null => scopedModelContext.getStore() || null;
export function withExplicitModelOverride<T>(explicit: boolean, run: () => T, modelId?: string | null): T {
  const normalizedModel = typeof modelId === 'string' && modelId.trim() ? modelId.trim() : null;
  return explicitModelContext.run(explicit, () =>
    explicit && normalizedModel ? scopedModelContext.run(normalizedModel, run) : run()
  );
}
export type AdaptiveStage = 'planner' | 'verifier';
export type AdaptiveReason = 'complex_entry' | 'visual_observation' | 'uncertain_desktop_outcome' | 'repeated_failure' | 'repeated_success' | 'high_risk_observation';
export interface BasicExecutionConfig { enabled: boolean; originalGoal: string; explicitModel: boolean; }
export interface AdaptiveEvidence { visual?: boolean; uncertainDesktop?: boolean; freshDesktopObservation?: boolean; highRisk?: boolean; }
export interface AdaptiveDecision { stage: AdaptiveStage; reason: AdaptiveReason; modelId: string | null; instruction: string; }
const MAX_QUALITY_STEPS = 4;
const DESKTOP_OBSERVE = new Set(['inspectDesktopAsync','captureScreenAsync']);
const DESKTOP_INPUT = new Set(['mouseClickAsync','clickElementAsync','mouseDragAsync','mouseScrollAsync','typeKeysAsync','sendHotkeyAsync']);
export function isDesktopObservation(tc: any): boolean { return tc?.skill === 'system' && DESKTOP_OBSERVE.has(tc.skillName); }
export function isDesktopInput(tc: any): boolean { return tc?.skill === 'system' && DESKTOP_INPUT.has(tc.skillName); }
export function structuredOutcome(result: any): any {
  if (result?.output && typeof result.output === 'object') return result.output;
  if (typeof result?.output === 'string' && result.output.trimStart().startsWith('{')) {
    try { return JSON.parse(result.output); } catch { /* Plain text is not structured evidence. */ }
  }
  return result;
}
export function uncertainDesktopInput(tc: any, result: any): boolean {
  if (!isDesktopInput(tc)) return false;
  const r = structuredOutcome(result);
  if (r?.doNotRetry === true || result?.doNotRetry === true) return true;
  if (!result?.success) return false;
  return r?.verification ? r.verification.outcome !== 'change_observed' : r?.dispatched === true || tc.args?.verifyChange === false || false;
}
export function desktopObservationEvidence(tc: any, result: any): AdaptiveEvidence {
  const freshDesktopObservation = result?.success === true && isDesktopObservation(tc);
  const visual = freshDesktopObservation || (isDesktopInput(tc) && result?.freshDesktopFrame === true);
  return { visual, freshDesktopObservation, uncertainDesktop: uncertainDesktopInput(tc,result) };
}
export function isComplexTaskEntry(goal: string): boolean {
  // Require an action verb plus independent sequencing/verification signals; do not escalate ordinary chat.
  const task = /(?:implement|fix|update|refactor|deploy|build|install|configure|inspect|test|verify|compare|analy[sz]e|수정|구현|개선|배포|빌드|설치|설정|점검|검증|테스트|분석|확인)/i.test(goal);
  const steps = /(?:\bthen\b|\bafter\b|\bbefore\b|\bstep\s*[1-9]|\bfirst\b|\bfinally\b|\band then\b|후에|이후|먼저|다음으로|마지막으로|까지|\n\s*[1-9][.)])/i.test(goal);
  const verify = /(?:\bverify\b|\btest\b|\bcompare\b|\bcheck\b|검증|테스트|확인|점검|검사)/i.test(goal);
  const change = /(?:implement|fix|update|refactor|deploy|build|install|configure|수정|구현|개선|배포|빌드|설치|설정)/i.test(goal);
  return task && steps && verify && change;
}
export class AdaptiveExecutionPolicy {
  private qualitySteps = 0;
  private pending: AdaptiveEvidence = {};
  private unresolvedDesktop = false;
  private lastRepeatReason: AdaptiveReason | null = null;
  constructor(readonly config: BasicExecutionConfig) {}
  observe(evidence?: AdaptiveEvidence): void {
    if (!evidence) return;
    this.pending = { ...this.pending, visual: this.pending.visual || evidence.visual, highRisk: this.pending.highRisk || evidence.highRisk, uncertainDesktop: this.pending.uncertainDesktop || evidence.uncertainDesktop };
    if (evidence.freshDesktopObservation) this.unresolvedDesktop = false;
    if (evidence.uncertainDesktop) this.unresolvedDesktop = true;
  }
  hasUnresolvedDesktopOutcome(): boolean { return this.unresolvedDesktop; }
  select(opts: { iteration: number; hasImages: boolean; repeatedFailure: boolean; repeatedSuccess: boolean; baseline: string | null; manager: any; excluded: Set<string> }): AdaptiveDecision | null {
    const evidence = this.pending; this.pending = {};
    if (!this.config.enabled || this.config.explicitModel || this.qualitySteps >= MAX_QUALITY_STEPS) return null;
    let reason: AdaptiveReason | null = evidence.uncertainDesktop ? 'uncertain_desktop_outcome' : (evidence.visual || (opts.iteration === 0 && opts.hasImages)) ? 'visual_observation' : evidence.highRisk ? 'high_risk_observation' : opts.repeatedFailure ? 'repeated_failure' : opts.repeatedSuccess ? 'repeated_success' : opts.iteration === 0 && isComplexTaskEntry(this.config.originalGoal) ? 'complex_entry' : null;
    if (!opts.repeatedFailure && !opts.repeatedSuccess) this.lastRepeatReason = null;
    if ((reason === 'repeated_failure' || reason === 'repeated_success') && reason === this.lastRepeatReason) reason = null;
    if (!reason) return null;
    if (reason === 'repeated_failure' || reason === 'repeated_success') this.lastRepeatReason = reason;
    this.qualitySteps++;
    const stage: AdaptiveStage = reason === 'complex_entry' ? 'planner' : 'verifier';
    const manager = opts.manager;
    const candidate = manager.getStageModel?.(stage) || null;
    const acceptable = (id: string | null): boolean => Boolean(id && !opts.excluded.has(id) && manager.models?.has(id) && !manager.isCircuitOpen?.(id) && !manager.circuitBreaker?.isOpen?.(id) && (manager.circuitBreaker?.getHealthPenalty?.(id) ?? 0) < 100 && (!opts.hasImages || manager.getModelCapabilities?.(id)?.supportsVision !== false));
    // Availability fallback is separate from quality routing; never invent a model or provider.
    const visualCandidate = opts.hasImages ? manager.getSpecializedModel?.('image') || null : null;
    const modelId = acceptable(candidate) && candidate !== opts.baseline ? candidate : acceptable(visualCandidate) && visualCandidate !== opts.baseline ? visualCandidate : null;
    const instruction = stage === 'planner'
      ? 'Identify the intended outcome, dependencies and a minimal next step using the current evidence. Stay in BASIC mode; do not start a separate plan pipeline.'
      : reason === 'uncertain_desktop_outcome'
        ? 'Input dispatch does not establish the intended result. Inspect fresh external state before another input; never blindly repeat it. State what remains unverified if no evidence is available.'
        : reason === 'visual_observation'
          ? 'Compare the original goal to the newest visible state and named elements. Identify the expected outcome and the next distinct action; a changed screen is not proof of success. Do not invent unseen content.'
          : 'Compare the intended outcome with actual tool evidence. Change approach or use a read-only check if needed; do not repeat completed or uncertain side effects. Report uncertainty instead of claiming success.';
    return { stage, reason, modelId, instruction };
  }
}

/**
 * Optional System 1 async wrapper around deterministic `AdaptiveExecutionPolicy.select()`.
 * Deterministic safety/evidence rules always take priority; System 1 may only escalate
 * when `explicitModel` is false, `enabled` is true, and confidence >= 0.85.
 */
export async function evaluateAdaptiveDecisionAsync(
  policy: AdaptiveExecutionPolicy,
  opts: {
    iteration: number;
    hasImages: boolean;
    repeatedFailure: boolean;
    repeatedSuccess: boolean;
    baseline: string | null;
    manager: any;
    excluded: Set<string>;
  },
  decisionEngine?: DecisionModelAdapter
): Promise<AdaptiveDecision | null> {
  const deterministic = policy.select(opts);
  if (deterministic) return deterministic;
  if (!decisionEngine || !policy.config.enabled || policy.config.explicitModel) return null;

  try {
    const verdict = await decisionEngine.noul(
      {
        task: 'needs_escalation',
        state: {
          iteration: opts.iteration,
          goal: policy.config.originalGoal,
          repeatedFailure: opts.repeatedFailure,
          repeatedSuccess: opts.repeatedSuccess,
          hasImages: opts.hasImages,
        },
      },
      'Does this step need planner or verifier escalation?'
    );
    if (!verdict.value || verdict.confidence < 0.85) return null;
    const manager = opts.manager;
    const candidate = manager?.getStageModel?.('verifier') || null;
    const acceptable = Boolean(
      candidate &&
        candidate !== opts.baseline &&
        !opts.excluded.has(candidate) &&
        manager.models?.has(candidate) &&
        !manager.isCircuitOpen?.(candidate) &&
        !manager.circuitBreaker?.isOpen?.(candidate) &&
        (manager.circuitBreaker?.getHealthPenalty?.(candidate) ?? 0) < 100 &&
        (!opts.hasImages || manager.getModelCapabilities?.(candidate)?.supportsVision !== false)
    );
    if (!acceptable) return null;
    return {
      stage: 'verifier',
      reason: 'high_risk_observation',
      modelId: candidate,
      instruction:
        'System 1 detected elevated uncertainty. Compare actual evidence against the original goal before taking another side effect.',
    };
  } catch {
    return null;
  }
}

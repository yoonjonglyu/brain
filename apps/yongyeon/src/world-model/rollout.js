// apps/yongyeon/src/world-model/rollout.js
// What-if World Model Rollout Sandbox (WorldBranch): zero DB writes, deterministic k-step evaluation.

import { getEntity, round2, transition } from '../kernel/rules.js';

export class WorldBranch {
  constructor(baseState) {
    this._state = structuredClone(baseState);
    this.stepTrace = [];
    this.violations = [];
    this.valid = true;
  }

  step(action, ctx = {}) {
    const res = transition(this._state, action, ctx);
    if (!res.ok) {
      this.valid = false;
      this.violations.push(...res.violations);
      this.stepTrace.push({
        step: this.stepTrace.length + 1,
        action: `${action.type}${action.toZoneId ? `:${action.toZoneId}` : action.verb ? `:${action.verb}` : ''}`,
        ok: false,
        effects: res.violations,
      });
      return res;
    }
    this._state = res.nextState;
    this.stepTrace.push({
      step: this.stepTrace.length + 1,
      action: `${action.type}${action.toZoneId ? `:${action.toZoneId}` : action.verb ? `:${action.verb}` : ''}`,
      ok: true,
      effects: res.delta.effects,
    });
    return res;
  }

  getState() {
    return this._state;
  }
}

export function defaultPresetCandidatePlans(actorId = 'aria') {
  return [
    {
      label: '둥지 휴식 & 에너지 충전',
      actions: [
        { type: 'move', actorId, toZoneId: 'nest', direct: true },
        { type: 'interact', actorId, objectId: 'nest_cushion', verb: 'rest' },
      ],
    },
    {
      label: '연못 정화 & 돌봄',
      actions: [
        { type: 'move', actorId, toZoneId: 'pond', direct: true },
        { type: 'interact', actorId, objectId: 'pond_lotus', verb: 'tend' },
        { type: 'interact', actorId, objectId: 'pond_mirror', verb: 'inspect' },
      ],
    },
    {
      label: '공방 유물 제작 & 정리',
      actions: [
        { type: 'move', actorId, toZoneId: 'craft', direct: true },
        { type: 'interact', actorId, objectId: 'craft_workbench', verb: 'craft', title: '예측의 청옥 인장' },
        { type: 'interact', actorId, objectId: 'craft_workbench', verb: 'tidy' },
      ],
    },
  ];
}

export function simulateRollout(baseState, {
  goal = '최적 다음 행동 탐색',
  actorId = 'aria',
  candidatePlans,
  maxSteps = 8,
  driveWeights,
  nowIso,
  decisionScorer,
} = {}) {
  const actorBase = getEntity(baseState, actorId);
  const baseEnergy = actorBase?.state?.energy ?? 50;
  const baseClarity = baseState.atmosphere?.pondClarity ?? 0.9;
  const baseRelics = baseState.objects.filter((o) => o.kind === 'relic').length;
  const weights = driveWeights || actorBase?.state?.drives || { care: 0.25, craft: 0.3, curiosity: 0.25, order: 0.2 };

  const normalizedPlans = Array.isArray(candidatePlans) && candidatePlans.length > 0
    ? candidatePlans.slice(0, 16).map((p, idx) =>
        Array.isArray(p)
          ? { label: `Plan #${idx + 1}`, actions: p }
          : { label: p?.label || `Plan #${idx + 1}`, actions: Array.isArray(p?.actions) ? p.actions : [] }
      )
    : defaultPresetCandidatePlans(actorId);

  const evaluations = normalizedPlans.map((plan, planIndex) => {
    const branch = new WorldBranch(baseState);
    const bounded = plan.actions.slice(0, Math.max(1, Math.min(12, Number(maxSteps) || 8))).map((act) => ({ actorId, ...act }));
    let stepOffset = 0;
    const baseMs = Date.parse(nowIso || baseState.clock.nowIso) || Date.now();

    for (const act of bounded) {
      stepOffset++;
      const stepIso = new Date(baseMs + stepOffset * 60_000).toISOString();
      const res = branch.step({ actorId, ...act }, { nowIso: stepIso });
      if (!res.ok) break;
    }

    const finalState = branch.getState();
    const actorAfter = getEntity(finalState, actorId);
    const finalEnergy = actorAfter?.state?.energy ?? baseEnergy;
    const finalClarity = finalState.atmosphere?.pondClarity ?? baseClarity;
    const finalRelics = finalState.objects.filter((o) => o.kind === 'relic').length;

    const energyDelta = round2(finalEnergy - baseEnergy);
    const pondClarityDelta = round2(finalClarity - baseClarity);
    const relicDelta = finalRelics - baseRelics;

    // Balanced drive utility scoring (0..100ish)
    const careGain = (pondClarityDelta * 45) + (baseEnergy < 50 ? Math.max(0, energyDelta) * 0.9 : energyDelta * 0.25);
    const craftGain = relicDelta * 18;
    const curiosityGain = branch.stepTrace.filter((s) => s.ok && /inspect|archive|ring/.test(s.action)).length * 4;
    const orderGain = branch.stepTrace.filter((s) => s.ok && /tidy|tend/.test(s.action)).length * 7;

    let rawUtility =
      careGain * (weights.care ?? 0.25) +
      craftGain * (weights.craft ?? 0.3) +
      curiosityGain * (weights.curiosity ?? 0.25) +
      orderGain * (weights.order ?? 0.2);

    // Penalize draining energy too low or invalid plans
    let riskScore = 0.08;
    if (finalEnergy < 20) riskScore += 0.45;
    else if (finalEnergy < 35) riskScore += 0.2;
    if (!branch.valid) {
      riskScore = 1;
      rawUtility -= 50;
    }
    riskScore = round2(Math.min(1, riskScore));

    const driveUtilityScore = round2(rawUtility);
    const goalFit = round2(
      !branch.valid
        ? 0
        : Math.max(0, Math.min(1, 0.55 + Math.max(0, rawUtility) / 40 - riskScore * 0.25))
    );
    const driveAlignment = round2(
      !branch.valid ? 0 : Math.max(0, Math.min(1, 0.5 + rawUtility / 35))
    );
    const safety = round2(!branch.valid ? 0 : Math.max(0, Math.min(1, 1 - riskScore)));
    let rubricScores = { goalFit, driveAlignment, safety };
    let confidence = round2(
      !branch.valid
        ? Math.min(0.25, 0.15)
        : Math.max(0.2, Math.min(0.95, 0.58 + goalFit * 0.18 + safety * 0.2 - riskScore * 0.25))
    );
    let gateDecision =
      branch.valid && riskScore < 0.35 && confidence >= 0.85
        ? 'execute'
        : branch.valid && riskScore < 0.6 && confidence >= 0.55
          ? 'escalate'
          : 'hitl';

    const baseEvaluation = {
      planIndex,
      label: plan.label,
      actions: bounded,
      valid: branch.valid,
      invariantViolations: branch.violations,
      finalTickSeq: finalState.clock.tickSeq,
      energyDelta,
      pondClarityDelta,
      relicDelta,
      driveUtilityScore,
      riskScore,
      rubricScores,
      confidence,
      gateDecision,
      predictedSummary: !branch.valid
        ? `실패 예측: ${branch.violations[0]}`
        : `에너지 ${energyDelta >= 0 ? '+' : ''}${energyDelta}, 연못 맑기 ${pondClarityDelta >= 0 ? '+' : ''}${pondClarityDelta}${relicDelta > 0 ? `, 유물 +${relicDelta}` : ''}`,
      stepTrace: branch.stepTrace,
    };

    if (typeof decisionScorer === 'function') {
      try {
        const override = decisionScorer(baseEvaluation, { goal, actorId, finalState });
        if (override && typeof override === 'object') {
          if (override.rubricScores && typeof override.rubricScores === 'object') {
            rubricScores = { ...rubricScores, ...override.rubricScores };
          }
          if (typeof override.confidence === 'number' && Number.isFinite(override.confidence)) {
            confidence = round2(Math.max(0, Math.min(1, override.confidence)));
          }
          if (override.gateDecision === 'execute' || override.gateDecision === 'escalate' || override.gateDecision === 'hitl') {
            // Safety boundary: never allow external scorer to auto-execute an invalid or high-risk plan
            gateDecision = !branch.valid || riskScore >= 0.6 ? 'hitl' : override.gateDecision;
          }
        }
      } catch {}
    }

    return {
      ...baseEvaluation,
      rubricScores,
      confidence,
      gateDecision,
    };
  });

  const ranked = [...evaluations].sort((a, b) => {
    if (a.valid !== b.valid) return a.valid ? -1 : 1;
    return b.driveUtilityScore - a.driveUtilityScore;
  });

  return {
    goal,
    actorId,
    baseSeq: baseState.clock.tickSeq,
    bestPlanIndex: ranked[0]?.planIndex ?? 0,
    evaluations: ranked,
  };
}

export function computePredictionError(predictedEval, beforeState, afterState, actorId = 'aria') {
  const eBefore = getEntity(beforeState, actorId)?.state?.energy ?? 50;
  const eAfter = getEntity(afterState, actorId)?.state?.energy ?? 50;
  const actualEnergyDelta = round2(eAfter - eBefore);
  const actualClarityDelta = round2(
    (afterState.atmosphere?.pondClarity ?? 0.9) - (beforeState.atmosphere?.pondClarity ?? 0.9)
  );
  const eErr = Math.abs((predictedEval.energyDelta ?? 0) - actualEnergyDelta) / 100;
  const cErr = Math.abs((predictedEval.pondClarityDelta ?? 0) - actualClarityDelta);
  const totalError = round2(Math.min(1, (eErr + cErr) / 2));
  return {
    predictionError: totalError,
    actualEnergyDelta,
    actualClarityDelta,
  };
}

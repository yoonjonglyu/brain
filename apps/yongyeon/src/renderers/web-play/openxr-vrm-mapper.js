// apps/yongyeon/src/renderers/web-play/openxr-vrm-mapper.js
// Pure ESM mapper from OpenXR XR_FB_face_tracking2 blendshapes + head pose
// to normalized VRM 0.x/1.0 expression weights & clamped head angles.
// Zero external dependencies (safe in both browser and Node tests).

function clamp(v, lo, hi) {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  return n < lo ? lo : n > hi ? hi : n;
}

function clamp01(v) {
  return clamp(v, 0, 1);
}

/**
 * Map a single OpenXR perception frame to normalized VRM expression weights + clamped headPose.
 * @param {object|null} frame - `{ blendshapes: Record<string, number>, headPose: { pitch, yaw, roll }, confidence? }`
 * @returns {{ expressions: Record<string, number>, headPose: { pitch: number, yaw: number, roll: number }, confidence: number } | null}
 */
export function mapOpenXrToVrm(frame) {
  if (!frame || typeof frame !== 'object') return null;
  const bs = frame.blendshapes && typeof frame.blendshapes === 'object' ? frame.blendshapes : {};
  const hp = frame.headPose && typeof frame.headPose === 'object' ? frame.headPose : {};

  const smile = 0.5 * (clamp01(bs.lipCornerPullerL) + clamp01(bs.lipCornerPullerR));
  const blinkL = clamp01(bs.eyesClosedL);
  const blinkR = clamp01(bs.eyesClosedR);
  const browDown = 0.5 * (clamp01(bs.browLowererL) + clamp01(bs.browLowererR));
  const browUp = 0.5 * (clamp01(bs.innerBrowRaiserL) + clamp01(bs.innerBrowRaiserR));
  const jaw = clamp01(bs.jawDrop);
  const funnel = clamp01(bs.lipFunnel);
  const stretch = 0.5 * (clamp01(bs.lipStretcherL) + clamp01(bs.lipStretcherR));

  const happy = clamp01(smile * 1.15);
  const angry = clamp01(browDown * 0.95);
  const sad = clamp01(browUp * 0.45 * Math.max(0, 1 - smile * 1.2) + clamp01(0.5 * (clamp01(bs.lipCornerDepressorL) + clamp01(bs.lipCornerDepressorR))) * 0.85);
  const surprised = clamp01(browUp * 0.72 + jaw * 0.42 - browDown * 0.4);
  const relaxed = clamp01((smile * 0.35 + (blinkL + blinkR) * 0.18) * Math.max(0, 1 - angry));

  // Visemes
  const aa = clamp01(jaw * 1.05 - funnel * 0.35);
  const ou = clamp01(funnel * 1.1);
  const oh = clamp01(jaw * 0.55 * funnel * 1.3);
  const ih = clamp01(stretch * 0.85 + smile * 0.25 * (1 - jaw * 0.6));
  const ee = clamp01(stretch * 0.65 * Math.max(0, 1 - funnel));

  return {
    expressions: {
      happy,
      sad,
      angry,
      surprised,
      relaxed,
      blinkLeft: blinkL,
      blinkRight: blinkR,
      blink: clamp01(Math.min(blinkL, blinkR)),
      aa,
      ih,
      ou,
      ee,
      oh,
    },
    headPose: {
      pitch: clamp(hp.pitch, -0.35, 0.35),
      yaw: clamp(hp.yaw, -0.48, 0.48),
      roll: clamp(hp.roll, -0.3, 0.3),
    },
    confidence: clamp01(frame.confidence ?? 0.85),
  };
}

/**
 * Exponential smoothing helper for jitter-free live OpenXR->VRM rendering.
 */
export function createFaceTrackingSmoother(rate = 14) {
  let state = null;
  return {
    reset() {
      state = null;
    },
    step(mapped, dt) {
      if (!mapped) {
        state = null;
        return null;
      }
      if (!state) {
        state = {
          expressions: { ...mapped.expressions },
          headPose: { ...mapped.headPose },
          confidence: mapped.confidence,
        };
        return state;
      }
      const alpha = 1 - Math.exp(-rate * Math.max(0.001, Math.min(0.1, dt || 0.016)));
      for (const k of Object.keys(mapped.expressions)) {
        state.expressions[k] = state.expressions[k] + (mapped.expressions[k] - state.expressions[k]) * alpha;
      }
      for (const k of Object.keys(mapped.headPose)) {
        state.headPose[k] = state.headPose[k] + (mapped.headPose[k] - state.headPose[k]) * alpha;
      }
      state.confidence = mapped.confidence;
      return state;
    },
  };
}

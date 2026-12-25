// apps/yongyeon/src/embodiment/ambient-life.js
// Autonomous ambient sanctuary life planner for Aria (Living Presence when idle).

import { getEntity } from '../kernel/rules.js';

const PATROL_ZONES = ['pond', 'archive', 'craft', 'observatory'];

const ZONE_IDLE_MOTION = {
  pond: 'idle_orb_communion',
  archive: 'idle_sanctuary_look',
  craft: 'idle_breathe_sway',
  observatory: 'idle_sanctuary_look',
  nest: 'idle_breathe_sway',
  courtyard: 'idle_orb_communion',
};

/**
 * Picks Aria's next gentle autonomous sanctuary step based on energy, pond clarity, and patrol rotation.
 */
export function chooseAmbientStep(state, { stepIndex = 0 } = {}) {
  const aria = getEntity(state, 'aria');
  const energy = Number(aria?.state?.energy ?? 80);
  const clarity = Number(state?.atmosphere?.pondClarity ?? 0.9);
  const currentZone = aria?.zoneId || 'pond';

  if (energy < 45) {
    return {
      reason: 'low_energy_rest',
      actions: [
        { type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true },
      ],
      motionClip: 'idle_breathe_sway',
      speech: null,
    };
  }

  if (clarity < 0.85) {
    return {
      reason: 'pond_care',
      actions: [
        { type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true },
      ],
      motionClip: 'idle_orb_communion',
      speech: null,
    };
  }

  const idx = Math.abs(Math.floor(Number(stepIndex) || 0)) % PATROL_ZONES.length;
  let targetZoneId = PATROL_ZONES[idx];
  if (targetZoneId === currentZone) {
    targetZoneId = PATROL_ZONES[(idx + 1) % PATROL_ZONES.length];
  }

  return {
    reason: 'sanctuary_stroll',
    actions: [{ type: 'move', actorId: 'aria', toZoneId: targetZoneId, direct: true }],
    motionClip: ZONE_IDLE_MOTION[targetZoneId] || 'idle_breathe_sway',
    speech: null,
  };
}

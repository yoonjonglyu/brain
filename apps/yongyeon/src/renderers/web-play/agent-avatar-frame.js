// Keep the external avatar's numeric clock separate from its options object.
export function updateAgentAvatarFrame(avatar, dt, elapsed, options = {}) {
  if (typeof avatar?.update !== 'function' || !Number.isFinite(dt) || !Number.isFinite(elapsed)) return false;
  avatar.update(dt, elapsed, options);
  return true;
}

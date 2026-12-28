// apps/yongyeon/src/renderers/web-play/motion-player.js
// Pure-ESM VRM 1.0 keyframe motion clip player & crossfade mixer for Yongyeon.
// Zero external dependencies — runs identically in browsers and Node tests.
// Canonical clip space: VRM 1.0 normalized bones (+Z forward, +X left, +Y up).
// VRM 0.x conversion applies exact R_y(pi) conjugation: (rx, ry, rz) -> (-rx, ry, -rz).

export const MOTION_SCHEMA = 'yongyeon.vrma.v1';

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep01(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Converts a canonical VRM 1.0 normalized bone rotation [rx, ry, rz] (radians, XYZ Euler)
 * into the target VRM coordinate basis after VRMUtils.rotateVRM0(vrm).
 */
export function convertVrm1RotToBasis(rot, isVrm0 = false) {
  const rx = Number(rot?.[0]) || 0;
  const ry = Number(rot?.[1]) || 0;
  const rz = Number(rot?.[2]) || 0;
  return isVrm0 ? [-rx, ry, -rz] : [rx, ry, rz];
}

/**
 * Converts a canonical VRM 1.0 normalized hips position offset [dx, dy, dz] (meters)
 * into the target VRM coordinate basis after VRMUtils.rotateVRM0(vrm).
 */
export function convertVrm1PosToBasis(pos, isVrm0 = false) {
  const dx = Number(pos?.[0]) || 0;
  const dy = Number(pos?.[1]) || 0;
  const dz = Number(pos?.[2]) || 0;
  return isVrm0 ? [-dx, dy, -dz] : [dx, dy, dz];
}

function wrapOrClampTime(time, loop, durationSec) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  if (loop) {
    const m = time % durationSec;
    return m < 0 ? m + durationSec : m;
  }
  return clamp(time, 0, durationSec);
}

function findBracket(keys, t, loop, durationSec) {
  const n = keys.length;
  if (n === 1) return { a: keys[0], b: keys[0], u: 0 };

  if (t <= keys[0].t) {
    if (!loop) return { a: keys[0], b: keys[0], u: 0 };
    const last = keys[n - 1];
    const span = durationSec - last.t + keys[0].t;
    if (span <= 1e-6) return { a: keys[0], b: keys[0], u: 0 };
    return { a: last, b: keys[0], u: smoothstep01((durationSec - last.t + t) / span) };
  }

  for (let i = 0; i < n - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t;
      const u = span > 1e-6 ? smoothstep01((t - a.t) / span) : 0;
      return { a, b, u };
    }
  }

  const last = keys[n - 1];
  if (!loop) return { a: last, b: last, u: 0 };
  const first = keys[0];
  const span = durationSec - last.t + first.t;
  if (span <= 1e-6) return { a: last, b: last, u: 0 };
  return { a: last, b: first, u: smoothstep01((t - last.t) / span) };
}

/**
 * Samples a scalar keyframe track [{ t, v }] with smoothstep easing.
 */
export function sampleScalarTrack(keys, time, loop = false, durationSec = 0, defaultVal = 0) {
  if (!Array.isArray(keys) || keys.length === 0) return defaultVal;
  const dur = durationSec > 0 ? durationSec : Number(keys[keys.length - 1]?.t) || 0;
  const t = wrapOrClampTime(time, loop, dur);
  const { a, b, u } = findBracket(keys, t, loop, dur);
  const va = Number.isFinite(a?.v) ? a.v : defaultVal;
  const vb = Number.isFinite(b?.v) ? b.v : defaultVal;
  return lerp(va, vb, u);
}

/**
 * Samples a vec3 keyframe track [{ t, r: [x,y,z] }] or [{ t, p: [x,y,z] }] with smoothstep easing.
 */
export function sampleVec3Track(keys, time, loop = false, durationSec = 0) {
  if (!Array.isArray(keys) || keys.length === 0) return [0, 0, 0];
  const dur = durationSec > 0 ? durationSec : Number(keys[keys.length - 1]?.t) || 0;
  const t = wrapOrClampTime(time, loop, dur);
  const { a, b, u } = findBracket(keys, t, loop, dur);
  const va = a?.r ?? a?.p ?? [0, 0, 0];
  const vb = b?.r ?? b?.p ?? [0, 0, 0];
  return [
    lerp(Number(va[0]) || 0, Number(vb[0]) || 0, u),
    lerp(Number(va[1]) || 0, Number(vb[1]) || 0, u),
    lerp(Number(va[2]) || 0, Number(vb[2]) || 0, u),
  ];
}

function sampleFingerCurlTrack(keys, time, loop, durationSec) {
  if (!Array.isArray(keys) || keys.length === 0) {
    return { left: 0.38, right: 0.38 };
  }
  const dur = durationSec > 0 ? durationSec : Number(keys[keys.length - 1]?.t) || 0;
  const t = wrapOrClampTime(time, loop, dur);
  const { a, b, u } = findBracket(keys, t, loop, dur);
  const la = Number.isFinite(a?.l) ? a.l : 0.38;
  const lb = Number.isFinite(b?.l) ? b.l : 0.38;
  const ra = Number.isFinite(a?.r) ? a.r : 0.38;
  const rb = Number.isFinite(b?.r) ? b.r : 0.38;
  return {
    left: clamp(lerp(la, lb, u), 0.04, 1.05),
    right: clamp(lerp(ra, rb, u), 0.04, 1.05),
  };
}

/**
 * Evaluates a single clip at `timeSec` and returns bone rotations & hips offset
 * converted into `basis` (`{ isVrm0: boolean }`).
 */
export function sampleClipPose(clip, timeSec = 0, basis = { isVrm0: false }) {
  const isVrm0 = Boolean(basis?.isVrm0);
  const durationSec = Number(clip?.durationSec) || 0;
  const loop = Boolean(clip?.loop);
  const bones = {};

  if (clip?.tracks && typeof clip.tracks === 'object') {
    for (const [boneName, keys] of Object.entries(clip.tracks)) {
      const raw = sampleVec3Track(keys, timeSec, loop, durationSec);
      bones[boneName] = convertVrm1RotToBasis(raw, isVrm0);
    }
  }

  const hipsPosTrack = Array.isArray(clip?.hipsPos) && clip.hipsPos.length > 0
    ? clip.hipsPos
    : (Array.isArray(clip?.hipsPosition) && clip.hipsPosition.length > 0 ? clip.hipsPosition : null);
  const rawPos = hipsPosTrack
    ? sampleVec3Track(hipsPosTrack, timeSec, loop, durationSec)
    : [0, 0, 0];
  const hipsPos = convertVrm1PosToBasis(rawPos, isVrm0);
  const fingerCurl = sampleFingerCurlTrack(clip?.fingerCurl, timeSec, loop, durationSec);

  let orbFocus = 0;
  if (typeof clip?.orbFocus === 'number') {
    orbFocus = clamp(clip.orbFocus, 0, 1);
  } else if (Array.isArray(clip?.orbFocus) && clip.orbFocus.length > 0) {
    orbFocus = clamp(sampleScalarTrack(clip.orbFocus, timeSec, loop, durationSec, 0), 0, 1);
  }

  return {
    bones,
    hipsPos,
    fingerCurl,
    orbFocus,
    expressionHint: clip?.expressionHint || null,
  };
}

function blendPoses(fromPose, toPose, w) {
  const bones = {};
  const names = new Set([
    ...Object.keys(fromPose.bones || {}),
    ...Object.keys(toPose.bones || {}),
  ]);
  for (const name of names) {
    const a = fromPose.bones?.[name] || [0, 0, 0];
    const b = toPose.bones?.[name] || [0, 0, 0];
    bones[name] = [lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)];
  }
  const fp = fromPose.hipsPos || [0, 0, 0];
  const tp = toPose.hipsPos || [0, 0, 0];
  return {
    bones,
    hipsPos: [lerp(fp[0], tp[0], w), lerp(fp[1], tp[1], w), lerp(fp[2], tp[2], w)],
    fingerCurl: {
      left: lerp(fromPose.fingerCurl?.left ?? 0.38, toPose.fingerCurl?.left ?? 0.38, w),
      right: lerp(fromPose.fingerCurl?.right ?? 0.38, toPose.fingerCurl?.right ?? 0.38, w),
    },
    orbFocus: lerp(fromPose.orbFocus ?? 0, toPose.orbFocus ?? 0, w),
    expressionHint: toPose.expressionHint || fromPose.expressionHint || null,
  };
}

function isValidClip(clip) {
  return Boolean(
    clip &&
    clip.schema === MOTION_SCHEMA &&
    typeof clip.id === 'string' &&
    clip.id.length > 0 &&
    clip.tracks &&
    typeof clip.tracks === 'object'
  );
}

/**
 * Creates a stateful crossfading motion clip player supporting idle playlists
 * and one-shot emote transitions back to idle.
 */
export function createMotionPlayer({ clips = [], crossfadeSec = 0.45, idlePlaylist = null } = {}) {
  const clipMap = new Map();
  let playlist = Array.isArray(idlePlaylist) ? [...idlePlaylist] : [];
  let playlistExplicit = Array.isArray(idlePlaylist);
  let idleIndex = 0;

  let activeClipId = null;
  let activeLoop = true;
  let activeOnce = false;
  let clipTime = 0;
  let loopCount = 0;

  let fromPose = null;
  let fadeElapsed = 0;
  let fadeDuration = Math.max(0.05, Number(crossfadeSec) || 0.45);
  let lastBasis = { isVrm0: false };
  let lastPose = null;

  function isAutoIdleClip(clip) {
    return (clip.category || 'idle') === 'idle' && clip.autoIdle !== false;
  }

  function ensureIdlePlaylist() {
    if (!playlistExplicit && playlist.length === 0) {
      for (const c of clipMap.values()) {
        if (isAutoIdleClip(c)) playlist.push(c.id);
      }
    }
    playlist = playlist.filter((id) => clipMap.has(id));
  }

  function startClip(clipId, { loop, once = false, crossfadeSec: fade } = {}) {
    const clip = clipMap.get(clipId);
    if (!clip) return false;
    if (lastPose) {
      fromPose = lastPose;
      fadeElapsed = 0;
      fadeDuration = Math.max(0.05, Number(fade ?? crossfadeSec) || 0.45);
    } else {
      fromPose = null;
      fadeElapsed = 0;
    }
    activeClipId = clip.id;
    activeOnce = Boolean(once);
    activeLoop = activeOnce ? false : (typeof loop === 'boolean' ? loop : Boolean(clip.loop));
    clipTime = 0;
    loopCount = 0;
    return true;
  }

  function transitionToIdle(advance = false) {
    ensureIdlePlaylist();
    if (playlist.length === 0) return false;
    if (advance && playlist.length > 1) {
      idleIndex = (idleIndex + 1) % playlist.length;
    } else if (idleIndex >= playlist.length) {
      idleIndex = 0;
    }
    const nextId = playlist[idleIndex];
    return startClip(nextId, { loop: true, once: false, crossfadeSec });
  }

  function addClip(clip) {
    if (!isValidClip(clip)) return false;
    clipMap.set(clip.id, clip);
    if (!playlistExplicit && isAutoIdleClip(clip) && !playlist.includes(clip.id)) {
      playlist.push(clip.id);
    }
    if (!activeClipId && isAutoIdleClip(clip)) {
      startClip(clip.id, { loop: true, once: false, crossfadeSec });
    }
    return true;
  }

  function loadClips(list) {
    let added = 0;
    if (Array.isArray(list)) {
      for (const clip of list) {
        if (addClip(clip)) added++;
      }
    }
    ensureIdlePlaylist();
    if (!activeClipId && clipMap.size > 0) {
      if (!transitionToIdle(false)) {
        const firstId = clipMap.keys().next().value;
        startClip(firstId, { loop: Boolean(clipMap.get(firstId).loop), once: false });
      }
    }
    return added;
  }

  function listClips() {
    return Array.from(clipMap.values()).map((c) => ({
      id: c.id,
      name: c.name || c.id,
      category: c.category || 'idle',
      loop: Boolean(c.loop),
      durationSec: Number(c.durationSec) || 0,
      source: c.source || 'curated-vrm1',
      expressionHint: c.expressionHint || null,
    }));
  }

  function setIdlePlaylist(ids) {
    playlistExplicit = true;
    playlist = Array.isArray(ids) ? ids.filter((id) => clipMap.has(id)) : [];
    idleIndex = 0;
  }

  function stop() {
    if (playlist.length > 0) return transitionToIdle(false);
    activeClipId = null;
    fromPose = null;
    return true;
  }

  function getState() {
    const active = activeClipId ? clipMap.get(activeClipId) : null;
    return {
      activeClipId,
      activeCategory: active?.category || null,
      clipTime: Number(clipTime.toFixed(4)),
      durationSec: active ? Number(active.durationSec) || 0 : 0,
      loop: activeLoop,
      isCrossfading: Boolean(fromPose && fadeElapsed < fadeDuration),
      clipCount: clipMap.size,
      idlePlaylist: [...playlist],
    };
  }

  function sample(dt = 0, basis = { isVrm0: false }, { paused = false } = {}) {
    if (clipMap.size === 0 || !activeClipId) return null;
    let active = clipMap.get(activeClipId);
    if (!active) return null;

    lastBasis = { isVrm0: Boolean(basis?.isVrm0) };
    const safeDt = !paused && Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    const duration = Number(active.durationSec) || 0;

    if (safeDt > 0) {
      clipTime += safeDt;
      if (fromPose) {
        fadeElapsed += safeDt;
        if (fadeElapsed >= fadeDuration) {
          fromPose = null;
          fadeElapsed = 0;
        }
      }

      if (duration > 0) {
        if (activeOnce || !activeLoop) {
          if (clipTime >= duration) {
            if (playlist.length > 0) {
              transitionToIdle(false);
              active = clipMap.get(activeClipId);
            } else {
              clipTime = duration;
            }
          }
        } else if (clipTime >= duration) {
          clipTime = clipTime % duration;
          loopCount += 1;
          const targetLoops = Math.max(1, Number(active.idleLoops) || 1);
          if (
            (active.category || 'idle') === 'idle' &&
            playlist.length > 1 &&
            playlist.includes(active.id) &&
            loopCount >= targetLoops
          ) {
            idleIndex = playlist.indexOf(active.id);
            transitionToIdle(true);
            active = clipMap.get(activeClipId);
          }
        }
      }
    }

    const activeSample = sampleClipPose(
      activeLoop ? active : { ...active, loop: false },
      clipTime,
      lastBasis
    );

    const blended = fromPose
      ? blendPoses(fromPose, activeSample, smoothstep01(fadeElapsed / fadeDuration))
      : activeSample;

    lastPose = blended;
    return {
      activeClipId: active.id,
      activeCategory: active.category || 'idle',
      clipTime,
      durationSec: Number(active.durationSec) || 0,
      bones: blended.bones,
      hipsPos: blended.hipsPos,
      fingerCurl: blended.fingerCurl,
      orbFocus: blended.orbFocus,
      expressionHint: blended.expressionHint,
    };
  }

  if (Array.isArray(clips) && clips.length > 0) {
    loadClips(clips);
  }

  return {
    loadClips,
    addClip,
    listClips,
    hasClip: (id) => clipMap.has(id),
    hasAnyClips: () => clipMap.size > 0,
    setIdlePlaylist,
    play: startClip,
    stop,
    getState,
    sample,
  };
}

/**
 * Loads `manifest.json` and all referenced `yongyeon.vrma.v1` clip JSON files.
 * Never throws — returns `{ manifest: null, clips: [] }` on any failure.
 */
export async function fetchMotionLibrary(baseUrl = '/motions', fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return { manifest: null, clips: [] };
  const cleanBase = String(baseUrl || '/motions').replace(/\/+$/, '');
  try {
    const manifestRes = await fetchImpl(`${cleanBase}/manifest.json`);
    if (!manifestRes?.ok) return { manifest: null, clips: [] };
    const manifest = await manifestRes.json();
    const entries = Array.isArray(manifest?.clips) ? manifest.clips : [];
    const results = await Promise.allSettled(
      entries.map(async (entry) => {
        const file = typeof entry === 'string' ? entry : entry?.file;
        if (!file) return null;
        const url = `${cleanBase}/${String(file).replace(/^\/+/, '')}`;
        const res = await fetchImpl(url);
        if (!res?.ok) return null;
        const clip = await res.json();
        return isValidClip(clip) ? clip : null;
      })
    );
    const clips = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) clips.push(r.value);
    }
    return { manifest, clips };
  } catch {
    return { manifest: null, clips: [] };
  }
}

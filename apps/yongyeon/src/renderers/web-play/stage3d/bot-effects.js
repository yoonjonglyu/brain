// apps/yongyeon/src/renderers/web-play/stage3d/bot-effects.js
// Per-bot 3D speech bubbles, reaction rings, and luminous collaboration arc beams.

import * as THREE from 'three';
import { REDUCED_MOTION } from './constants.js';

export const REACTION_COLORS = {
  thinking: 0x38bdf8,
  working: 0xfbbf24,
  speak: 0x62d8b4,
  wave: 0x5eead4,
  celebrate: 0xf3c96b,
  error: 0xfb7185,
};

function createBotSpeechBubble(text, accentHex = 0x62d8b4) {
  const clean = String(text || '').trim().slice(0, 96);
  if (!clean) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  const accent = '#' + (accentHex & 0xffffff).toString(16).padStart(6, '0');

  const lines = [];
  let cur = '';
  for (const ch of clean) {
    cur += ch;
    if (ctx.measureText(cur).width > 140 && cur.length >= 16) {
      lines.push(cur);
      cur = '';
      if (lines.length === 1) break;
    }
  }
  const rest = lines.length ? clean.slice(lines[0].length) : clean;
  if (rest) lines.push(rest.length > 26 ? rest.slice(0, 25) + '…' : rest);

  ctx.fillStyle = 'rgba(11, 22, 32, 0.9)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  const bw = 480;
  const bh = lines.length > 1 ? 116 : 82;
  const bx = 16;
  const by = 18;
  const r = 20;
  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.lineTo(bx + bw - r, by);
  ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
  ctx.lineTo(bx + bw, by + bh - r);
  ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
  ctx.lineTo(276, by + bh);
  ctx.lineTo(256, by + bh + 20);
  ctx.lineTo(236, by + bh);
  ctx.lineTo(bx + r, by + bh);
  ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
  ctx.lineTo(bx, by + r);
  ctx.quadraticCurveTo(bx, by, bx + r, by);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '600 28px "Pretendard", "Noto Sans KR", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (lines.length === 1) {
    ctx.fillText(lines[0], 256, by + bh / 2);
  } else {
    ctx.fillText(lines[0], 256, by + bh * 0.34);
    ctx.fillText(lines[1], 256, by + bh * 0.69);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.85, 0.9, 1);
  sprite.position.set(0, 2.75, 0);
  sprite.renderOrder = 12;
  return sprite;
}

export function createBotEffectsLayer({
  scene,
  getEntityMesh,
  getEntityWorldPos,
  getAgentBotIds,
}) {
  const collabBeams = [];
  const beamGroup = new THREE.Group();
  scene.add(beamGroup);
  const botReactions = new Map();

  function clearBotReaction(botId) {
    const prev = botReactions.get(botId);
    if (!prev) return;
    if (prev.bubbleSprite) {
      prev.bubbleSprite.parent?.remove(prev.bubbleSprite);
      prev.bubbleSprite.material?.map?.dispose?.();
      prev.bubbleSprite.material?.dispose?.();
    }
    if (prev.ringMesh) {
      prev.ringMesh.parent?.remove(prev.ringMesh);
      prev.ringMesh.geometry?.dispose?.();
      prev.ringMesh.material?.dispose?.();
    }
    botReactions.delete(botId);
  }

  function reactBot(botId, { reaction = 'speak', bubbleText = '', lookAtId = 'user', durationMs = 5500 } = {}) {
    const mesh = getEntityMesh(botId);
    if (!mesh) return false;
    clearBotReaction(botId);
    const colorHex = REACTION_COLORS[reaction] || REACTION_COLORS.speak;
    const now = performance.now();
    const bubbleSprite = bubbleText ? createBotSpeechBubble(bubbleText, colorHex) : null;
    if (bubbleSprite) mesh.add(bubbleSprite);
    let ringMesh = null;
    if (!REDUCED_MOTION) {
      const rGeo = new THREE.RingGeometry(0.55, 0.72, 24);
      const rMat = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.75 });
      ringMesh = new THREE.Mesh(rGeo, rMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.y = 0.04;
      mesh.add(ringMesh);
    }
    botReactions.set(botId, {
      reaction,
      lookAtId: lookAtId || 'user',
      startedAt: now,
      expiresAt: now + Math.max(1500, Math.min(12000, Number(durationMs) || 5500)),
      bubbleSprite,
      ringMesh,
    });
    return true;
  }

  function getActiveReaction(botId, nowMs = performance.now()) {
    const rx = botReactions.get(botId);
    if (!rx) return null;
    if (nowMs >= rx.expiresAt) {
      clearBotReaction(botId);
      return null;
    }
    return rx;
  }

  function triggerCollabBeam(fromId, toId, colorHex = 0x62d8b4) {
    if (REDUCED_MOTION) return;
    const targets = toId === 'all' ? getAgentBotIds() : [toId];
    for (const targetId of targets.slice(0, 4)) {
      const start = getEntityWorldPos(fromId);
      const end = getEntityWorldPos(targetId);
      if (start.distanceTo(end) < 0.25) continue;
      const mid = start.clone().lerp(end, 0.5);
      mid.y += Math.max(1.2, Math.min(3.4, start.distanceTo(end) * 0.28));
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const pts = curve.getPoints(28);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9 });
      const line = new THREE.Line(geo, mat);
      const orbGeo = new THREE.SphereGeometry(0.14, 10, 10);
      const orbMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
      const orb = new THREE.Mesh(orbGeo, orbMat);
      beamGroup.add(line);
      beamGroup.add(orb);
      collabBeams.push({ line, orb, curve, geo, mat, orbGeo, orbMat, age: 0, duration: 3.2 });
    }
  }

  function tickBeams(dt) {
    for (let i = collabBeams.length - 1; i >= 0; i--) {
      const b = collabBeams[i];
      b.age += dt;
      const t = b.age / b.duration;
      if (t >= 1) {
        beamGroup.remove(b.line);
        beamGroup.remove(b.orb);
        b.geo.dispose();
        b.mat.dispose();
        b.orbGeo.dispose();
        b.orbMat.dispose();
        collabBeams.splice(i, 1);
      } else {
        b.mat.opacity = (1 - t) * 0.92;
        b.orbMat.opacity = (1 - t * 0.7);
        b.orb.position.copy(b.curve.getPoint(t));
      }
    }
  }

  function dispose() {
    for (const botId of Array.from(botReactions.keys())) {
      clearBotReaction(botId);
    }
    for (const b of collabBeams) {
      beamGroup.remove(b.line);
      beamGroup.remove(b.orb);
      b.geo.dispose();
      b.mat.dispose();
      b.orbGeo.dispose();
      b.orbMat.dispose();
    }
    collabBeams.length = 0;
  }

  return {
    reactBot,
    getActiveReaction,
    clearBotReaction,
    triggerCollabBeam,
    tickBeams,
    dispose,
  };
}

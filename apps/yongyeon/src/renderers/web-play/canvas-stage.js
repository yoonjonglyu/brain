// apps/yongyeon/src/renderers/web-play/canvas-stage.js
// Clean 2D East Asian ink-wash fallback renderer aligned with the obsidian cliff & jade pond vision
// when WebGL or Three.js CDN is unavailable.

export function createCanvasStage(canvas, { onZoneClick, onOrbClick, theme = 'light' } = {}) {
  const ctx = canvas.getContext('2d');
  let world = null;
  let curTheme = theme === 'night' ? 'night' : 'light';
  let ariaPos = { x: 500, y: 315 };
  let rafId = null;
  let destroyed = false;
  const stickerCache = new Map();
  const collabBeams = [];

  const lanternMotes = Array.from({ length: 14 }, (_, i) => ({
    x: 80 + ((i * 73) % 840),
    y: 90 + ((i * 119) % 460),
    r: 2.5 + (i % 3) * 1.1,
    phase: i * 0.9,
  }));

  const getSticker = (expr) => {
    const key = expr || 'idle';
    if (!stickerCache.has(key)) {
      const img = new Image();
      img.src = `/api/assets/aria/${key}.png`;
      stickerCache.set(key, img);
    }
    return stickerCache.get(key);
  };

  const LOGICAL_W = 1000;
  const LOGICAL_H = 640;
  let cssW = LOGICAL_W;
  let cssH = LOGICAL_H;
  let fitScale = 1;
  let fitOffsetX = 0;
  let fitOffsetY = 0;

  const resize = () => {
    const rect = canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect?.width || window.innerWidth || LOGICAL_W));
    const h = Math.max(200, Math.floor(rect?.height || 460));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cssW = w;
    cssH = h;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    fitScale = Math.min(w / LOGICAL_W, h / LOGICAL_H);
    fitOffsetX = (w - LOGICAL_W * fitScale) / 2;
    fitOffsetY = (h - LOGICAL_H * fitScale) / 2;
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
  resize();

  const draw = (nowMs) => {
    if (destroyed) return;
    if (typeof document !== 'undefined' && document.hidden) {
      rafId = null;
      return;
    }
    const t = nowMs * 0.001;
    const isNight = curTheme === 'night';
    const dpr = canvas.width / Math.max(1, cssW);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Fill outer letterbox seamlessly with obsidian/mist backdrop
    ctx.fillStyle = isNight ? '#060b0f' : '#263136';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.save();
    ctx.translate(fitOffsetX, fitOffsetY);
    ctx.scale(fitScale, fitScale);

    // Misty ink-wash sky & obsidian basin backdrop
    const bg = ctx.createRadialGradient(500, 315, 36, 500, 315, 620);
    if (isNight) {
      bg.addColorStop(0, '#134d47');
      bg.addColorStop(0.45, '#091f22');
      bg.addColorStop(1, '#060b0f');
    } else {
      bg.addColorStop(0, '#d8ece6');
      bg.addColorStop(0.55, '#c5d4d0');
      bg.addColorStop(1, '#263136');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Black obsidian cliff silhouettes enclosing the pond
    ctx.fillStyle = isNight ? 'rgba(8, 13, 18, 0.92)' : 'rgba(28, 36, 41, 0.72)';
    ctx.beginPath();
    ctx.moveTo(0, 210);
    ctx.lineTo(110, 62);
    ctx.lineTo(220, 128);
    ctx.lineTo(350, 48);
    ctx.lineTo(485, 132);
    ctx.lineTo(620, 36);
    ctx.lineTo(765, 118);
    ctx.lineTo(890, 54);
    ctx.lineTo(1000, 190);
    ctx.lineTo(1000, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle gnarled pine ink strokes on left & right banks
    ctx.save();
    ctx.strokeStyle = isNight ? '#111b1e' : '#1b2629';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(76, 560);
    ctx.quadraticCurveTo(105, 440, 168, 412);
    ctx.moveTo(920, 548);
    ctx.quadraticCurveTo(885, 430, 818, 405);
    ctx.stroke();
    ctx.fillStyle = isNight ? 'rgba(20, 43, 39, 0.85)' : 'rgba(33, 61, 55, 0.72)';
    for (const [px, py, rx, ry] of [[168, 405, 58, 18], [130, 438, 46, 15], [818, 398, 56, 18], [855, 432, 42, 14]]) {
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    if (!world) {
      rafId = requestAnimationFrame(draw);
      return;
    }

    // Soft glowing jade-green heart beneath the pond
    const pond = world.zones.find((z) => z.id === 'pond');
    if (pond) {
      const jadeGlow = ctx.createRadialGradient(
        pond.layout.x,
        pond.layout.y,
        12,
        pond.layout.x,
        pond.layout.y,
        190
      );
      jadeGlow.addColorStop(0, isNight ? 'rgba(63, 224, 173, 0.34)' : 'rgba(98, 216, 180, 0.42)');
      jadeGlow.addColorStop(1, 'rgba(98, 216, 180, 0)');
      ctx.fillStyle = jadeGlow;
      ctx.beginPath();
      ctx.arc(pond.layout.x, pond.layout.y, 190, 0, Math.PI * 2);
      ctx.fill();
    }

    // Stone stepping path dots connecting zones
    const drawn = new Set();
    for (const z of world.zones) {
      for (const adjId of z.adjacent) {
        const key = [z.id, adjId].sort().join('|');
        if (drawn.has(key)) continue;
        drawn.add(key);
        const o = world.zones.find((x) => x.id === adjId);
        if (!o) continue;
        const steps = 7;
        for (let s = 1; s < steps; s++) {
          const frac = s / steps;
          const sx = z.layout.x + (o.layout.x - z.layout.x) * frac;
          const sy = z.layout.y + (o.layout.y - z.layout.y) * frac;
          ctx.save();
          ctx.fillStyle = isNight ? 'rgba(84, 108, 108, 0.68)' : 'rgba(138, 152, 146, 0.85)';
          ctx.strokeStyle = isNight ? 'rgba(98, 216, 180, 0.25)' : 'rgba(22, 30, 34, 0.4)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(sx, sy, 8, 5.5, frac * 1.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // Calm concentric pond ripples
    if (pond) {
      for (let i = 0; i < 3; i++) {
        const p = (t * 0.18 + i * 0.33) % 1;
        ctx.strokeStyle = isNight
          ? `rgba(98, 216, 180, ${(1 - p) * 0.24})`
          : `rgba(29, 108, 100, ${(1 - p) * 0.22})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(pond.layout.x, pond.layout.y, 40 + p * 155, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const aria = world.entities.find((e) => e.id === 'aria');
    for (const z of world.zones) {
      const sel = aria?.zoneId === z.id;
      ctx.save();
      ctx.beginPath();
      ctx.arc(z.layout.x, z.layout.y, z.layout.radius, 0, Math.PI * 2);
      ctx.fillStyle = z.id === 'pond'
        ? (isNight ? 'rgba(15, 77, 71, 0.62)' : 'rgba(29, 108, 100, 0.28)')
        : (isNight ? 'rgba(16, 26, 31, 0.86)' : 'rgba(244, 248, 245, 0.88)');
      ctx.fill();
      ctx.lineWidth = sel ? 3 : 1.5;
      ctx.strokeStyle = sel ? '#f3c96b' : (isNight ? '#62d8b4' : '#26353a');
      ctx.stroke();

      ctx.fillStyle = isNight ? '#edf7f4' : '#132229';
      ctx.font = '600 14px "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(z.name, z.layout.x, z.layout.y + z.layout.radius + 20);
      ctx.restore();
    }

    for (const e of world.entities) {
      if (e.id === 'aria') continue;
      ctx.save();
      const floatY = e.pos.y + Math.sin(t * 2.2 + e.pos.x) * 3;
      if (e.kind === 'agent_bot') {
        const accent = e.state?.accentColor || '#7dd3fc';
        const provTag = e.provenance === 'brain-profile' ? 'brain' : e.provenance === 'brain-session' ? 'live' : e.provenance === 'external-peer' ? 'peer' : 'local';
        const halo = ctx.createRadialGradient(e.pos.x, floatY, 3, e.pos.x, floatY, 22);
        halo.addColorStop(0, `${accent}88`);
        halo.addColorStop(1, `${accent}00`);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(e.pos.x, floatY, 22, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#16252f';
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(e.pos.x, floatY, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(e.pos.x, floatY, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = isNight ? '#eefaf6' : '#132229';
        ctx.font = '600 11px "Malgun Gothic", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${e.name} · ${provTag}`, e.pos.x, floatY - 16);
      } else {
        ctx.fillStyle = e.kind === 'spirit' ? '#f3c96b' : (e.state?.pendingApproval ? '#e5a13b' : '#2d9374');
        ctx.beginPath();
        ctx.arc(e.pos.x, floatY, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isNight ? '#fff' : '#132229';
        ctx.font = '11px "Malgun Gothic", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(e.name, e.pos.x, floatY - 14);
      }
      ctx.restore();
    }

    // Collaboration beams parity with 3D stage
    for (let i = collabBeams.length - 1; i >= 0; i--) {
      const b = collabBeams[i];
      const age = (nowMs - b.startMs) / 1000;
      const frac = age / b.duration;
      if (frac >= 1) {
        collabBeams.splice(i, 1);
        continue;
      }
      const p0 = b.fromPos;
      const p2 = b.toPos;
      const cx = (p0.x + p2.x) * 0.5;
      const cy = Math.min(p0.y, p2.y) - 65;
      ctx.save();
      ctx.strokeStyle = b.color;
      ctx.globalAlpha = (1 - frac) * 0.9;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(cx, cy, p2.x, p2.y);
      ctx.stroke();

      const inv = 1 - frac;
      const ox = inv * inv * p0.x + 2 * inv * frac * cx + frac * frac * p2.x;
      const oy = inv * inv * p0.y + 2 * inv * frac * cy + frac * frac * p2.y;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(ox, oy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Collectible Jade Orbs (Orb Hunt mini-game)
    if (world.miniGame?.kind === 'orb_hunt' && world.miniGame.active) {
      for (const orb of world.miniGame.orbs || []) {
        if (orb.collected) continue;
        const z = world.zones.find((x) => x.id === orb.zoneId);
        if (!z) continue;
        const ox = z.layout.x + Math.cos(t * 1.4 + z.layout.y) * 28;
        const oy = z.layout.y - 34 + Math.sin(t * 2.6 + z.layout.x) * 8;
        const og = ctx.createRadialGradient(ox, oy, 2, ox, oy, 22);
        og.addColorStop(0, 'rgba(167, 255, 229, 0.95)');
        og.addColorStop(1, 'rgba(66, 232, 200, 0)');
        ctx.fillStyle = og;
        ctx.beginPath();
        ctx.arc(ox, oy, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#d9fff6';
        ctx.beginPath();
        ctx.arc(ox, oy, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Drifting golden parchment lantern motes
    for (const m of lanternMotes) {
      const mx = m.x + Math.sin(t * 0.45 + m.phase) * 14;
      const my = ((m.y - t * 6) % 520 + 520) % 520 + 40;
      const glow = ctx.createRadialGradient(mx, my, 1, mx, my, m.r * 5.2);
      glow.addColorStop(0, 'rgba(255, 212, 118, 0.85)');
      glow.addColorStop(1, 'rgba(243, 194, 88, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(mx, my, m.r * 5.2, 0, Math.PI * 2);
      ctx.fill();
    }

    if (aria) {
      ariaPos.x += (aria.pos.x - ariaPos.x) * 0.12;
      ariaPos.y += (aria.pos.y - ariaPos.y) * 0.12;
      const img = getSticker(aria.state?.expression);
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, ariaPos.x - 42, ariaPos.y - 52 + Math.sin(t * 2) * 3, 84, 84);
      }
    }

    ctx.restore();
    rafId = requestAnimationFrame(draw);
  };

  const onClick = (ev) => {
    if (!world) return;
    const rect = canvas.getBoundingClientRect();
    const cssX = ev.clientX - rect.left;
    const cssY = ev.clientY - rect.top;
    const x = (cssX - fitOffsetX) / Math.max(0.01, fitScale);
    const y = (cssY - fitOffsetY) / Math.max(0.01, fitScale);
    if (world.miniGame?.kind === 'orb_hunt' && world.miniGame.active && onOrbClick) {
      const t = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
      for (const orb of world.miniGame.orbs || []) {
        if (orb.collected) continue;
        const z = world.zones.find((zn) => zn.id === orb.zoneId);
        if (!z) continue;
        const ox = z.layout.x + Math.cos(t * 1.4 + z.layout.y) * 28;
        const oy = z.layout.y - 34 + Math.sin(t * 2.6 + z.layout.x) * 8;
        if (Math.hypot(x - ox, y - oy) <= 24) {
          onOrbClick(orb.id);
          return;
        }
      }
    }
    for (const z of world.zones) {
      if (Math.hypot(x - z.layout.x, y - z.layout.y) <= z.layout.radius + 10) {
        onZoneClick?.(z.id);
        return;
      }
    }
  };
  const resolvePos2d = (id) => {
    if (!world) return { x: 500, y: 315 };
    if (!id || id === 'aria') return { x: ariaPos.x, y: ariaPos.y };
    const ent = world.entities.find((e) => e.id === id);
    return ent ? { x: ent.pos.x, y: ent.pos.y } : { x: ariaPos.x, y: ariaPos.y };
  };

  const triggerCollabBeam = (fromId, toId, colorHex = 0x62d8b4) => {
    if (!world) return;
    const color = typeof colorHex === 'number' ? `#${colorHex.toString(16).padStart(6, '0')}` : String(colorHex || '#62d8b4');
    const targets = toId === 'all'
      ? world.entities.filter((e) => e.kind === 'agent_bot').map((e) => e.id)
      : [toId];
    const fromPos = resolvePos2d(fromId);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const tid of targets.slice(0, 4)) {
      const toPos = resolvePos2d(tid);
      if (Math.hypot(fromPos.x - toPos.x, fromPos.y - toPos.y) < 8) continue;
      collabBeams.push({ fromPos, toPos, color, startMs: now, duration: 2.8 });
    }
  };

  const onVisibilityChange = () => {
    if (destroyed) return;
    if (!document.hidden && !rafId) {
      rafId = requestAnimationFrame(draw);
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  canvas.addEventListener('click', onClick);
  rafId = requestAnimationFrame(draw);

  return {
    mode: '2d',
    update(w) { world = w; },
    resize,
    setTheme(next) { curTheme = next === 'night' ? 'night' : 'light'; },
    setCameraPreset() {},
    triggerCollabBeam,
    destroy() {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      canvas.removeEventListener('click', onClick);
    },
  };
}

// apps/yongyeon/src/renderers/web-play/canvas-stage.js
// Clean 2D East Asian ink-wash fallback renderer aligned with the obsidian cliff & jade pond vision
// when WebGL or Three.js CDN is unavailable.

export function createCanvasStage(canvas, { onZoneClick, theme = 'light' } = {}) {
  const ctx = canvas.getContext('2d');
  let world = null;
  let curTheme = theme === 'night' ? 'night' : 'light';
  let ariaPos = { x: 500, y: 315 };
  let rafId = null;
  const stickerCache = new Map();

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
    ctx.fillRect(0, 0, canvas.width, canvas.height);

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
      ctx.fillStyle = e.kind === 'spirit' ? '#f3c96b' : (e.state?.pendingApproval ? '#e5a13b' : '#2d9374');
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y + Math.sin(t * 2.2 + e.pos.x) * 3, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? '#fff' : '#132229';
      ctx.font = '11px "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(e.name, e.pos.x, e.pos.y - 14);
      ctx.restore();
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
    for (const z of world.zones) {
      if (Math.hypot(x - z.layout.x, y - z.layout.y) <= z.layout.radius + 10) {
        onZoneClick?.(z.id);
        return;
      }
    }
  };
  canvas.addEventListener('click', onClick);
  rafId = requestAnimationFrame(draw);

  return {
    mode: '2d',
    update(w) { world = w; },
    resize,
    setTheme(next) { curTheme = next === 'night' ? 'night' : 'light'; },
    setCameraPreset() {},
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      canvas.removeEventListener('click', onClick);
    },
  };
}

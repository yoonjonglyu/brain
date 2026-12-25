// apps/yongyeon/src/renderers/web-play/canvas-stage.js
// Clean 2D East Asian ink-wash fallback renderer when WebGL or Three.js CDN is unavailable.

export function createCanvasStage(canvas, { onZoneClick, theme = 'light' } = {}) {
  const ctx = canvas.getContext('2d');
  let world = null;
  let curTheme = theme === 'night' ? 'night' : 'light';
  let ariaPos = { x: 500, y: 315 };
  let rafId = null;
  const stickerCache = new Map();

  const getSticker = (expr) => {
    const key = expr || 'idle';
    if (!stickerCache.has(key)) {
      const img = new Image();
      img.src = `/api/assets/aria/${key}.png`;
      stickerCache.set(key, img);
    }
    return stickerCache.get(key);
  };

  const draw = (nowMs) => {
    const t = nowMs * 0.001;
    const isNight = curTheme === 'night';
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Ink-wash paper/night sky backdrop
    const bg = ctx.createRadialGradient(500, 315, 40, 500, 315, 620);
    if (isNight) {
      bg.addColorStop(0, '#163c48');
      bg.addColorStop(1, '#071319');
    } else {
      bg.addColorStop(0, '#f4f6f1');
      bg.addColorStop(1, '#d7e1dc');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Layered distant ink mountain silhouettes
    ctx.fillStyle = isNight ? 'rgba(20, 42, 50, 0.7)' : 'rgba(130, 152, 146, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, 190);
    ctx.quadraticCurveTo(220, 60, 460, 155);
    ctx.quadraticCurveTo(720, 40, 1000, 175);
    ctx.lineTo(1000, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();

    if (!world) {
      rafId = requestAnimationFrame(draw);
      return;
    }

    // Bridges
    const drawn = new Set();
    for (const z of world.zones) {
      for (const adjId of z.adjacent) {
        const key = [z.id, adjId].sort().join('|');
        if (drawn.has(key)) continue;
        drawn.add(key);
        const o = world.zones.find((x) => x.id === adjId);
        if (!o) continue;
        ctx.save();
        ctx.strokeStyle = isNight ? 'rgba(130,196,204,0.32)' : 'rgba(42,68,72,0.3)';
        ctx.lineWidth = 7;
        ctx.setLineDash(z.trustTier === 'public' || o.trustTier === 'public' ? [8, 7] : []);
        ctx.beginPath();
        ctx.moveTo(z.layout.x, z.layout.y);
        ctx.lineTo(o.layout.x, o.layout.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Pond ripples
    const pond = world.zones.find((z) => z.id === 'pond');
    if (pond) {
      for (let i = 0; i < 3; i++) {
        const p = ((t * 0.25 + i * 0.33) % 1);
        ctx.strokeStyle = isNight ? `rgba(120,210,220,${(1 - p) * 0.3})` : `rgba(26,107,120,${(1 - p) * 0.28})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pond.layout.x, pond.layout.y, 40 + p * 150, 0, Math.PI * 2);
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
        ? (isNight ? 'rgba(20, 80, 92, 0.72)' : 'rgba(42, 122, 130, 0.24)')
        : (isNight ? 'rgba(24, 48, 56, 0.85)' : 'rgba(255, 255, 255, 0.86)');
      ctx.fill();
      ctx.lineWidth = sel ? 3 : 1.5;
      ctx.strokeStyle = sel ? '#c57b1a' : (isNight ? '#56cfe1' : '#3b555a');
      ctx.stroke();

      ctx.fillStyle = isNight ? '#eef6f6' : '#132229';
      ctx.font = '600 14px "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(z.name, z.layout.x, z.layout.y + z.layout.radius + 20);
      ctx.restore();
    }

    for (const e of world.entities) {
      if (e.id === 'aria') continue;
      ctx.save();
      ctx.fillStyle = e.kind === 'spirit' ? '#f5b942' : (e.state?.pendingApproval ? '#e5a13b' : '#217a57');
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y + Math.sin(t * 2.5 + e.pos.x) * 3, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? '#fff' : '#132229';
      ctx.font = '11px "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(e.name, e.pos.x, e.pos.y - 14);
      ctx.restore();
    }

    if (aria) {
      ariaPos.x += (aria.pos.x - ariaPos.x) * 0.12;
      ariaPos.y += (aria.pos.y - ariaPos.y) * 0.12;
      const img = getSticker(aria.state?.expression);
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, ariaPos.x - 42, ariaPos.y - 52 + Math.sin(t * 2) * 3, 84, 84);
      }
    }

    rafId = requestAnimationFrame(draw);
  };

  const onClick = (ev) => {
    if (!world) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width;
    const y = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height;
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
    resize() {},
    setTheme(next) { curTheme = next === 'night' ? 'night' : 'light'; },
    setCameraPreset() {},
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener('click', onClick);
    },
  };
}

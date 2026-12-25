// apps/yongyeon/src/renderers/web-play/app.js
// Interactive playable Dragon Pond sanctuary client consuming /api/world/* & SSE /api/world/stream.

const canvas = document.getElementById('world-canvas');
const ctx = canvas.getContext('2d');

let world = null;
let bridge = null;
let selectedZoneId = 'pond';
let lastSim = null;
let ariaVisualPos = { x: 500, y: 315 };
const stickerCache = new Map();
const particles = Array.from({ length: 42 }, (_, i) => ({
  x: (i * 97) % 1000,
  y: (i * 173) % 640,
  r: 1 + (i % 3) * 0.7,
  sp: 0.25 + (i % 5) * 0.14,
  phase: i * 0.8,
}));

function getSticker(expr) {
  const key = expr || 'idle';
  if (!stickerCache.has(key)) {
    const img = new Image();
    img.src = `/api/assets/aria/${key}.png`;
    stickerCache.set(key, img);
  }
  return stickerCache.get(key);
}

function showSpeech(text) {
  const el = document.getElementById('aria-speech');
  if (!text) {
    el.hidden = true;
    return;
  }
  el.textContent = text;
  el.hidden = false;
  clearTimeout(showSpeech._t);
  showSpeech._t = setTimeout(() => { el.hidden = true; }, 7500);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  return await res.json();
}

function applyWorld(nextWorld, nextBridge) {
  world = nextWorld;
  if (nextBridge) bridge = nextBridge;
  const aria = world.entities.find((e) => e.id === 'aria');
  if (aria) selectedZoneId = aria.zoneId;
  renderHud();
  renderDock();
  renderChat();
  renderEvents();
  refreshObservation();
}

function renderHud() {
  if (!world) return;
  const aria = world.entities.find((e) => e.id === 'aria');
  const pb = document.getElementById('pill-bridge');
  const mode = bridge?.mode || 'standalone';
  pb.className = `pill ${mode === 'brain-api' ? 'live' : mode === 'local-db-mirror' ? 'mirror' : ''}`;
  pb.textContent = mode === 'brain-api'
    ? 'Brain API 연결됨'
    : mode === 'local-db-mirror'
    ? '로컬 DB 미러링'
    : '독립 성역 모드';

  document.getElementById('pill-clock').textContent = `tick #${world.clock.tickSeq} · ${world.atmosphere.lighting}`;
  document.getElementById('pill-weather').textContent = world.atmosphere.weather;
  document.getElementById('pill-energy').textContent = `에너지 ${Math.round(aria?.state?.energy ?? 0)}%`;
  document.getElementById('pill-clarity').textContent = `맑기 ${Math.round((world.atmosphere.pondClarity ?? 0) * 100)}%`;
}

function renderDock() {
  if (!world) return;
  const zone = world.zones.find((z) => z.id === selectedZoneId) || world.zones[0];
  document.getElementById('zone-title').textContent = `${zone.name} (${zone.enName})`;
  document.getElementById('zone-desc').textContent = zone.description;
  document.getElementById('zone-trust').textContent = zone.trustTier;

  const container = document.getElementById('zone-objects');
  container.innerHTML = '';
  const objs = world.objects.filter((o) => o.zoneId === zone.id);
  for (const obj of objs) {
    const card = document.createElement('div');
    card.className = 'obj-card';
    const title = document.createElement('strong');
    title.textContent = obj.title;
    card.appendChild(title);
    for (const verb of obj.affordances) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-sm';
      btn.textContent = verb;
      btn.onclick = async () => {
        const note = document.getElementById('custom-note').value.trim();
        const data = await api('/api/world/act', {
          method: 'POST',
          body: JSON.stringify({
            type: 'interact',
            actorId: 'aria',
            objectId: obj.id,
            verb,
            autoMove: true,
            title: note || undefined,
            note: note || undefined,
          }),
        });
        if (data.ok) {
          applyWorld(data.world);
          if (data.delta?.effects?.[0]) showSpeech(data.delta.effects[0]);
        } else {
          showSpeech(`차단됨: ${(data.violations || []).join(', ')}`);
        }
      };
      card.appendChild(btn);
    }
    container.appendChild(card);
  }
}

function renderChat() {
  if (!world) return;
  const feed = document.getElementById('chat-feed');
  feed.innerHTML = '';
  const msgs = world.recentMessages || [];
  if (msgs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'msg aria';
    empty.innerHTML = '<div class="meta">Aria</div>용연에 오신 걸 환영해요! 왼쪽 지도를 클릭하거나 말을 걸어 보세요.';
    feed.appendChild(empty);
    return;
  }
  for (const m of msgs) {
    const div = document.createElement('div');
    div.className = `msg ${m.actorId === 'user' ? 'user' : 'aria'}`;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${m.name} · #${m.seq}`;
    const body = document.createElement('div');
    body.textContent = m.text;
    div.appendChild(meta);
    div.appendChild(body);
    feed.appendChild(div);
  }
  feed.scrollTop = feed.scrollHeight;
}

function renderEvents() {
  if (!world) return;
  const list = document.getElementById('event-list');
  list.innerHTML = '';
  for (const ev of (world.recentEvents || []).slice(0, 18)) {
    const div = document.createElement('div');
    div.className = 'event-item';
    div.innerHTML = `<span class="ev-seq">#${ev.seq} [${ev.actionType}]</span>${escapeHtml(ev.summary)}`;
    list.appendChild(div);
  }
}

async function refreshObservation() {
  const data = await api('/api/world/observation').catch(() => null);
  if (!data?.ok) return;
  document.getElementById('obs-digest').textContent = data.digest;
  document.getElementById('obs-tokens').textContent = `~${data.approxTokens} tokens`;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function drawFrame(nowMs) {
  const t = nowMs * 0.001;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!world) {
    requestAnimationFrame(drawFrame);
    return;
  }

  // Sky / water background tinted by KST lighting
  const lighting = world.atmosphere.lighting;
  const grad = ctx.createRadialGradient(500, 315, 40, 500, 315, 640);
  if (lighting === 'day') {
    grad.addColorStop(0, '#135f73');
    grad.addColorStop(1, '#092330');
  } else if (lighting === 'dawn' || lighting === 'dusk') {
    grad.addColorStop(0, '#2a4d69');
    grad.addColorStop(0.6, '#1c2b3d');
    grad.addColorStop(1, '#0d1522');
  } else {
    grad.addColorStop(0, '#0f3d4c');
    grad.addColorStop(0.55, '#071c26');
    grad.addColorStop(1, '#040c12');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Ambient starlight / rain particles
  const isRain = world.atmosphere.weather === 'rain' || world.atmosphere.weather === 'storm';
  ctx.save();
  for (const p of particles) {
    if (isRain) {
      const py = (p.y + nowMs * 0.4 * p.sp) % canvas.height;
      ctx.strokeStyle = 'rgba(130, 210, 235, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.x, py);
      ctx.lineTo(p.x - 6, py + 16);
      ctx.stroke();
    } else {
      const alpha = 0.18 + Math.sin(t * p.sp * 3 + p.phase) * 0.14;
      ctx.fillStyle = `rgba(195, 240, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Draw bridges connecting adjacent zones
  const drawn = new Set();
  ctx.save();
  for (const z of world.zones) {
    for (const adjId of z.adjacent) {
      const key = [z.id, adjId].sort().join('|');
      if (drawn.has(key)) continue;
      drawn.add(key);
      const other = world.zones.find((x) => x.id === adjId);
      if (!other) continue;
      const isPublicGate = z.trustTier === 'public' || other.trustTier === 'public';
      ctx.strokeStyle = isPublicGate ? 'rgba(154, 230, 180, 0.42)' : 'rgba(126, 200, 227, 0.26)';
      ctx.lineWidth = isPublicGate ? 6 : 10;
      ctx.setLineDash(isPublicGate ? [10, 8] : []);
      ctx.beginPath();
      ctx.moveTo(z.layout.x, z.layout.y);
      ctx.lineTo(other.layout.x, other.layout.y);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Draw animated pond ripples
  const pond = world.zones.find((z) => z.id === 'pond');
  if (pond) {
    const intensity = world.atmosphere.rippleIntensity ?? 0.2;
    for (let i = 0; i < 4; i++) {
      const prog = ((t * (0.28 + intensity * 0.4) + i * 0.25) % 1);
      const rad = 36 + prog * (pond.layout.radius + 45);
      ctx.strokeStyle = `rgba(86, 207, 225, ${(1 - prog) * (0.22 + intensity * 0.35)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pond.layout.x, pond.layout.y, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Draw 6 zones
  for (const z of world.zones) {
    const selected = z.id === selectedZoneId;
    ctx.save();
    ctx.beginPath();
    ctx.arc(z.layout.x, z.layout.y, z.layout.radius, 0, Math.PI * 2);
    const zg = ctx.createRadialGradient(z.layout.x, z.layout.y - 12, 8, z.layout.x, z.layout.y, z.layout.radius);
    zg.addColorStop(0, `${z.layout.accent}44`);
    zg.addColorStop(1, `${z.layout.color}aa`);
    ctx.fillStyle = zg;
    ctx.fill();
    ctx.lineWidth = selected ? 3.5 : 1.5;
    ctx.strokeStyle = selected ? '#f6c453' : `${z.layout.accent}88`;
    ctx.stroke();

    // Zone label
    ctx.fillStyle = '#eef8fa';
    ctx.font = '600 14px "Malgun Gothic", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(z.name, z.layout.x, z.layout.y + z.layout.radius + 18);

    // Relic / object counter dots inside zone
    const objCount = world.objects.filter((o) => o.zoneId === z.id).length;
    ctx.fillStyle = 'rgba(234, 246, 246, 0.72)';
    ctx.font = '11px sans-serif';
    ctx.fillText(`${z.trustTier} · 오브젝트 ${objCount}`, z.layout.x, z.layout.y + z.layout.radius + 32);
    ctx.restore();
  }

  // Draw spirit & visitor entities
  for (const e of world.entities) {
    if (e.id === 'aria') continue;
    const bob = Math.sin(t * 2.5 + e.pos.x * 0.05) * 4;
    ctx.save();
    if (e.kind === 'spirit') {
      ctx.fillStyle = 'rgba(246, 196, 83, 0.85)';
      ctx.shadowColor = '#f6c453';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y + bob, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fff9db';
      ctx.font = '11px "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`✨ ${e.name}`, e.pos.x, e.pos.y + bob - 14);
    } else if (e.kind === 'visitor') {
      ctx.fillStyle = 'rgba(154, 230, 180, 0.9)';
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y + bob, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e6fffa';
      ctx.font = '11px "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`🍵 ${e.name}`, e.pos.x, e.pos.y + bob - 16);
    }
    ctx.restore();
  }

  // Smoothly glide Aria to her active zone position
  const aria = world.entities.find((e) => e.id === 'aria');
  if (aria) {
    ariaVisualPos.x += (aria.pos.x - ariaVisualPos.x) * 0.1;
    ariaVisualPos.y += (aria.pos.y - ariaVisualPos.y) * 0.1;
    const bob = Math.sin(t * 2.2) * 3.5;
    const img = getSticker(aria.state?.expression);
    if (img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.shadowColor = 'rgba(86, 207, 225, 0.45)';
      ctx.shadowBlur = 18;
      ctx.drawImage(img, ariaVisualPos.x - 42, ariaVisualPos.y - 54 + bob, 84, 84);
      ctx.restore();
    } else {
      ctx.fillStyle = '#56cfe1';
      ctx.beginPath();
      ctx.arc(ariaVisualPos.x, ariaVisualPos.y + bob, 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 12px "Malgun Gothic", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Aria · ${aria.state?.expression || 'idle'}`, ariaVisualPos.x, ariaVisualPos.y + 42 + bob);
  }

  requestAnimationFrame(drawFrame);
}

// Canvas click -> move Aria to clicked zone
canvas.addEventListener('click', async (ev) => {
  if (!world) return;
  const rect = canvas.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) / rect.width) * canvas.width;
  const y = ((ev.clientY - rect.top) / rect.height) * canvas.height;
  for (const z of world.zones) {
    const dist = Math.hypot(x - z.layout.x, y - z.layout.y);
    if (dist <= z.layout.radius + 12) {
      selectedZoneId = z.id;
      const res = await api('/api/world/act', {
        method: 'POST',
        body: JSON.stringify({ type: 'move', actorId: 'aria', toZoneId: z.id, direct: true }),
      });
      if (res.ok) {
        applyWorld(res.world);
        showSpeech(`'${z.name}'(으)로 이동했어요!`);
      }
      return;
    }
  }
});

// Tabs
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-body').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

document.getElementById('btn-tick').addEventListener('click', async () => {
  const res = await api('/api/world/act', { method: 'POST', body: JSON.stringify({ type: 'tick' }) });
  if (res.ok) applyWorld(res.world);
});

document.getElementById('btn-sync').addEventListener('click', async () => {
  const res = await api('/api/world/sync', { method: 'POST' });
  if (res.ok) {
    applyWorld(res.world, res.bridge);
    showSpeech(`동기화 완료 (${res.sync.mode}, ${res.sync.applied}건 반영)`);
  }
});

document.getElementById('btn-spawn-spirit').addEventListener('click', async () => {
  const idx = (world?.clock?.tickSeq || 0) + 1;
  const res = await api('/api/world/act', {
    method: 'POST',
    body: JSON.stringify({
      type: 'spawn_spirit',
      spiritId: `spirit_demo_${idx}`,
      name: `연못 불꽃 #${idx}`,
      role: 'task',
      zoneId: selectedZoneId === 'courtyard' ? 'pond' : selectedZoneId,
      sourceRef: `demo:spirit:${idx}`,
    }),
  });
  if (res.ok) {
    applyWorld(res.world);
    showSpeech(`새 정령이 나타났어요!`);
  }
});

document.getElementById('btn-spawn-visitor').addEventListener('click', async () => {
  const idx = (world?.clock?.tickSeq || 0) + 1;
  const res = await api('/api/world/act', {
    method: 'POST',
    body: JSON.stringify({
      type: 'spawn_visitor',
      visitorId: `visitor_${idx}`,
      name: `나그네 DOLL #${idx}`,
      publicBio: '용연 객청 차 한 잔 마시러 왔습니다.',
    }),
  });
  if (res.ok) {
    applyWorld(res.world);
    showSpeech('객청(courtyard)에 손님이 도착했어요! (내실 진입 차단됨)');
  }
});

document.getElementById('chat-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const input = document.getElementById('chat-input');
  const message = input.value.trim();
  if (!message) return;
  input.value = '';
  showSpeech('생각 중...');
  const res = await api('/api/world/chat', {
    method: 'POST',
    body: JSON.stringify({ message }),
  });
  if (res.ok) {
    applyWorld(res.world, res.bridge);
    showSpeech(res.reply);
  }
});

document.getElementById('btn-run-sim').addEventListener('click', async () => {
  const goal = document.getElementById('sim-goal').value.trim() || '다음 최적 행동 탐색';
  const res = await api('/api/world/simulate', {
    method: 'POST',
    body: JSON.stringify({ goal }),
  });
  if (!res.ok) return;
  lastSim = res.simulation;
  const box = document.getElementById('sim-results');
  box.innerHTML = '';
  lastSim.evaluations.forEach((ev, idx) => {
    const card = document.createElement('div');
    card.className = `sim-card ${idx === 0 ? 'best' : ''}`;
    const stepsHtml = ev.stepTrace.map((s) => `<li>${escapeHtml(s.action)}: ${escapeHtml((s.effects || []).join(', '))}</li>`).join('');
    card.innerHTML = `
      <div class="sim-card-head">
        <span>${idx === 0 ? '★ ' : ''}${escapeHtml(ev.label)}</span>
        <span class="sim-score">점수 ${ev.driveUtilityScore}</span>
      </div>
      <div>${escapeHtml(ev.predictedSummary)} · 리스크 ${ev.riskScore}</div>
      <ul class="sim-steps">${stepsHtml}</ul>
    `;
    const btn = document.createElement('button');
    btn.className = idx === 0 ? 'btn btn-primary btn-sm' : 'btn btn-sm';
    btn.textContent = '이 계획 실행 (Commit)';
    btn.onclick = async () => {
      const cRes = await api('/api/world/commit-plan', {
        method: 'POST',
        body: JSON.stringify({ traceId: lastSim.traceId, evaluation: ev, actions: ev.actions }),
      });
      if (cRes.ok) {
        applyWorld(cRes.world);
        showSpeech(`계획 실행 완료! (예측 오차 ${cRes.errorCheck?.predictionError ?? 0})`);
      }
    };
    card.appendChild(btn);
    box.appendChild(card);
  });
});

// Initial load + SSE live updates
async function boot() {
  const init = await api('/api/world/state');
  if (init.ok) {
    applyWorld(init.world, init.bridge);
    const aria = init.world.entities.find((e) => e.id === 'aria');
    if (aria) ariaVisualPos = { x: aria.pos.x, y: aria.pos.y };
  }
  const es = new EventSource('/api/world/stream');
  es.addEventListener('delta', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data.state) applyWorld(data.state, data.bridge);
    } catch {}
  });
  requestAnimationFrame(drawFrame);
}

boot();

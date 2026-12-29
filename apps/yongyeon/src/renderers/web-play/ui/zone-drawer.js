// apps/yongyeon/src/renderers/web-play/ui/zone-drawer.js
// Zone Inspector Drawer (Hideout Phase 2): pond, nest, archive, craft, observatory, courtyard.

const ZONE_LABELS = {
  pond: ['용연 연못', 'System 1 · 드라이브 · 상태'],
  nest: ['청룡의 둥지', '에너지 · 휴식 · 차 나누기'],
  archive: ['기억의 서고', '신념 · 저널 검색'],
  craft: ['장인의 공방', '유물 · 실시간 Brain 작업'],
  observatory: ['별빛 관측대', '크론 · Dry-Run 안전 미리보기'],
  courtyard: ['방문객 객청', '외부 봇 피어 · MCP 연결'],
};

export function createZoneDrawerController({
  api,
  escapeHtml,
  getWorld,
  getSelectedZoneId,
  applyWorld,
  showSpeech,
  soundscape,
}) {
  const drawerBackdrop = document.getElementById('zone-drawer-backdrop');
  const drawerBody = document.getElementById('zone-drawer-body');
  const drawerTitle = document.getElementById('drawer-title');
  const drawerEyebrow = document.getElementById('drawer-eyebrow');

  let drawerZoneId = 'pond';
  let lastOffice = null;
  let lastCreatedPeerInfo = null;
  let lastIssuedPassport = null;
  let lastPassports = [];

  async function openZoneDrawer(zoneId) {
    drawerZoneId = zoneId || getSelectedZoneId() || 'pond';
    if (!drawerBackdrop) return;
    drawerBackdrop.hidden = false;
    await refreshZoneDrawer();
  }

  function closeZoneDrawer() {
    if (!drawerBackdrop) return;
    drawerBackdrop.hidden = true;
    lastCreatedPeerInfo = null; // never keep newly minted token in memory after closing
  }

  async function refreshZoneDrawer() {
    const [title, sub] = ZONE_LABELS[drawerZoneId] || ['용연 공간', '아지트'];
    if (drawerTitle) drawerTitle.textContent = title;
    if (drawerEyebrow) drawerEyebrow.textContent = sub;
    document.querySelectorAll('#drawer-zone-tabs [data-dzone]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dzone === drawerZoneId);
    });
    const res = await api('/api/world/office').catch(() => null);
    if (res?.ok) lastOffice = res.office;
    if (drawerZoneId === 'courtyard') {
      const pr = await api('/api/world/passports').catch(() => null);
      if (pr?.ok) lastPassports = pr.passports || [];
    }
    renderZoneDrawerBody();
  }

  function renderZoneDrawerBody() {
    if (!drawerBody) return;
    const o = lastOffice;
    const world = getWorld();
    if (!o) {
      drawerBody.innerHTML = '<div class="drawer-section"><p>상태를 불러오는 중...</p></div>';
      return;
    }
    const staleTag = o.stale
      ? '<span class="status-badge badge-needs-input">오래됨/독립</span>'
      : '<span class="status-badge badge-ready">연결됨</span>';

    if (drawerZoneId === 'pond') {
      const dec = o.decision;
      const aria = world?.entities?.find((e) => e.id === 'aria');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>성역 & 브리지 상태</h4>${staleTag}</div>
          <div class="drawer-kv">
            <div><span>모드</span><strong>${escapeHtml(o.bridgeMode)}</strong></div>
            <div><span>Aria 에너지</span><strong>${aria?.state?.energy ?? o.dollState?.energy ?? '-'}%</strong></div>
            <div><span>연못 맑기</span><strong>${Math.round((world?.atmosphere?.pondClarity ?? 0.9) * 100)}%</strong></div>
            <div><span>대기 승인</span><strong>${o.pendingApprovalsCount}건</strong></div>
          </div>
        </div>
        <div class="drawer-section">
          <h4>날씨 · 조명 분위기</h4>
          <div class="avatar-actions">
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="clear">☀️ 맑음</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="mist">🌫️ 안개</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="rain">🌧️ 비</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="starlight">✨ 별빛</button>
          </div>
        </div>
        <div class="drawer-section">
          <h4>System 1 판단 모델 지표</h4>
          ${dec ? `
            <div class="drawer-kv">
              <div><span>총 판정</span><strong>${dec.totalDecisions}</strong></div>
              <div><span>절감 추정 토큰</span><strong>${dec.estimatedTokensSaved}</strong></div>
              <div><span>Brier 점수</span><strong>${dec.brierScore !== null ? dec.brierScore.toFixed(3) : '측정 전'}</strong></div>
              <div><span>ECE 오차</span><strong>${dec.ece !== null ? dec.ece.toFixed(3) : '측정 전'}</strong></div>
            </div>
          ` : '<p class="panel-note">실시간 Brain API 연결 시 System 1 보정 지표가 표시돼요.</p>'}
        </div>
        <div class="drawer-section">
          <h4>드라이브 균형</h4>
          ${(o.drives || []).length
            ? o.drives.map((d) => `<div class="drive-row"><span>${escapeHtml(d.id)}</span><div class="drive-bar"><i style="width:${Math.round((d.weight || 0) * 100)}%"></i></div><span>${Math.round((d.weight || 0) * 100)}%</span></div>`).join('')
            : '<p class="panel-note">연결된 DOLL 드라이브 정보가 없어요.</p>'}
        </div>`;
      drawerBody.querySelectorAll('.drawer-wx-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const w = btn.dataset.wx;
          const r = await api('/api/world/atmosphere', {
            method: 'POST',
            body: JSON.stringify({ weather: w }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`용연 날씨를 '${w}'(으)로 바꿨어요.`); }
        });
      });
    } else if (drawerZoneId === 'nest') {
      const aria = world?.entities?.find((e) => e.id === 'aria');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>Aria 휴식 공간</h4>
          <div class="drawer-kv">
            <div><span>현재 기분</span><strong>${escapeHtml(aria?.state?.mood || '평온함')}</strong></div>
            <div><span>에너지</span><strong>${aria?.state?.energy ?? 80}%</strong></div>
          </div>
          <div class="avatar-actions">
            <button type="button" class="btn btn-primary btn-sm" id="drawer-btn-rest">🌙 둥지에서 쉬기</button>
            <button type="button" class="btn btn-sm" id="drawer-btn-tea">🍵 전원 차 나누기</button>
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-btn-rest')?.addEventListener('click', async () => {
        const r = await api('/api/world/act', {
          method: 'POST',
          body: JSON.stringify({ type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true }),
        });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech('청룡의 둥지에서 편안히 쉬고 있어요.'); }
      });
      drawerBody.querySelector('#drawer-btn-tea')?.addEventListener('click', async () => {
        const r = await api('/api/world/hideout/tea-round', { method: 'POST', body: '{}' });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech('모두 모여 따뜻한 차를 나눴어요.'); }
      });
    } else if (drawerZoneId === 'archive') {
      const notes = Array.isArray(world?.whiteboard) ? world.whiteboard : [];
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>📌 아지트 공용 화이트보드 (${notes.length})</h4>
          <form class="drawer-form" id="drawer-wb-form">
            <input type="text" id="wb-text" placeholder="팀에게 남길 메모 (<= 200자)..." required />
            <button type="submit" class="btn btn-primary btn-sm">메모 붙이기</button>
          </form>
          <div class="drawer-list">
            ${notes.length
              ? notes.map((n) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(n.authorName)}</span><button type="button" class="btn btn-sm btn-ghost drawer-wb-del" data-nid="${escapeHtml(n.id)}">✕</button></div><div>${escapeHtml(n.text)}</div></div>`).join('')
              : '<p class="panel-note">아직 붙어 있는 화이트보드 메모가 없어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>신념 & 저널 검색</h4>
          <input type="search" id="drawer-archive-q" placeholder="키워드로 검색..." style="padding:7px 9px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--ink);" />
          <div class="drawer-list" id="drawer-archive-list"></div>
        </div>`;
      drawerBody.querySelector('#drawer-wb-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const text = drawerBody.querySelector('#wb-text')?.value?.trim();
        const r = await api('/api/world/whiteboard', { method: 'POST', body: JSON.stringify({ text, zoneId: 'archive', color: 'jade' }) });
        if (r?.ok) { applyWorld(r.world); renderZoneDrawerBody(); showSpeech('화이트보드에 메모를 붙였어요.'); }
      });
      drawerBody.querySelectorAll('.drawer-wb-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const r = await api(`/api/world/whiteboard/${encodeURIComponent(btn.dataset.nid)}`, { method: 'DELETE' });
          if (r?.ok) { applyWorld(r.world); renderZoneDrawerBody(); }
        });
      });
      const drawItems = (q = '') => {
        const term = q.trim().toLowerCase();
        const beliefs = (o.beliefs || []).filter((b) => !term || `${b.category} ${b.statement}`.toLowerCase().includes(term));
        const journal = (o.recentJournal || []).filter((j) => !term || `${j.driveId} ${j.summary}`.toLowerCase().includes(term));
        const target = drawerBody.querySelector('#drawer-archive-list');
        if (!target) return;
        const rows = [
          ...beliefs.map((b) => `<div class="drawer-item"><div class="drawer-item-head"><span>신념 · ${escapeHtml(b.category)}</span><span>${Math.round((b.confidence || 0) * 100)}%</span></div><div>${escapeHtml(b.statement)}</div></div>`),
          ...journal.map((j) => `<div class="drawer-item"><div class="drawer-item-head"><span>저널 · ${escapeHtml(j.driveId || j.kind)}</span></div><div>${escapeHtml(j.summary)}</div></div>`),
        ];
        target.innerHTML = rows.length ? rows.join('') : '<p class="panel-note">일치하는 기록이 없어요.</p>';
      };
      drawItems();
      drawerBody.querySelector('#drawer-archive-q')?.addEventListener('input', (ev) => drawItems(ev.target.value));
    } else if (drawerZoneId === 'craft') {
      const quests = Array.isArray(world?.quests) ? world.quests : [];
      const botOptions = (world?.entities || []).filter((e) => e.id === 'aria' || e.kind === 'agent_bot');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>아지트 공용 퀘스트 보드 (${quests.filter((q) => q.status !== 'done').length} 진행)</h4>
          <form class="drawer-form" id="drawer-quest-form">
            <input type="text" id="quest-title" placeholder="새 퀘스트 제목 (예: 연못 등불 점검)" required />
            <select id="quest-zone">
              <option value="craft">공방 (craft)</option>
              <option value="pond">연못 (pond)</option>
              <option value="archive">서고 (archive)</option>
              <option value="observatory">관측대 (observatory)</option>
              <option value="nest">둥지 (nest)</option>
            </select>
            <input type="text" id="quest-reward" placeholder="완료 보상 유물 이름 (선택)" />
            <button type="submit" class="btn btn-primary btn-sm">퀘스트 등록</button>
          </form>
          <div class="drawer-list" id="drawer-quest-list">
            ${quests.length
              ? quests.map((q) => `
                <div class="drawer-item">
                  <div class="drawer-item-head">
                    <span>${escapeHtml(q.title)}</span>
                    <span class="mini-chip">${escapeHtml(q.status)} · ${q.progress}%</span>
                  </div>
                  <div style="font-size:11px;color:var(--muted);">구역: ${escapeHtml(q.zoneId)}${q.assigneeId ? ` · 담당: ${escapeHtml(q.assigneeId)}` : ''}${q.rewardRelic ? ` · 보상: ${escapeHtml(q.rewardRelic)}` : ''}</div>
                  ${q.status !== 'done' ? `
                    <div class="avatar-actions" style="margin-top:5px;">
                      <button type="button" class="btn btn-sm drawer-quest-claim" data-qid="${escapeHtml(q.id)}">수락(${escapeHtml(botOptions[0]?.name || 'Aria')})</button>
                      <button type="button" class="btn btn-sm btn-primary drawer-quest-done" data-qid="${escapeHtml(q.id)}">완료</button>
                    </div>` : ''}
                </div>`).join('')
              : '<p class="panel-note">등록된 아지트 퀘스트가 없어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>실시간 Brain 작업</h4>${staleTag}</div>
          <div class="drawer-list">
            ${o.tasks.length
              ? o.tasks.map((t) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(t.title)}</span><span class="mini-chip">${escapeHtml(t.status)}</span></div></div>`).join('')
              : '<p class="panel-note">표시할 실시간 작업이 없어요. (오프라인/독립 모드에서는 가짜 작업을 만들지 않아요.)</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>공방 유물 (${o.relics.length})</h4>
          <div class="drawer-list">
            ${o.relics.length
              ? o.relics.map((r) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(r.title)}</span></div><div>${escapeHtml(r.summary)}</div></div>`).join('')
              : '<p class="panel-note">아직 제작된 유물이 없어요.</p>'}
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-quest-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const title = drawerBody.querySelector('#quest-title')?.value?.trim();
        const zoneId = drawerBody.querySelector('#quest-zone')?.value || 'craft';
        const rewardRelic = drawerBody.querySelector('#quest-reward')?.value?.trim() || undefined;
        const r = await api('/api/world/quests', {
          method: 'POST',
          body: JSON.stringify({ title, zoneId, rewardRelic }),
        });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`퀘스트 '${title}'을(를) 보드에 올렸어요.`); }
      });
      drawerBody.querySelectorAll('.drawer-quest-claim').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const qid = btn.dataset.qid;
          const assigneeId = botOptions[0]?.id || 'aria';
          const r = await api(`/api/world/quests/${encodeURIComponent(qid)}/claim`, {
            method: 'POST',
            body: JSON.stringify({ assigneeId }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); }
        });
      });
      drawerBody.querySelectorAll('.drawer-quest-done').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const qid = btn.dataset.qid;
          const r = await api(`/api/world/quests/${encodeURIComponent(qid)}/complete`, {
            method: 'POST',
            body: JSON.stringify({ actorId: 'aria' }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); soundscape.playChime('celebrate'); showSpeech('퀘스트를 완료하고 성역 보상을 남겼어요!'); }
        });
      });
    } else if (drawerZoneId === 'observatory') {
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>예약 크론 (${o.crons.length})</h4>${staleTag}</div>
          <div class="drawer-list">
            ${o.crons.length
              ? o.crons.map((c) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(c.title)}</span><span class="mini-chip">${escapeHtml(c.status)}</span></div><div>${escapeHtml(c.cron)}${c.failureStreak ? ` · 연속 실패 ${c.failureStreak}` : ''}</div></div>`).join('')
              : '<p class="panel-note">등록된 크론이 없거나 연결되지 않았어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>Dry-Run 안전 미리보기</h4>
          <form class="drawer-form" id="drawer-dryrun-form">
            <input type="text" id="drawer-dryrun-cmd" value="git status" placeholder="시뮬레이션할 명령 (실행 안 됨)" />
            <button type="submit" class="btn btn-primary btn-sm">안전성 예측</button>
          </form>
          <pre class="drawer-pre" id="drawer-dryrun-out">명령을 입력해 부작용 없이 위험도를 미리 확인해 보세요.</pre>
        </div>
        <div class="drawer-section">
          <h4>🤖 커스텀 동료 봇 영입 (world-local)</h4>
          <form class="drawer-form" id="drawer-bot-form">
            <input type="text" id="new-bot-name" placeholder="봇 이름 (예: 리뷰어 루나)" required />
            <input type="text" id="new-bot-role" value="reviewer" placeholder="역할 (예: reviewer, designer)" />
            <select id="new-bot-zone">
              <option value="pond">연못 (pond)</option>
              <option value="observatory">관측대 (observatory)</option>
              <option value="craft">공방 (craft)</option>
              <option value="archive">서고 (archive)</option>
            </select>
            <button type="submit" class="btn btn-primary btn-sm">아지트에 영입</button>
          </form>
        </div>`;
      drawerBody.querySelector('#drawer-bot-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = drawerBody.querySelector('#new-bot-name')?.value?.trim();
        const role = drawerBody.querySelector('#new-bot-role')?.value?.trim() || 'helper';
        const zoneId = drawerBody.querySelector('#new-bot-zone')?.value || 'pond';
        const r = await api('/api/world/hideout/bots', { method: 'POST', body: JSON.stringify({ name, role, zoneId }) });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`'${name}' 봇을 아지트에 영입했어요!`); }
        else if (r?.error) showSpeech(r.error);
      });
      drawerBody.querySelector('#drawer-dryrun-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const cmd = drawerBody.querySelector('#drawer-dryrun-cmd')?.value?.trim() || 'git status';
        const outEl = drawerBody.querySelector('#drawer-dryrun-out');
        const r = await api('/api/world/dry-run', {
          method: 'POST',
          body: JSON.stringify({ actions: [{ kind: 'shell', command: cmd }] }),
        });
        if (outEl) {
          outEl.textContent = r?.ok
            ? `[${r.source}] valid=${r.valid} · hints=${(r.riskHints || []).join(', ') || 'none'}\n${JSON.stringify(r.predictedDeltas || {}, null, 2)}`
            : `오류: ${r?.error || '실패'}`;
        }
      });
    } else if (drawerZoneId === 'courtyard') {
      const tokenBlock = lastCreatedPeerInfo ? `
        <div class="drawer-token-box">
          <strong>새 피어 등록됨 (${escapeHtml(lastCreatedPeerInfo.peer.botId)}) — 토큰은 지금 한 번만 표시돼요!</strong>
          <pre class="drawer-pre">${escapeHtml(lastCreatedPeerInfo.mcpJson)}</pre>
          <button type="button" class="btn btn-sm btn-primary" id="drawer-copy-mcp">MCP JSON 복사</button>
        </div>` : '';
      drawerBody.innerHTML = `
        ${tokenBlock}
        <div class="drawer-section">
          <h4>연결된 외부 피어 (${o.peers.length})</h4>
          <div class="drawer-list">
            ${o.peers.length
              ? o.peers.map((p) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(p.name)} (${escapeHtml(p.adapter)})</span><span class="mini-chip">${escapeHtml(p.trustScope)} · ${p.online ? 'online' : 'offline'}${p.webhookConfigured ? ' · webhook' : ''}</span></div><div class="avatar-actions" style="margin-top:4px;"><button type="button" class="btn btn-sm btn-danger drawer-peer-del" data-pid="${escapeHtml(p.botId)}">연결 해제</button></div></div>`).join('')
              : '<p class="panel-note">등록된 외부 봇(Hermes/Dot/Muse)이 없어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>외부 봇 피어 등록</h4>
          <form class="drawer-form" id="drawer-peer-form">
            <input type="text" id="peer-name" placeholder="봇 이름 (예: Hermes)" required />
            <select id="peer-adapter">
              <option value="mcp">MCP (stdio)</option>
              <option value="hermes">Hermes</option>
              <option value="dot">Dot</option>
              <option value="muse">Muse</option>
              <option value="custom">Custom HTTP</option>
            </select>
            <select id="peer-scope">
              <option value="courtyard">courtyard (객청 전용 · 안전)</option>
              <option value="hideout">hideout (아지트 전체 협업)</option>
            </select>
            <input type="url" id="peer-webhook" placeholder="로컬 Webhook URL (선택, localhost 루프백 전용)" />
            <button type="submit" class="btn btn-primary btn-sm">피어 등록 & 토큰 발급</button>
          </form>
        </div>
        <div class="drawer-section">
          <h4>🎟️ 객청 초대장 (Ed25519)</h4>
          ${lastIssuedPassport ? `
            <div class="drawer-token-box">
              <strong>초대장 발급됨 (${escapeHtml(lastIssuedPassport.passportId)})</strong>
              <pre class="drawer-pre">${escapeHtml(JSON.stringify(lastIssuedPassport.capsule, null, 2))}</pre>
            </div>` : ''}
          <form class="drawer-form" id="drawer-passport-form">
            <input type="text" id="passport-guest" placeholder="손님 이름 (예: 친구 아리아)" required />
            <input type="text" id="passport-note" placeholder="환영 메모 (선택)" />
            <button type="submit" class="btn btn-sm btn-primary">서명된 객청 초대장 발급</button>
          </form>
          <div class="drawer-list">
            ${lastPassports.length
              ? lastPassports.map((p) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(p.guestName)}</span><span class="mini-chip">${p.revoked ? '폐기됨' : '유효'}</span></div>${!p.revoked ? `<button type="button" class="btn btn-sm btn-danger drawer-passport-revoke" data-ppid="${escapeHtml(p.passportId)}" style="margin-top:4px;">폐기</button>` : ''}</div>`).join('')
              : '<p class="panel-note">발급된 Ed25519 객청 초대장이 없어요.</p>'}
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-copy-mcp')?.addEventListener('click', async () => {
        if (!lastCreatedPeerInfo?.mcpJson) return;
        try {
          await navigator.clipboard.writeText(lastCreatedPeerInfo.mcpJson);
          showSpeech('MCP 설정 JSON을 클립보드에 복사했어요.');
        } catch {
          showSpeech('복사 권한이 없어요. 텍스트를 직접 선택해 주세요.');
        }
      });
      drawerBody.querySelectorAll('.drawer-peer-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.dataset.pid;
          const r = await api(`/api/world/peers/${encodeURIComponent(pid)}`, { method: 'DELETE' });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`${pid} 연결을 해제했어요.`); }
        });
      });
      drawerBody.querySelector('#drawer-peer-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = drawerBody.querySelector('#peer-name')?.value?.trim();
        const adapter = drawerBody.querySelector('#peer-adapter')?.value || 'mcp';
        const trustScope = drawerBody.querySelector('#peer-scope')?.value || 'courtyard';
        const webhookUrl = drawerBody.querySelector('#peer-webhook')?.value?.trim() || undefined;
        const r = await api('/api/world/peers/register', {
          method: 'POST',
          body: JSON.stringify({ name, adapter, trustScope, webhookUrl }),
        });
        if (r?.ok) {
          const mcpJson = JSON.stringify({
            mcpServers: {
              [`yongyeon-${r.peer.botId}`]: {
                command: 'node',
                args: ['apps/yongyeon/src/cli.js', 'mcp', '--url', location.origin, '--bot-id', r.peer.botId, '--name', r.peer.name, '--scope', r.peer.trustScope],
                env: { YONGYEON_PEER_TOKEN: r.token },
              },
            },
          }, null, 2);
          lastCreatedPeerInfo = { peer: r.peer, mcpJson };
          applyWorld(r.world);
          refreshZoneDrawer();
        } else {
          showSpeech(r?.error || '피어 등록에 실패했어요.');
        }
      });
      drawerBody.querySelector('#drawer-passport-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const guestName = drawerBody.querySelector('#passport-guest')?.value?.trim();
        const note = drawerBody.querySelector('#passport-note')?.value?.trim() || '';
        const r = await api('/api/world/passports/issue', {
          method: 'POST',
          body: JSON.stringify({ guestName, note, ttlMinutes: 60 }),
        });
        if (r?.ok) {
          lastIssuedPassport = r;
          lastPassports = r.passports || [];
          renderZoneDrawerBody();
          showSpeech(`'${guestName}'님의 Ed25519 객청 초대장을 발급했어요.`);
        }
      });
      drawerBody.querySelectorAll('.drawer-passport-revoke').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const ppid = btn.dataset.ppid;
          const r = await api(`/api/world/passports/${encodeURIComponent(ppid)}`, { method: 'DELETE' });
          if (r?.ok) {
            lastPassports = r.passports || [];
            renderZoneDrawerBody();
            showSpeech('초대장을 폐기했어요.');
          }
        });
      });
    }
  }

  function mount() {
    document.getElementById('btn-open-zone-drawer')?.addEventListener('click', () => openZoneDrawer(getSelectedZoneId()));
    document.getElementById('btn-close-zone-drawer')?.addEventListener('click', closeZoneDrawer);
    drawerBackdrop?.addEventListener('click', (ev) => {
      if (ev.target === drawerBackdrop) closeZoneDrawer();
    });
    document.querySelectorAll('#drawer-zone-tabs [data-dzone]').forEach((btn) => {
      btn.addEventListener('click', () => openZoneDrawer(btn.dataset.dzone));
    });
  }

  return {
    mount,
    open: openZoneDrawer,
    close: closeZoneDrawer,
    isOpen: () => Boolean(drawerBackdrop && !drawerBackdrop.hidden),
    getLastCreatedPeerInfo: () => lastCreatedPeerInfo,
    setLastCreatedPeerInfo: (info) => { lastCreatedPeerInfo = info; },
  };
}

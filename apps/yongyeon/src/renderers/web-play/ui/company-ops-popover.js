// apps/yongyeon/src/renderers/web-play/ui/company-ops-popover.js
// Agent Company Operations popover: 3-tier permissions, task queue, pre-execution audit,
// Aside Skills CRUD/run, browser handovers, and FallbackRouter model switch timeline.

export function createCompanyOpsPopoverController({
  api,
  escapeHtml,
  getWorld,
  getStage,
  showSpeech,
  officePopover,
  getActiveOfficePanel,
  closeOfficePopover,
}) {
  let lastCompany = null;

  async function refreshCompanyState() {
    const r = await api('/api/world/company').catch(() => null);
    if (r?.ok && r.company) {
      lastCompany = r.company;
      window.__yongyeonLastCompany = lastCompany;
      getStage()?.setCompanyState?.(lastCompany);
      if (getActiveOfficePanel() === 'company' && officePopover && !officePopover.hidden) {
        renderCompanyOpsPopover();
      }
    }
    return lastCompany;
  }

  window.__yongyeonRefreshCompany = refreshCompanyState;

  function renderCompanyOpsPopover() {
    if (!officePopover) return;
    const world = getWorld();
    const c = lastCompany || { permissionsByBot: {}, tasks: [], auditLog: [], modelSwitches: [], skills: [] };
    const bots = (world?.entities || []).filter((e) => e.kind === 'agent_bot');
    const botOptions = bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name || b.id)}</option>`).join('');

    const permRows = bots.length
      ? bots.map((b) => {
          const tier = c.permissionsByBot?.[b.id]?.tier || 'guard';
          const tierBtn = (val, label) => `<button type="button" class="cam-btn${tier === val ? ' active' : ''}" data-comp-perm-bot="${escapeHtml(b.id)}" data-comp-perm-tier="${val}">${label}</button>`;
          return `<div class="office-2d-row" style="align-items:center;justify-content:space-between;gap:6px">
            <strong style="font-size:12px">${escapeHtml(b.name || b.id)}</strong>
            <div style="display:flex;gap:4px">${tierBtn('read_only', 'Read only')}${tierBtn('guard', 'Guard')}${tierBtn('full_access', 'Full access')}</div>
          </div>`;
        }).join('')
      : '<p class="office-2d-note">배치된 봇이 아직 없어요.</p>';

    const taskRows = (c.tasks || []).slice(0, 8).map((t) => {
      const actions = [];
      if (t.status === 'needs_approval') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="approve">승인</button>`);
      if (t.status === 'queued') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="start">시작</button>`);
      if (t.status === 'running' || t.status === 'queued') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="pause">정지</button>`);
      if (t.status === 'paused') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="resume">재개</button>`);
      if (t.status === 'running') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="complete">완료</button>`);
      if (t.status === 'succeeded') actions.push(`<button type="button" class="cam-btn" data-comp-distill="${escapeHtml(t.id)}">🧩 Skill로 저장</button>`);
      if (!['succeeded', 'failed', 'cancelled'].includes(t.status)) actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="cancel">취소</button>`);
      return `<div class="office-2d-row" style="flex-direction:column;gap:4px;padding:6px;border:1px solid rgba(15,118,110,0.16);border-radius:8px">
        <div style="display:flex;justify-content:space-between;gap:6px;font-size:11.5px">
          <strong>[${escapeHtml(t.status)}] ${escapeHtml(t.title)}</strong>
          <span>${escapeHtml(t.botId)} · ${escapeHtml(t.kind)}</span>
        </div>
        ${actions.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap">${actions.join('')}</div>` : ''}
      </div>`;
    }).join('') || '<p class="office-2d-note">대기 중인 큐 작업이 없어요.</p>';

    const auditRows = (c.auditLog || []).slice(0, 6).map((a) =>
      `<div style="font-size:11px;opacity:0.9">[${escapeHtml(a.phase)}] <strong>${escapeHtml(a.botId)}</strong> · ${escapeHtml(a.action)} (${escapeHtml(a.permissionTier)}${a.durationMs != null ? `, ${a.durationMs}ms` : ''})</div>`
    ).join('') || '<p class="office-2d-note">선기록 감사 이력이 아직 없어요.</p>';

    const switchRows = (c.modelSwitches || []).slice(0, 5).map((s) =>
      `<div style="font-size:11px;opacity:0.9">⚡ <strong>${escapeHtml(s.botId)}</strong>: ${escapeHtml(s.fromModel)} → ${escapeHtml(s.toModel)} (${escapeHtml(s.reason)})${s.note ? ` · ${escapeHtml(s.note)}` : ''}</div>`
    ).join('') || '<p class="office-2d-note">FallbackRouter 모델 전환 기록이 없어요.</p>';

    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>🏢 컴퍼니 운영</h4>
        <div style="display:flex;gap:6px;align-items:center">
          <a href="/mobile" target="_blank" rel="noopener" class="btn btn-sm btn-ghost" style="text-decoration:none">📱 모바일 승인</a>
          <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;max-height:62vh;overflow:auto;padding-right:2px">
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">봇 권한 3단계 (Aside 패턴)</div>
          <div style="display:flex;flex-direction:column;gap:5px">${permRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">봇별 작업 큐 (OpenBot 패턴)</div>
          ${bots.length ? `<form class="office-2d-form" id="company-enqueue-form" style="margin-bottom:6px">
            <div class="office-2d-row">
              <select id="comp-q-bot">${botOptions}</select>
              <select id="comp-q-kind">
                <option value="read">read (조회)</option>
                <option value="mutate" selected>mutate (변경)</option>
                <option value="tool_call">tool_call (외부 도구)</option>
                <option value="collab">collab (협업)</option>
              </select>
            </div>
            <div class="office-2d-row">
              <input type="text" id="comp-q-title" placeholder="큐에 등록할 작업 제목" required />
              <button type="submit" class="btn btn-sm btn-primary">큐 등록</button>
            </div>
          </form>` : ''}
          <div style="display:flex;flex-direction:column;gap:5px">${taskRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">선기록 감사 로그 (Pre-Execution Audit)</div>
          <div style="display:flex;flex-direction:column;gap:3px">${auditRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">🧩 Aside Skill 저장 · 재실행</div>
          <form class="office-2d-form" id="company-skill-form" style="margin-bottom:6px">
            <div class="office-2d-row">
              <input type="text" id="comp-sk-name" placeholder="Skill 이름" required />
              <input type="text" id="comp-sk-format" placeholder="출력 형식 (예: markdown)" value="markdown" />
            </div>
            <div class="office-2d-row">
              <input type="text" id="comp-sk-goal" placeholder="목표 설명" required />
              <input type="text" id="comp-sk-tools" placeholder="허용 도구 (쉼표 구분)" />
            </div>
            <div class="office-2d-row">
              ${bots.length ? `<select id="comp-sk-bot">${botOptions}</select>` : ''}
              <button type="submit" class="btn btn-sm btn-primary">Skill 저장</button>
            </div>
          </form>
          <div style="display:flex;flex-direction:column;gap:4px">
            ${(c.skills || []).slice(0, 6).map((sk) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;padding:4px 6px;border:1px solid rgba(15,118,110,0.14);border-radius:6px">
              <div><strong>${escapeHtml(sk.name)}</strong> · ${escapeHtml(sk.outputFormat)} (${sk.runCount}회)</div>
              <div style="display:flex;gap:4px">
                <button type="button" class="cam-btn" data-comp-skill-run="${escapeHtml(sk.id)}">재실행</button>
                <button type="button" class="cam-btn" data-comp-skill-del="${escapeHtml(sk.id)}">삭제</button>
              </div>
            </div>`).join('') || '<p class="office-2d-note">저장된 Skill이 없어요.</p>'}
          </div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">✋ 브라우저 핸드오버 & 외주 MCP (Vault 분리)</div>
          <div style="display:flex;flex-direction:column;gap:4px">
            ${(c.handovers || []).filter((h) => h.state === 'control_requested').map((h) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;padding:4px 6px;border:1px solid rgba(220,38,38,0.35);border-radius:6px">
              <div><strong>[${escapeHtml(h.reason.toUpperCase())}] ${escapeHtml(h.botId)}</strong> · ${escapeHtml(h.summary)}</div>
              <button type="button" class="cam-btn" data-comp-hnd-rel="${escapeHtml(h.id)}">제어 반환</button>
            </div>`).join('') || '<p class="office-2d-note">대기 중인 로그인/2FA/캡차 핸드오버가 없어요.</p>'}
            ${(c.browserBridges || []).map((b) => `<div style="font-size:11px;opacity:0.9">🌐 <strong>${escapeHtml(b.name)}</strong> (${escapeHtml(b.adapter)} · ${escapeHtml(b.vaultMode)})</div>`).join('')}
          </div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">FallbackRouter 모델 전환 타임라인</div>
          <div style="display:flex;flex-direction:column;gap:3px">${switchRows}</div>
        </div>
      </div>`;

    officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
    officePopover.querySelectorAll('[data-comp-perm-bot]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const botId = btn.dataset.compPermBot;
        const tier = btn.dataset.compPermTier;
        const r = await api(`/api/world/company/bots/${encodeURIComponent(botId)}/permission`, {
          method: 'PUT',
          body: JSON.stringify({ tier }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          getStage()?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
          showSpeech(`${botId} 권한을 '${tier}'(으)로 변경했어요.`);
        }
      });
    });
    officePopover.querySelector('#company-enqueue-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const botId = officePopover.querySelector('#comp-q-bot')?.value;
      const kind = officePopover.querySelector('#comp-q-kind')?.value || 'mutate';
      const title = officePopover.querySelector('#comp-q-title')?.value?.trim();
      if (!botId || !title) return;
      const r = await api('/api/world/company/queue', {
        method: 'POST',
        body: JSON.stringify({ botId, title, kind }),
      });
      if (r?.ok) {
        lastCompany = r.company;
        window.__yongyeonLastCompany = lastCompany;
        getStage()?.setCompanyState?.(lastCompany);
        renderCompanyOpsPopover();
        showSpeech(r.needsApproval ? 'Guard 권한으로 승인 대기 큐에 등록했어요.' : '작업 큐에 등록했어요.');
      } else {
        await refreshCompanyState();
        showSpeech(r?.error || '권한 정책으로 작업 등록이 차단되었어요.');
      }
    });
    officePopover.querySelectorAll('[data-comp-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const taskId = btn.dataset.compTask;
        const action = btn.dataset.compAct;
        const r = await api(`/api/world/company/queue/${encodeURIComponent(taskId)}/transition`, {
          method: 'POST',
          body: JSON.stringify({ action, actorId: 'user' }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          getStage()?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
        } else {
          showSpeech(r?.error || '큐 상태 전환에 실패했어요.');
        }
      });
    });
    officePopover.querySelectorAll('[data-comp-distill]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fromTaskId = btn.dataset.compDistill;
        const r = await api('/api/world/company/skills', {
          method: 'POST',
          body: JSON.stringify({ fromTaskId }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          renderCompanyOpsPopover();
          showSpeech(`완료된 작업을 '${r.skill.name}' Skill로 저장했어요!`);
        } else {
          showSpeech(r?.error || 'Skill 저장에 실패했어요.');
        }
      });
    });
    officePopover.querySelector('#company-skill-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = officePopover.querySelector('#comp-sk-name')?.value?.trim();
      const goal = officePopover.querySelector('#comp-sk-goal')?.value?.trim();
      const outputFormat = officePopover.querySelector('#comp-sk-format')?.value?.trim() || 'markdown';
      const allowedTools = officePopover.querySelector('#comp-sk-tools')?.value?.trim() || '';
      const defaultBotId = officePopover.querySelector('#comp-sk-bot')?.value || null;
      if (!name || !goal) return;
      const r = await api('/api/world/company/skills', {
        method: 'POST',
        body: JSON.stringify({ name, goal, outputFormat, allowedTools, defaultBotId }),
      });
      if (r?.ok) {
        lastCompany = r.company;
        window.__yongyeonLastCompany = lastCompany;
        renderCompanyOpsPopover();
        showSpeech(`'${r.skill.name}' Skill을 저장했어요.`);
      } else {
        showSpeech(r?.error || 'Skill 저장에 실패했어요.');
      }
    });
    officePopover.querySelectorAll('[data-comp-skill-run]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const skillId = btn.dataset.compSkillRun;
        const fallbackBot = bots[0]?.id || null;
        const r = await api(`/api/world/company/skills/${encodeURIComponent(skillId)}/run`, {
          method: 'POST',
          body: JSON.stringify(fallbackBot ? { botId: fallbackBot } : {}),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          getStage()?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
          showSpeech(r.needsApproval ? 'Skill을 승인 대기 큐에 등록했어요.' : 'Skill을 큐에 재실행했어요!');
        } else {
          showSpeech(r?.error || 'Skill 재실행에 실패했어요.');
        }
      });
    });
    officePopover.querySelectorAll('[data-comp-skill-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const skillId = btn.dataset.compSkillDel;
        const r = await api(`/api/world/company/skills/${encodeURIComponent(skillId)}`, { method: 'DELETE' });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          renderCompanyOpsPopover();
        }
      });
    });
    officePopover.querySelectorAll('[data-comp-hnd-rel]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const hndId = btn.dataset.compHndRel;
        const r = await api(`/api/world/company/handovers/${encodeURIComponent(hndId)}/release`, {
          method: 'POST',
          body: JSON.stringify({ actorId: 'user', note: '오피스에서 제어 반환' }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          getStage()?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
          showSpeech('브라우저 제어권을 봇에게 반환했어요.');
        }
      });
    });
  }

  return {
    refreshCompanyState,
    renderCompanyOpsPopover,
  };
}

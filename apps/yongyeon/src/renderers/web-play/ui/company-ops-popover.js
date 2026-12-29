// apps/yongyeon/src/renderers/web-play/ui/company-ops-popover.js
// Agent Company Operations popover: 3-tier permissions, task queue, pre-execution audit,
// Aside Skills CRUD/run, browser handovers, and FallbackRouter model switch timeline.

import { t } from '../i18n.js';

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
      : `<p class="office-2d-note">${escapeHtml(t('ops.noBots'))}</p>`;

    const taskRows = (c.tasks || []).slice(0, 8).map((task) => {
      const actions = [];
      if (task.status === 'needs_approval') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(task.id)}" data-comp-act="approve">${escapeHtml(t('ops.actApprove'))}</button>`);
      if (task.status === 'queued') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(task.id)}" data-comp-act="start">${escapeHtml(t('ops.actStart'))}</button>`);
      if (task.status === 'running' || task.status === 'queued') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(task.id)}" data-comp-act="pause">${escapeHtml(t('ops.actPause'))}</button>`);
      if (task.status === 'paused') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(task.id)}" data-comp-act="resume">${escapeHtml(t('ops.actResume'))}</button>`);
      if (task.status === 'running') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(task.id)}" data-comp-act="complete">${escapeHtml(t('ops.actComplete'))}</button>`);
      if (task.status === 'succeeded') actions.push(`<button type="button" class="cam-btn" data-comp-distill="${escapeHtml(task.id)}">${escapeHtml(t('ops.distillBtn'))}</button>`);
      if (!['succeeded', 'failed', 'cancelled'].includes(task.status)) actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(task.id)}" data-comp-act="cancel">${escapeHtml(t('ops.actCancel'))}</button>`);
      return `<div class="office-2d-row" style="flex-direction:column;gap:4px;padding:6px;border:1px solid rgba(15,118,110,0.16);border-radius:8px">
        <div style="display:flex;justify-content:space-between;gap:6px;font-size:11.5px">
          <strong>[${escapeHtml(task.status)}] ${escapeHtml(task.title)}</strong>
          <span>${escapeHtml(task.botId)} · ${escapeHtml(task.kind)}</span>
        </div>
        ${actions.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap">${actions.join('')}</div>` : ''}
      </div>`;
    }).join('') || `<p class="office-2d-note">${escapeHtml(t('ops.queueEmpty'))}</p>`;

    const auditRows = (c.auditLog || []).slice(0, 6).map((a) =>
      `<div style="font-size:11px;opacity:0.9">[${escapeHtml(a.phase)}] <strong>${escapeHtml(a.botId)}</strong> · ${escapeHtml(a.action)} (${escapeHtml(a.permissionTier)}${a.durationMs != null ? `, ${a.durationMs}ms` : ''})</div>`
    ).join('') || `<p class="office-2d-note">${escapeHtml(t('ops.auditEmpty'))}</p>`;

    const switchRows = (c.modelSwitches || []).slice(0, 5).map((s) =>
      `<div style="font-size:11px;opacity:0.9">⚡ <strong>${escapeHtml(s.botId)}</strong>: ${escapeHtml(s.fromModel)} → ${escapeHtml(s.toModel)} (${escapeHtml(s.reason)})${s.note ? ` · ${escapeHtml(s.note)}` : ''}</div>`
    ).join('') || `<p class="office-2d-note">${escapeHtml(t('ops.switchEmpty'))}</p>`;

    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('ops.title'))}</h4>
        <div style="display:flex;gap:6px;align-items:center">
          <a href="/mobile" target="_blank" rel="noopener" class="btn btn-sm btn-ghost" style="text-decoration:none">${escapeHtml(t('ops.mobileLink'))}</a>
          <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;max-height:62vh;overflow:auto;padding-right:2px">
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(t('ops.permHeading'))}</div>
          <div style="display:flex;flex-direction:column;gap:5px">${permRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(t('ops.queueHeading'))}</div>
          ${bots.length ? `<form class="office-2d-form" id="company-enqueue-form" style="margin-bottom:6px">
            <div class="office-2d-row">
              <select id="comp-q-bot">${botOptions}</select>
              <select id="comp-q-kind">
                <option value="read">${escapeHtml(t('ops.kindRead'))}</option>
                <option value="mutate" selected>${escapeHtml(t('ops.kindMutate'))}</option>
                <option value="tool_call">${escapeHtml(t('ops.kindToolCall'))}</option>
                <option value="collab">${escapeHtml(t('ops.kindCollab'))}</option>
              </select>
            </div>
            <div class="office-2d-row">
              <input type="text" id="comp-q-title" placeholder="${escapeHtml(t('ops.queuePlaceholder'))}" required />
              <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(t('ops.queueSubmit'))}</button>
            </div>
          </form>` : ''}
          <div style="display:flex;flex-direction:column;gap:5px">${taskRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(t('ops.auditHeading'))}</div>
          <div style="display:flex;flex-direction:column;gap:3px">${auditRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(t('ops.skillsHeading'))}</div>
          <form class="office-2d-form" id="company-skill-form" style="margin-bottom:6px">
            <div class="office-2d-row">
              <input type="text" id="comp-sk-name" placeholder="${escapeHtml(t('ops.skillNamePlaceholder'))}" required />
              <input type="text" id="comp-sk-format" placeholder="${escapeHtml(t('ops.skillFormatPlaceholder'))}" value="markdown" />
            </div>
            <div class="office-2d-row">
              <input type="text" id="comp-sk-goal" placeholder="${escapeHtml(t('ops.skillGoalPlaceholder'))}" required />
              <input type="text" id="comp-sk-tools" placeholder="${escapeHtml(t('ops.skillToolsPlaceholder'))}" />
            </div>
            <div class="office-2d-row">
              ${bots.length ? `<select id="comp-sk-bot">${botOptions}</select>` : ''}
              <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(t('ops.skillSaveBtn'))}</button>
            </div>
          </form>
          <div style="display:flex;flex-direction:column;gap:4px">
            ${(c.skills || []).slice(0, 6).map((sk) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;padding:4px 6px;border:1px solid rgba(15,118,110,0.14);border-radius:6px">
              <div><strong>${escapeHtml(sk.name)}</strong> · ${escapeHtml(sk.outputFormat)} (${escapeHtml(t('ops.skillRuns', { count: sk.runCount }))})</div>
              <div style="display:flex;gap:4px">
                <button type="button" class="cam-btn" data-comp-skill-run="${escapeHtml(sk.id)}">${escapeHtml(t('ops.skillRerun'))}</button>
                <button type="button" class="cam-btn" data-comp-skill-del="${escapeHtml(sk.id)}">${escapeHtml(t('ops.skillDelete'))}</button>
              </div>
            </div>`).join('') || `<p class="office-2d-note">${escapeHtml(t('ops.skillsEmpty'))}</p>`}
          </div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(t('ops.handoverHeading'))}</div>
          <div style="display:flex;flex-direction:column;gap:4px">
            ${(c.handovers || []).filter((h) => h.state === 'control_requested').map((h) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;padding:4px 6px;border:1px solid rgba(220,38,38,0.35);border-radius:6px">
              <div><strong>[${escapeHtml(h.reason.toUpperCase())}] ${escapeHtml(h.botId)}</strong> · ${escapeHtml(h.summary)}</div>
              <button type="button" class="cam-btn" data-comp-hnd-rel="${escapeHtml(h.id)}">${escapeHtml(t('ops.handoverRelease'))}</button>
            </div>`).join('') || `<p class="office-2d-note">${escapeHtml(t('ops.handoverEmpty'))}</p>`}
            ${(c.browserBridges || []).map((b) => `<div style="font-size:11px;opacity:0.9">🌐 <strong>${escapeHtml(b.name)}</strong> (${escapeHtml(b.adapter)} · ${escapeHtml(b.vaultMode)})</div>`).join('')}
          </div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(t('ops.switchHeading'))}</div>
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
          showSpeech(t('ops.permChanged', { botId, tier }));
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
        showSpeech(r.needsApproval ? t('ops.queueAddedApproval') : t('ops.queueAdded'));
      } else {
        await refreshCompanyState();
        showSpeech(r?.error || t('ops.queueBlocked'));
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
          showSpeech(r?.error || t('ops.queueTransitionFail'));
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
          showSpeech(t('ops.distillDone', { name: r.skill.name }));
        } else {
          showSpeech(r?.error || t('ops.skillSaveFail'));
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
        showSpeech(t('ops.skillSaved', { name: r.skill.name }));
      } else {
        showSpeech(r?.error || t('ops.skillSaveFail'));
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
          showSpeech(r.needsApproval ? t('ops.skillRunApproval') : t('ops.skillRunDone'));
        } else {
          showSpeech(r?.error || t('ops.skillRunFail'));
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
          body: JSON.stringify({ actorId: 'user', note: t('ops.handoverReleaseNote') }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          getStage()?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
          showSpeech(t('ops.handoverReleased'));
        }
      });
    });
  }

  return {
    refreshCompanyState,
    renderCompanyOpsPopover,
  };
}

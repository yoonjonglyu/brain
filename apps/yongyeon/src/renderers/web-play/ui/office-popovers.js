// apps/yongyeon/src/renderers/web-play/ui/office-popovers.js
// 2D Company Collaboration Office Popovers (Peer Connect, Task Dispatch, Company Ops) & Quick Huddle.

import { t, onLangChange } from '../i18n.js';
import { createCompanyOpsPopoverController } from './company-ops-popover.js';

export function createOfficePopoversController({
  api,
  escapeHtml,
  getWorld,
  getStage,
  applyWorld,
  showSpeech,
  soundscape,
  zoneDrawer,
}) {
  const officePopover = document.getElementById('office-2d-popover');
  let activeOfficePanel = null;

  function closeOfficePopover() {
    activeOfficePanel = null;
    if (officePopover) {
      officePopover.hidden = true;
      officePopover.innerHTML = '';
    }
  }

  const companyOps = createCompanyOpsPopoverController({
    api,
    escapeHtml,
    getWorld,
    getStage,
    showSpeech,
    officePopover,
    getActiveOfficePanel: () => activeOfficePanel,
    closeOfficePopover,
  });

  function renderPeerConnectPopover() {
    if (!officePopover) return;
    const lastCreatedPeerInfo = zoneDrawer.getLastCreatedPeerInfo();
    const tokenBlock = lastCreatedPeerInfo
      ? `<div class="drawer-token-box">
          <strong>${escapeHtml(t('pop.peerReady', { botId: lastCreatedPeerInfo.peer.botId }))}</strong>
          <pre class="drawer-pre">${escapeHtml(lastCreatedPeerInfo.mcpJson)}</pre>
          <button type="button" class="btn btn-sm btn-primary" id="office-copy-mcp">${escapeHtml(t('pop.copyMcp'))}</button>
        </div>`
      : '';
    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('pop.peerTitle'))}</h4>
        <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
      </div>
      ${tokenBlock}
      <form class="office-2d-form" id="office-peer-form">
        <div class="office-2d-row">
          <input type="text" id="office-peer-id" placeholder="${escapeHtml(t('pop.peerIdPlaceholder'))}" pattern="[a-zA-Z0-9_-]{2,48}" required />
          <input type="text" id="office-peer-name" placeholder="${escapeHtml(t('pop.peerNamePlaceholder'))}" required />
        </div>
        <div class="office-2d-row">
          <select id="office-peer-role">
            <option value="builder">${escapeHtml(t('pop.roleBuilder'))}</option>
            <option value="researcher">${escapeHtml(t('pop.roleResearcher'))}</option>
            <option value="architect">${escapeHtml(t('pop.roleArchitect'))}</option>
            <option value="reviewer">${escapeHtml(t('pop.roleReviewer'))}</option>
          </select>
          <select id="office-peer-scope">
            <option value="hideout">${escapeHtml(t('pop.scopeHideout'))}</option>
            <option value="courtyard">${escapeHtml(t('pop.scopeCourtyard'))}</option>
          </select>
        </div>
        <select id="office-peer-zone">
          <option value="craft">${escapeHtml(t('pop.zoneCraft'))}</option>
          <option value="archive">${escapeHtml(t('pop.zoneArchive'))}</option>
          <option value="observatory">${escapeHtml(t('pop.zoneObservatory'))}</option>
          <option value="pond">${escapeHtml(t('pop.zonePond'))}</option>
          <option value="courtyard">${escapeHtml(t('pop.zoneCourtyard'))}</option>
        </select>
        <input type="url" id="office-peer-webhook" placeholder="${escapeHtml(t('pop.webhookPlaceholder'))}" />
        <p class="office-2d-note">${escapeHtml(t('pop.webhookNote'))}</p>
        <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('pop.peerSubmit'))}</button>
      </form>
    `;
    officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
    officePopover.querySelector('#office-copy-mcp')?.addEventListener('click', async () => {
      const info = zoneDrawer.getLastCreatedPeerInfo();
      if (!info?.mcpJson) return;
      try {
        await navigator.clipboard.writeText(info.mcpJson);
        showSpeech(t('pop.mcpCopied'));
      } catch {
        showSpeech(t('pop.mcpCopyFail'));
      }
    });
    officePopover.querySelector('#office-peer-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const botId = officePopover.querySelector('#office-peer-id')?.value?.trim();
      const name = officePopover.querySelector('#office-peer-name')?.value?.trim();
      const role = officePopover.querySelector('#office-peer-role')?.value || 'builder';
      const trustScope = officePopover.querySelector('#office-peer-scope')?.value || 'hideout';
      const zoneId = officePopover.querySelector('#office-peer-zone')?.value || 'craft';
      const webhookUrl = officePopover.querySelector('#office-peer-webhook')?.value?.trim() || undefined;
      const r = await api('/api/world/peers/register', {
        method: 'POST',
        body: JSON.stringify({ botId, name, role, adapter: 'mcp', trustScope, zoneId, webhookUrl }),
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
        zoneDrawer.setLastCreatedPeerInfo({ peer: r.peer, mcpJson });
        applyWorld(r.world);
        soundscape.playChime('greet');
        showSpeech(t('pop.peerJoined', { name: r.peer.name }));
        renderPeerConnectPopover();
      } else {
        showSpeech(r?.error || t('pop.peerFailed'));
      }
    });
  }

  function openPeerConnectPopover() {
    if (!officePopover) return;
    if (activeOfficePanel === 'peer' && !officePopover.hidden) {
      closeOfficePopover();
      return;
    }
    activeOfficePanel = 'peer';
    officePopover.hidden = false;
    renderPeerConnectPopover();
  }

  function renderDispatchPopover() {
    if (!officePopover) return;
    const bots = (getWorld()?.entities || []).filter((e) => e.kind === 'agent_bot');
    if (bots.length === 0) {
      officePopover.innerHTML = `
        <div class="office-2d-pop-head">
          <h4>${escapeHtml(t('pop.dispatchTitle'))}</h4>
          <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
        </div>
        <p class="office-2d-note">${escapeHtml(t('pop.dispatchEmpty'))}</p>
        <button type="button" class="btn btn-primary btn-sm" id="office-seed-crew">${escapeHtml(t('pop.seedCrewBtn'))}</button>
      `;
      officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
      officePopover.querySelector('#office-seed-crew')?.addEventListener('click', async () => {
        const r = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
        if (r?.ok) {
          applyWorld(r.world);
          renderDispatchPopover();
        }
      });
      return;
    }
    const senderOptions = [
      `<option value="aria">${escapeHtml(t('pop.senderAria'))}</option>`,
      ...bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)}</option>`),
    ].join('');
    const targetOptions = bots
      .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)} (${escapeHtml(b.provenance === 'external-peer' ? 'PEER' : 'TEAM')})</option>`)
      .join('');
    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('pop.dispatchTitle'))}</h4>
        <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
      </div>
      <form class="office-2d-form" id="office-dispatch-form">
        <div class="office-2d-row">
          <select id="office-from" aria-label="${escapeHtml(t('pop.senderAriaLabel'))}">${senderOptions}</select>
          <select id="office-to" aria-label="${escapeHtml(t('pop.targetAriaLabel'))}">${targetOptions}</select>
        </div>
        <select id="office-kind">
          <option value="task_assigned">${escapeHtml(t('pop.kindTaskAssigned'))}</option>
          <option value="message">${escapeHtml(t('pop.kindMessage'))}</option>
          <option value="help_requested">${escapeHtml(t('pop.kindHelp'))}</option>
          <option value="artifact_shared">${escapeHtml(t('pop.kindArtifact'))}</option>
        </select>
        <textarea id="office-summary" rows="2" maxlength="180" placeholder="${escapeHtml(t('pop.summaryPlaceholder'))}" required></textarea>
        <label class="office-2d-check">
          <input type="checkbox" id="office-gather" checked />
          ${escapeHtml(t('pop.gatherLabel'))}
        </label>
        <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('pop.dispatchSubmit'))}</button>
      </form>
    `;
    officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
    officePopover.querySelector('#office-dispatch-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fromId = officePopover.querySelector('#office-from')?.value || 'aria';
      const toId = officePopover.querySelector('#office-to')?.value;
      const kind = officePopover.querySelector('#office-kind')?.value || 'task_assigned';
      const summary = officePopover.querySelector('#office-summary')?.value?.trim();
      const gather = Boolean(officePopover.querySelector('#office-gather')?.checked);
      if (!toId || !summary) return;
      const r = await api('/api/world/hideout/collab', {
        method: 'POST',
        body: JSON.stringify({ fromId, toId, kind, summary, gather }),
      });
      if (r?.ok) {
        applyWorld(r.world);
        getStage()?.triggerCollabBeam?.(fromId, toId, '#f59e0b', kind === 'task_assigned' ? t('pop.beamAssign') : t('pop.beamCollab'));
        soundscape.playChime('greet');
        showSpeech(r.deliveredToPeerInbox ? t('pop.sentPeerInbox') : t('pop.sentTeamCollab'));
        closeOfficePopover();
      } else {
        showSpeech(r?.error || r?.violations?.[0] || t('pop.collabFailed'));
      }
    });
  }

  function openDispatchPopover() {
    if (!officePopover) return;
    if (activeOfficePanel === 'dispatch' && !officePopover.hidden) {
      closeOfficePopover();
      return;
    }
    activeOfficePanel = 'dispatch';
    officePopover.hidden = false;
    renderDispatchPopover();
  }

  async function openCompanyOpsPopover() {
    if (!officePopover) return;
    if (activeOfficePanel === 'company' && !officePopover.hidden) {
      closeOfficePopover();
      return;
    }
    activeOfficePanel = 'company';
    officePopover.hidden = false;
    await companyOps.refreshCompanyState();
    companyOps.renderCompanyOpsPopover();
  }

  function mount() {
    document.getElementById('btn-2d-company-ops')?.addEventListener('click', openCompanyOpsPopover);
    document.getElementById('btn-2d-peer-connect')?.addEventListener('click', openPeerConnectPopover);
    document.getElementById('btn-2d-dispatch')?.addEventListener('click', openDispatchPopover);
    document.getElementById('btn-2d-huddle')?.addEventListener('click', async () => {
      const r = await api('/api/world/hideout/huddle', { method: 'POST', body: '{}' });
      if (r?.ok) {
        applyWorld(r.world);
        soundscape.playChime('greet');
        showSpeech(t('pop.huddleDone'));
      }
    });
    onLangChange(() => {
      if (!officePopover || officePopover.hidden) return;
      if (activeOfficePanel === 'company') companyOps.renderCompanyOpsPopover();
      else if (activeOfficePanel === 'peer') renderPeerConnectPopover();
      else if (activeOfficePanel === 'dispatch') renderDispatchPopover();
    });
    companyOps.refreshCompanyState().catch(() => {});
  }

  return {
    mount,
    close: closeOfficePopover,
    isOpen: () => Boolean(officePopover && !officePopover.hidden),
    refreshCompanyState: companyOps.refreshCompanyState,
  };
}

// apps/yongyeon/src/renderers/web-play/ui/office-popovers.js
// 2D Company Collaboration Office Popovers (Peer Connect, Task Dispatch, Company Ops) & Quick Huddle.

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

  function openPeerConnectPopover() {
    if (!officePopover) return;
    if (activeOfficePanel === 'peer' && !officePopover.hidden) {
      closeOfficePopover();
      return;
    }
    activeOfficePanel = 'peer';
    officePopover.hidden = false;
    const lastCreatedPeerInfo = zoneDrawer.getLastCreatedPeerInfo();
    const tokenBlock = lastCreatedPeerInfo
      ? `<div class="drawer-token-box">
          <strong>연결 준비 완료 (${escapeHtml(lastCreatedPeerInfo.peer.botId)})</strong>
          <pre class="drawer-pre">${escapeHtml(lastCreatedPeerInfo.mcpJson)}</pre>
          <button type="button" class="btn btn-sm btn-primary" id="office-copy-mcp">MCP JSON 복사</button>
        </div>`
      : '';
    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>🤝 외부 에이전트 연결 (MCP / Webhook)</h4>
        <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
      </div>
      ${tokenBlock}
      <form class="office-2d-form" id="office-peer-form">
        <div class="office-2d-row">
          <input type="text" id="office-peer-id" placeholder="botId (예: claude_dev)" pattern="[a-zA-Z0-9_-]{2,48}" required />
          <input type="text" id="office-peer-name" placeholder="표시 이름 (예: 클로드 개발자)" required />
        </div>
        <div class="office-2d-row">
          <select id="office-peer-role">
            <option value="builder">개발 · builder</option>
            <option value="researcher">리서치 · researcher</option>
            <option value="architect">전략 · architect</option>
            <option value="reviewer">리뷰어 · reviewer</option>
          </select>
          <select id="office-peer-scope">
            <option value="hideout">오피스 전체 (hideout)</option>
            <option value="courtyard">객청 격리 (courtyard)</option>
          </select>
        </div>
        <select id="office-peer-zone">
          <option value="craft">개발·제작 스튜디오 (craft)</option>
          <option value="archive">리서치·문서 서고 (archive)</option>
          <option value="observatory">전략·관제 데스크 (observatory)</option>
          <option value="pond">중앙 스탠드업 광장 (pond)</option>
          <option value="courtyard">외부 게스트 객청 (courtyard)</option>
        </select>
        <input type="url" id="office-peer-webhook" placeholder="로컬 Webhook 푸시 URL (선택, localhost 전용)" />
        <p class="office-2d-note">Webhook을 입력하면 작업 할당·메시지 수신 시 로컬 루프백으로 즉시 푸시됩니다.</p>
        <button type="submit" class="btn btn-primary btn-sm">에이전트 등록 & MCP 설정 발급</button>
      </form>
    `;
    officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
    officePopover.querySelector('#office-copy-mcp')?.addEventListener('click', async () => {
      const info = zoneDrawer.getLastCreatedPeerInfo();
      if (!info?.mcpJson) return;
      try {
        await navigator.clipboard.writeText(info.mcpJson);
        showSpeech('MCP 설정 JSON을 클립보드에 복사했어요.');
      } catch {
        showSpeech('복사 권한이 없어요. 텍스트를 직접 선택해 주세요.');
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
        showSpeech(`외부 에이전트 '${r.peer.name}'가 오피스에 합류했어요.`);
        activeOfficePanel = null;
        openPeerConnectPopover();
      } else {
        showSpeech(r?.error || '외부 에이전트 등록에 실패했어요.');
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
    const bots = (getWorld()?.entities || []).filter((e) => e.kind === 'agent_bot');
    if (bots.length === 0) {
      officePopover.innerHTML = `
        <div class="office-2d-pop-head">
          <h4>📨 작업 할당 · 협업 지시</h4>
          <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
        </div>
        <p class="office-2d-note">현재 오피스에 배치된 팀원 봇이 없습니다. 먼저 외부 에이전트를 연결하거나 기본 크루를 소환해 주세요.</p>
        <button type="button" class="btn btn-primary btn-sm" id="office-seed-crew">기본 3인 크루 소환</button>
      `;
      officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
      officePopover.querySelector('#office-seed-crew')?.addEventListener('click', async () => {
        const r = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
        if (r?.ok) {
          applyWorld(r.world);
          activeOfficePanel = null;
          openDispatchPopover();
        }
      });
      return;
    }
    const senderOptions = [
      '<option value="aria">Aria (리드 동행)</option>',
      ...bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)}</option>`),
    ].join('');
    const targetOptions = bots
      .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)} (${escapeHtml(b.provenance === 'external-peer' ? 'PEER' : 'TEAM')})</option>`)
      .join('');
    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>📨 작업 할당 · 협업 지시</h4>
        <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
      </div>
      <form class="office-2d-form" id="office-dispatch-form">
        <div class="office-2d-row">
          <select id="office-from" aria-label="보내는 주체">${senderOptions}</select>
          <select id="office-to" aria-label="받는 팀원">${targetOptions}</select>
        </div>
        <select id="office-kind">
          <option value="task_assigned">작업 할당 (task_assigned)</option>
          <option value="message">협업 메시지 (message)</option>
          <option value="help_requested">도움 요청 (help_requested)</option>
          <option value="artifact_shared">산출물 공유 (artifact_shared)</option>
        </select>
        <textarea id="office-summary" rows="2" maxlength="180" placeholder="지시할 작업이나 전달할 내용을 입력하세요..." required></textarea>
        <label class="office-2d-check">
          <input type="checkbox" id="office-gather" checked />
          상대 방으로 이동해 함께 협업하기
        </label>
        <button type="submit" class="btn btn-primary btn-sm">협업 전송</button>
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
        getStage()?.triggerCollabBeam?.(fromId, toId, '#f59e0b', kind === 'task_assigned' ? '할당' : '협업');
        soundscape.playChime('greet');
        showSpeech(r.deliveredToPeerInbox ? '외부 에이전트 인박스/Webhook으로 작업을 전달했어요!' : '오피스 팀원에게 협업 이벤트를 전달했어요.');
        closeOfficePopover();
      } else {
        showSpeech(r?.error || r?.violations?.[0] || '협업 전달에 실패했어요.');
      }
    });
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
        showSpeech('전체 팀원을 중앙 스탠드업 광장으로 소집했어요!');
      }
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

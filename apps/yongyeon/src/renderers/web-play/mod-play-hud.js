// apps/yongyeon/src/renderers/web-play/mod-play-hud.js
// In-World Declarative Mod Play HUD (P2): renders active mod zones, objects, NPCs, static dialogue tree,
// Quest FSM progress, acquired rewards, and safe disabled-mod placeholders inside the Sanctuary stage.

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Kernel deltas and most action responses contain the base world only.
 * Retain the last authoritative mod projection until a fresh one is provided. */
export function retainModOverlay(nextWorld, previousWorld) {
  if (!nextWorld || Object.hasOwn(nextWorld, 'modOverlay') || !previousWorld || !Object.hasOwn(previousWorld, 'modOverlay')) {
    return nextWorld;
  }
  return { ...nextWorld, modOverlay: previousWorld.modOverlay };
}

export function createModPlayHudController({ getLang, onOverlayChange, onRewardToast, onAvatarEquip }) {
  let overlay = null;
  let activeDialogue = null; // { modId, npcName, dialogueId, node }
  let collapsed = false;

  const isEn = () => (typeof getLang === 'function' ? getLang() === 'en' : false);
  const pick = (loc) => (typeof loc === 'string' ? loc : isEn() ? loc?.en || loc?.ko || '' : loc?.ko || loc?.en || '');

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json();
  }

  function render() {
    const el = document.getElementById('mod-play-hud');
    if (!el) return;

    const hasActive = Boolean(
      overlay &&
        ((overlay.zones?.length || 0) > 0 ||
          (overlay.quests?.length || 0) > 0 ||
          (overlay.avatars?.length || 0) > 0 ||
          (overlay.disabledPlaceholders?.length || 0) > 0)
    );
    if (!hasActive) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }

    el.hidden = false;
    const zonesHtml = (overlay.zones || [])
      .map(
        (z) =>
          `<button type="button" class="cam-btn" data-mod-visit="${escapeHtml(z.id)}">🏮 ${escapeHtml(pick(z.name))}${z.visited ? ' ✓' : ''}</button>`
      )
      .join('');

    const targetsHtml = [
      ...(overlay.npcs || []).map(
        (n) =>
          `<button type="button" class="cam-btn" data-mod-interact="${escapeHtml(n.id)}" data-mod-verb="talk">💬 ${escapeHtml(pick(n.name))}</button>`
      ),
      ...(overlay.objects || []).map((o) => {
        const isCollect = Array.isArray(o.affordances) && o.affordances.includes('collect');
        const verb = isCollect ? 'collect' : 'interact';
        const icon = o.state?.lit ? '✨' : isCollect ? '🍃' : o.kind === 'tea_table' ? '🍵' : o.kind === 'telescope' ? '🔭' : o.kind === 'astrolabe' ? '🌐' : '🕯️';
        return `<button type="button" class="cam-btn" data-mod-interact="${escapeHtml(o.id)}" data-mod-verb="${verb}">${icon} ${escapeHtml(pick(o.title))}</button>`;
      }),
    ].join('');

    const questsHtml = (overlay.quests || [])
      .map((q) => {
        const done = q.status === 'completed';
        const progressText = done
          ? isEn()
            ? 'Completed ✓'
            : '완료 ✓'
          : `${q.completedSteps?.length || 0}/${q.totalSteps} · ${escapeHtml(pick(q.currentPrompt))}`;
        return `<div class="mod-hud-quest ${done ? 'done' : ''}"><strong>${escapeHtml(pick(q.title))}</strong><small>${progressText}</small></div>`;
      })
      .join('');

    const avatarsHtml =
      (overlay.avatars || []).length > 0
        ? `<div class="mod-hud-row">${(overlay.avatars || [])
            .map(
              (av) =>
                `<button type="button" class="cam-btn ${av.equipped ? 'active' : ''}" data-mod-avatar="${escapeHtml(
                  av.equipped ? '' : av.id
                )}">${av.archetype ? '🤖' : '👘'} ${escapeHtml(pick(av.name))}${av.equipped ? ' ✓' : ''}</button>`
            )
            .join('')}</div>`
        : '';

    const rewardsHtml =
      (overlay.inventory || []).length > 0
        ? `<div class="mod-hud-rewards">${(overlay.inventory || [])
            .map((it) => `<span class="mini-chip">✦ ${escapeHtml(pick(it.title))}</span>`)
            .join('')}</div>`
        : '';

    const placeholderHtml =
      (overlay.disabledPlaceholders || []).length > 0
        ? `<div class="mod-hud-placeholder">${(overlay.disabledPlaceholders || [])
            .map(
              (p) =>
                `<div>⏸️ <strong>${escapeHtml(pick(p.title))}</strong> · ${
                  isEn()
                    ? `Disabled placeholder (progress preserved: ${p.completedQuests} quest, ${p.inventoryCount} item)`
                    : `비활성 자리표시자 (진행도 보존됨: 퀘스트 ${p.completedQuests} · 유물 ${p.inventoryCount})`
                }</div>`
            )
            .join('')}</div>`
        : '';

    const dialogueHtml = activeDialogue?.node
      ? `
        <div class="mod-hud-dialogue">
          <div class="mod-hud-dlg-head">
            <strong>💬 ${escapeHtml(pick(activeDialogue.npcName))}</strong>
            <button type="button" class="cam-btn" id="btn-mod-dlg-close">✕</button>
          </div>
          <p class="mod-hud-dlg-text">${escapeHtml(pick(activeDialogue.node.text))}</p>
          <div class="mod-hud-dlg-choices">
            ${(activeDialogue.node.choices || [])
              .map(
                (c) =>
                  `<button type="button" class="btn btn-sm" data-mod-choice="${c.index}">${escapeHtml(pick(c.label))}</button>`
              )
              .join('')}
          </div>
        </div>
      `
      : '';

    el.innerHTML = `
      <div class="mod-hud-head">
        <span>🧩 ${isEn() ? 'Mod World' : '모드 월드'} (${overlay.activeMods?.length || 0})</span>
        <button type="button" class="cam-btn" id="btn-mod-hud-toggle">${collapsed ? '▾' : '▴'}</button>
      </div>
      ${
        collapsed
          ? ''
          : `
            <div class="mod-hud-body">
              ${questsHtml}
              ${zonesHtml ? `<div class="mod-hud-row">${zonesHtml}</div>` : ''}
              ${targetsHtml ? `<div class="mod-hud-row">${targetsHtml}</div>` : ''}
              ${avatarsHtml}
              ${rewardsHtml}
              ${dialogueHtml}
              ${placeholderHtml}
            </div>
          `
      }
    `;

    document.getElementById('btn-mod-hud-toggle')?.addEventListener('click', () => {
      collapsed = !collapsed;
      render();
    });
    document.getElementById('btn-mod-dlg-close')?.addEventListener('click', () => {
      activeDialogue = null;
      render();
    });
    el.querySelectorAll('[data-mod-visit]').forEach((btn) => {
      btn.addEventListener('click', () => visitZone(btn.dataset.modVisit));
    });
    el.querySelectorAll('[data-mod-interact]').forEach((btn) => {
      btn.addEventListener('click', () => interactTarget(btn.dataset.modInteract, btn.dataset.modVerb || 'interact'));
    });
    el.querySelectorAll('[data-mod-choice]').forEach((btn) => {
      btn.addEventListener('click', () => chooseDialogue(Number(btn.dataset.modChoice)));
    });
    el.querySelectorAll('[data-mod-avatar]').forEach((btn) => {
      btn.addEventListener('click', () => equipAvatar(btn.dataset.modAvatar || null));
    });
  }

  function applyOverlay(nextOverlay) {
    overlay = nextOverlay || null;
    if (!overlay?.activeMods?.length) activeDialogue = null;
    render();
  }

  async function refresh() {
    const res = await fetch('/api/mods/runtime');
    const data = await res.json();
    if (data?.ok) {
      applyOverlay(data.modOverlay);
      onOverlayChange?.(data.modOverlay);
    }
  }

  async function visitZone(zoneId) {
    const data = await postJson('/api/mods/runtime/visit', { zoneId });
    if (data?.ok) {
      applyOverlay(data.modOverlay);
      onOverlayChange?.(data.modOverlay);
      if (data.rewardsGranted?.length) onRewardToast?.(data.rewardsGranted);
    }
    return data;
  }

  async function interactTarget(targetId, verb = 'interact') {
    const data = await postJson('/api/mods/runtime/interact', { targetId, verb });
    if (data?.ok) {
      if (data.dialogue?.node) {
        activeDialogue = {
          modId: data.dialogue.modId,
          npcName: data.dialogue.npcName,
          dialogueId: data.dialogue.dialogueId,
          node: data.dialogue.node,
        };
      }
      applyOverlay(data.modOverlay);
      onOverlayChange?.(data.modOverlay);
      if (data.rewardsGranted?.length) onRewardToast?.(data.rewardsGranted);
    }
    return data;
  }

  async function chooseDialogue(choiceIndex) {
    if (!activeDialogue?.node) return;
    const data = await postJson('/api/mods/runtime/dialogue', {
      modId: activeDialogue.modId,
      dialogueId: activeDialogue.dialogueId,
      nodeId: activeDialogue.node.id,
      choiceIndex,
    });
    if (data?.ok) {
      if (data.done || !data.nextNode) {
        activeDialogue = null;
      } else {
        activeDialogue = { ...activeDialogue, node: data.nextNode };
      }
      applyOverlay(data.modOverlay);
      onOverlayChange?.(data.modOverlay);
      if (data.rewardsGranted?.length) onRewardToast?.(data.rewardsGranted);
    }
  }

  async function equipAvatar(presetId) {
    const data = await postJson('/api/mods/runtime/avatar', { presetId: presetId || null });
    if (data?.ok) {
      applyOverlay(data.modOverlay);
      onOverlayChange?.(data.modOverlay);
      onAvatarEquip?.(data.preset || null);
    }
    return data;
  }

  return {
    applyOverlay,
    refresh,
    visitZone,
    interactTarget,
    equipAvatar,
  };
}

// apps/cockpit/public/cockpit-models.js
// Classic browser script: Model Routing, AI Routing Advisor, Preview/Thinking toggles,
// live catalog sync, and kind-grouped sorted catalog modal.
'use strict';

(function () {
  var lastAdvisorResult = null;
  var lastCatalogModels = [];
  var lastRouting = null;
  var activeKindFilter = 'all';

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function tr(key, fallback, vars) {
    if (typeof window.t === 'function') {
      var out = window.t(key, vars);
      if (out && out !== key) return out;
    }
    var s = fallback || key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), String(vars[k]));
      });
    }
    return s;
  }

  function notify(msg, isError) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, isError ? 'error' : 'info');
    } else if (typeof window.appendSystemMessage === 'function') {
      window.appendSystemMessage(msg);
    }
  }

  function setStatus(msg) {
    var el = document.getElementById('model-routing-status');
    if (el) el.textContent = msg || '';
  }

  function syncSidebarSelect(models) {
    var sel = document.getElementById('model-select');
    if (!sel || !Array.isArray(models) || models.length === 0) return;
    var currentVal = sel.value;
    var chatModels = models.filter(function (m) {
      return (!m.kind || m.kind === 'chat') && m.vendorStatus !== 'deprecated';
    });
    if (chatModels.length === 0) return;
    var groupOrder = [];
    var groups = Object.create(null);
    chatModels.forEach(function (m) {
      var ep = m.endpoint || 'custom';
      if (!groups[ep]) {
        groups[ep] = [];
        groupOrder.push(ep);
      }
      groups[ep].push(m);
    });
    sel.innerHTML = groupOrder.map(function (ep) {
      var opts = groups[ep].map(function (m) {
        var tier = m.tier ? ' [T' + m.tier + ']' : '';
        return '<option value="' + esc(m.id) + '">' + esc(m.id + tier) + '</option>';
      }).join('');
      return '<optgroup label="' + esc(ep) + '">' + opts + '</optgroup>';
    }).join('');
    if (currentVal && chatModels.some(function (m) { return m.id === currentVal; })) {
      sel.value = currentVal;
    }
  }

  function syncDecisionSelect(models, routing) {
    var sel = document.getElementById('routing-decision-select');
    if (!sel) return;
    var selected = (routing && routing.features && routing.features.decision) || sel.value || 'auto';
    var opts = ['<option value="auto">decision: auto</option>'];
    var list = Array.isArray(models) ? models : [];
    var dedicated = list.filter(function (m) {
      return m.vendorStatus !== 'deprecated' && (
        m.kind === 'decision' ||
        (m.modalities && Array.isArray(m.modalities.output) && m.modalities.output.indexOf('decision') >= 0)
      );
    });
    var chats = list.filter(function (m) {
      return m.vendorStatus !== 'deprecated' && (!m.kind || m.kind === 'chat') && dedicated.indexOf(m) < 0;
    });
    if (dedicated.length > 0) {
      opts.push('<optgroup label="decision">' + dedicated.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.id) + '</option>';
      }).join('') + '</optgroup>');
    }
    if (chats.length > 0) {
      opts.push('<optgroup label="chat">' + chats.map(function (m) {
        var tier = m.tier ? ' [T' + m.tier + ']' : '';
        return '<option value="' + esc(m.id) + '">' + esc(m.id + tier) + '</option>';
      }).join('') + '</optgroup>');
    }
    sel.innerHTML = opts.join('');
    if (selected && Array.prototype.some.call(sel.options, function (o) { return o.value === selected; })) {
      sel.value = selected;
    } else {
      sel.value = 'auto';
    }
  }

  function renderRoutingSummary(routing) {
    var box = document.getElementById('routing-current-summary');
    if (!box || !routing) return;
    lastRouting = routing;

    var strategy = routing.strategy || 'balanced';
    document.querySelectorAll('#routing-strategy-bar button[data-routing-strategy]').forEach(function (btn) {
      btn.classList.toggle('btn-primary', btn.getAttribute('data-routing-strategy') === strategy);
    });

    var prevSel = document.getElementById('routing-preview-select');
    if (prevSel) {
      prevSel.value = routing.allowPreview === true ? 'on' : routing.allowPreview === false ? 'off' : 'auto';
    }
    var effSel = document.getElementById('routing-effort-select');
    if (effSel) {
      effSel.value = routing.reasoningEffort || 'auto';
    }
    syncDecisionSelect(lastCatalogModels, routing);

    var stages = routing.stages || {};
    var spec = routing.specialized || {};
    var decCfg = (routing.features && routing.features.decision) || 'auto';
    var decRes = routing.resolvedFeatures && routing.resolvedFeatures.decision;
    var decDisplay = decCfg === 'auto' && decRes ? 'auto → ' + decRes : decCfg;
    var rows = [
      ['strategy', strategy],
      ['default', routing.defaultModel || '-'],
      ['planner', stages.planner || '-'],
      ['worker', stages.worker || '-'],
      ['verifier', stages.verifier || '-'],
      ['fast', spec.fast || '-'],
      ['decision', decDisplay],
      ['coding', spec.coding || '-'],
      ['image', spec.image || '-'],
    ];

    box.innerHTML = rows.map(function (pair) {
      return '<div class="routing-pill"><span class="routing-pill-key">' + esc(pair[0]) +
        '</span><strong class="routing-pill-val">' + esc(pair[1]) + '</strong></div>';
    }).join('');
  }

  function renderAdvisorResult(res) {
    var box = document.getElementById('advisor-result-box');
    var applyBtn = document.getElementById('btn-advisor-apply');
    if (!box) return;
    if (!res || !res.recommendation) {
      box.innerHTML = '';
      if (applyBtn) applyBtn.disabled = true;
      return;
    }
    if (applyBtn) applyBtn.disabled = Boolean(res.applied);

    var header = '<div style="margin-bottom:8px;"><strong>' +
      esc(res.applied ? tr('modelsAdvApplied', 'Applied') : tr('modelsAdvPreview', 'Preview')) +
      '</strong> · ' + esc(res.scope + ' / ' + res.goal) +
      ' · judge: <code>' + esc(res.judgeModel || 'fallback') + '</code>' +
      ' · ' + esc((res.endpointsEvaluated || []).join(', ')) +
      (res.usedWebEvidence ? ' · web:' + esc(res.webEvidenceCount) : '') +
      '</div>' +
      '<div class="field-hint" style="margin-bottom:8px;">' + esc(res.recommendation.summary || '') + '</div>';

    var diffRows = (res.diff || []).map(function (d) {
      var val = d.changed ? esc(d.current) + ' → <strong>' + esc(d.recommended) + '</strong>' : esc(d.recommended);
      return '<tr' + (d.changed ? ' style="font-weight:600;"' : '') + '>' +
        '<td>' + esc(d.slot) + '</td><td>' + val + '</td><td>' + esc(d.reason || '') + '</td></tr>';
    }).join('');

    var warnHtml = '';
    if (Array.isArray(res.warnings) && res.warnings.length > 0) {
      warnHtml = '<div style="margin-top:8px;font-size:12px;opacity:0.9;">' +
        res.warnings.map(function (w) { return '<div>⚠️ ' + esc(w) + '</div>'; }).join('') +
        '</div>';
    }

    box.innerHTML = header +
      '<div style="overflow-x:auto;"><table style="width:100%;font-size:12px;border-collapse:collapse;">' +
      '<thead><tr><th align="left">Slot</th><th align="left">Model</th><th align="left">Reason</th></tr></thead>' +
      '<tbody>' + diffRows + '</tbody></table></div>' + warnHtml;
  }

  function renderCatalog(models, activeModel) {
    var listEl = document.getElementById('model-catalog-list');
    var chipsEl = document.getElementById('model-catalog-kind-chips');
    if (!listEl) return;

    var kinds = ['all'];
    var kindCounts = Object.create(null);
    kindCounts.all = models.length;
    models.forEach(function (m) {
      var k = m.kind || 'chat';
      if (kinds.indexOf(k) === -1) kinds.push(k);
      kindCounts[k] = (kindCounts[k] || 0) + 1;
    });
    if (chipsEl) {
      chipsEl.innerHTML = kinds.map(function (k) {
        var cls = k === activeKindFilter ? 'btn-pill btn-pill-active' : 'btn-pill';
        var label = k + ' (' + (kindCounts[k] || 0) + ')';
        return '<button type="button" class="' + cls + '" data-catalog-kind="' + esc(k) + '">' + esc(label) + '</button>';
      }).join('');
    }

    var filtered = activeKindFilter === 'all'
      ? models
      : models.filter(function (m) { return (m.kind || 'chat') === activeKindFilter; });

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-hint">' + esc(tr('modelsCatalogEmpty', 'No matching models.')) + '</div>';
      return;
    }

    var html = '';
    var prevKind = '';
    filtered.forEach(function (m) {
      var kind = m.kind || 'chat';
      if (activeKindFilter === 'all' && kind !== prevKind) {
        html += '<div style="margin:10px 0 4px;font-size:11px;font-weight:700;text-transform:uppercase;opacity:0.7;">── ' +
          esc(kind) + ' ──</div>';
        prevKind = kind;
      }
      var isAct = m.id === activeModel;
      var priceStr = m.pricing && typeof m.pricing.inputPer1M === 'number'
        ? '$' + m.pricing.inputPer1M + '/$' + m.pricing.outputPer1M
        : '-';
      var badges = [];
      if (m.tier) badges.push('T' + m.tier);
      if (m.vendorStatus === 'deprecated') badges.push('deprecated');
      if (m.endpoint) badges.push(m.endpoint);
      if (m.contextWindow) badges.push(Math.round(m.contextWindow / 1000) + 'k');
      var useBtn = kind === 'chat' && m.vendorStatus !== 'deprecated'
        ? '<button type="button" class="btn-pill" data-use-model="' + esc(m.id) + '">' +
          esc(isAct ? tr('modelsInUse', 'Active') : tr('modelsUseBtn', 'Use')) + '</button>'
        : '';
      html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-bottom:1px solid rgba(128,128,128,0.16);font-size:12px;">' +
        '<div style="min-width:0;flex:1;"><div><strong>' + esc(m.id) + '</strong>' + (isAct ? ' ⭐' : '') + '</div>' +
        '<div style="opacity:0.75;font-size:11px;">' + esc(badges.join(' · ')) + ' · ' + esc(priceStr) + '</div></div>' +
        useBtn + '</div>';
    });
    listEl.innerHTML = html;
  }

  async function refreshRouting() {
    try {
      var res = await fetch('/v1/models/routing');
      var data = await res.json();
      if (data && data.routing) renderRoutingSummary(data.routing);
    } catch (err) {
      setStatus(String(err.message || err));
    }
  }

  async function refreshCatalog() {
    try {
      var res = await fetch('/v1/models');
      var data = await res.json();
      var details = Array.isArray(data && data.modelDetails) ? data.modelDetails : [];
      lastCatalogModels = details;
      renderCatalog(details, data && data.activeModel);
      syncSidebarSelect(details);
      syncDecisionSelect(details, lastRouting);
    } catch (err) {
      setStatus(String(err.message || err));
    }
  }

  async function applyStrategy(strategy) {
    setStatus(tr('modelsApplying', 'Updating routing...'));
    try {
      var res = await fetch('/v1/models/routing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy: strategy }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
      renderRoutingSummary(data.routing);
      await refreshCatalog();
      setStatus(tr('modelsAppliedOk', 'Routing updated.'));
    } catch (err) {
      setStatus(String(err.message || err));
    }
  }

  async function updateRoutingOption(patch) {
    setStatus(tr('modelsApplying', 'Updating routing...'));
    try {
      var res = await fetch('/v1/models/routing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
      renderRoutingSummary(data.routing);
      setStatus(tr('modelsAppliedOk', 'Routing updated.'));
    } catch (err) {
      setStatus(String(err.message || err));
    }
  }

  async function updateDecisionModel(modelId) {
    setStatus(tr('modelsApplying', 'Updating routing...'));
    try {
      var res = await fetch('/v1/models/features', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot: 'decision', modelId: modelId }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
      await refreshRouting();
      setStatus(tr('modelsAppliedOk', 'Routing updated.'));
      notify(tr('modelsAppliedOk', 'Routing updated.'));
    } catch (err) {
      setStatus(String(err.message || err));
    }
  }

  async function runSync() {
    setStatus(tr('modelsSyncing', 'Syncing & probing vendors...'));
    try {
      var res = await fetch('/v1/models/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: true, probeLimit: 5, autoEnrich: true, autoHealSlots: true }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
      var rep = data.report || {};
      var probed = Array.isArray(rep.probed) ? rep.probed.filter(function (p) { return p.status === 'verified'; }).length : 0;
      setStatus(tr('modelsSyncDone', 'Synced: +{added} added, {verified} verified', {
        added: Array.isArray(rep.added) ? rep.added.length : 0,
        verified: probed,
      }));
      await refreshCatalog();
      await refreshRouting();
    } catch (err) {
      setStatus(String(err.message || err));
    }
  }

  async function runAdvisor(apply) {
    var scope = (document.getElementById('advisor-scope-select') || {}).value || 'multi';
    var goal = (document.getElementById('advisor-goal-select') || {}).value || 'balanced';
    var useWeb = Boolean((document.getElementById('advisor-web-toggle') || {}).checked);
    setStatus(apply ? tr('modelsApplying', 'Applying advisor plan...') : tr('modelsAdvising', 'Running AI Routing Advisor...'));
    try {
      var res = await fetch('/v1/models/routing/advise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: scope, goal: goal, useWeb: useWeb, apply: Boolean(apply) }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
      lastAdvisorResult = data.advisor;
      renderAdvisorResult(data.advisor);
      if (data.routing) renderRoutingSummary(data.routing);
      if (apply) {
        await refreshCatalog();
        setStatus(tr('modelsAppliedOk', 'Routing updated.'));
        notify(tr('modelsAppliedOk', 'Routing updated.'));
      } else {
        setStatus(tr('modelsAdvReady', 'Advisor preview ready.'));
      }
    } catch (err) {
      setStatus(String(err.message || err));
    }
  }

  function openModal() {
    var modal = document.getElementById('model-routing-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    refreshRouting();
    refreshCatalog();
  }

  function initBindings() {
    var openBtn = document.getElementById('btn-open-model-routing');
    if (openBtn) openBtn.addEventListener('click', openModal);
    var closeBtn = document.getElementById('btn-close-model-routing');
    if (closeBtn) closeBtn.addEventListener('click', function () {
      var modal = document.getElementById('model-routing-modal');
      if (modal) modal.style.display = 'none';
    });
    var syncBtn = document.getElementById('btn-model-sync');
    if (syncBtn) syncBtn.addEventListener('click', runSync);

    var stratBar = document.getElementById('routing-strategy-bar');
    if (stratBar) {
      stratBar.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-routing-strategy]');
        if (!btn) return;
        applyStrategy(btn.getAttribute('data-routing-strategy'));
      });
    }

    var prevSel = document.getElementById('routing-preview-select');
    if (prevSel) prevSel.addEventListener('change', function () {
      var val = prevSel.value === 'on' ? true : prevSel.value === 'off' ? false : 'auto';
      updateRoutingOption({ allowPreview: val });
    });

    var effSel = document.getElementById('routing-effort-select');
    if (effSel) effSel.addEventListener('change', function () {
      updateRoutingOption({ reasoningEffort: effSel.value });
    });

    var decSel = document.getElementById('routing-decision-select');
    if (decSel) decSel.addEventListener('change', function () {
      updateDecisionModel(decSel.value);
    });

    var advPreview = document.getElementById('btn-advisor-preview');
    if (advPreview) advPreview.addEventListener('click', function () { runAdvisor(false); });
    var advApply = document.getElementById('btn-advisor-apply');
    if (advApply) advApply.addEventListener('click', function () { runAdvisor(true); });

    var chipsEl = document.getElementById('model-catalog-kind-chips');
    if (chipsEl) {
      chipsEl.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-catalog-kind]');
        if (!btn) return;
        activeKindFilter = btn.getAttribute('data-catalog-kind') || 'all';
        renderCatalog(lastCatalogModels, (document.getElementById('model-select') || {}).value);
      });
    }

    var listEl = document.getElementById('model-catalog-list');
    if (listEl) {
      listEl.addEventListener('click', async function (e) {
        var btn = e.target.closest('button[data-use-model]');
        if (!btn) return;
        var modelId = btn.getAttribute('data-use-model');
        if (!modelId) return;
        var sel = document.getElementById('model-select');
        if (sel) {
          sel.value = modelId;
          sel.dispatchEvent(new Event('change'));
        }
        renderCatalog(lastCatalogModels, modelId);
      });
    }

    refreshCatalog().catch(function () {});
  }

  window.BrainModelsUi = {
    openModal: openModal,
    refreshRouting: refreshRouting,
    refreshCatalog: refreshCatalog,
    runAdvisor: function (apply) { return runAdvisor(Boolean(apply)); },
    applyAdvisor: function () { return runAdvisor(true); },
  };

  document.addEventListener('DOMContentLoaded', initBindings);
})();

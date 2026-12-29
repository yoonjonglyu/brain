// src/server/web/resource-monitor.js
// Modular Host Resource Monitor for Web Cockpit Mission Control & Remote Desktop Modal.
// Classic browser script (NO ES module exports); exposes window.BrainResourceMonitor.
(function () {
  'use strict';

  const MAX_HISTORY = 24;
  const state = {
    history: { cpu: [], ram: [] },
    lastSampledAt: null,
    procSort: 'memory',
    lastResources: null,
    lastHost: null,
    refreshing: false,
  };

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tr(key, vars) {
    if (typeof t === 'function') return t(key, vars);
    return key;
  }

  function meterClass(pct) {
    const n = Number(pct);
    if (!Number.isFinite(n)) return '';
    if (n >= 90) return 'is-crit';
    if (n >= 75) return 'is-warn';
    return '';
  }

  function clampPct(pct) {
    const n = Number(pct);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, n));
  }

  function formatUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return tr('resUptimeDays', { d, h });
    if (h > 0) return tr('resUptimeHours', { h, m });
    return tr('resUptimeMins', { m });
  }

  function buildSparklineSvg(values, strokeColor) {
    const arr = Array.isArray(values) ? values.filter((v) => typeof v === 'number' && Number.isFinite(v)) : [];
    const w = 96;
    const h = 26;
    if (arr.length === 0) {
      return `<svg class="res-sparkline" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"></svg>`;
    }
    const pts = arr.length === 1 ? [arr[0], arr[0]] : arr;
    const coords = pts.map((v, idx) => {
      const x = (idx / (pts.length - 1)) * w;
      const y = h - 2 - (clampPct(v) / 100) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const fillCoords = `0,${h} ${coords.join(' ')} ${w},${h}`;
    return `
      <svg class="res-sparkline" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
        <polygon points="${fillCoords}" fill="${strokeColor}" fill-opacity="0.14"></polygon>
        <polyline points="${coords.join(' ')}" fill="none" stroke="${strokeColor}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></polyline>
      </svg>
    `;
  }

  function recordHistory(resources) {
    if (!resources || !resources.sampledAt) return;
    if (resources.sampledAt === state.lastSampledAt) return;
    state.lastSampledAt = resources.sampledAt;
    if (typeof resources.cpu?.usagePct === 'number') {
      state.history.cpu.push(resources.cpu.usagePct);
      if (state.history.cpu.length > MAX_HISTORY) state.history.cpu.shift();
    }
    if (typeof resources.memory?.usedPct === 'number') {
      state.history.ram.push(resources.memory.usedPct);
      if (state.history.ram.length > MAX_HISTORY) state.history.ram.shift();
    }
  }

  function renderOverviewCard(resources, hostTelemetry) {
    const card = document.getElementById('ov-resources-card');
    if (!card) return;
    if (resources) state.lastResources = resources;
    if (hostTelemetry) state.lastHost = hostTelemetry;
    const res = state.lastResources;
    if (!res) {
      card.innerHTML = `
        <div class="bento-card-head">
          <h3>${esc(tr('ovResourcesTitle'))}</h3>
          <button type="button" class="btn-pill btn-xs" data-action="ov-refresh-resources">${esc(tr('ovResourcesRefresh'))}</button>
        </div>
        <div class="empty-hint">-</div>
      `;
      return;
    }

    recordHistory(res);
    const cpu = res.cpu || {};
    const mem = res.memory || {};
    const disks = Array.isArray(res.disks) ? res.disks : [];
    const gpu = res.gpu || { available: false, gpus: [] };
    const topProcs = res.topProcesses || { available: false, byCpu: [], byMemory: [] };
    const pressure = res.pressureLevel || state.lastHost?.pressureLevel || 'nominal';
    const pressureLabel = typeof uiEnumLabel === 'function' ? uiEnumLabel('pressure', pressure) : pressure;
    const walMb = res.storage ? Math.round((Number(res.storage.walTotalBytes || 0) / (1024 * 1024)) * 10) / 10 : 0;

    const cpuValText = typeof cpu.usagePct === 'number' ? `${cpu.usagePct}%` : '—';
    const cpuBarPct = clampPct(cpu.usagePct);
    const ramBarPct = clampPct(mem.usedPct);

    const disksHtml = disks.length > 0
      ? disks.map((d) => `
          <div class="res-disk-row tabular-nums">
            <div class="res-row-top">
              <span class="res-disk-mount">${esc(d.mount)}</span>
              <span>${esc(d.usedGb)} / ${esc(d.totalGb)} GB (${esc(d.usedPct)}%)</span>
            </div>
            <div class="res-bar-track"><div class="res-bar-fill ${meterClass(d.usedPct)}" style="width:${clampPct(d.usedPct)}%"></div></div>
          </div>
        `).join('')
      : '<div class="empty-hint">-</div>';

    const gpuHtml = gpu.available && Array.isArray(gpu.gpus) && gpu.gpus.length > 0
      ? gpu.gpus.map((g) => {
          const utilText = typeof g.utilizationPct === 'number' ? `${g.utilizationPct}%` : '—';
          const vramText = typeof g.memoryUsedMb === 'number' && typeof g.memoryTotalMb === 'number'
            ? `${Math.round(g.memoryUsedMb)}/${Math.round(g.memoryTotalMb)} MB`
            : '—';
          const tempText = typeof g.temperatureC === 'number' ? ` · ${g.temperatureC}°C` : '';
          return `
            <div class="res-gpu-row tabular-nums">
              <div class="res-row-top">
                <span class="truncate" title="${esc(g.name)}">${esc(g.name)}</span>
                <span>${esc(utilText)}${esc(tempText)}</span>
              </div>
              <div class="res-bar-track"><div class="res-bar-fill ${meterClass(g.utilizationPct)}" style="width:${clampPct(g.utilizationPct)}%"></div></div>
              <div class="res-row-sub">VRAM ${esc(vramText)}${typeof g.memoryUsedPct === 'number' ? ` (${esc(g.memoryUsedPct)}%)` : ''}</div>
              <div class="res-bar-track"><div class="res-bar-fill ${meterClass(g.memoryUsedPct)}" style="width:${clampPct(g.memoryUsedPct)}%"></div></div>
            </div>
          `;
        }).join('')
      : `<div class="empty-hint">${esc(tr('ovResourcesNoGpu'))}</div>`;

    const procList = state.procSort === 'cpu' ? (topProcs.byCpu || []) : (topProcs.byMemory || []);
    const procsHtml = topProcs.available && procList.length > 0
      ? `
        <table class="res-proc-table tabular-nums">
          <thead>
            <tr>
              <th>${esc(tr('resColPid'))}</th>
              <th>${esc(tr('resColName'))}</th>
              <th class="num">${esc(tr('resColRam'))}</th>
              <th class="num">${esc(tr('resColCpu'))}</th>
            </tr>
          </thead>
          <tbody>
            ${procList.slice(0, 5).map((p) => {
              const cpuCell = typeof p.cpuPct === 'number'
                ? `${p.cpuPct}%`
                : (typeof p.cpuSec === 'number' ? `${p.cpuSec}s` : '—');
              return `
                <tr>
                  <td class="muted">${esc(p.pid)}</td>
                  <td class="truncate" title="${esc(p.name)}">${esc(p.name)}</td>
                  <td class="num">${esc(p.memoryMb)} MB</td>
                  <td class="num">${esc(cpuCell)}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      `
      : `<div class="empty-hint">${esc(tr('ovResourcesNoProcs'))}</div>`;

    const pressureBadgeClass = pressure === 'nominal' ? 'chip-ok' : 'chip-warn';

    card.innerHTML = `
      <div class="bento-card-head">
        <div class="res-title-group">
          <h3>${esc(tr('ovResourcesTitle'))}</h3>
          <span class="pulse-chip ${pressureBadgeClass}">${esc(pressureLabel)}</span>
          <span class="res-host-meta tabular-nums">${esc(res.hostname || '')} · ${esc(formatUptime(res.uptimeSec || 0))}</span>
        </div>
        <button type="button" class="btn-pill btn-xs" data-action="ov-refresh-resources" ${state.refreshing ? 'disabled' : ''}>${esc(tr('ovResourcesRefresh'))}</button>
      </div>

      <div class="res-metrics-grid tabular-nums">
        <div class="res-metric-box">
          <div class="res-metric-head">
            <span>${esc(tr('ovResourcesCpu'))}</span>
            <strong>${esc(cpuValText)}</strong>
          </div>
          <div class="res-bar-track"><div class="res-bar-fill ${meterClass(cpu.usagePct)}" style="width:${cpuBarPct}%"></div></div>
          <div class="res-metric-foot">
            <span class="truncate" title="${esc(cpu.model || '')}">${esc(cpu.cores || 1)}c · ${esc(cpu.arch || '')}</span>
            ${buildSparklineSvg(state.history.cpu, '#38bdf8')}
          </div>
        </div>

        <div class="res-metric-box">
          <div class="res-metric-head">
            <span>${esc(tr('ovResourcesRam'))}</span>
            <strong>${esc(mem.usedPct ?? 0)}%</strong>
          </div>
          <div class="res-bar-track"><div class="res-bar-fill ${meterClass(mem.usedPct)}" style="width:${ramBarPct}%"></div></div>
          <div class="res-metric-foot">
            <span>${esc(mem.usedGb ?? 0)} / ${esc(mem.totalGb ?? 0)} GB</span>
            ${buildSparklineSvg(state.history.ram, '#10b981')}
          </div>
        </div>

        <div class="res-metric-box">
          <div class="res-metric-head">
            <span>${esc(tr('ovResourcesBrainProc'))}</span>
            <strong>${esc(mem.processRssMb ?? 0)} MB</strong>
          </div>
          <div class="res-proc-stats">
            <div><span>${esc(tr('resLabelHeap'))}</span><strong>${esc(mem.heapUsedMb ?? 0)} / ${esc(mem.heapTotalMb ?? 0)} MB</strong></div>
            <div><span>${esc(tr('resLabelWal'))}</span><strong>${esc(walMb)} MB (${esc(res.storage?.walFiles ?? 0)})</strong></div>
            <div><span>${esc(tr('resLabelParallel'))}</span><strong>P${esc(res.recommendedParallelism ?? 4)}</strong></div>
          </div>
        </div>
      </div>

      <div class="res-subgrid">
        <div class="res-subpanel">
          <div class="mini-section-lbl">${esc(tr('ovResourcesDisk'))}</div>
          ${disksHtml}
        </div>
        <div class="res-subpanel">
          <div class="mini-section-lbl">${esc(tr('ovResourcesGpu'))}</div>
          ${gpuHtml}
        </div>
      </div>

      <div class="res-subpanel" style="margin-top: 10px;">
        <div class="res-proc-head">
          <div class="mini-section-lbl" style="margin:0;">${esc(tr('ovResourcesTopProcs'))}</div>
          <div class="inline-controls">
            <button type="button" class="btn-pill btn-xs ${state.procSort === 'memory' ? 'is-active' : ''}" data-action="res-proc-sort" data-sort="memory">${esc(tr('ovResourcesTopRam'))}</button>
            <button type="button" class="btn-pill btn-xs ${state.procSort === 'cpu' ? 'is-active' : ''}" data-action="res-proc-sort" data-sort="cpu">${esc(tr('ovResourcesTopCpu'))}</button>
          </div>
        </div>
        ${procsHtml}
      </div>
    `;
  }

  function renderDesktopStrip(resources) {
    const strip = document.getElementById('desk-resource-strip');
    if (!strip) return;
    if (resources) state.lastResources = resources;
    const res = state.lastResources;
    if (!res) {
      strip.innerHTML = '';
      return;
    }

    const cpuTxt = typeof res.cpu?.usagePct === 'number' ? `${res.cpu.usagePct}%` : '—';
    const ramTxt = `${res.memory?.usedGb ?? 0}/${res.memory?.totalGb ?? 0}GB (${res.memory?.usedPct ?? 0}%)`;
    const primaryDisk = Array.isArray(res.disks) && res.disks.length > 0 ? res.disks[0] : null;
    const diskChip = primaryDisk
      ? `<span class="desk-res-chip ${meterClass(primaryDisk.usedPct)}">💾 ${esc(String(primaryDisk.mount || '').replace(/\\+$/, ''))} ${esc(primaryDisk.usedPct)}%</span>`
      : '';
    const primaryGpu = res.gpu?.available && Array.isArray(res.gpu.gpus) && res.gpu.gpus.length > 0 ? res.gpu.gpus[0] : null;
    const gpuChip = primaryGpu
      ? `<span class="desk-res-chip ${meterClass(primaryGpu.utilizationPct)}">🎮 GPU ${esc(primaryGpu.utilizationPct ?? '—')}%${typeof primaryGpu.temperatureC === 'number' ? ` ${esc(primaryGpu.temperatureC)}°C` : ''}</span>`
      : '';

    strip.innerHTML = `
      <span class="desk-res-label">${esc(tr('deskResourcesLabel'))}</span>
      <span class="desk-res-chip ${meterClass(res.cpu?.usagePct)}">⚡ CPU ${esc(cpuTxt)}</span>
      <span class="desk-res-chip ${meterClass(res.memory?.usedPct)}">🧠 RAM ${esc(ramTxt)}</span>
      ${diskChip}
      ${gpuChip}
      <button type="button" class="btn-pill btn-xs" data-action="desk-refresh-resources" title="${esc(tr('ovResourcesRefresh'))}" ${state.refreshing ? 'disabled' : ''}>↻</button>
    `;
  }

  async function refreshNow() {
    if (state.refreshing) return;
    state.refreshing = true;
    try {
      const res = await fetch('/v1/dashboard/resources?fresh=1');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.success && data.resources) {
        renderOverviewCard(data.resources, state.lastHost);
        renderDesktopStrip(data.resources);
      }
    } catch {
      // Ignore transient refresh failures in passive HUD.
    } finally {
      state.refreshing = false;
      renderOverviewCard(state.lastResources, state.lastHost);
      renderDesktopStrip(state.lastResources);
    }
  }

  document.addEventListener('click', (e) => {
    const sortBtn = e.target?.closest?.('[data-action="res-proc-sort"]');
    if (sortBtn) {
      const nextSort = sortBtn.getAttribute('data-sort') === 'cpu' ? 'cpu' : 'memory';
      state.procSort = nextSort;
      renderOverviewCard(state.lastResources, state.lastHost);
      return;
    }
    if (e.target?.closest?.('[data-action="ov-refresh-resources"]') || e.target?.closest?.('[data-action="desk-refresh-resources"]')) {
      void refreshNow();
    }
  });

  window.BrainResourceMonitor = {
    renderOverviewCard,
    renderDesktopStrip,
    refreshNow,
    refreshLabels: function () {
      renderOverviewCard(state.lastResources, state.lastHost);
      renderDesktopStrip(state.lastResources);
    },
  };
})();

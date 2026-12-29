// apps/yongyeon/src/renderers/web-play/shells/projection-toggle.js
// Lab & Mods control card toggling the Work -> Play projection bridge.

export function createProjectionToggleController({ api, t, showSpeech }) {
  let current = { enabled: true, projectedCount: 0, skippedCount: 0, lastProjectedAt: null };
  let busy = false;

  const applyStatus = (status) => {
    if (!status || typeof status !== 'object') return;
    current = {
      ...current,
      ...status,
      enabled: typeof status.enabled === 'boolean' ? status.enabled : current.enabled,
      projectedCount: Number.isFinite(Number(status.projectedCount)) ? Number(status.projectedCount) : current.projectedCount,
      skippedCount: Number.isFinite(Number(status.skippedCount)) ? Number(status.skippedCount) : current.skippedCount,
    };

    const badge = document.getElementById('projection-status-badge');
    const stats = document.getElementById('projection-stats');
    const btn = document.getElementById('btn-toggle-work-projection');

    if (badge) {
      badge.textContent = current.enabled ? t('projection.on') : t('projection.off');
      badge.className = `status-badge ${current.enabled ? 'badge-ready' : 'badge-idle'}`;
    }
    if (stats) {
      stats.textContent = t('projection.stats', {
        projected: current.projectedCount,
        skipped: current.skippedCount,
      });
    }
    if (btn) {
      btn.textContent = current.enabled ? t('projection.btnDisable') : t('projection.btnEnable');
      btn.setAttribute('aria-pressed', String(current.enabled));
      btn.classList.toggle('btn-primary', !current.enabled);
    }
  };

  const refresh = async () => {
    const res = await api('/api/play/settings/projection').catch(() => null);
    if (res?.ok) applyStatus(res);
    return current;
  };

  const mount = () => {
    const btn = document.getElementById('btn-toggle-work-projection');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      btn.disabled = true;
      try {
        const res = await api('/api/play/settings/projection', {
          method: 'PUT',
          body: JSON.stringify({ enabled: !current.enabled }),
        });
        if (res?.ok) {
          applyStatus(res);
          showSpeech(res.enabled ? t('projection.savedOn') : t('projection.savedOff'));
        } else {
          showSpeech(res?.error || t('projection.saveFail'));
        }
      } catch {
        showSpeech(t('projection.saveFail'));
      } finally {
        busy = false;
        btn.disabled = false;
      }
    });
  };

  return {
    mount,
    refresh,
    applyStatus,
    getStatus: () => ({ ...current }),
  };
}

// plugins/gnm-perception/index.js
// Optional non-bundled Brain plugin connecting to the local-only google/GNM Perception sidecar.
// Strict loopback SSRF guard: never accepts model-provided baseUrl/url overrides.
// Raw webcam frames never leave the sidecar; only numeric OpenXR blendshapes / affect summaries are exposed.

const { definePlugin } = await import('@ryuislabs/brain-plugin-sdk').catch(() => import('../sdk/index.js'));

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const DEFAULT_SIDECAR_URL = 'http://127.0.0.1:3399';

function rejectModelUrl(args) {
  if (args && typeof args === 'object' && ('baseUrl' in args || 'url' in args || 'endpoint' in args)) {
    return {
      success: false,
      error: 'Model-provided baseUrl/url is rejected by security policy; configure GNM_SIDECAR_URL on the operator host.',
    };
  }
  return null;
}

function resolveSidecarOrigin() {
  const raw = String(process.env.GNM_SIDECAR_URL || DEFAULT_SIDECAR_URL).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: `Invalid GNM_SIDECAR_URL: ${raw}` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: `Unsupported protocol in GNM_SIDECAR_URL: ${parsed.protocol}` };
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      error: `Refusing non-loopback GNM_SIDECAR_URL host "${parsed.hostname}"; sidecar must bind to loopback (127.0.0.1/localhost).`,
    };
  }
  return { ok: true, origin: parsed.origin };
}

async function callSidecar(pathname, { method = 'GET', body, timeoutMs = 4000 } = {}) {
  const resolved = resolveSidecarOrigin();
  if (!resolved.ok) {
    return { online: false, ok: false, status: 0, error: resolved.error, policyRejected: true };
  }
  try {
    const res = await fetch(`${resolved.origin}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    return { online: true, ok: res.ok, status: res.status, data };
  } catch (err) {
    return {
      online: false,
      ok: false,
      status: 0,
      error: err?.message || 'GNM sidecar unreachable',
      hint: 'Start sidecar via `python plugins/gnm-perception/sidecar/server.py --backend mock` (or `--backend auto` after running setup.ps1/setup.sh).',
    };
  }
}

export default definePlugin({
  name: 'gnm-perception',
  version: '0.1.0',
  description: 'Optional local-only google/GNM OpenXR face perception & affect summary bridge (no raw video leaves localhost).',
  tools: [
    {
      name: 'gnm_perception',
      description: 'Inspect and control the opt-in local GNM Perception sidecar (status, affect summary, start/stop capture).',
      version: '0.1.0',
      category: 'perception',
      invocationMode: 'object',
      functions: [
        {
          name: 'statusAsync',
          description: 'Check whether the local GNM sidecar is online, capturing, and ready for webcam inference.',
          riskTier: 1,
          idempotent: true,
          parameters: { type: 'object', properties: {} },
        },
        {
          name: 'getAffectSummaryAsync',
          description: 'Read the latest 8-second aggregated numeric affect summary (valence, arousal, attention, fatigue).',
          riskTier: 1,
          idempotent: true,
          parameters: { type: 'object', properties: {} },
        },
        {
          name: 'startCaptureAsync',
          description: 'Explicitly opt in to starting local face perception capture (mock or GNM edge_xxs webcam, <=15 fps).',
          riskTier: 2,
          parameters: {
            type: 'object',
            properties: {
              mode: { type: 'string', enum: ['auto', 'gnm', 'mock'] },
              fps: { type: 'number', minimum: 1, maximum: 15 },
            },
          },
        },
        {
          name: 'stopCaptureAsync',
          description: 'Stop local perception capture and release the webcam handle immediately.',
          riskTier: 1,
          parameters: { type: 'object', properties: {} },
        },
      ],
      execute: {
        async statusAsync(args = {}) {
          const denied = rejectModelUrl(args);
          if (denied) return denied;
          const res = await callSidecar('/health');
          if (res.policyRejected) return { success: false, online: false, error: res.error };
          if (!res.online) return { success: true, online: false, error: res.error, hint: res.hint };
          return { success: res.ok, online: true, ...res.data };
        },

        async getAffectSummaryAsync(args = {}) {
          const denied = rejectModelUrl(args);
          if (denied) return denied;
          const res = await callSidecar('/api/affect/summary');
          if (res.policyRejected) return { success: false, online: false, error: res.error };
          if (!res.online) return { success: true, online: false, error: res.error, hint: res.hint };
          return { success: res.ok, online: true, ...res.data };
        },

        async startCaptureAsync(args = {}) {
          const denied = rejectModelUrl(args);
          if (denied) return denied;
          const mode = args.mode === 'gnm' || args.mode === 'mock' ? args.mode : 'auto';
          const fps = typeof args.fps === 'number' && Number.isFinite(args.fps)
            ? Math.max(1, Math.min(15, Math.round(args.fps)))
            : 12;
          const res = await callSidecar('/api/capture/start', {
            method: 'POST',
            body: { mode, fps },
          });
          if (res.policyRejected) return { success: false, online: false, error: res.error };
          if (!res.online) return { success: false, online: false, error: res.error, hint: res.hint };
          return { success: res.ok, online: true, ...res.data };
        },

        async stopCaptureAsync(args = {}) {
          const denied = rejectModelUrl(args);
          if (denied) return denied;
          const res = await callSidecar('/api/capture/stop', { method: 'POST', body: {} });
          if (res.policyRejected) return { success: false, online: false, error: res.error };
          if (!res.online) return { success: true, online: false, error: res.error, hint: res.hint };
          return { success: res.ok, online: true, ...res.data };
        },
      },
    },
  ],
});

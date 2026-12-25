// plugins/yongyeon-bridge/index.js
// Optional Brain plugin exposing Yongyeon (龍淵) World Model observation, action, and What-if rollout tools.
// Gracefully reports offline when apps/yongyeon server is not running.

const { definePlugin } = await import('@ryuislabs/brain-plugin-sdk').catch(() => import('../sdk/index.js'));

function resolveBaseUrl() {
  const url = new URL(process.env.YONGYEON_URL || 'http://127.0.0.1:3299');
  // Only the operator's configuration may choose a local endpoint. No model-provided routing.
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('YONGYEON_URL must be a loopback HTTP origin');
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return url.origin;
}

async function callYongyeon(baseUrl, pathname, { method = 'GET', body, timeoutMs = 4000 } = {}) {
  try {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    return { online: true, ok: res.ok, status: res.status, data };
  } catch (err) {
    return {
      online: false,
      ok: false,
      status: 0,
      error: err?.message || 'Yongyeon server unreachable',
      hint: 'Start Yongyeon via `brain yongyeon` (or `npm run yongyeon:serve` in the monorepo, default http://127.0.0.1:3299).',
    };
  }
}

export default definePlugin({
  name: 'yongyeon-bridge',
  version: '0.1.0',
  description: 'Bridge toolset allowing Brain agents/DOLL to observe, act inside, and run What-if rollouts in Yongyeon.',
  tools: [
    {
      name: 'yongyeon_world',
      description: 'Interact with the Yongyeon (龍淵) headless world model and sanctuary.',
      version: '0.1.0',
      category: 'world',
      invocationMode: 'object',
      functions: [
        {
          name: 'observeAsync',
          description: 'Read the bounded <world_observation> digest (and optional full state) from Yongyeon.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              actorId: { type: 'string' },
              includeState: { type: 'boolean' },
            },
          },
        },
        {
          name: 'actAsync',
          description: 'Commit a deterministic world action (move, interact, speak, spawn_spirit, despawn_spirit, tick).',
          riskTier: 2,
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'object' },
            },
            required: ['action'],
          },
        },
        {
          name: 'simulateRolloutAsync',
          description: 'Run a zero-side-effect k-step What-if rollout comparing candidate plans against drive utilities.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              goal: { type: 'string' },
              actorId: { type: 'string' },
              candidatePlans: { type: 'array' },
              maxSteps: { type: 'number' },
            },
          },
        },
      ],
      execute: {
        async observeAsync({ actorId = 'aria', includeState = false, baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let url;
          try { url = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }
          const obs = await callYongyeon(url, `/api/world/observation?actorId=${encodeURIComponent(actorId)}`);
          if (!obs.online) {
            return { success: true, online: false, error: obs.error, hint: obs.hint };
          }
          if (!includeState) {
            return { success: obs.ok, online: true, ...obs.data };
          }
          const st = await callYongyeon(url, '/api/world/state');
          return { success: obs.ok && st.ok, online: true, ...obs.data, world: st.data?.world || null };
        },

        async actAsync({ action, baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let url;
          try { url = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }
          const allowed = ['move', 'interact', 'speak', 'spawn_spirit', 'despawn_spirit', 'tick'];
          if (!action || !allowed.includes(action.type) || (action.actorId && action.actorId !== 'aria')) {
            return { success: false, online: false, error: 'Agent actions must use an allowed world action as Aria; approval decisions are user-only.' };
          }
          const res = await callYongyeon(url, '/api/world/act', { method: 'POST', body: { action: { ...action, actorId: 'aria' } } });
          if (!res.online) {
            return { success: false, online: false, error: res.error, hint: res.hint };
          }
          return { success: res.ok, online: true, ...res.data };
        },

        async simulateRolloutAsync({ goal, actorId = 'aria', candidatePlans, maxSteps = 8, baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let url;
          try { url = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }
          const res = await callYongyeon(url, '/api/world/simulate', {
            method: 'POST',
            body: { goal, actorId, candidatePlans, maxSteps, saveTrace: false },
          });
          if (!res.online) {
            return { success: false, online: false, error: res.error, hint: res.hint };
          }
          return { success: res.ok, online: true, ...res.data };
        },
      },
    },
  ],
});

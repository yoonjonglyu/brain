// apps/yongyeon/src/core/event-bus.js
// Domain-neutral typed EventBus connecting Core, Play, Work, and one-way projection adapters.

export const VALID_EVENT_DOMAINS = Object.freeze(['core', 'play', 'work']);

const EVENT_TYPE_RE = /^(core|play|work)\.[a-z0-9_.-]+$/i;
const WILDCARD_PATTERNS = new Set(['*', 'core.*', 'play.*', 'work.*']);

function assertValidEventType(eventType) {
  if (typeof eventType !== 'string' || !EVENT_TYPE_RE.test(eventType)) {
    throw new Error(`Invalid domain event type '${String(eventType)}'. Expected (core|play|work).<name>`);
  }
}

function assertValidPattern(pattern) {
  if (typeof pattern !== 'string' || (!WILDCARD_PATTERNS.has(pattern) && !EVENT_TYPE_RE.test(pattern))) {
    throw new Error(`Invalid event subscription pattern '${String(pattern)}'`);
  }
}

export function createDomainEventBus({ maxHistory = 120, onError = null } = {}) {
  let seq = 0;
  const listeners = new Map();
  const history = [];

  const getBucket = (pattern) => {
    let bucket = listeners.get(pattern);
    if (!bucket) {
      bucket = new Set();
      listeners.set(pattern, bucket);
    }
    return bucket;
  };

  const invoke = (pattern, envelope) => {
    const bucket = listeners.get(pattern);
    if (!bucket || bucket.size === 0) return;
    for (const handler of Array.from(bucket)) {
      try {
        handler(envelope);
      } catch (err) {
        if (typeof onError === 'function') {
          try { onError(err, envelope); } catch {}
        }
      }
    }
  };

  return {
    on(pattern, handler) {
      assertValidPattern(pattern);
      if (typeof handler !== 'function') {
        throw new Error('Event handler must be a function');
      }
      const bucket = getBucket(pattern);
      bucket.add(handler);
      return () => {
        bucket.delete(handler);
        if (bucket.size === 0) listeners.delete(pattern);
      };
    },

    publish(eventType, payload = {}, meta = {}) {
      assertValidEventType(eventType);
      const domain = eventType.slice(0, eventType.indexOf('.')).toLowerCase();
      const envelope = Object.freeze({
        id: `evt_${++seq}`,
        type: eventType,
        domain,
        at: new Date().toISOString(),
        payload,
        meta,
      });
      history.push(envelope);
      if (history.length > maxHistory) {
        history.splice(0, history.length - maxHistory);
      }
      invoke(eventType, envelope);
      invoke(`${domain}.*`, envelope);
      invoke('*', envelope);
      return envelope;
    },

    getRecentEvents({ domain = null, limit = 40 } = {}) {
      const safeLimit = Math.max(0, Math.min(maxHistory, Number(limit) || 40));
      if (safeLimit === 0) return [];
      const filtered = domain
        ? history.filter((e) => e.domain === String(domain).toLowerCase())
        : history;
      return filtered.slice(-safeLimit);
    },

    listenerCount(pattern) {
      if (pattern) return listeners.get(pattern)?.size || 0;
      let total = 0;
      for (const bucket of listeners.values()) total += bucket.size;
      return total;
    },

    clear() {
      listeners.clear();
      history.length = 0;
    },
  };
}

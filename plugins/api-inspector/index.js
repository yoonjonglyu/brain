import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

export function inferJsonSchema(value, depth = 0) {
  if (depth > 5) return { type: 'any' };
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) {
    return {
      type: 'array',
      length: value.length,
      items: value.length > 0 ? inferJsonSchema(value[0], depth + 1) : { type: 'unknown' },
    };
  }
  const t = typeof value;
  if (t === 'object') {
    const properties = {};
    for (const key of Object.keys(value).slice(0, 40)) {
      properties[key] = inferJsonSchema(value[key], depth + 1);
    }
    return { type: 'object', properties };
  }
  return { type: t };
}

function validateUrl(rawUrl) {
  const u = new URL(String(rawUrl || ''));
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Only http/https endpoints are supported: ${rawUrl}`);
  }
  return u.toString();
}

export default definePlugin({
  name: 'api-inspector',
  version: '0.1.0',
  description: 'Zero-dependency HTTP/REST smoke tester, latency profiler, and JSON schema inferencer.',
  tools: [
    {
      name: 'api_inspector',
      description: 'Probe REST/JSON endpoints and infer response schemas without external dependencies.',
      version: '0.1.0',
      category: 'coding',
      invocationMode: 'object',
      functions: [
        {
          name: 'probeEndpointAsync',
          description: 'Send a GET/HEAD/POST smoke request and return status, latencyMs, headers, and inferred JSON schema.',
          riskTier: 2,
          idempotent: false,
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'Target HTTP/HTTPS endpoint URL.' },
              method: { type: 'string', enum: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] },
              headers: { type: 'object', description: 'Optional request headers.' },
              body: { description: 'Optional JSON body (object or string).' },
              timeoutMs: { type: 'number', description: 'Timeout in ms (default 10000).' },
            },
            required: ['url'],
          },
        },
        {
          name: 'inferSchemaFromJsonAsync',
          description: 'Infer a concise structural JSON schema from a JSON string or object.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              json: { description: 'JSON string or object to analyze.' },
            },
            required: ['json'],
          },
        },
      ],
      execute: {
        async probeEndpointAsync({ url, method = 'GET', headers = {}, body, timeoutMs = 10_000 } = {}) {
          const safeUrl = validateUrl(url);
          const upperMethod = String(method || 'GET').toUpperCase();
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(30_000, Number(timeoutMs) || 10_000)));
          const startedAt = Date.now();
          try {
            const reqHeaders = { ...(headers && typeof headers === 'object' ? headers : {}) };
            let reqBody;
            if (body !== undefined && upperMethod !== 'GET' && upperMethod !== 'HEAD') {
              if (typeof body === 'string') {
                reqBody = body;
              } else {
                reqBody = JSON.stringify(body);
                if (!reqHeaders['content-type'] && !reqHeaders['Content-Type']) {
                  reqHeaders['content-type'] = 'application/json';
                }
              }
            }
            const res = await fetch(safeUrl, {
              method: upperMethod,
              headers: reqHeaders,
              body: reqBody,
              signal: controller.signal,
            });
            const latencyMs = Date.now() - startedAt;
            const contentType = res.headers.get('content-type') || '';
            const rawText = upperMethod === 'HEAD' ? '' : await res.text();
            let schema = null;
            if (contentType.includes('json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
              try {
                schema = inferJsonSchema(JSON.parse(rawText));
              } catch {}
            }
            return {
              url: safeUrl,
              method: upperMethod,
              ok: res.ok,
              status: res.status,
              statusText: res.statusText,
              latencyMs,
              contentType,
              bodyBytes: Buffer.byteLength(rawText, 'utf8'),
              schema,
              preview: rawText.slice(0, 400),
            };
          } finally {
            clearTimeout(timer);
          }
        },
        async inferSchemaFromJsonAsync({ json } = {}) {
          const parsed = typeof json === 'string' ? JSON.parse(json) : json;
          return { schema: inferJsonSchema(parsed) };
        },
      },
    },
  ],
});

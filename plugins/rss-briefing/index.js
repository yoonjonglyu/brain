import dns from 'node:dns/promises';
import net from 'node:net';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

const MAX_FEED_BYTES = 2 * 1024 * 1024;

function isPrivateIp(ip) {
  const clean = String(ip || '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  const ver = net.isIP(clean);
  if (ver === 4) {
    const p = clean.split('.').map(Number);
    if (p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    return false;
  }
  if (ver === 6) {
    const l = clean.toLowerCase();
    return l === '::' || l === '::1' || l.startsWith('fe80:') || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('ff') || l.startsWith('::ffff:');
  }
  return true;
}

function sanitizeFeedLink(rawLink) {
  if (!rawLink) return '';
  try {
    const u = new URL(String(rawLink).trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

async function readBoundedText(res, maxBytes = MAX_FEED_BYTES) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`Feed response exceeded ${maxBytes} bytes limit.`);
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

function extractAtomLink(block) {
  const hrefMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*>/i);
  if (hrefMatch) return hrefMatch[1].trim();
  return extractTag(block, 'link');
}

export function parseFeedXml(xml, { limit = 20, keyword = '' } = {}) {
  const raw = String(xml || '');
  const max = Math.max(1, Math.min(100, Number(limit) || 20));
  const kw = String(keyword || '').trim().toLowerCase();

  const isAtom = /<feed[\s>]/i.test(raw) && /<entry[\s>]/i.test(raw);
  const feedTitle = extractTag(raw.split(isAtom ? /<entry[\s>]/i : /<item[\s>]/i)[0] || '', 'title');
  const itemRegex = isAtom ? /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi : /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;

  const items = [];
  let m;
  while ((m = itemRegex.exec(raw)) !== null) {
    const block = m[1];
    const title = extractTag(block, 'title');
    const rawLink = isAtom ? extractAtomLink(block) : extractTag(block, 'link');
    const link = sanitizeFeedLink(rawLink);
    const publishedAt = isAtom
      ? extractTag(block, 'published') || extractTag(block, 'updated')
      : extractTag(block, 'pubDate') || extractTag(block, 'dc:date');
    const summary = (
      isAtom
        ? extractTag(block, 'summary') || extractTag(block, 'content')
        : extractTag(block, 'description')
    ).slice(0, 240);

    if (!title && !link) continue;
    if (kw && !`${title} ${summary}`.toLowerCase().includes(kw)) continue;

    const ts = publishedAt ? Date.parse(publishedAt) : NaN;
    items.push({
      title,
      link,
      publishedAt: publishedAt || null,
      timestampMs: Number.isFinite(ts) ? ts : 0,
      summary,
      source: feedTitle || null,
    });
  }

  items.sort((a, b) => b.timestampMs - a.timestampMs);
  return {
    format: isAtom ? 'atom' : 'rss',
    feedTitle: feedTitle || null,
    count: Math.min(items.length, max),
    items: items.slice(0, max).map(({ timestampMs: _ts, ...rest }) => rest),
  };
}

async function validateHttpUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || ''));
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Only http/https feed URLs are allowed: ${rawUrl}`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`Security Violation: SSRF blocked internal hostname '${host}'.`);
  }
  if (net.isIP(host) !== 0) {
    if (isPrivateIp(host)) throw new Error(`Security Violation: SSRF blocked private IP '${host}'.`);
  } else {
    const addrs = await dns.lookup(host, { all: true });
    for (const rec of addrs) {
      if (isPrivateIp(rec.address)) {
        throw new Error(`Security Violation: SSRF blocked '${host}' resolving to private IP '${rec.address}'.`);
      }
    }
  }
  return parsed.toString();
}

export default definePlugin({
  name: 'rss-briefing',
  version: '0.1.0',
  description: 'Zero-dependency RSS 2.0 and Atom feed parser and multi-feed briefing aggregator.',
  tools: [
    {
      name: 'rss_briefing',
      description: 'Fetch, parse, deduplicate, and summarize RSS/Atom feeds.',
      version: '0.1.0',
      category: 'knowledge',
      invocationMode: 'object',
      functions: [
        {
          name: 'parseFeedXmlAsync',
          description: 'Parse raw RSS 2.0 or Atom XML text into structured feed items.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              xml: { type: 'string', description: 'Raw RSS or Atom XML content.' },
              limit: { type: 'number', description: 'Max items to return (default 20).' },
              keyword: { type: 'string', description: 'Optional case-insensitive keyword filter.' },
            },
            required: ['xml'],
          },
        },
        {
          name: 'fetchFeedAsync',
          description: 'Fetch and parse a single RSS/Atom feed URL over HTTP(S).',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'HTTP/HTTPS RSS or Atom feed URL.' },
              limit: { type: 'number', description: 'Max items to return (default 15).' },
              keyword: { type: 'string', description: 'Optional keyword filter.' },
              timeoutMs: { type: 'number', description: 'Request timeout in ms (default 10000).' },
            },
            required: ['url'],
          },
        },
        {
          name: 'buildBriefingAsync',
          description: 'Fetch multiple RSS/Atom feeds, deduplicate entries, and return a merged newest-first briefing.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              urls: { type: 'array', items: { type: 'string' }, description: 'List of feed URLs to aggregate.' },
              maxItemsPerFeed: { type: 'number', description: 'Max items per feed (default 10).' },
              keyword: { type: 'string', description: 'Optional keyword filter across all feeds.' },
            },
            required: ['urls'],
          },
        },
      ],
      execute: {
        async parseFeedXmlAsync({ xml, limit = 20, keyword = '' } = {}) {
          return parseFeedXml(xml, { limit, keyword });
        },
        async fetchFeedAsync({ url, limit = 15, keyword = '', timeoutMs = 10_000 } = {}) {
          const safeUrl = await validateHttpUrl(url);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(30_000, Number(timeoutMs) || 10_000)));
          try {
            const res = await fetch(safeUrl, {
              redirect: 'error',
              signal: controller.signal,
              headers: { 'User-Agent': 'ryuis-brain-rss-briefing/0.1.0' },
            });
            if (!res.ok) {
              throw new Error(`HTTP ${res.status} fetching feed ${safeUrl}`);
            }
            const xml = await readBoundedText(res);
            return { url: safeUrl, ...parseFeedXml(xml, { limit, keyword }) };
          } finally {
            clearTimeout(timer);
          }
        },
        async buildBriefingAsync({ urls = [], maxItemsPerFeed = 10, keyword = '' } = {}) {
          const feedUrls = Array.isArray(urls) ? urls.slice(0, 15) : [];
          const results = await Promise.allSettled(
            feedUrls.map((u) => this.fetchFeedAsync({ url: u, limit: maxItemsPerFeed, keyword }))
          );

          const seen = new Set();
          const items = [];
          const errors = [];

          for (let i = 0; i < results.length; i++) {
            const r = results[i];
            if (r.status === 'rejected') {
              errors.push({ url: feedUrls[i], error: r.reason?.message || String(r.reason) });
              continue;
            }
            for (const item of r.value.items) {
              const dedupKey = (item.link || item.title).toLowerCase();
              if (seen.has(dedupKey)) continue;
              seen.add(dedupKey);
              items.push(item);
            }
          }

          items.sort((a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0));
          return {
            feedsRequested: feedUrls.length,
            feedsSucceeded: feedUrls.length - errors.length,
            totalItems: items.length,
            items,
            errors,
          };
        },
      },
    },
  ],
});

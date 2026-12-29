// src/guards/web-fetch.ts
// Layer-2 SSRF-safe HTTP(S) page fetch and HTML text sanitizer (breaks modules/knowledge -> agent-tools/web).

import https from 'https';
import http from 'http';
import url from 'url';
import logger from '../infra/log/index.js';
import { assertSafePublicUrl, createSsrfSafeLookup } from './ssrf-guard.js';
import { assertEgressAllowed } from './egress-guard.js';

/**
 * Strips scripts, styles, and tags from an HTML string and converts it into readable text/Markdown.
 */
export function cleanHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<nav\b[^<]*(?:(?!<\/nav>)<[^<]*)*<\/nav>/gi, '')
    .replace(/<footer\b[^<]*(?:(?!<\/footer>)<[^<]*)*<\/footer>/gi, '')
    .replace(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi, '\n### $1\n')
    .replace(/<li[^>]*>(.*?)<\/li>/gi, '\n- $1')
    .replace(/<p[^>]*>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<br\s*[\/]?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n\s*\n\s*\n/g, '\n\n')
    .trim();
}

/**
 * Extract URL content safely (SSRF-guarded) and sanitize to text/Markdown.
 */
export async function fetchUrlContentAsync(
  targetUrl: any,
  maxLength: number = 4000,
  redirectCount: number = 0
): Promise<any> {
  const actualUrl =
    typeof targetUrl === 'object' && targetUrl !== null
      ? targetUrl.url || targetUrl.targetUrl || targetUrl.link
      : targetUrl;
  const actualMax =
    typeof targetUrl === 'object' && targetUrl !== null
      ? targetUrl.maxLength || maxLength || 4000
      : maxLength || 4000;

  if (!actualUrl || typeof actualUrl !== 'string') {
    return {
      url: actualUrl || '',
      status: 400,
      content: '',
      error: 'Missing or invalid URL parameter. Provide a complete http:// or https:// URL.',
    };
  }

  if (redirectCount >= 5) {
    return {
      url: actualUrl,
      status: 508,
      content: '',
      error: 'Too many redirects (exceeded maximum limit of 5 hops)',
    };
  }

  logger.info(`[WebSkill] Fetching content from: ${actualUrl}`);
  try {
    await assertSafePublicUrl(actualUrl);
    assertEgressAllowed(actualUrl);
  } catch (ssrfErr: any) {
    return {
      url: actualUrl,
      status: 403,
      content: '',
      error: ssrfErr.message,
    };
  }

  return new Promise((resolve) => {
    try {
      const parsed = url.parse(actualUrl);
      if (!parsed.protocol || !/^https?:$/i.test(parsed.protocol)) {
        return resolve({
          url: actualUrl,
          status: 400,
          content: '',
          error: `Security Violation: Unsupported URL protocol '${parsed.protocol}'. Only http: and https: are allowed.`,
        });
      }
      const client = parsed.protocol === 'https:' ? https : http;

      const req = client.get(
        actualUrl,
        {
          lookup: createSsrfSafeLookup(),
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
          },
          timeout: 10000,
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const redirectUrl = url.resolve(actualUrl, res.headers.location);
            return resolve(fetchUrlContentAsync(redirectUrl, actualMax, redirectCount + 1));
          }

          let body = '';
          let isDone = false;

          const complete = () => {
            if (isDone) return;
            isDone = true;
            const isJson = (res.headers['content-type'] || '').includes('application/json');
            const text = isJson ? body.slice(0, actualMax) : cleanHtml(body).slice(0, actualMax);

            resolve({
              url: actualUrl,
              status: res.statusCode || 200,
              contentType: res.headers['content-type'] || 'text/html',
              contentLength: text.length,
              content: text,
              truncated: body.length >= actualMax * 4 || text.length >= actualMax,
            });
          };

          res.on('data', (c) => {
            body += c;
            if (body.length > actualMax * 4) {
              req.destroy();
              complete();
            }
          });

          res.on('end', () => {
            complete();
          });
        }
      );

      req.on('error', (err) => {
        resolve({
          url: actualUrl,
          status: 500,
          content: '',
          error: `Network error: ${err.message}`,
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          url: actualUrl,
          status: 408,
          content: '',
          error: 'Connection timed out after 10s',
        });
      });
    } catch (err: any) {
      resolve({
        url: actualUrl,
        status: 400,
        content: '',
        error: `Invalid URL: ${err.message}`,
      });
    }
  });
}

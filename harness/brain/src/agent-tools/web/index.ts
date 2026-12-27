// skillbook/web/index.ts
// Web search, page fetching, and download tools inspired by Google Harness2 & Hermes Agent

import https from 'https';
import http from 'http';
import fs from 'fs';
import path from 'path';
import url from 'url';
import logger from '../../infra/log/index.js';
import pathGuard from '../../guards/path-guard.js';
import { assertSafePublicUrl, createSsrfSafeLookup } from '../../guards/ssrf-guard.js';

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
 * 1. DuckDuckGo-based web search
 */
export async function searchWebAsync(query: string, limit: number = 5): Promise<any> {
  logger.info(`[WebSkill] Searching web for: "${query}" (limit: ${limit})`);
  const encoded = encodeURIComponent(query);
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encoded}`;

  return new Promise((resolve) => {
    const req = https.get(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      timeout: 8000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        const results: Array<{ title: string; url: string; snippet: string }> = [];
        const linkRegex = /<a class="result__url"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        const titleRegex = /<a class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

        const links: Array<{ url: string; displayUrl: string }> = [];
        let match: RegExpExecArray | null;
        while ((match = linkRegex.exec(data)) !== null && links.length < limit) {
          let rawHref = match[1];
          const uddgMatch = rawHref.match(/uddg=([^&]+)/);
          if (uddgMatch) {
            rawHref = decodeURIComponent(uddgMatch[1]);
          }
          links.push({
            url: rawHref,
            displayUrl: cleanHtml(match[2]),
          });
        }

        const snippets: string[] = [];
        while ((match = titleRegex.exec(data)) !== null && snippets.length < limit) {
          snippets.push(cleanHtml(match[1]));
        }

        for (let i = 0; i < links.length; i++) {
          results.push({
            title: links[i].displayUrl || `Result #${i + 1}`,
            url: links[i].url,
            snippet: snippets[i] || 'No preview snippet available.',
          });
        }

        if (results.length === 0) {
          results.push({
            title: `Search Query: ${query}`,
            url: `https://duckduckgo.com/?q=${encoded}`,
            snippet: `Search completed. If specific documentation is required, provide the direct URL.`,
          });
        }

        resolve({
          query,
          count: results.length,
          results,
        });
      });
    });

    req.on('error', (err) => {
      logger.warn(`[WebSkill] Web search request error: ${err.message}`);
      resolve({
        query,
        count: 0,
        results: [],
        error: err.message,
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({
        query,
        count: 0,
        results: [],
        error: 'Search request timed out after 8s',
      });
    });
  });
}

/**
 * 2. Extract URL content and sanitize to text/Markdown
 */
export async function fetchUrlContentAsync(targetUrl: any, maxLength: number = 4000, redirectCount: number = 0): Promise<any> {
  const actualUrl = typeof targetUrl === 'object' && targetUrl !== null
    ? (targetUrl.url || targetUrl.targetUrl || targetUrl.link)
    : targetUrl;
  const actualMax = typeof targetUrl === 'object' && targetUrl !== null
    ? (targetUrl.maxLength || maxLength || 4000)
    : (maxLength || 4000);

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

      const req = client.get(actualUrl, {
        lookup: createSsrfSafeLookup(),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
        },
        timeout: 10000,
      }, (res) => {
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
          let text = isJson ? body.slice(0, actualMax) : cleanHtml(body).slice(0, actualMax);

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
      });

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

/**
 * 3. Download remote file
 */
export async function downloadFileAsync(fileUrl: string, targetPath: string, redirectCount: number = 0): Promise<any> {
  if (redirectCount >= 5) {
    return { success: false, status: 508, error: 'Too many redirects (exceeded maximum limit of 5 hops)' };
  }

  try {
    await assertSafePublicUrl(fileUrl);
  } catch (ssrfErr: any) {
    return { success: false, status: 403, error: ssrfErr.message };
  }

  const fullPath = pathGuard.assertSafeWritePath(targetPath);
  const dir = path.dirname(fullPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const tempPath = `${fullPath}.download.${process.pid}_${Date.now()}.tmp`;
  const cleanupTemp = () => {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {}
  };

  const maxDownloadBytes = 50 * 1024 * 1024; // 50MB cap
  logger.info(`[WebSkill] Downloading ${fileUrl} to ${fullPath}`);
  return new Promise((resolve) => {
    try {
      const parsed = url.parse(fileUrl);
      if (!parsed.protocol || !/^https?:$/i.test(parsed.protocol)) {
        return resolve({ success: false, error: `Security Violation: Unsupported URL protocol '${parsed.protocol}'. Only http: and https: are allowed.` });
      }
      const client = parsed.protocol === 'https:' ? https : http;

      const req = client.get(fileUrl, { lookup: createSsrfSafeLookup(), timeout: 30000 }, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const redirectUrl = url.resolve(fileUrl, res.headers.location);
          return resolve(downloadFileAsync(redirectUrl, targetPath, redirectCount + 1));
        }

        if (res.statusCode !== 200) {
          res.resume();
          return resolve({ success: false, status: res.statusCode, error: `HTTP ${res.statusCode}` });
        }

        let downloaded = 0;
        let aborted = false;
        const fileStream = fs.createWriteStream(tempPath);

        res.on('data', (chunk: Buffer) => {
          downloaded += chunk.length;
          if (downloaded > maxDownloadBytes && !aborted) {
            aborted = true;
            req.destroy();
            fileStream.destroy();
            cleanupTemp();
            resolve({ success: false, error: `Download aborted: file exceeds ${maxDownloadBytes} bytes limit` });
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          if (aborted) return;
          fileStream.close(() => {
            try {
              if (process.platform === 'win32' && fs.existsSync(fullPath)) {
                try {
                  fs.renameSync(tempPath, fullPath);
                } catch {
                  fs.unlinkSync(fullPath);
                  fs.renameSync(tempPath, fullPath);
                }
              } else {
                fs.renameSync(tempPath, fullPath);
              }
              const stats = fs.statSync(fullPath);
              resolve({
                success: true,
                path: fullPath,
                sizeBytes: stats.size,
              });
            } catch (renameErr: any) {
              cleanupTemp();
              resolve({ success: false, error: renameErr?.message || String(renameErr) });
            }
          });
        });

        fileStream.on('error', (err) => {
          cleanupTemp();
          if (!aborted) resolve({ success: false, error: err.message });
        });
      });

      req.on('timeout', () => {
        req.destroy();
        cleanupTemp();
        resolve({ success: false, error: 'Download timed out after 30s' });
      });

      req.on('error', (err) => {
        cleanupTemp();
        resolve({ success: false, error: err.message });
      });
    } catch (err: any) {
      cleanupTemp();
      resolve({ success: false, error: err.message });
    }
  });
}

const webSkill = {
  cleanHtml,
  searchWebAsync,
  fetchUrlContentAsync,
  downloadFileAsync,
};

export default webSkill;

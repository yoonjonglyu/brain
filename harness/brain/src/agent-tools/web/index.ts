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
import { assertEgressAllowed } from '../../guards/egress-guard.js';
import { cleanHtml, fetchUrlContentAsync } from '../../guards/web-fetch.js';
import { registerWebEnrichHooks } from '../../models/runtime-hooks.js';

export { cleanHtml, fetchUrlContentAsync };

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
 * 3. Download remote file
 */
export async function downloadFileAsync(fileUrl: string, targetPath: string, redirectCount: number = 0): Promise<any> {
  if (redirectCount >= 5) {
    return { success: false, status: 508, error: 'Too many redirects (exceeded maximum limit of 5 hops)' };
  }

  try {
    await assertSafePublicUrl(fileUrl);
    assertEgressAllowed(fileUrl);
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

registerWebEnrichHooks({ searchWeb: searchWebAsync, fetchUrl: fetchUrlContentAsync });

export default webSkill;

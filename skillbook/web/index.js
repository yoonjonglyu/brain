// skillbook/web/index.js
// Web search, page fetching, and download tools inspired by Google Harness2 & Hermes Agent

'use strict';

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const logger = require('../../log');
const pathGuard = require('../../guards/path-guard');

/**
 * HTML 문자열에서 스크립트, 스타일, 태그를 제거하고 읽기 쉬운 텍스트/마크다운으로 변환합니다.
 */
function cleanHtml(html) {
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
 * 1. DuckDuckGo 기반 웹 검색
 */
async function searchWebAsync(query, limit = 5) {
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
        const results = [];
        // DuckDuckGo HTML 결과 파싱
        const linkRegex = /<a class="result__url"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        const titleRegex = /<a class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

        const links = [];
        let match;
        while ((match = linkRegex.exec(data)) !== null && links.length < limit) {
          let rawHref = match[1];
          // DDG 리다이렉트 해제
          const uddgMatch = rawHref.match(/uddg=([^&]+)/);
          if (uddgMatch) {
            rawHref = decodeURIComponent(uddgMatch[1]);
          }
          links.push({
            url: rawHref,
            displayUrl: cleanHtml(match[2]),
          });
        }

        const snippets = [];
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

        // 결과가 비어있을 경우 검색 요약 반환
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
 * 2. URL 콘텐츠 추출 및 텍스트/마크다운 정제
 */
async function fetchUrlContentAsync(targetUrl, maxLength = 4000) {
  logger.info(`[WebSkill] Fetching content from: ${targetUrl}`);
  return new Promise((resolve) => {
    try {
      const parsed = url.parse(targetUrl);
      const client = parsed.protocol === 'https:' ? https : http;

      const req = client.get(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
        },
        timeout: 10000,
      }, (res) => {
        // 리다이렉트 (301, 302) 처리
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const redirectUrl = url.resolve(targetUrl, res.headers.location);
          return resolve(fetchUrlContentAsync(redirectUrl, maxLength));
        }

        let body = '';
        res.on('data', (c) => {
          body += c;
          if (body.length > maxLength * 4) {
            req.destroy(); // 지나치게 큰 응답 중단
          }
        });

        res.on('end', () => {
          const isJson = (res.headers['content-type'] || '').includes('application/json');
          let text = '';
          if (isJson) {
            text = body.slice(0, maxLength);
          } else {
            text = cleanHtml(body).slice(0, maxLength);
          }

          resolve({
            url: targetUrl,
            status: res.statusCode,
            contentType: res.headers['content-type'] || 'text/html',
            contentLength: text.length,
            content: text,
            truncated: text.length >= maxLength,
          });
        });
      });

      req.on('error', (err) => {
        resolve({
          url: targetUrl,
          status: 500,
          content: '',
          error: `Network error: ${err.message}`,
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          url: targetUrl,
          status: 408,
          content: '',
          error: 'Connection timed out after 10s',
        });
      });
    } catch (err) {
      resolve({
        url: targetUrl,
        status: 400,
        content: '',
        error: `Invalid URL: ${err.message}`,
      });
    }
  });
}

/**
 * 3. 원격 파일 다운로드
 */
async function downloadFileAsync(fileUrl, targetPath) {
  const fullPath = pathGuard.assertSafePath(targetPath);
  const dir = path.dirname(fullPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  logger.info(`[WebSkill] Downloading ${fileUrl} to ${fullPath}`);
  return new Promise((resolve) => {
    try {
      const parsed = url.parse(fileUrl);
      const client = parsed.protocol === 'https:' ? https : http;

      const req = client.get(fileUrl, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const redirectUrl = url.resolve(fileUrl, res.headers.location);
          return resolve(downloadFileAsync(redirectUrl, targetPath));
        }

        if (res.statusCode !== 200) {
          return resolve({ success: false, status: res.statusCode, error: `HTTP ${res.statusCode}` });
        }

        const fileStream = fs.createWriteStream(fullPath);
        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close();
          const stats = fs.statSync(fullPath);
          resolve({
            success: true,
            path: fullPath,
            sizeBytes: stats.size,
          });
        });

        fileStream.on('error', (err) => {
          resolve({ success: false, error: err.message });
        });
      });

      req.on('error', (err) => resolve({ success: false, error: err.message }));
    } catch (err) {
      resolve({ success: false, error: err.message });
    }
  });
}

module.exports = {
  searchWebAsync,
  fetchUrlContentAsync,
  downloadFileAsync,
};

// src/server/web/chat-renderer.js
// Chat message rendering, safe Markdown/XML formatting, escaping, and status helpers (classic browser script).
/* eslint-disable no-unused-vars */

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function hideWelcomeCard() {
  const welcomeCard = document.getElementById('welcome-card');
  if (welcomeCard) welcomeCard.style.display = 'none';
}

function scrollToBottom() {
  const workspace = document.getElementById('chat-workspace');
  if (workspace) workspace.scrollTop = workspace.scrollHeight;
}

function showStatus(msg) {
  const statusEl = document.getElementById('status-message');
  const indicatorEl = document.getElementById('typing-indicator');
  if (statusEl) statusEl.textContent = msg;
  if (indicatorEl) indicatorEl.style.display = 'flex';
}

function hideStatus() {
  const indicatorEl = document.getElementById('typing-indicator');
  if (indicatorEl) indicatorEl.style.display = 'none';
}

function bindCodeCopyButtons(container) {
  container.querySelectorAll('.btn-copy-code').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const codeEl = btn.closest('.code-block-wrap')?.querySelector('pre code');
      if (!codeEl) return;
      try {
        await navigator.clipboard.writeText(codeEl.textContent || '');
        const prev = btn.textContent;
        btn.textContent = t('copied');
        setTimeout(() => { btn.textContent = prev; }, 1400);
      } catch (_) {}
    });
  });
}

function appendUserMessage(text, images = []) {
  hideWelcomeCard();
  const stream = document.getElementById('chat-stream');
  if (!stream) return;
  const row = document.createElement('div');
  row.className = 'message-row message-row-user';
  const imgHtml =
    Array.isArray(images) && images.length > 0
      ? `<div class="message-attachments">${images
          .filter((img) => img && (img.dataUrl || img.base64))
          .map((img) => {
            const src = img.dataUrl || `data:${escapeHtml(img.mimeType || 'image/png')};base64,${img.base64}`;
            return `<img src="${src}" alt="${escapeHtml(img.label || 'image')}">`;
          })
          .join('')}</div>`
      : '';
  const textHtml = text ? `<div>${escapeHtml(text)}</div>` : '';
  row.innerHTML = `
    <div class="message-content">
      <div class="message-bubble user-bubble">${imgHtml}${textHtml}</div>
    </div>
  `;
  stream.appendChild(row);
  scrollToBottom();
}

function renderSafeMarkdown(rawText) {
  const codeBlocks = [];
  let text = String(rawText || '');

  // 1. Extract fenced code blocks before escaping
  text = text.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    const safeLang = escapeHtml((lang || 'code').trim());
    const safeCode = escapeHtml(code.replace(/\n$/, ''));
    codeBlocks.push(
      `<div class="code-block-wrap"><div class="code-block-header"><span>${safeLang}</span><button type="button" class="btn-copy-code">${escapeHtml(t('copyCode'))}</button></div><pre><code>${safeCode}</code></pre></div>`
    );
    return `\n__BRAIN_CODE_BLOCK_${idx}__\n`;
  });

  // 2. Escape remaining HTML safely
  let escaped = escapeHtml(text);

  // 3. Inline code
  escaped = escaped.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
  // 4. Bold & Italic
  escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  escaped = escaped.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  // 5. Safe https/http links
  escaped = escaped.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  // 6. Block-level lines (headings, blockquotes, lists, paragraphs)
  const lines = escaped.split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      closeLists();
      continue;
    }
    if (/^__BRAIN_(?:CODE|XML)_BLOCK_\d+__$/.test(trimmed)) {
      closeLists();
      out.push(trimmed);
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeLists();
      const lvl = hMatch[1].length;
      out.push(`<h${lvl}>${hMatch[2]}</h${lvl}>`);
      continue;
    }
    if (trimmed.startsWith('&gt; ')) {
      closeLists();
      out.push(`<blockquote>${trimmed.slice(5)}</blockquote>`);
      continue;
    }
    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push(`<li>${ulMatch[1]}</li>`);
      continue;
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push(`<li>${olMatch[1]}</li>`);
      continue;
    }
    closeLists();
    out.push(`<p>${trimmed}</p>`);
  }
  closeLists();

  let html = out.join('\n');
  codeBlocks.forEach((blockHtml, idx) => {
    html = html.replace(`__BRAIN_CODE_BLOCK_${idx}__`, () => blockHtml);
  });
  return html;
}

function renderFormattedAgentXml(text) {
  if (!text) return '';

  const preservedBlocks = [];
  const stashBlock = (renderedHtml) => {
    const token = `__BRAIN_XML_BLOCK_${preservedBlocks.length}__`;
    preservedBlocks.push(renderedHtml);
    return `\n${token}\n`;
  };

  let sanitized = String(text);

  sanitized = sanitized.replace(/<thinking>([\s\S]*?)<\/thinking>/gi, (_m, body) => {
    return stashBlock(`
      <div class="thinking-accordion">
        <div class="thinking-header" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none'">
          <span>${escapeHtml(t('thinkingHeader'))}</span>
        </div>
        <div class="thinking-body" style="display: none;">${escapeHtml(body.trim())}</div>
      </div>
    `);
  });

  sanitized = sanitized.replace(/<tool_call\b([^>]*)>([\s\S]*?)<\/tool_call>/gi, (_m, _attrs, body) => {
    const collapse = Boolean(window.BrainCompanionConfig?.shouldCollapseToolLogs?.());
    if (collapse) {
      return stashBlock(`<details class="tool-card tool-card-collapsed"><summary class="tool-title">${escapeHtml(t('toolCallTitle'))}</summary><code>${escapeHtml(body.trim())}</code></details>`);
    }
    return stashBlock(`<div class="tool-card"><div class="tool-title">${escapeHtml(t('toolCallTitle'))}</div><code>${escapeHtml(body.trim())}</code></div>`);
  });

  sanitized = sanitized.replace(/<\/?(?:final_response|response|message|tool_result|observation)\b[^>]*>/gi, '');
  let html = renderSafeMarkdown(sanitized.trim());

  preservedBlocks.forEach((blockHtml, idx) => {
    html = html.replace(`__BRAIN_XML_BLOCK_${idx}__`, () => blockHtml);
  });

  return html;
}

function appendAgentResponse(rawText, options = {}) {
  hideWelcomeCard();
  const stream = document.getElementById('chat-stream');
  if (!stream) return;
  const row = document.createElement('div');
  row.className = 'message-row message-row-agent';

  const activeProf = typeof currentProfileId !== 'undefined' ? currentProfileId : 'developer';
  const rawAvatarUrl = !options.isInterrupted ? window.BrainCompanion?.getAvatarUrl?.(activeProf) : null;
  const avatarUrl = rawAvatarUrl ? (window.withServerAuthToken ? window.withServerAuthToken(rawAvatarUrl) : rawAvatarUrl) : null;
  const avatarHtml = avatarUrl
    ? `<img src="${escapeHtml(avatarUrl)}" alt="Avatar" class="avatar-img">`
    : (options.isInterrupted ? '⏸️' : '🧠');

  let stats = options.stats || {};
  let bodyText = rawText || '';

  const footerMatch = bodyText.match(/\n\n---\nAPI Calls: (\d+) \| Tokens: (\d+)(?: \([^)]+\))?/);
  if (footerMatch) {
    bodyText = bodyText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/, '').trim();
    if (!stats.tokens && footerMatch[2]) {
      stats = {
        apiCalls: parseInt(footerMatch[1], 10),
        tokens: parseInt(footerMatch[2], 10),
      };
    }
  }

  const content = renderFormattedAgentXml(bodyText);

  let attachmentsHtml = '';
  if (Array.isArray(options.attachments) && options.attachments.length > 0) {
    const photos = options.attachments.filter((a) => a && a.type === 'photo' && a.base64);
    if (photos.length > 0) {
      attachmentsHtml = `<div class="message-attachments">${photos
        .map((a) => {
          const mime = escapeHtml(a.mimeType || 'image/png');
          const cap = escapeHtml(a.caption || a.filename || 'Generated Image');
          return `<img src="data:${mime};base64,${a.base64}" alt="${cap}" title="${cap}">`;
        })
        .join('')}</div>`;
    }
  }

  let metaHtml = '';
  if (stats && (stats.tokens || stats.apiCalls)) {
    const tokensFormatted = (stats.tokens || 0).toLocaleString();
    const promptFormatted = (stats.promptTokens || 0).toLocaleString();
    const compFormatted = (stats.completionTokens || 0).toLocaleString();
    metaHtml = `
      <div class="message-meta">
        <span class="meta-tag">${t('apiCallsTag', { count: stats.apiCalls || 1 })}</span>
        <span class="meta-tag">${t('tokensTag', { total: tokensFormatted, prompt: promptFormatted, completion: compFormatted })}</span>
      </div>
    `;
  }

  row.innerHTML = `
    <div class="avatar avatar-agent">${avatarHtml}</div>
    <div class="message-content">
      <div class="message-bubble agent-bubble">
        ${content}
        ${attachmentsHtml}
        ${metaHtml}
      </div>
    </div>
  `;
  stream.appendChild(row);
  bindCodeCopyButtons(row);
  scrollToBottom();
}

function appendSystemMessage(text) {
  const stream = document.getElementById('chat-stream');
  if (!stream) return;
  const row = document.createElement('div');
  row.className = 'message-row message-row-system';
  row.innerHTML = `<div class="system-pill-msg">${escapeHtml(text)}</div>`;
  stream.appendChild(row);
  scrollToBottom();
}

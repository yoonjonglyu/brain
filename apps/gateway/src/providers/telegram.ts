import { gt, gatewayReplyLocale } from '../locale.js';
import type { SupportedLocale } from 'ryuis-brain/runtime';
/**
 * TelegramBotProvider - Thin wrapper around the Telegram Bot API.
 */

import dns from 'dns';
import fs from 'fs';
import path from 'path';
import TelegramBot from 'node-telegram-bot-api';
import { buildHitlPromptMessage, normalizeAllowedIds,
  splitMessageChunks,
  type GatewayProvider,
} from './types.js';

export interface TelegramOptions {
  botToken?: string;
  /** Do not retry ambiguous transport failures when a durable outbox owns delivery. */
  singleAttempt?: boolean;
  chatId?: string | number;
  allowedChatIds?: (string | number)[] | string;
  [key: string]: any;
}

function escapeTelegramHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatMarkdownToTelegramHtml(text: string): string {
  const raw = String(text || '');
  const codeBlocks: string[] = [];
  let work = raw.replace(/```(?:[a-zA-Z0-9_+-]+)?\r?\n([\s\S]*?)```/g, (_m, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeTelegramHtml(String(code).replace(/\n$/, ''))}</code></pre>`);
    return `\u0000CB${idx}\u0000`;
  });

  const inlineCodes: string[] = [];
  work = work.replace(/`([^`\r\n]+)`/g, (_m, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code>${escapeTelegramHtml(code)}</code>`);
    return `\u0000IC${idx}\u0000`;
  });

  work = escapeTelegramHtml(work);
  work = work.replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>');
  work = work.replace(/\*\*([^\r\n]+?)\*\*/g, '<b>$1</b>');

  work = work.replace(/\u0000IC(\d+)\u0000/g, (_m, idx) => inlineCodes[Number(idx)] || '');
  work = work.replace(/\u0000CB(\d+)\u0000/g, (_m, idx) => codeBlocks[Number(idx)] || '');
  return work;
}

export class TelegramBotProvider implements GatewayProvider {
  public readonly platform = 'telegram' as const;
  public botToken: string;
  public chatId: string | number;
  public allowedChatIds: Set<string>;
  public baseUrl: string;
  public bot: any = null;
  private readonly singleAttempt: boolean;
  private _deadEditMessageIds: Set<string> = new Set<string>();
  public onMessage?: (text: string, msg: any) => Promise<any>;
  public onCommand?: (command: string, msg: any) => Promise<any>;
  public onCallback?: (action: string, gateId: string, user: any) => Promise<any>;

  constructor(options: TelegramOptions = {}) {
    if (!options.botToken) {
      throw new Error('Telegram bot token is required');
    }
    if (!options.chatId) {
      throw new Error('Telegram chatId is required');
    }

    this.singleAttempt = options.singleAttempt === true;
    this.botToken = options.botToken;
    this.chatId = options.chatId;
    this.allowedChatIds = normalizeAllowedIds(options.allowedChatIds, options.chatId);
    this.baseUrl = `https://api.telegram.org/bot${this.botToken}`;
    this.bot = null;
  }

  isChatAllowed(chatId: string | number): boolean {
    if (this.allowedChatIds.size === 0) return true;
    return this.allowedChatIds.has(String(chatId));
  }

  initialize(): void {
    // Prefer IPv4 first to avoid dual-stack IPv6 stalls & transient 502/fetch failures against api.telegram.org
    try {
      dns.setDefaultResultOrder?.('ipv4first');
    } catch {}
    console.log('[Telegram] Bot initialized with chatId:', this.chatId);
    const BotClass: any = (TelegramBot as any).TelegramBot || (TelegramBot as any).default || TelegramBot;
    this.bot = new BotClass(this.botToken, {
      polling: {
        autoStart: true,
        params: { timeout: 30 },
      },
      request: {
        agentOptions: {
          keepAlive: true,
          family: 4,
        },
      },
    });
    if (typeof this.bot?.on === 'function') {
      const lastLoggedByCode = new Map<string, number>();
      const logThrottled = (kind: string, err: any) => {
        const code = String(err?.code || kind);
        const now = Date.now();
        const prev = lastLoggedByCode.get(code) || 0;
        if (now - prev >= 60_000) {
          lastLoggedByCode.set(code, now);
          console.warn(`[Telegram] ${kind} (${code}): ${err?.message || err}`);
        }
      };
      this.bot.on('polling_error', (err: any) => logThrottled('Polling network hiccup', err));
      this.bot.on('error', (err: any) => logThrottled('Bot error', err));
      this.bot.on('webhook_error', (err: any) => logThrottled('Webhook error', err));
    }

    if (process.env.NODE_ENV !== 'test' && process.env.BRAIN_TEST_RUN !== '1') {
      const botCommands = [
        { command: 'help', description: 'Show all commands (/help model, /help doll)' },
        { command: 'deck', description: 'Open zero-LLM Action Deck buttons' },
        { command: 'doll', description: 'Doll identity & autonomy (/doll help)' },
        { command: 'status', description: 'Active session, model & pipeline status' },
        { command: 'profile', description: 'Switch or manage agent profiles' },
        { command: 'model', description: 'List, switch & check AI model health' },
        { command: 'plan', description: 'Run 3-stage Plan-Work-Verify pipeline' },
        { command: 'tasks', description: 'Inspect 24/7 background tasks' },
        { command: 'cron', description: 'Manage scheduled cron jobs' },
        { command: 'desktop', description: 'Desktop snapshot & remote control' },
        { command: 'memory', description: 'Inspect memory atoms & rules' },
        { command: 'skills', description: 'Explore, validate & install skills' },
        { command: 'plugin', description: 'Explore & install official plugins' },
        { command: 'approve', description: 'Manage HITL approval modes & grants' },
        { command: 'budget', description: 'Inspect USD token budget & cost' },
        { command: 'doctor', description: 'Run runtime diagnostics (/doctor --fix)' },
        { command: 'update', description: 'Check updates & stale gateway plan' },
        { command: 'backup', description: 'Create & verify single .tar.gz backups' },
        { command: 'compact', description: 'Compact conversation history' },
        { command: 'clear', description: 'Clear active session context' },
        { command: 'rsi', description: 'Inspect self-diagnostics & RSI proposals' },
      ];
      fetch(`${this.baseUrl}/setMyCommands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: botCommands }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => {});
    }
  }

  setMessageHandler(handler: (text: string, msg: any) => Promise<any>): void {
    this.onMessage = handler;
  }

  setCommandHandler(handler: (command: string, msg: any) => Promise<any>): void {
    this.onCommand = handler;
  }

  setCallbackHandler(handler: (action: string, gateId: string, user: any) => Promise<any>): void {
    this.onCallback = handler;
  }

  async sendMessage(message: any, options: Record<string, any> = {}): Promise<any> {
    try {
      const text = typeof message === 'string' ? message : JSON.stringify(message, null, 2);
      const targetChatId = options.chat_id || this.chatId;
      const shouldFormatHtml = !options.parse_mode && !options.rawText;

      if (text.length > 4000) {
        const chunks = splitMessageChunks(text, 4000);
        let lastRes: any = null;
        for (let idx = 0; idx < chunks.length; idx++) {
          const isLast = idx === chunks.length - 1;
          const chunkOpts = isLast ? { ...options } : { ...options, reply_markup: undefined };
          if (!isLast) delete chunkOpts.reply_markup;
          if (shouldFormatHtml) {
            chunkOpts.parse_mode = 'HTML';
            chunkOpts._plainFallbackText = chunks[idx];
            lastRes = await this._sendSingleMessage(formatMarkdownToTelegramHtml(chunks[idx]), targetChatId, chunkOpts);
          } else {
            lastRes = await this._sendSingleMessage(chunks[idx], targetChatId, chunkOpts);
          }
        }
        return lastRes;
      }

      if (shouldFormatHtml) {
        return await this._sendSingleMessage(formatMarkdownToTelegramHtml(text), targetChatId, {
          ...options,
          parse_mode: 'HTML',
          _plainFallbackText: text,
        });
      }

      return await this._sendSingleMessage(text, targetChatId, options);
    } catch (error: any) {
      throw new Error(`Telegram sendMessage failed: ${error.message}`);
    }
  }

  async _sendSingleMessage(text: string, chatId: string | number, options: Record<string, any> = {}): Promise<any> {
    const plainFallbackText = typeof options._plainFallbackText === 'string' ? options._plainFallbackText : text;
    const payload: any = {
      chat_id: chatId,
      text,
      ...options,
    };
    delete payload.chatId;
    delete payload._plainFallbackText;
    delete payload.rawText;

    const maxAttempts = this.singleAttempt ? 1 : 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(`${this.baseUrl}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(20000),
        });
        const data: any = await res.json();

        // Auto-fallback resend as Plain Text when Markdown/HTML entity parsing error (400) occurs
        if (data && data.ok === false && data.error_code === 400 && payload.parse_mode) {
          const fallbackPayload = { ...payload, text: plainFallbackText };
          delete fallbackPayload.parse_mode;
          const retryRes = await fetch(`${this.baseUrl}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(fallbackPayload),
            signal: AbortSignal.timeout(20000),
          });
          const retryData: any = await retryRes.json();
          if (!retryRes.ok || retryData?.ok === false) {
            throw new Error(retryData?.description || `Telegram API error HTTP ${retryRes.status}`);
          }
          return retryData;
        }

        const status = Number(data?.error_code || res.status || 0);
        const isTransientHttp = status === 429 || status === 502 || status === 503 || status === 504;
        if ((!res.ok || data?.ok === false) && isTransientHttp && attempt < maxAttempts) {
          const backoffMs = Math.min(attempt * 800, 3000) + Math.floor(Math.random() * 250);
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }

        if (!res.ok || data?.ok === false) {
          throw new Error(data?.description || `Telegram API error HTTP ${res.status}`);
        }

        return data;
      } catch (err: any) {
        const msg = String(err?.message || err || '');
        const isTransientNet =
          attempt < maxAttempts &&
          !/HTTP 40[0134]|Forbidden|Bad Request|Unauthorized/i.test(msg) &&
          (err?.name === 'AbortError' || /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|502|503|504|429/i.test(msg));
        if (isTransientNet) {
          const backoffMs = Math.min(attempt * 800, 3000) + Math.floor(Math.random() * 250);
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }
        throw err;
      }
    }
  }

  async sendChatAction(chatId: string | number = this.chatId, action: string = 'typing'): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/sendChatAction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, action }),
        signal: AbortSignal.timeout(8000),
      });
    } catch {}
  }

  async deleteMessage(chatId: string | number, messageId: number): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/deleteMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
        signal: AbortSignal.timeout(10000),
      });
    } catch {}
  }

  async ensurePollingHealthy(): Promise<boolean> {
    if (!this.bot) return false;
    try {
      if (typeof this.bot.isPolling === 'function' && !this.bot.isPolling()) {
        console.warn('[Telegram] Polling stopped unexpectedly; restarting polling loop...');
        if (typeof this.bot.stopPolling === 'function') {
          await this.bot.stopPolling().catch(() => {});
        }
        if (typeof this.bot.startPolling === 'function') {
          await this.bot.startPolling();
        }
      }
      return true;
    } catch (err: any) {
      console.warn(`[Telegram] Polling recovery failed: ${err?.message || err}`);
      return false;
    }
  }

  async answerCallbackQuery(callbackQueryId: string, text: string = ''): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: callbackQueryId,
          text,
        }),
        signal: AbortSignal.timeout(20000),
      });
      return await res.json();
    } catch (error: any) {
      throw new Error(`Telegram answerCallbackQuery failed: ${error.message}`);
    }
  }

  async editMessageReplyMarkup(chatId: string | number, messageId: number, replyMarkup: any = { inline_keyboard: [] }): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/editMessageReplyMarkup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId,
          reply_markup: replyMarkup,
        }),
        signal: AbortSignal.timeout(20000),
      });
      return await res.json();
    } catch (error: any) {
      console.warn(`[TelegramProvider] editMessageReplyMarkup failed: ${error.message}`);
    }
  }

  async editMessageText(chatId: string | number, messageId: number, text: string, options: Record<string, any> = {}): Promise<any> {
    const deadKey = `${chatId}:${messageId}`;
    if (!this._deadEditMessageIds) {
      this._deadEditMessageIds = new Set<string>();
    }
    if (this._deadEditMessageIds.has(deadKey)) {
      return { ok: false, skipped: true, description: 'Skipped known uneditable messageId' };
    }
    try {
      const safeText = String(text || '').length > 4096 ? `${String(text).slice(0, 4090)}...` : String(text || '');
      const res = await fetch(`${this.baseUrl}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId,
          text: safeText,
          ...options,
        }),
        signal: AbortSignal.timeout(5000),
      });
      const data: any = await res.json();
      if (!res.ok || data?.ok === false) {
        const desc = String(data?.description || `HTTP ${res.status}`);
        if (/MESSAGE_ID_INVALID|message to edit not found|\bnot found\b/i.test(desc)) {
          if (this._deadEditMessageIds.size >= 256) {
            const oldest = this._deadEditMessageIds.values().next().value;
            if (oldest !== undefined) this._deadEditMessageIds.delete(oldest);
          }
          this._deadEditMessageIds.add(deadKey);
        } else if (!/message is not modified/i.test(desc)) {
          console.warn(`[TelegramProvider] editMessageText warning: ${desc}`);
        }
      }
      return data;
    } catch (error: any) {
      const msg = String(error?.message || error || '');
      if (!/aborted|timeout/i.test(msg)) {
        console.warn(`[TelegramProvider] editMessageText failed: ${msg}`);
      }
    }
  }

  async sendApprovalKeyboard(gateId: string, message: string, chatId: string | number | null = null, locale?: SupportedLocale): Promise<any> {
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: gt(locale, 'gw.btn.approve'), callback_data: `approve:${gateId}` },
          { text: gt(locale, 'gw.btn.reject'), callback_data: `reject:${gateId}` },
        ],
      ],
    };
    return this.sendMessage(message, { chat_id: chatId || this.chatId, reply_markup: replyMarkup });
  }

  private _resolveMediaPayload(
    media: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    defaultMime: string,
    defaultFilename: string
  ): { buf: Buffer; mimeType: string; filename: string } {
    let mimeType = defaultMime;
    let filename = defaultFilename;
    let buf: Buffer;

    if (typeof media === 'string') {
      buf = fs.readFileSync(media);
      const ext = path.extname(media).toLowerCase();
      if (ext === '.png') mimeType = 'image/png';
      else if (ext === '.webp') mimeType = 'image/webp';
      else if (ext === '.gif') mimeType = 'image/gif';
      else if (ext === '.jpg' || ext === '.jpeg') mimeType = 'image/jpeg';
      else if (ext === '.ogg' || ext === '.oga' || ext === '.opus') mimeType = 'audio/ogg';
      else if (ext === '.mp3') mimeType = 'audio/mpeg';
      else if (ext === '.wav') mimeType = 'audio/wav';
      else if (ext === '.m4a') mimeType = 'audio/mp4';
      else if (ext === '.webm') mimeType = 'audio/webm';
      filename = path.basename(media) || filename;
    } else if (Buffer.isBuffer(media)) {
      buf = media;
    } else if (media && typeof media === 'object' && media.base64) {
      buf = Buffer.from(media.base64, 'base64');
      mimeType = media.mimeType || mimeType;
      filename = media.filename || filename;
    } else {
      throw new Error('Invalid media payload');
    }
    return { buf, mimeType, filename };
  }

  async sendPhoto(
    photo: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    try {
      const targetChatId = options.chat_id || options.chatId || this.chatId;
      const resolved = this._resolveMediaPayload(
        photo,
        options.mimeType || 'image/jpeg',
        options.filename || (options.mimeType === 'image/png' ? 'snapshot.png' : 'snapshot.jpg')
      );

      const form = new FormData();
      form.append('chat_id', String(targetChatId));
      if (caption) {
        form.append('caption', String(caption).slice(0, 1024));
      }
      form.append('photo', new Blob([new Uint8Array(resolved.buf)], { type: resolved.mimeType }), resolved.filename);

      const res = await fetch(`${this.baseUrl}/sendPhoto`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(20000),
      });
      const data: any = await res.json();
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.description || `HTTP ${res.status}`);
      }
      return data;
    } catch (error: any) {
      throw new Error(`Telegram sendPhoto failed: ${error.message}`);
    }
  }

  async sendSticker(
    sticker: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    options: Record<string, any> = {}
  ): Promise<any> {
    try {
      const targetChatId = options.chat_id || options.chatId || this.chatId;
      const resolved = this._resolveMediaPayload(
        sticker,
        options.mimeType || 'image/webp',
        options.filename || 'sticker.webp'
      );

      const form = new FormData();
      form.append('chat_id', String(targetChatId));
      if (options.disable_notification) {
        form.append('disable_notification', 'true');
      }
      if (options.reply_markup) {
        form.append(
          'reply_markup',
          typeof options.reply_markup === 'string' ? options.reply_markup : JSON.stringify(options.reply_markup)
        );
      }
      form.append('sticker', new Blob([new Uint8Array(resolved.buf)], { type: resolved.mimeType }), resolved.filename);

      const res = await fetch(`${this.baseUrl}/sendSticker`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(20000),
      });
      const data: any = await res.json();
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.description || `HTTP ${res.status}`);
      }
      return data;
    } catch (error: any) {
      throw new Error(`Telegram sendSticker failed: ${error.message}`);
    }
  }

  async sendVoice(
    voice: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    try {
      const targetChatId = options.chat_id || options.chatId || this.chatId;
      const resolved = this._resolveMediaPayload(
        voice,
        options.mimeType || 'audio/ogg',
        options.filename || 'reply.ogg'
      );

      const isOggOpus = /^audio\/(ogg|opus)/i.test(resolved.mimeType) || /\.(ogg|oga|opus)$/i.test(resolved.filename);
      if (!isOggOpus && !options.forceVoice) {
        return this.sendAudio(
          { base64: resolved.buf.toString('base64'), mimeType: resolved.mimeType, filename: resolved.filename },
          caption,
          options
        );
      }

      const form = new FormData();
      form.append('chat_id', String(targetChatId));
      if (caption) {
        form.append('caption', String(caption).slice(0, 1024));
      }
      if (options.duration !== undefined && Number.isFinite(Number(options.duration))) {
        form.append('duration', String(Math.max(1, Math.round(Number(options.duration)))));
      }
      if (options.disable_notification) {
        form.append('disable_notification', 'true');
      }
      if (options.message_thread_id != null) form.append('message_thread_id', String(options.message_thread_id));
      form.append('voice', new Blob([new Uint8Array(resolved.buf)], { type: resolved.mimeType }), resolved.filename);

      const res = await fetch(`${this.baseUrl}/sendVoice`, {
        method: 'POST', redirect: 'error',
        body: form,
        signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
      });
      const data: any = await res.json();
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.description || `HTTP ${res.status}`);
      }
      return data;
    } catch (error: any) {
      throw new Error(`Telegram sendVoice failed: ${error.message}`);
    }
  }

  async sendAudio(
    audio: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    try {
      const targetChatId = options.chat_id || options.chatId || this.chatId;
      const resolved = this._resolveMediaPayload(
        audio,
        options.mimeType || 'audio/mpeg',
        options.filename || 'reply.mp3'
      );

      const form = new FormData();
      form.append('chat_id', String(targetChatId));
      if (caption) {
        form.append('caption', String(caption).slice(0, 1024));
      }
      if (options.title) {
        form.append('title', String(options.title).slice(0, 128));
      }
      if (options.duration !== undefined && Number.isFinite(Number(options.duration))) {
        form.append('duration', String(Math.max(1, Math.round(Number(options.duration)))));
      }
      if (options.disable_notification) {
        form.append('disable_notification', 'true');
      }
      if (options.message_thread_id != null) form.append('message_thread_id', String(options.message_thread_id));
      form.append('audio', new Blob([new Uint8Array(resolved.buf)], { type: resolved.mimeType }), resolved.filename);

      const res = await fetch(`${this.baseUrl}/sendAudio`, {
        method: 'POST', redirect: 'error',
        body: form,
        signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
      });
      const data: any = await res.json();
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.description || `HTTP ${res.status}`);
      }
      return data;
    } catch (error: any) {
      throw new Error(`Telegram sendAudio failed: ${error.message}`);
    }
  }

  public buildKillSwitchReplyMarkup(sessionId: string, locale?: SupportedLocale): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
    return {
      inline_keyboard: [
        [{ text: gt(locale, 'gw.btn.stop'), callback_data: `kill_switch:${sessionId}` }],
      ],
    };
  }

  async sendHitlKeyboard(interruptId: string, message: string, chatId: string | number | null = null, locale?: SupportedLocale): Promise<any> {
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: gt(locale, 'gw.btn.approveOnce'), callback_data: `hitl_approve_once:${interruptId}` },
          { text: gt(locale, 'gw.btn.approveSession'), callback_data: `hitl_approve_session:${interruptId}` },
        ],
        [
          { text: gt(locale, 'gw.btn.reject'), callback_data: `hitl_reject:${interruptId}` },
        ],
      ],
    };
    return this.sendMessage(message, { chat_id: chatId || this.chatId, reply_markup: replyMarkup });
  }

  parseCallback(callback: any): {
    action: string;
    gateId: string;
    userId: string;
    userName: string;
    chatId: string | number;
    messageId?: string;
    threadId?: string;
    callbackQueryId?: string;
  } {
    const data = String(callback.data || '');
    const colonIdx = data.indexOf(':');
    const action = colonIdx >= 0 ? data.slice(0, colonIdx) : data;
    const gateId = colonIdx >= 0 ? data.slice(colonIdx + 1) : '';
    const userId = callback.from ? callback.from.id.toString() : 'unknown';
    const userName = callback.from
      ? callback.from.username || `User#${userId}`
      : 'Unknown';
    const chatId = callback.message?.chat?.id || this.chatId;
    const messageId =
      callback.message?.message_id !== undefined && callback.message?.message_id !== null
        ? String(callback.message.message_id)
        : undefined;
    const threadId =
      callback.message?.message_thread_id !== undefined && callback.message?.message_thread_id !== null
        ? String(callback.message.message_thread_id)
        : undefined;
    const callbackQueryId = callback.id !== undefined && callback.id !== null ? String(callback.id) : undefined;
    return { action, gateId, userId, userName, chatId, messageId, threadId, callbackQueryId };
  }

  async getMe(): Promise<any> {
    return await this.bot.getMe();
  }

  async stop(): Promise<void> {
    if (!this.bot) {
      throw new Error('Telegram bot is not initialized. Call initialize() first.');
    }
    console.log('[Telegram] Stopping bot polling...');
    await this.bot.stopPolling();
    console.log('[Telegram] Bot stopped');
  }

  webhook(
    run: (text: string, msg: any) => Promise<any>,
    command: (cmdText: string, msg: any) => Promise<any>
  ): void {
    if (!this.bot) {
      throw new Error('Telegram bot is not initialized. Call initialize() first.');
    }
    this.bot.on('message', async (msg: any) => {
      const hasMedia = Boolean(msg?.photo || msg?.document || msg?.audio || msg?.voice || msg?.video || msg?.video_note);
      const rawText = String(msg?.text || msg?.caption || (hasMedia ? '[Attached media]' : '')).trim();
      if (!rawText) return;
      const chatId = msg.chat.id;

      // Verify sender authorization (chatId whitelist) — silent drop prevents 403 blocked-user unhandled rejections
      if (!this.isChatAllowed(chatId)) {
        console.warn(`[Telegram Security] Unauthorized access attempt blocked from chatId: ${chatId} (@${msg.from?.username || 'unknown'})`);
        return;
      }

      const msgCtx = { ...msg, platform: 'telegram' as const, targetId: String(chatId) };
      try {
        if (rawText.startsWith('/')) {
          const cmdRes = await command(rawText, msgCtx);
          if (cmdRes && typeof cmdRes === 'object' && cmdRes.handled === true) {
            return;
          }
          const replyText = typeof cmdRes === 'string' ? cmdRes : (cmdRes?.output || cmdRes?.message || JSON.stringify(cmdRes));
          const threadOpts = msg?.message_thread_id != null ? { message_thread_id: msg.message_thread_id } : {};
          if (replyText) {
            await this.sendMessage(replyText, { chat_id: chatId, ...threadOpts });
          }
          if (cmdRes && typeof cmdRes === 'object' && Array.isArray(cmdRes.attachments)) {
            for (const att of cmdRes.attachments) {
              if (att?.type === 'photo' && (att.base64 || att.filePath)) {
                await this.sendPhoto(
                  att.base64
                    ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename }
                    : att.filePath,
                  att.caption || '',
                  { chat_id: chatId, ...threadOpts }
                );
              }
            }
          }
          return;
        }

        const res = await run(rawText, msgCtx);

        if (res.interrupted) {
          const hitlMsg = buildHitlPromptMessage(
            res.output,
            res.interruptId,
            res.interruptPayload,
            'Interactive Session',
            gatewayReplyLocale('telegram', msgCtx)
          );
          await this.sendHitlKeyboard(res.interruptId, hitlMsg, chatId, gatewayReplyLocale('telegram', msgCtx));
          return;
        }

        const outputText = res.output || res.error || gt(gatewayReplyLocale('telegram', msgCtx), 'gw.exec.noResponse');
        await this.sendMessage(outputText, { chat_id: chatId });
        if (Array.isArray(res?.attachments)) {
          for (const att of res.attachments) {
            if (att?.type === 'photo' && (att.base64 || att.filePath)) {
              await this.sendPhoto(
                att.base64
                  ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename }
                  : att.filePath,
                att.caption || '',
                { chat_id: chatId }
              );
            }
          }
        }
      } catch (err: any) {
        console.error('[Telegram] Message handling failed:', err);
        await this.sendMessage(gt(gatewayReplyLocale('telegram', msgCtx), 'gw.exec.error', { error: err.message }), { chat_id: chatId }).catch(() => {});
      }
    });
  }
}

export default TelegramBotProvider;

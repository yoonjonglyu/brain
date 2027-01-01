import { gt, gatewayReplyLocale } from '../locale.js';
import type { SupportedLocale } from 'ryuis-brain/runtime';
// src/gateway/providers/slack.ts
// SlackBotProvider - Slack Web API + Socket Mode WebSocket provider (Zero external SDK dependency)

import { buildHitlPromptMessage, createRuntimeWebSocket,
  normalizeAllowedIds,
  splitMessageChunks,
  type GatewayCallbackEvent,
  type GatewayProvider,
} from './types.js';

export interface SlackOptions {
  botToken?: string;
  appToken?: string;
  channelId?: string;
  allowedChannelIds?: (string | number)[] | string;
  apiBaseUrl?: string;
  createWebSocket?: (url: string) => any;
  reconnectDelayMs?: number;
  [key: string]: any;
}

export class SlackBotProvider implements GatewayProvider {
  public readonly platform = 'slack' as const;
  public botToken: string;
  public appToken?: string;
  public channelId?: string;
  public allowedChannelIds: Set<string>;
  public apiBaseUrl: string;
  public botUserId?: string;
  public botUsername?: string;
  public ws: any = null;
  public onMessage?: (text: string, msg: any) => Promise<any>;
  public onCommand?: (command: string, msg: any) => Promise<any>;
  public onCallbackEvent?: (event: GatewayCallbackEvent) => Promise<any>;

  private _createWebSocket?: (url: string) => any;
  private _reconnectDelayMs: number;
  private _reconnectTimer: NodeJS.Timeout | null = null;
  private _stopping: boolean = false;
  private _runHandler?: (text: string, msg: any) => Promise<any>;
  private _commandHandler?: (cmdText: string, msg: any) => Promise<any>;
  private _seenEventKeys: Set<string> = new Set();

  constructor(options: SlackOptions = {}) {
    if (!options.botToken) {
      throw new Error('Slack bot token (SLACK_BOT_TOKEN) is required');
    }

    this.botToken = options.botToken;
    this.appToken = options.appToken;
    this.channelId = options.channelId ? String(options.channelId) : undefined;
    this.allowedChannelIds = normalizeAllowedIds(options.allowedChannelIds, this.channelId);
    this.apiBaseUrl = (options.apiBaseUrl || 'https://slack.com/api').replace(/\/+$/, '');
    this._createWebSocket = options.createWebSocket;
    this._reconnectDelayMs = options.reconnectDelayMs ?? 3000;
  }

  isChannelAllowed(channelId: string | number): boolean {
    if (this.allowedChannelIds.size === 0) return false;
    return this.allowedChannelIds.has(String(channelId));
  }

  hasSocketMode(): boolean {
    return Boolean(this.appToken);
  }

  private async _callApi(
    method: string,
    body: Record<string, any> = {},
    tokenOverride?: string,
    signal?: AbortSignal
  ): Promise<any> {
    if (signal?.aborted) {
      const err = new Error(`Slack API ${method} aborted`);
      err.name = 'AbortError';
      throw err;
    }
    const token = tokenOverride || this.botToken;
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000);
    const res = await fetch(`${this.apiBaseUrl}/${method}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(body),
      signal: requestSignal,
    });
    const data: any = await res.json();
    if (!data || data.ok === false) {
      throw new Error(`Slack API ${method} failed: ${data?.error || `HTTP ${res.status}`}`);
    }
    return data;
  }

  async initialize(): Promise<void> {
    this._stopping = false;
    try {
      const auth = await this.getMe();
      this.botUserId = auth.user_id || auth.id;
      this.botUsername = auth.user || auth.bot_id || 'brain-bot';
    } catch (err: any) {
      console.warn(`[Slack] auth.test warning: ${err.message}`);
    }

    if (!this.appToken) {
      console.log('[Slack] SLACK_APP_TOKEN not configured; Socket Mode listener skipped (outbound API enabled).');
      return;
    }

    await this._connectSocketMode();
  }

  private async _connectSocketMode(): Promise<void> {
    if (!this.appToken || this._stopping) return;
    const conn = await this._callApi('apps.connections.open', {}, this.appToken);
    if (!conn.url) {
      throw new Error('Slack apps.connections.open did not return a WebSocket URL');
    }

    const ws = createRuntimeWebSocket(conn.url, this._createWebSocket);
    this.ws = ws;

    const attach = (evName: string, fn: (...args: any[]) => void) => {
      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener(evName, fn);
      } else if (typeof ws.on === 'function') {
        ws.on(evName, fn);
      }
    };

    attach('open', () => {
      console.log(`[Slack] Socket Mode connected (bot=${this.botUsername || 'unknown'})`);
    });

    attach('message', async (evt: any) => {
      try {
        const rawData = evt?.data !== undefined ? evt.data : evt;
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        const frame = JSON.parse(text);
        await this.handleSocketFrame(frame);
      } catch (err: any) {
        console.error('[Slack] Failed to process Socket Mode frame:', err.message);
      }
    });

    attach('close', () => {
      if (this._stopping) return;
      this._scheduleReconnect();
    });

    attach('error', (err: any) => {
      console.warn('[Slack] Socket Mode WebSocket error:', err?.message || err);
    });
  }

  private _scheduleReconnect(): void {
    if (this._stopping || this._reconnectTimer) return;
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._connectSocketMode().catch((err) => {
        console.warn('[Slack] Socket Mode reconnect failed:', err.message);
        this._scheduleReconnect();
      });
    }, this._reconnectDelayMs);
    if (typeof this._reconnectTimer.unref === 'function') {
      this._reconnectTimer.unref();
    }
  }

  setMessageHandler(handler: (text: string, msg: any) => Promise<any>): void {
    this.onMessage = handler;
  }

  setCommandHandler(handler: (command: string, msg: any) => Promise<any>): void {
    this.onCommand = handler;
  }

  setCallbackHandler(handler: (event: GatewayCallbackEvent) => Promise<any>): void {
    this.onCallbackEvent = handler;
  }

  webhook(
    run: (text: string, msg: any) => Promise<any>,
    command: (cmdText: string, msg: any) => Promise<any>
  ): void {
    this._runHandler = run;
    this._commandHandler = command;
  }

  /**
   * Parses Socket Mode frames, sends ACK responses, and dispatches events/interactions.
   */
  async handleSocketFrame(frame: any): Promise<void> {
    if (!frame || typeof frame !== 'object') return;

    if (frame.envelope_id && this.ws && typeof this.ws.send === 'function') {
      try {
        this.ws.send(JSON.stringify({ envelope_id: frame.envelope_id }));
      } catch (_) {}
    }

    if (frame.type === 'disconnect') {
      if (!this._stopping) {
        try { this.ws?.close?.(); } catch (_) {}
        this._scheduleReconnect();
      }
      return;
    }

    const payload = frame.payload || {};

    if (frame.type === 'events_api' && payload.event) {
      await this._handleEvent(payload.event);
      return;
    }

    if (frame.type === 'interactive' && payload.type === 'block_actions') {
      await this._handleInteractive(payload);
    }
  }

  private async _handleEvent(event: any): Promise<void> {
    if (!event) return;
    if (event.type !== 'message' && event.type !== 'app_mention') return;
    if (event.bot_id || event.subtype === 'bot_message') return;
    if (this.botUserId && event.user === this.botUserId) return;

    const channelId = String(event.channel || '');
    if (!channelId) return;

    // Deduplicate overlapping message + app_mention Socket Mode events
    if (event.ts) {
      const eventKey = `${channelId}:${event.ts}`;
      if (this._seenEventKeys.has(eventKey)) return;
      this._seenEventKeys.add(eventKey);
      if (this._seenEventKeys.size > 500) {
        const oldest = this._seenEventKeys.values().next().value;
        if (oldest) this._seenEventKeys.delete(oldest);
      }
    }

    let text = String(event.text || '').trim();
    if (this.botUserId) {
      text = text.replace(new RegExp(`^<@${this.botUserId}>\\s*`, 'i'), '').trim();
    }
    text = text.replace(/^<@[A-Z0-9]+>\s*/i, '').trim();
    const hasFiles = Array.isArray(event.files) && event.files.length > 0;
    if (!text && hasFiles) {
      text = '[Attached file]';
    }
    if (!text) return;

    if (!this.isChannelAllowed(channelId)) {
      console.warn(`[Slack Security] Unauthorized channel blocked: ${channelId} (user=${event.user || 'unknown'})`);
      await this.sendMessage('⛔ Access Denied: Unauthorized Slack channel. Request an admin to whitelist this channel.', {
        channel: channelId,
        thread_ts: event.thread_ts,
      });
      return;
    }

    const msgCtx = {
      ...event,
      platform: 'slack' as const,
      targetId: channelId,
      userId: String(event.user || 'unknown'),
      userName: String(event.user || 'unknown'),
      threadId: event.thread_ts || event.ts,
    };

    try {
      const cmdFn = this._commandHandler || this.onCommand;
      const runFn = this._runHandler || this.onMessage;

      if (text.startsWith('/') && cmdFn) {
        const cmdRes = await cmdFn(text, msgCtx);
        const replyText = typeof cmdRes === 'string' ? cmdRes : (cmdRes?.output || cmdRes?.message || JSON.stringify(cmdRes));
        await this.sendMessage(replyText, { channel: channelId, thread_ts: event.thread_ts });
        if (cmdRes && typeof cmdRes === 'object' && Array.isArray(cmdRes.attachments)) {
          for (const att of cmdRes.attachments) {
            if (att?.type === 'photo' && (att.base64 || att.filePath)) {
              await this.sendPhoto(
                att.base64 ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename } : att.filePath,
                att.caption || '',
                { channel: channelId, thread_ts: event.thread_ts }
              ).catch(() => {});
            }
          }
        }
        return;
      }

      if (!runFn) return;
      const res = await runFn(text, msgCtx);

      if (res?.interrupted) {
        const hitlMsg = buildHitlPromptMessage(
          res.output,
          res.interruptId,
          res.interruptPayload,
          'Interactive Session',
          gatewayReplyLocale('slack', msgCtx)
        );
        await this.sendHitlKeyboard(res.interruptId, hitlMsg, channelId, gatewayReplyLocale('slack', msgCtx), event.thread_ts);
        return;
      }

      const outputText = res?.output || res?.error || gt(gatewayReplyLocale('slack', msgCtx), 'gw.exec.noResponse');
      await this.sendMessage(outputText, { channel: channelId, thread_ts: event.thread_ts });
      if (Array.isArray(res?.attachments)) {
        for (const att of res.attachments) {
          if (att?.type === 'photo' && (att.base64 || att.filePath)) {
            await this.sendPhoto(
              att.base64 ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename } : att.filePath,
              att.caption || '',
              { channel: channelId, thread_ts: event.thread_ts }
            ).catch(() => {});
          } else if ((att?.type === 'voice' || att?.type === 'audio') && (att.base64 || att.filePath)) {
            await this.sendVoice(
              att.base64 ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename } : att.filePath,
              att.caption || '',
              { channel: channelId, thread_ts: event.thread_ts }
            ).catch(() => {});
          }
        }
      }
    } catch (err: any) {
      console.error('[Slack] Message handling failed:', err);
      await this.sendMessage(gt(gatewayReplyLocale('slack', msgCtx), 'gw.exec.error', { error: err.message }), {
        channel: channelId,
        thread_ts: event.thread_ts,
      }).catch(() => {});
    }
  }

  private async _handleInteractive(payload: any): Promise<void> {
    const actionItem = Array.isArray(payload.actions) ? payload.actions[0] : null;
    if (!actionItem) return;

    const rawValue = String(actionItem.value || actionItem.action_id || '');
    const colonIdx = rawValue.indexOf(':');
    const action = colonIdx >= 0 ? rawValue.slice(0, colonIdx) : rawValue;
    const gateId = colonIdx >= 0 ? rawValue.slice(colonIdx + 1) : '';
    const channelId = String(payload.channel?.id || payload.container?.channel_id || this.channelId || '');
    const userId = String(payload.user?.id || 'unknown');
    const userName = String(payload.user?.username || payload.user?.name || `User#${userId}`);
    const messageTs = payload.message?.ts || payload.container?.message_ts;
    const threadTs = payload.message?.thread_ts || messageTs;

    if (!this.isChannelAllowed(channelId)) {
      console.warn(`[Slack Security] Unauthorized interactive action blocked in channel: ${channelId} (@${userName})`);
      return;
    }

    if (channelId && messageTs && action !== 'deck') {
      try {
        const originalText = String(payload.message?.text || 'Action processed').slice(0, 2800);
        await this.updateMessage(channelId, messageTs, `${originalText}\n\n⏳ *${action}* triggered by @${userName}`, []);
      } catch (_) {}
    }

    if (this.onCallbackEvent) {
      await this.onCallbackEvent({
        platform: 'slack',
        action,
        gateId,
        userId,
        userName,
        targetId: channelId,
        messageId: messageTs,
        threadId: threadTs,
      });
    }
  }

  async sendMessage(message: any, options: Record<string, any> = {}): Promise<any> {
    const targetChannel = String(options.channel || options.chat_id || options.channelId || this.channelId || '');
    if (!targetChannel) {
      throw new Error('Slack target channelId is required');
    }

    const text = typeof message === 'string' ? message : JSON.stringify(message, null, 2);
    const chunks = splitMessageChunks(text, 3900);
    let lastRes: any = null;

    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      const payload: Record<string, any> = {
        channel: targetChannel,
        text: chunks[i],
      };
      if (options.thread_ts) payload.thread_ts = options.thread_ts;
      if (isLast && Array.isArray(options.blocks)) {
        payload.blocks = options.blocks;
      }
      lastRes = await this._callApi('chat.postMessage', payload);
    }
    return lastRes;
  }

  public buildKillSwitchBlocks(text: string, sessionId: string, locale?: SupportedLocale): any[] {
    return [
      {
        type: 'section',
        text: { type: 'mrkdwn', text: String(text || '').slice(0, 2900) },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            style: 'danger',
            text: { type: 'plain_text', text: gt(locale, 'gw.btn.stop') },
            action_id: `kill_switch:${sessionId}`,
            value: `kill_switch:${sessionId}`,
          },
        ],
      },
    ];
  }

  async updateMessage(channel: string, ts: string, text: string, blocks: any[] = []): Promise<any> {
    return this._callApi('chat.update', { channel, ts,
      text,
      blocks,
    });
  }

  async deleteMessage(channel: string, ts: string): Promise<any> {
    return this._callApi('chat.delete', { channel, ts,
    });
  }

  async addReaction(channel: string, timestamp: string, emojiName: string): Promise<any> {
    const cleanEmoji = String(emojiName || '').replace(/^:|:$/g, '').trim();
    if (!cleanEmoji || !timestamp) return null;
    return this._callApi('reactions.add', { channel, timestamp,
      name: cleanEmoji,
    });
  }

  async sendDollCard(
    card: {
      dollName: string;
      state: string;
      moodLabel: string;
      badgeEmoji: string;
      statusText: string;
      locale?: SupportedLocale;
    },
    options: Record<string, any> = {}
  ): Promise<any> {
    const fallbackText = `${card.badgeEmoji} ${card.dollName} (${card.moodLabel}): ${card.statusText}`;
    const blocks = [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${card.badgeEmoji} *${card.dollName}* · _${card.moodLabel}_\n${card.statusText}`,
        },
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `${gt(card.locale, 'gw.doll.state')}: \`${card.state}\``,
          },
        ],
      },
    ];
    return this.sendMessage(fallbackText, {
      ...options,
      blocks,
    });
  }

  async sendPhoto(
    photo: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    const targetChannel = String(options.channel || options.chat_id || options.channelId || this.channelId || '');
    if (!targetChannel) {
      throw new Error('Slack target channelId is required');
    }

    const fs = await import('fs');
    const path = await import('path');
    let buf: Buffer;
    let filename = 'snapshot.jpg';
    if (typeof photo === 'string') {
      buf = fs.readFileSync(photo);
      filename = path.basename(photo) || filename;
    } else if (Buffer.isBuffer(photo)) {
      buf = photo;
      filename = options.filename || filename;
    } else if (photo && typeof photo === 'object' && photo.base64) {
      buf = Buffer.from(photo.base64, 'base64');
      filename = photo.filename || (String(photo.mimeType || '').includes('png') ? 'snapshot.png' : 'snapshot.jpg');
    } else {
      throw new Error('Invalid photo payload');
    }

    try {
      const extUrl = await this._callApi('files.getUploadURLExternal', { filename, length: buf.byteLength,
      });
      if (extUrl?.upload_url && extUrl?.file_id) {
        const upRes = await fetch(extUrl.upload_url, {
          method: 'POST',
          body: new Uint8Array(buf),
          signal: AbortSignal.timeout(20000),
        });
        if (upRes.ok) {
          return this._callApi('files.completeUploadExternal', {
            files: [{ id: extUrl.file_id, title: caption ? String(caption).slice(0, 200) : filename }],
            channel_id: targetChannel,
            ...(caption ? { initial_comment: String(caption).slice(0, 1000) } : {}),
            ...(options.thread_ts ? { thread_ts: options.thread_ts } : {}),
          });
        }
      }
    } catch (err: any) {
      console.warn(`[Slack] sendPhoto external upload failed (${err?.message || err}); falling back to text notice.`);
    }
    return this.sendMessage(caption ? `🖼️ ${caption}` : `🖼️ [Photo attachment: ${filename}]`, {
      channel: targetChannel,
      ...(options.thread_ts ? { thread_ts: options.thread_ts } : {}),
    });
  }

  async sendVoice(
    voice: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    return this.sendAudio(voice, caption, {
      mimeType: 'audio/ogg',
      filename: 'reply.ogg',
      ...options,
    });
  }

  async sendAudio(
    audio: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    const targetChannel = String(options.channel || options.chat_id || options.channelId || this.channelId || '');
    if (!targetChannel) {
      throw new Error('Slack target channelId is required');
    }

    const fs = await import('fs');
    const path = await import('path');
    let buf: Buffer;
    let mimeType = options.mimeType || 'audio/wav';
    let filename = options.filename || 'reply.wav';

    if (typeof audio === 'string') {
      buf = fs.readFileSync(audio);
      const ext = path.extname(audio).toLowerCase();
      if (ext === '.ogg' || ext === '.oga' || ext === '.opus') mimeType = 'audio/ogg';
      else if (ext === '.mp3') mimeType = 'audio/mpeg';
      else if (ext === '.wav') mimeType = 'audio/wav';
      filename = path.basename(audio) || filename;
    } else if (Buffer.isBuffer(audio)) {
      buf = audio;
    } else if (audio && typeof audio === 'object' && audio.base64) {
      buf = Buffer.from(audio.base64, 'base64');
      mimeType = audio.mimeType || mimeType;
      filename = audio.filename || (mimeType.includes('ogg') ? 'reply.ogg' : mimeType.includes('mpeg') ? 'reply.mp3' : 'reply.wav');
    } else {
      throw new Error('Invalid audio payload');
    }

    const abortSignal: AbortSignal | undefined = options.signal;
    if (abortSignal?.aborted) {
      const err = new Error('Slack sendAudio aborted before upload URL request');
      err.name = 'AbortError';
      throw err;
    }

    const extUrl = await this._callApi(
      'files.getUploadURLExternal',
      {
        filename,
        length: buf.byteLength,
      },
      undefined,
      abortSignal
    );
    if (!extUrl?.upload_url || !extUrl?.file_id) {
      throw new Error('Slack files.getUploadURLExternal did not return upload_url/file_id');
    }
    if (abortSignal?.aborted) {
      const err = new Error('Slack sendAudio aborted before binary upload');
      err.name = 'AbortError';
      throw err;
    }

    const signal = abortSignal
      ? AbortSignal.any([abortSignal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(30000);
    const upRes = await fetch(extUrl.upload_url, {
      method: 'POST',
      headers: { 'Content-Type': mimeType },
      body: new Uint8Array(buf),
      signal,
    });
    if (!upRes.ok) {
      throw new Error(`Slack external audio upload failed (HTTP ${upRes.status})`);
    }
    if (abortSignal?.aborted) {
      const err = new Error('Slack sendAudio aborted before upload completion');
      err.name = 'AbortError';
      throw err;
    }

    return this._callApi(
      'files.completeUploadExternal',
      {
        files: [{ id: extUrl.file_id, title: caption ? String(caption).slice(0, 200) : filename }],
        channel_id: targetChannel,
        ...(caption ? { initial_comment: String(caption).slice(0, 1000) } : {}),
        ...(options.thread_ts ? { thread_ts: options.thread_ts } : {}),
      },
      undefined,
      abortSignal
    );
  }

  async sendApprovalKeyboard(gateId: string, message: string, channelId: string | number | null = null, locale?: SupportedLocale): Promise<any> {
    const sectionText = String(message || '').slice(0, 2900);
    const blocks = [
      {
        type: 'section',
        text: { type: 'mrkdwn', text: sectionText },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            style: 'primary',
            text: { type: 'plain_text', text: gt(locale, 'gw.btn.approve') },
            action_id: `approve:${gateId}`,
            value: `approve:${gateId}`,
          },
          {
            type: 'button',
            style: 'danger',
            text: { type: 'plain_text', text: gt(locale, 'gw.btn.reject') },
            action_id: `reject:${gateId}`,
            value: `reject:${gateId}`,
          },
        ],
      },
    ];
    return this.sendMessage(message, {
      channel: channelId ? String(channelId) : this.channelId,
      blocks,
    });
  }

  async sendHitlKeyboard(
    interruptId: string,
    message: string,
    channelId: string | number | null = null,
    localeOrThread?: string,
    threadTs?: string
  ): Promise<any> {
    // Preserve previous callers that passed a thread timestamp as the fourth argument.
    const locale = localeOrThread === 'en' || localeOrThread === 'ko' ? localeOrThread : undefined;
    threadTs = threadTs ?? (locale === undefined ? localeOrThread : undefined);
    const sectionText = String(message || '').slice(0, 2900);
    const blocks = [
      {
        type: 'section',
        text: { type: 'mrkdwn', text: sectionText },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            style: 'primary',
            text: { type: 'plain_text', text: gt(locale, 'gw.btn.approveOnce') },
            action_id: `hitl_approve_once:${interruptId}`,
            value: `hitl_approve_once:${interruptId}`,
          },
          {
            type: 'button',
            style: 'primary',
            text: { type: 'plain_text', text: gt(locale, 'gw.btn.approveSession') },
            action_id: `hitl_approve_session:${interruptId}`,
            value: `hitl_approve_session:${interruptId}`,
          },
          {
            type: 'button',
            style: 'danger',
            text: { type: 'plain_text', text: gt(locale, 'gw.btn.reject') },
            action_id: `hitl_reject:${interruptId}`,
            value: `hitl_reject:${interruptId}`,
          },
        ],
      },
    ];
    return this.sendMessage(message, {
      channel: channelId ? String(channelId) : this.channelId,
      ...(threadTs ? { thread_ts: threadTs } : {}),
      blocks,
    });
  }

  async getMe(): Promise<any> {
    const data = await this._callApi('auth.test', {});
    return {
      id: data.user_id,
      user_id: data.user_id,
      username: data.user,
      team: data.team,
      team_id: data.team_id,
    };
  }

  async stop(): Promise<void> {
    this._stopping = true;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this.ws) {
      try { this.ws.close?.(); } catch (_) {}
      this.ws = null;
    }
    console.log('[Slack] Socket Mode stopped');
  }
}

export default SlackBotProvider;

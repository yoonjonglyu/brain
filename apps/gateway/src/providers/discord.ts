import { gatewayChannelLocale, gt, gatewayReplyLocale } from '../locale.js';
import type { SupportedLocale } from 'ryuis-brain/runtime';
// src/gateway/providers/discord.ts
// DiscordBotProvider - Discord REST API v10 + Gateway WebSocket v10 provider (Zero external SDK dependency)

import { buildHitlPromptMessage, createRuntimeWebSocket,
  normalizeAllowedIds,
  splitMessageChunks,
  type GatewayCallbackEvent,
  type GatewayProvider,
} from './types.js';

export interface DiscordSlashCommandSpec {
  name: string;
  description: string;
  options?: Array<{
    type: number;
    name: string;
    description: string;
    required?: boolean;
  }>;
}

export const DEFAULT_DISCORD_SLASH_COMMANDS: DiscordSlashCommandSpec[] = [
  { name: 'help', description: 'Show all Brain commands', options: [{ type: 3, name: 'args', description: 'Optional topic (e.g. doll, model)', required: false }] },
  { name: 'doll', description: 'Doll identity, density, channel & autonomy', options: [{ type: 3, name: 'args', description: 'Subcommand (status, density, channel, heartbeat)', required: false }] },
  { name: 'status', description: 'Active session, model & pipeline status' },
  { name: 'profile', description: 'Switch or manage agent profiles', options: [{ type: 3, name: 'args', description: 'Profile name or subcommand', required: false }] },
  { name: 'model', description: 'List, switch & check AI model health', options: [{ type: 3, name: 'args', description: 'Model name or subcommand', required: false }] },
  { name: 'plan', description: 'Run 3-stage Plan-Work-Verify pipeline', options: [{ type: 3, name: 'args', description: 'Task objective', required: true }] },
  { name: 'tasks', description: 'Inspect 24/7 background tasks', options: [{ type: 3, name: 'args', description: 'Task subcommand', required: false }] },
  { name: 'cron', description: 'Manage scheduled cron jobs', options: [{ type: 3, name: 'args', description: 'Cron subcommand', required: false }] },
  { name: 'desktop', description: 'Desktop snapshot & remote control', options: [{ type: 3, name: 'args', description: 'Subcommand (e.g. snap)', required: false }] },
  { name: 'memory', description: 'Inspect memory atoms & rules', options: [{ type: 3, name: 'args', description: 'Memory subcommand', required: false }] },
  { name: 'skills', description: 'Explore, validate & install skills', options: [{ type: 3, name: 'args', description: 'Skills subcommand', required: false }] },
  { name: 'plugin', description: 'Explore & install official plugins', options: [{ type: 3, name: 'args', description: 'catalog | install <name|all> | list', required: false }] },
  { name: 'approve', description: 'Manage HITL approval modes & grants', options: [{ type: 3, name: 'args', description: 'Approval subcommand', required: false }] },
  { name: 'budget', description: 'Inspect USD token budget & cost' },
  { name: 'doctor', description: 'Run runtime diagnostics', options: [{ type: 3, name: 'args', description: 'Optional flags (e.g. --fix)', required: false }] },
  { name: 'compact', description: 'Compact conversation history' },
  { name: 'clear', description: 'Clear active session context' },
];

export interface DiscordOptions {
  botToken?: string;
  channelId?: string;
  applicationId?: string;
  guildId?: string;
  autoSyncSlashCommands?: boolean;
  allowedChannelIds?: (string | number)[] | string;
  intents?: number;
  apiBaseUrl?: string;
  createWebSocket?: (url: string) => any;
  reconnectDelayMs?: number;
  [key: string]: any;
}

// GUILD_MESSAGES (1<<9 = 512) | DIRECT_MESSAGES (1<<12 = 4096) | MESSAGE_CONTENT (1<<15 = 32768)
const DEFAULT_DISCORD_INTENTS = 512 | 4096 | 32768;

export class DiscordBotProvider implements GatewayProvider {
  public readonly platform = 'discord' as const;
  public botToken: string;
  public channelId?: string;
  public applicationId?: string;
  public guildId?: string;
  public autoSyncSlashCommands: boolean;
  public allowedChannelIds: Set<string>;
  public intents: number;
  public apiBaseUrl: string;
  public botUserId?: string;
  public botUsername?: string;
  public ws: any = null;
  public onMessage?: (text: string, msg: any) => Promise<any>;
  public onCommand?: (command: string, msg: any) => Promise<any>;
  public onCallbackEvent?: (event: GatewayCallbackEvent) => Promise<any>;

  private _createWebSocket?: (url: string) => any;
  private _reconnectDelayMs: number;
  private _heartbeatTimer: NodeJS.Timeout | null = null;
  private _reconnectTimer: NodeJS.Timeout | null = null;
  private _lastSeq: number | null = null;
  private _stopping: boolean = false;
  private _runHandler?: (text: string, msg: any) => Promise<any>;
  private _commandHandler?: (cmdText: string, msg: any) => Promise<any>;

  constructor(options: DiscordOptions = {}) {
    if (!options.botToken) {
      throw new Error('Discord bot token (DISCORD_BOT_TOKEN) is required');
    }

    this.botToken = options.botToken;
    this.channelId = options.channelId ? String(options.channelId) : undefined;
    this.applicationId = options.applicationId ? String(options.applicationId) : undefined;
    this.guildId = options.guildId ? String(options.guildId) : undefined;
    this.autoSyncSlashCommands = options.autoSyncSlashCommands !== false;
    this.allowedChannelIds = normalizeAllowedIds(options.allowedChannelIds, this.channelId);
    this.intents = typeof options.intents === 'number' ? options.intents : DEFAULT_DISCORD_INTENTS;
    this.apiBaseUrl = (options.apiBaseUrl || 'https://discord.com/api/v10').replace(/\/+$/, '');
    this._createWebSocket = options.createWebSocket;
    this._reconnectDelayMs = options.reconnectDelayMs ?? 3000;
  }

  isChannelAllowed(channelId: string | number): boolean {
    if (this.allowedChannelIds.size === 0) return false;
    return this.allowedChannelIds.has(String(channelId));
  }

  private async _callApi(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    endpoint: string,
    body?: Record<string, any> | any[]
  ): Promise<any> {
    const res = await fetch(`${this.apiBaseUrl}${endpoint}`, { method, headers: {
        Authorization: `Bot ${this.botToken}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 204) return { ok: true };
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`Discord API ${method} ${endpoint} failed (${res.status}): ${data?.message || text}`);
    }
    return data;
  }

  async initialize(): Promise<void> {
    this._stopping = false;
    try {
      const me = await this.getMe();
      this.botUserId = me.id;
      this.botUsername = me.username;
    } catch (err: any) {
      console.warn(`[Discord] /users/@me warning: ${err.message}`);
    }

    await this._connectGateway();
  }

  private async _connectGateway(): Promise<void> {
    if (this._stopping) return;
    const gwInfo = await this._callApi('GET', '/gateway/bot');
    const wsBase = gwInfo?.url || 'wss://gateway.discord.gg';
    const wsUrl = `${wsBase.replace(/\/+$/, '')}/?v=10&encoding=json`;

    const ws = createRuntimeWebSocket(wsUrl, this._createWebSocket);
    this.ws = ws;

    const attach = (evName: string, fn: (...args: any[]) => void) => {
      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener(evName, fn);
      } else if (typeof ws.on === 'function') {
        ws.on(evName, fn);
      }
    };

    attach('open', () => {
      console.log(`[Discord] Gateway WebSocket opened (bot=${this.botUsername || 'unknown'})`);
    });

    attach('message', async (evt: any) => {
      try {
        const rawData = evt?.data !== undefined ? evt.data : evt;
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        const payload = JSON.parse(text);
        await this.handleGatewayPayload(payload);
      } catch (err: any) {
        console.error('[Discord] Failed to process Gateway payload:', err.message);
      }
    });

    attach('close', () => {
      this._clearHeartbeat();
      if (this._stopping) return;
      this._scheduleReconnect();
    });

    attach('error', (err: any) => {
      console.warn('[Discord] Gateway WebSocket error:', err?.message || err);
    });
  }

  private _clearHeartbeat(): void {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
  }

  private _sendWs(op: number, d: any): void {
    if (!this.ws || typeof this.ws.send !== 'function') return;
    try {
      this.ws.send(JSON.stringify({ op, d }));
    } catch (_) {}
  }

  private _scheduleReconnect(): void {
    if (this._stopping || this._reconnectTimer) return;
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._connectGateway().catch((err) => {
        console.warn('[Discord] Gateway reconnect failed:', err.message);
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
   * Processes Discord Gateway v10 payloads (Hello/Identify/Dispatch/Interaction).
   */
  async handleGatewayPayload(payload: any): Promise<void> {
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.s === 'number') {
      this._lastSeq = payload.s;
    }

    switch (payload.op) {
      case 10: {
        // HELLO
        const intervalMs = Number(payload.d?.heartbeat_interval || 41250);
        this._clearHeartbeat();
        this._heartbeatTimer = setInterval(() => {
          this._sendWs(1, this._lastSeq);
        }, intervalMs);
        if (typeof this._heartbeatTimer.unref === 'function') {
          this._heartbeatTimer.unref();
        }
        this._sendWs(2, {
          token: this.botToken,
          intents: this.intents,
          properties: {
            os: process.platform,
            browser: 'brain-harness',
            device: 'brain-harness',
          },
        });
        return;
      }
      case 1:
        // Immediate heartbeat request
        this._sendWs(1, this._lastSeq);
        return;
      case 7:
      case 9:
        this._clearHeartbeat();
        if (!this._stopping) {
          try { this.ws?.close?.(); } catch (_) {}
          this._scheduleReconnect();
        }
        return;
      case 0:
        break;
      default:
        return;
    }

    if (payload.t === 'READY' && payload.d?.user) {
      this.botUserId = payload.d.user.id;
      this.botUsername = payload.d.user.username;
      if (payload.d.application?.id) {
        this.applicationId = String(payload.d.application.id);
      }
      if (
        this.autoSyncSlashCommands &&
        process.env.NODE_ENV !== 'test' &&
        process.env.BRAIN_TEST_RUN !== '1'
      ) {
        void this.syncSlashCommands().catch((err: any) => {
          console.warn(`[Discord] Slash command sync warning: ${err?.message || err}`);
        });
      }
      return;
    }

    if (payload.t === 'MESSAGE_CREATE' && payload.d) {
      await this._handleMessageCreate(payload.d);
      return;
    }

    if (payload.t === 'INTERACTION_CREATE' && payload.d) {
      await this._handleInteractionCreate(payload.d);
    }
  }

  private async _handleMessageCreate(msg: any): Promise<void> {
    if (!msg || msg.author?.bot) return;
    if (this.botUserId && msg.author?.id === this.botUserId) return;

    const channelId = String(msg.channel_id || '');
    if (!channelId) return;

    let content = String(msg.content || '').trim();
    if (this.botUserId) {
      content = content.replace(new RegExp(`^<@!?${this.botUserId}>\\s*`, 'i'), '').trim();
    }
    const hasAttachments = Array.isArray(msg.attachments) && msg.attachments.length > 0;
    if (!content && hasAttachments) {
      content = '[Attached media]';
    }
    if (!content) return;

    if (!this.isChannelAllowed(channelId)) {
      console.warn(`[Discord Security] Unauthorized channel blocked: ${channelId} (user=${msg.author?.username || 'unknown'})`);
      await this.sendMessage('⛔ Access Denied: Unauthorized Discord channel. Please request an administrator to whitelist this channel.', {
        channel_id: channelId,
      });
      return;
    }

    const msgCtx = {
      ...msg,
      platform: 'discord' as const,
      targetId: channelId,
      userId: String(msg.author?.id || 'unknown'),
      userName: String(msg.author?.username || 'unknown'),
      messageId: msg.id,
    };

    try {
      const cmdFn = this._commandHandler || this.onCommand;
      const runFn = this._runHandler || this.onMessage;

      if (content.startsWith('/') && cmdFn) {
        const cmdRes = await cmdFn(content, msgCtx);
        const replyText = typeof cmdRes === 'string' ? cmdRes : (cmdRes?.output || cmdRes?.message || JSON.stringify(cmdRes));
        await this.sendMessage(replyText, { channel_id: channelId });
        if (cmdRes && typeof cmdRes === 'object' && Array.isArray(cmdRes.attachments)) {
          for (const att of cmdRes.attachments) {
            if (att?.type === 'photo' && (att.base64 || att.filePath)) {
              await this.sendPhoto(
                att.base64 ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename } : att.filePath,
                att.caption || '',
                { channel_id: channelId }
              ).catch(() => {});
            }
          }
        }
        return;
      }

      if (!runFn) return;
      const res = await runFn(content, msgCtx);

      if (res?.interrupted) {
        const hitlMsg = buildHitlPromptMessage(
          res.output,
          res.interruptId,
          res.interruptPayload,
          'Interactive Session',
          gatewayReplyLocale('discord', msgCtx)
        );
        await this.sendHitlKeyboard(res.interruptId, hitlMsg, channelId, gatewayReplyLocale('discord', msgCtx));
        return;
      }

      const outputText = res?.output || res?.error || gt(gatewayReplyLocale('discord', msgCtx), 'gw.exec.noResponse');
      await this.sendMessage(outputText, { channel_id: channelId });
      if (Array.isArray(res?.attachments)) {
        for (const att of res.attachments) {
          if (att?.type === 'photo' && (att.base64 || att.filePath)) {
            await this.sendPhoto(
              att.base64 ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename } : att.filePath,
              att.caption || '',
              { channel_id: channelId }
            ).catch(() => {});
          } else if ((att?.type === 'voice' || att?.type === 'audio') && (att.base64 || att.filePath)) {
            await this.sendVoice(
              att.base64 ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename } : att.filePath,
              att.caption || '',
              { channel_id: channelId }
            ).catch(() => {});
          }
        }
      }
    } catch (err: any) {
      console.error('[Discord] Message handling failed:', err);
      await this.sendMessage(gt(gatewayReplyLocale('discord', msgCtx), 'gw.exec.error', { error: err.message }), { channel_id: channelId }).catch(() => {});
    }
  }

  async syncSlashCommands(
    commands: DiscordSlashCommandSpec[] = DEFAULT_DISCORD_SLASH_COMMANDS,
    opts: { applicationId?: string; guildId?: string } = {}
  ): Promise<any> {
    let appId = opts.applicationId || this.applicationId || this.botUserId;
    if (!appId) {
      const me = await this.getMe();
      appId = me?.id;
      if (appId) this.applicationId = String(appId);
    }
    if (!appId) {
      throw new Error('Discord applicationId is required to sync slash commands');
    }
    const targetGuild = opts.guildId || this.guildId;
    const endpoint = targetGuild
      ? `/applications/${appId}/guilds/${targetGuild}/commands`
      : `/applications/${appId}/commands`;
    return this._callApi('PUT', endpoint, commands);
  }

  private async _handleSlashCommandInteraction(interaction: any): Promise<void> {
    const channelId = String(interaction.channel_id || this.channelId || '');
    const actor = interaction.member?.user || interaction.user;
    const userId = String(actor?.id || 'unknown');
    const userName = String(actor?.username || `User#${userId}`);
    const cmdName = String(interaction.data?.name || '').trim();
    if (!cmdName) return;

    if (!this.isChannelAllowed(channelId)) {
      try {
        await this._callApi('POST', `/interactions/${interaction.id}/${interaction.token}/callback`, {
          type: 4,
          data: { content: '⛔ Access Denied: Unauthorized Discord channel.', flags: 64 },
        });
      } catch (_) {}
      return;
    }

    const optionParts: string[] = [];
    if (Array.isArray(interaction.data?.options)) {
      for (const opt of interaction.data.options) {
        if (opt?.value !== undefined && opt?.value !== null && String(opt.value).trim()) {
          optionParts.push(String(opt.value).trim());
        }
      }
    }
    const cmdText = optionParts.length > 0 ? `/${cmdName} ${optionParts.join(' ')}` : `/${cmdName}`;

    // Acknowledge immediately with DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE (type 5)
    try {
      await this._callApi('POST', `/interactions/${interaction.id}/${interaction.token}/callback`, {
        type: 5,
      });
    } catch (_) {}

    const appId = String(interaction.application_id || this.applicationId || this.botUserId || '');
    const cmdFn = this._commandHandler || this.onCommand;
    const msgCtx = {
      ...interaction,
      platform: 'discord' as const,
      targetId: channelId,
      userId,
      userName,
      author: actor,
      channel_id: channelId,
    };

    try {
      const cmdRes = cmdFn ? await cmdFn(cmdText, msgCtx) : `Command '${cmdText}' not bound.`;
      const replyText =
        typeof cmdRes === 'string'
          ? cmdRes
          : (cmdRes?.output || cmdRes?.message || JSON.stringify(cmdRes));
      const chunks = splitMessageChunks(replyText || '✅ Done.', 1950);

      if (appId && interaction.token) {
        await this._callApi('PATCH', `/webhooks/${appId}/${interaction.token}/messages/@original`, {
          content: chunks[0],
        });
        for (let i = 1; i < chunks.length; i++) {
          await this._callApi('POST', `/webhooks/${appId}/${interaction.token}`, {
            content: chunks[i],
          });
        }
      } else if (channelId) {
        await this.sendMessage(replyText, { channel_id: channelId });
      }

      if (cmdRes && typeof cmdRes === 'object' && Array.isArray(cmdRes.attachments) && channelId) {
        for (const att of cmdRes.attachments) {
          if (att?.type === 'photo' && (att.base64 || att.filePath)) {
            await this.sendPhoto(
              att.base64 ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename } : att.filePath,
              att.caption || '',
              { channel_id: channelId }
            ).catch(() => {});
          }
        }
      }
    } catch (err: any) {
      const errMsg = `❌ Command error: ${err?.message || err}`;
      if (appId && interaction.token) {
        await this._callApi('PATCH', `/webhooks/${appId}/${interaction.token}/messages/@original`, {
          content: errMsg.slice(0, 1950),
        }).catch(() => {});
      } else if (channelId) {
        await this.sendMessage(errMsg, { channel_id: channelId }).catch(() => {});
      }
    }
  }

  private async _handleInteractionCreate(interaction: any): Promise<void> {
    // Type 2 = APPLICATION_COMMAND (Native Discord Slash Command)
    if (interaction.type === 2 && interaction.data?.name) {
      await this._handleSlashCommandInteraction(interaction);
      return;
    }

    // Type 3 = MESSAGE_COMPONENT (Button)
    if (interaction.type !== 3 || !interaction.data?.custom_id) return;

    const rawId = String(interaction.data.custom_id);
    const colonIdx = rawId.indexOf(':');
    const action = colonIdx >= 0 ? rawId.slice(0, colonIdx) : rawId;
    const gateId = colonIdx >= 0 ? rawId.slice(colonIdx + 1) : '';
    const channelId = String(interaction.channel_id || this.channelId || '');
    const actor = interaction.member?.user || interaction.user;
    const userId = String(actor?.id || 'unknown');
    const userName = String(actor?.username || `User#${userId}`);

    if (!this.isChannelAllowed(channelId)) {
      console.warn(`[Discord Security] Unauthorized interaction blocked in channel: ${channelId} (@${userName})`);
      try {
        await this._callApi('POST', `/interactions/${interaction.id}/${interaction.token}/callback`, {
          type: 4,
          data: { content: '⛔ Unauthorized: Approval permission denied.', flags: 64 },
        });
      } catch (_) {}
      return;
    }

    try {
      if (action === 'deck') {
        // Type 6 = DEFERRED_UPDATE_MESSAGE: fast ACK without destroying the Action Deck button panel
        await this._callApi('POST', `/interactions/${interaction.id}/${interaction.token}/callback`, {
          type: 6,
        });
      } else {
        const prevContent = String(interaction.message?.content || '').slice(0, 1800);
        await this._callApi('POST', `/interactions/${interaction.id}/${interaction.token}/callback`, {
          type: 7,
          data: {
            content: `${prevContent}\n\n⏳ **${action}** triggered by @${userName}`.trim(),
            components: [],
          },
        });
      }
    } catch (_) {}

    if (this.onCallbackEvent) {
      await this.onCallbackEvent({
        platform: 'discord',
        action,
        gateId,
        userId,
        userName,
        targetId: channelId,
        messageId: interaction.message?.id,
        interactionId: interaction.id,
        interactionToken: interaction.token,
        locale: gatewayChannelLocale('discord', interaction),
      });
    }
  }

  public buildKillSwitchComponents(sessionId: string, locale?: SupportedLocale): any[] {
    return [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 4,
            label: gt(locale, 'gw.btn.stop'),
            custom_id: `kill_switch:${sessionId}`,
          },
        ],
      },
    ];
  }

  async sendMessage(message: any, options: Record<string, any> = {}): Promise<any> {
    const targetChannel = String(options.channel_id || options.channelId || options.chat_id || this.channelId || '');
    if (!targetChannel) {
      throw new Error('Discord target channelId is required');
    }

    const text = typeof message === 'string' ? message : JSON.stringify(message, null, 2);
    // Discord REST limit is 2000 chars per message
    const chunks = splitMessageChunks(text, 1950);
    let lastRes: any = null;

    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      const body: Record<string, any> = {
        content: chunks[i],
      };
      if (isLast && Array.isArray(options.components)) {
        body.components = options.components;
      }
      if (isLast && Array.isArray(options.embeds)) {
        body.embeds = options.embeds;
      }
      lastRes = await this._callApi('POST', `/channels/${targetChannel}/messages`, body);
    }
    return lastRes;
  }

  async updateMessage(
    channelId: string,
    messageId: string,
    text: string,
    components?: any[]
  ): Promise<any> {
    const body: Record<string, any> = {
      content: String(text || '').slice(0, 1950),
    };
    if (Array.isArray(components)) {
      body.components = components;
    }
    return this._callApi('PATCH', `/channels/${channelId}/messages/${messageId}`, body);
  }

  async deleteMessage(channelId: string, messageId: string): Promise<any> {
    return this._callApi('DELETE', `/channels/${channelId}/messages/${messageId}`);
  }

  async sendTyping(channelId?: string): Promise<any> {
    const targetChannel = String(channelId || this.channelId || '');
    if (!targetChannel) return null;
    return this._callApi('POST', `/channels/${targetChannel}/typing`);
  }

  async addReaction(channelId: string, messageId: string, emoji: string): Promise<any> {
    const encoded = encodeURIComponent(String(emoji || '').trim());
    if (!encoded) return null;
    return this._callApi('PUT', `/channels/${channelId}/messages/${messageId}/reactions/${encoded}/@me`);
  }

  updatePresence(
    statusText: string,
    status: 'online' | 'idle' | 'dnd' = 'online',
    activityType: number = 3
  ): void {
    if (!this.ws || typeof this.ws.send !== 'function') return;
    this._sendWs(3, {
      since: null,
      activities: [
        {
          name: String(statusText || 'Brain').slice(0, 128),
          type: activityType,
        },
      ],
      status,
      afk: status === 'idle',
    });
  }

  async sendEmbed(embed: Record<string, any>, options: Record<string, any> = {}): Promise<any> {
    const targetChannel = String(options.channel_id || options.channelId || options.chat_id || this.channelId || '');
    if (!targetChannel) {
      throw new Error('Discord target channelId is required');
    }

    const thumbnailPath = typeof options.thumbnailFilePath === 'string' ? options.thumbnailFilePath : '';
    if (thumbnailPath) {
      try {
        const fs = await import('fs');
        const path = await import('path');
        if (fs.existsSync(thumbnailPath)) {
          const buf = fs.readFileSync(thumbnailPath);
          const filename = path.basename(thumbnailPath).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'doll.png';
          const embedWithThumb = {
            ...embed,
            thumbnail: { url: `attachment://${filename}` },
          };
          const form = new FormData();
          form.append('payload_json', JSON.stringify({ embeds: [embedWithThumb] }));
          form.append('files[0]', new Blob([new Uint8Array(buf)], { type: 'image/png' }), filename);
          const res = await fetch(`${this.apiBaseUrl}/channels/${targetChannel}/messages`, {
            method: 'POST',
            headers: { Authorization: `Bot ${this.botToken}` },
            body: form,
            signal: AbortSignal.timeout(20000),
          });
          if (res.ok) return res.json().catch(() => ({ ok: true }));
        }
      } catch (_) {}
    }

    return this._callApi('POST', `/channels/${targetChannel}/messages`, {
      embeds: [embed],
    });
  }

  async sendPhoto(
    photo: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    const targetChannel = String(options.channel_id || options.channelId || options.chat_id || this.channelId || '');
    if (!targetChannel) {
      throw new Error('Discord target channelId is required');
    }

    const fs = await import('fs');
    const path = await import('path');
    let buf: Buffer;
    let mimeType = 'image/jpeg';
    let filename = 'snapshot.jpg';

    if (typeof photo === 'string') {
      buf = fs.readFileSync(photo);
      const ext = path.extname(photo).toLowerCase();
      if (ext === '.png') mimeType = 'image/png';
      else if (ext === '.webp') mimeType = 'image/webp';
      else if (ext === '.gif') mimeType = 'image/gif';
      filename = path.basename(photo) || filename;
    } else if (Buffer.isBuffer(photo)) {
      buf = photo;
      mimeType = options.mimeType || mimeType;
      filename = options.filename || filename;
    } else if (photo && typeof photo === 'object' && photo.base64) {
      buf = Buffer.from(photo.base64, 'base64');
      mimeType = photo.mimeType || mimeType;
      filename = photo.filename || (mimeType === 'image/png' ? 'snapshot.png' : 'snapshot.jpg');
    } else {
      throw new Error('Invalid photo payload');
    }

    const form = new FormData();
    form.append('payload_json', JSON.stringify({ content: caption ? String(caption).slice(0, 1950) : '' }));
    form.append('files[0]', new Blob([new Uint8Array(buf)], { type: mimeType }), filename);

    const res = await fetch(`${this.apiBaseUrl}/channels/${targetChannel}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${this.botToken}` },
      body: form,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Discord sendPhoto failed (${res.status}): ${errText}`);
    }
    return res.json().catch(() => ({ ok: true }));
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
    const targetChannel = String(options.channel_id || options.channelId || options.chat_id || this.channelId || '');
    if (!targetChannel) {
      throw new Error('Discord target channelId is required');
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
      else if (ext === '.m4a') mimeType = 'audio/mp4';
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

    const form = new FormData();
    const payload: Record<string, any> = {
      content: caption ? String(caption).slice(0, 1950) : '',
    };
    if (options.message_reference) {
      payload.message_reference = options.message_reference;
    }
    form.append('payload_json', JSON.stringify(payload));
    form.append('files[0]', new Blob([new Uint8Array(buf)], { type: mimeType }), filename);

    const signal = options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(30000);
    const res = await fetch(`${this.apiBaseUrl}/channels/${targetChannel}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${this.botToken}` },
      body: form,
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Discord sendAudio failed (${res.status}): ${errText}`);
    }
    return res.json().catch(() => ({ ok: true }));
  }

  async sendApprovalKeyboard(gateId: string, message: string, channelId: string | number | null = null, locale?: SupportedLocale): Promise<any> {
    const components = [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3, // Success (Green)
            label: gt(locale, 'gw.btn.approve'),
            custom_id: `approve:${gateId}`,
          },
          {
            type: 2,
            style: 4, // Danger (Red)
            label: gt(locale, 'gw.btn.reject'),
            custom_id: `reject:${gateId}`,
          },
        ],
      },
    ];
    return this.sendMessage(message, {
      channel_id: channelId ? String(channelId) : this.channelId,
      components,
    });
  }

  async sendHitlKeyboard(interruptId: string, message: string, channelId: string | number | null = null, locale?: SupportedLocale): Promise<any> {
    const components = [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            label: gt(locale, 'gw.btn.approveOnce'),
            custom_id: `hitl_approve_once:${interruptId}`,
          },
          {
            type: 2,
            style: 1,
            label: gt(locale, 'gw.btn.approveSession'),
            custom_id: `hitl_approve_session:${interruptId}`,
          },
          {
            type: 2,
            style: 4,
            label: gt(locale, 'gw.btn.reject'),
            custom_id: `hitl_reject:${interruptId}`,
          },
        ],
      },
    ];
    return this.sendMessage(message, {
      channel_id: channelId ? String(channelId) : this.channelId,
      components,
    });
  }

  async getMe(): Promise<any> {
    return this._callApi('GET', '/users/@me');
  }

  async stop(): Promise<void> {
    this._stopping = true;
    this._clearHeartbeat();
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this.ws) {
      try { this.ws.close?.(1000, 'Shutdown'); } catch (_) {}
      this.ws = null;
    }
    console.log('[Discord] Gateway stopped');
  }
}

export default DiscordBotProvider;

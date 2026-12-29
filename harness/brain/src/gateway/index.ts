import type { SupportedLocale } from '../infra/i18n/index.js';
import { gatewayChannelLocale, gatewayLabel, gatewayLocale } from './locale.js';
/**
 * Harness Gateway - Deployment Gate Approval Workflow
 * Hybrid IPC / Daemon architecture supporting both Windows and POSIX environments
 */

import path from 'path';
import { stopLocalVoice } from '../infra/local-voice.js';
import { getKillSwitchTrigger } from '../infra/abort-context.js';
import net from 'net';
import fs from 'fs';
import GateStore, { GateRecord } from './gateStore.js';
import HarnessClient from './harnessClient.js';
import TelegramProvider, { TelegramOptions } from './providers/telegram.js';
import SlackProvider, { SlackOptions } from './providers/slack.js';
import DiscordProvider, { DiscordOptions } from './providers/discord.js';
import type { GatewayCallbackEvent, GatewayPlatform } from './providers/types.js';
import { findMissingKey } from './utils.js';
import { DEFAULT_IPC_PIPE_NAME } from '../infra/defaults.js';
import PATHS from '../infra/paths.js';
import logger from '../infra/log/index.js';

export interface HarnessGatewayOptions {
  dataDir?: string;
  botToken?: string;
  chatId?: string | number;
  allowedChatIds?: (string | number)[] | string;
  telegram?: TelegramOptions;
  slack?: SlackOptions;
  discord?: DiscordOptions;
  slackBotToken?: string;
  slackAppToken?: string;
  slackChannelId?: string;
  discordBotToken?: string;
  discordChannelId?: string;
  apiUrl?: string;
  apiKey?: string;
  ipcSocket?: string;
  [key: string]: any;
}

export class HarnessGateway {
  public store: GateStore;
  public harness: HarnessClient;
  public hasProviders: { telegram: boolean; slack: boolean; discord: boolean };
  public Providers: {
    telegram: TelegramProvider | null;
    slack: SlackProvider | null;
    discord: DiscordProvider | null;
  };
  private _shutdownHandlers: Array<{ signal: string; handler: () => void }>;
  public _ipcServer: net.Server | null;
  private _options: HarnessGatewayOptions;
  private _telegramOptions: TelegramOptions;
  private _slackOptions: SlackOptions;
  private _discordOptions: DiscordOptions;
  public _ipcSocketPath: string;
  private _hitlHandler?: (
    approved: boolean,
    interruptId: string,
    userName: string,
    chatId: string | number,
    platform?: GatewayPlatform,
    scope?: 'once' | 'session' | 'always',
    actor?: { userId?: string; userName?: string; platform?: GatewayPlatform; locale?: SupportedLocale }
  ) => Promise<any>;
  private _stopHandler?: () => Promise<void> | void;

  constructor(options: HarnessGatewayOptions = {}) {
    this.store = new GateStore({ dataDir: options.dataDir });
    this.harness = new HarnessClient(options);

    this._telegramOptions = {
      botToken: options.telegram?.botToken ?? options.botToken,
      chatId: options.telegram?.chatId ?? options.chatId,
      allowedChatIds: options.telegram?.allowedChatIds ?? options.allowedChatIds,
    };
    this._slackOptions = {
      ...(options.slack || {}),
      botToken: options.slack?.botToken ?? options.slackBotToken,
      appToken: options.slack?.appToken ?? options.slackAppToken,
      channelId: options.slack?.channelId ?? options.slackChannelId,
    };
    this._discordOptions = {
      ...(options.discord || {}),
      botToken: options.discord?.botToken ?? options.discordBotToken,
      channelId: options.discord?.channelId ?? options.discordChannelId,
    };

    this.hasProviders = {
      telegram: !!(this._telegramOptions.botToken && this._telegramOptions.chatId),
      slack: !!this._slackOptions.botToken,
      discord: !!this._discordOptions.botToken,
    };
    this.Providers = { telegram: null, slack: null, discord: null };
    this._shutdownHandlers = [];
    this._ipcServer = null;
    this._options = options;

    // Configure cross-platform IPC address (Windows: Named Pipe, POSIX: Unix Domain Socket)
    if (process.platform === 'win32') {
      this._ipcSocketPath = options.ipcSocket || `\\\\.\\pipe\\${DEFAULT_IPC_PIPE_NAME}`;
    } else {
      this._ipcSocketPath =
        options.ipcSocket ||
        path.join(options.dataDir || PATHS.gateway, 'gateway.sock');
    }
    this.initialize();
  }

  initialize(): void {
    if (this.hasProviders.telegram) {
      this.Providers.telegram = new TelegramProvider(this._telegramOptions);
    }
    if (this.hasProviders.slack) {
      this.Providers.slack = new SlackProvider(this._slackOptions);
    }
    if (this.hasProviders.discord) {
      this.Providers.discord = new DiscordProvider(this._discordOptions);
    }
  }

  registerTelegramHandlers(): void {
    if (!this.hasProviders.telegram || !this.Providers.telegram) return;
    this.Providers.telegram.initialize();
    this.Providers.telegram.bot.on('callback_query', async (callback: any) => {
      try {
        await this.handleTelegramCallback(callback);
      } catch (error) {
        console.error('Callback query error:', error);
        if (callback.id) {
          await this.Providers.telegram!.answerCallbackQuery(
            callback.id,
            'Error processing request',
          ).catch((ackErr: any) => {
            logger.debug(`[Gateway] Callback error ack failed: ${ackErr?.message || ackErr}`);
          });
        }
      }
    });
    console.log('Telegram callback query handler registered');
  }

  async registerSlackHandlers(): Promise<void> {
    if (!this.hasProviders.slack || !this.Providers.slack) return;
    this.Providers.slack.setCallbackHandler((event) => this.handleCallbackEvent(event));
    await this.Providers.slack.initialize();
    console.log('Slack Socket Mode / interactive handler registered');
  }

  async registerDiscordHandlers(): Promise<void> {
    if (!this.hasProviders.discord || !this.Providers.discord) return;
    this.Providers.discord.setCallbackHandler((event) => this.handleCallbackEvent(event));
    await this.Providers.discord.initialize();
    console.log('Discord Gateway / interaction handler registered');
  }

  async registerAllHandlers(): Promise<void> {
    if (this.hasTelegram()) this.registerTelegramHandlers();
    if (this.hasSlack()) await this.registerSlackHandlers();
    if (this.hasDiscord()) await this.registerDiscordHandlers();
  }

  async close(): Promise<void> {
    stopLocalVoice();
    if (this.Providers.telegram) {
      try { await this.Providers.telegram.stop(); } catch (err: any) { logger.debug(`[Gateway] Telegram stop notice: ${err?.message || err}`); }
    }
    if (this.Providers.slack) {
      try { await this.Providers.slack.stop(); } catch (err: any) { logger.debug(`[Gateway] Slack stop notice: ${err?.message || err}`); }
    }
    if (this.Providers.discord) {
      try { await this.Providers.discord.stop(); } catch (err: any) { logger.debug(`[Gateway] Discord stop notice: ${err?.message || err}`); }
    }
    if (this._ipcServer) {
      try { this._ipcServer.close(); } catch (err: any) { logger.debug(`[Gateway] IPC server close notice: ${err?.message || err}`); }
      this._ipcServer = null;
    }
    if (this.store && typeof this.store.close === 'function') {
      this.store.close();
    }
    for (const { signal, handler } of this._shutdownHandlers) {
      process.removeListener(signal, handler);
    }
    this._shutdownHandlers = [];
  }

  registerShutdown(): void {
    const shutdown = async (signal: string) => {
      console.log(`[Gateway] Received ${signal}, shutting down gracefully...`);
      await this.close();
      process.exit(0);
    };

    (['SIGTERM', 'SIGINT', 'SIGUSR2'] as const).forEach((signal) => {
      const handler = () => shutdown(signal);
      process.on(signal, handler);
      this._shutdownHandlers.push({ signal, handler });
    });
  }

  /**
   * Unified IPC server with Windows Named Pipe support
   */
  async startIpcServer(): Promise<void> {
    if (this._ipcServer?.listening) return;
    if (process.platform !== 'win32' && fs.existsSync(this._ipcSocketPath)) {
      const original = fs.lstatSync(this._ipcSocketPath);
      if (!original.isSocket()) throw new Error('Gateway IPC path is not a socket; refusing to remove it.');
      // A live listener is never unlinked. Remove only the same stale socket after ECONNREFUSED.
      await new Promise<void>((resolve, reject) => {
        const client = net.connect(this._ipcSocketPath);
        const timer = setTimeout(() => { client.destroy(); reject(new Error('Gateway IPC socket probe timed out.')); }, 1000);
        client.once('connect', () => { clearTimeout(timer); client.destroy(); reject(new Error('Gateway IPC endpoint already has a live listener.')); });
        client.once('error', (err: NodeJS.ErrnoException) => {
          clearTimeout(timer);
          if (err.code === 'ECONNREFUSED' || err.code === 'ENOENT') resolve(); else reject(err);
        });
      });
      if (fs.existsSync(this._ipcSocketPath)) {
        const current = fs.lstatSync(this._ipcSocketPath);
        if (!current.isSocket() || original.ino !== current.ino || original.dev !== current.dev) {
          throw new Error('Gateway IPC socket changed while checking it.');
        }
        fs.unlinkSync(this._ipcSocketPath);
      }
    }
    const MAX_IPC_BUFFER_BYTES = 1024 * 1024;
    const server = net.createServer((socket) => {
        let buffer = '';

        socket.on('data', (data) => {
          buffer += data.toString();
          if (Buffer.byteLength(buffer, 'utf8') > MAX_IPC_BUFFER_BYTES) {
            socket.write(JSON.stringify({ success: false, error: 'IPC message too large' }) + '\n');
            socket.destroy();
            buffer = '';
            return;
          }
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim()) continue;
            this._handleIpcCommand(line, socket);
          }
        });

        socket.on('error', (err) => {
          console.error('IPC socket client error:', err.message);
        });
      });

    await new Promise<void>((resolve, reject) => {
      const fail = (err: Error) => { server.removeListener('listening', ready); reject(err); };
      const ready = () => { server.removeListener('error', fail); resolve(); };
      server.once('error', fail);
      server.once('listening', ready);
      server.listen(this._ipcSocketPath);
    });
    this._ipcServer = server;
    server.on('error', (err) => logger.error('Gateway IPC server error: ' + err.message));
    console.log('IPC server listening on ' + this._ipcSocketPath);
  }

  sendIpcCommand = (action: string, payload: any = {}, timeoutMs: number = 10000): Promise<any> => {
    return new Promise((resolve, reject) => {
      let settled = false;
      let buffer = '';
      const client = net.connect(this._ipcSocketPath, () => {
        client.write(JSON.stringify({ action, payload }) + '\n');
      });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        client.destroy();
        reject(new Error(`Gateway IPC request '${action}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      const clearTimer = () => clearTimeout(timer);

      const finish = (val: any) => {
        if (settled) return;
        settled = true;
        clearTimer();
        try {
          resolve(JSON.parse(val));
        } catch {
          resolve(val);
        }
        client.end();
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimer();
        client.destroy();
        reject(err);
      };

      client.on('data', (data) => {
        buffer += data.toString('utf8');
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx !== -1) {
          finish(buffer.slice(0, nlIdx).trim());
        }
      });

      client.on('end', () => {
        if (settled) return;
        if (buffer.trim()) {
          finish(buffer.trim());
        } else {
          fail(new Error('Gateway IPC connection closed without response'));
        }
      });

      client.on('close', () => {
        if (settled) return;
        if (buffer.trim()) {
          finish(buffer.trim());
        } else {
          fail(new Error('Gateway IPC connection closed without response'));
        }
      });

      client.on('error', (err) => {
        fail(
          new Error(
            `Gateway daemon is not responding (Verify daemon status): ${err.message}`,
          ),
        );
      });
    });
  };

  async _handleIpcCommand(line: string, socket: net.Socket): Promise<void> {
    try {
      const command = JSON.parse(line);
      let response: any;

      switch (command.action) {
        case 'ping':
          response = { success: true, pid: process.pid, ipcAddress: this._ipcSocketPath };
          break;
        case 'status':
          response = await this.getStatus();
          break;
        case 'createGate':
          response = await this.createGate(command.payload);
          break;
        case 'approveGate':
          response = await this.approveGate(
            command.payload.gateId,
            command.payload.approvedBy,
            command.payload.comment,
          );
          break;
        case 'rejectGate':
          response = await this.rejectGate(
            command.payload.gateId,
            command.payload.rejectedBy,
            command.payload.reason,
          );
          break;
        case 'getGateStatus':
          response = this.getGateStatus(command.payload.gateId);
          break;
        case 'listGates':
          response = this.listGates(command.payload?.status);
          break;
        case 'deleteGate':
          response = this.deleteGate(command.payload.gateId);
          break;
        case 'restart':
          response = {
            success: false,
            error: 'Gateway restart is not implemented via IPC; use CLI gateway restart.',
          };
          break;
        case 'stop':
          response = { success: true, message: 'Shutting down...' };
          socket.write(JSON.stringify(response) + '\n');
          setTimeout(async () => {
            try {
              if (this._stopHandler) {
                await this._stopHandler();
              } else {
                await this.close();
              }
            } catch (stopErr: any) {
              logger.debug(`[Gateway] IPC stop handler notice: ${stopErr?.message || stopErr}`);
            }
            process.exit(0);
          }, 100);
          return;
        default:
          response = {
            success: false,
            error: `Unknown action: ${command.action}`,
          };
      }

      socket.write(JSON.stringify(response) + '\n');
    } catch (error: any) {
      try {
        socket.write(
          JSON.stringify({ success: false, error: error.message }) + '\n',
        );
      } catch (sockErr: any) {
        logger.debug(`[Gateway] IPC error response write skipped: ${sockErr?.message || sockErr}`);
      }
    }
  }

  watchMessage(
    run: (input: string, msg: any) => Promise<any>,
    command: (cmdInput: string, msg: any) => Promise<any>
  ): void {
    let attached = 0;
    if (this.hasProviders.telegram && this.Providers.telegram) {
      this.Providers.telegram.webhook(run, command);
      attached++;
    }
    if (this.hasProviders.slack && this.Providers.slack) {
      this.Providers.slack.webhook(run, command);
      attached++;
    }
    if (this.hasProviders.discord && this.Providers.discord) {
      this.Providers.discord.webhook(run, command);
      attached++;
    }
    if (attached === 0) {
      console.log('cli wait support');
    }
  }

  private async _broadcastGateMessage(
    message: string,
    gateIdForApproval?: string
  ): Promise<void> {
    const tasks: Promise<any>[] = [];
    if (this.hasProviders.telegram && this.Providers.telegram) {
      tasks.push(
        gateIdForApproval
          ? this.Providers.telegram.sendApprovalKeyboard(gateIdForApproval, message)
          : this.Providers.telegram.sendMessage(message)
      );
    }
    if (this.hasProviders.slack && this.Providers.slack && this.Providers.slack.channelId) {
      tasks.push(
        gateIdForApproval
          ? this.Providers.slack.sendApprovalKeyboard(gateIdForApproval, message)
          : this.Providers.slack.sendMessage(message)
      );
    }
    if (this.hasProviders.discord && this.Providers.discord && this.Providers.discord.channelId) {
      tasks.push(
        gateIdForApproval
          ? this.Providers.discord.sendApprovalKeyboard(gateIdForApproval, message)
          : this.Providers.discord.sendMessage(message)
      );
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  }

  async createGate(gateInfo: any): Promise<GateRecord> {
    const missing = findMissingKey(gateInfo, [
      'gateId',
      'pipelineName',
      'stageName',
      'approver',
    ]);
    if (missing) throw new Error(`${missing} is required`);

    const gate: GateRecord = {
      ...gateInfo,
      description: gateInfo.description || '',
      status: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.store.write(gate);

    const message = `🚀 *New Deployment Gate Created*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gate.gateId}
*Approver:* ${gate.approver}
${gate.description ? `*Description:* ${gate.description}` : ''}

Awaiting approval...`;
    await this._broadcastGateMessage(message, gate.gateId);

    return gate;
  }

  async approveGate(gateId: string, approvedBy: string, comment: string = ''): Promise<GateRecord> {
    const gate = this.store.read(gateId);
    if (!gate) throw new Error(`Gate ${gateId} not found`);
    if (gate.status !== 'pending')
      throw new Error(`Gate ${gateId} is already ${gate.status}`);

    gate.status = 'approved';
    gate.approvedBy = approvedBy;
    gate.comment = comment;
    gate.updatedAt = new Date().toISOString();

    this.store.write(gate);
    this.store.appendAudit({
      gateId,
      action: 'approve',
      approvedBy,
      comment,
      timestamp: gate.updatedAt,
    });

    if (gate.executionId && gate.stageId) {
      await this.harness.resumeExecution(
        gate.executionId,
        gate.stageId,
        'approve',
      );
    }

    const message = `✅ *Gate Approved*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Approved By:* ${approvedBy}${comment ? `\n*Comment:* ${comment}` : ''}`;
    await this._broadcastGateMessage(message);

    return gate;
  }

  async rejectGate(gateId: string, rejectedBy: string, reason: string = ''): Promise<GateRecord> {
    const gate = this.store.read(gateId);
    if (!gate) throw new Error(`Gate ${gateId} not found`);
    if (gate.status !== 'pending')
      throw new Error(`Gate ${gateId} is already ${gate.status}`);

    gate.status = 'rejected';
    gate.rejectedBy = rejectedBy;
    gate.reason = reason;
    gate.updatedAt = new Date().toISOString();

    this.store.write(gate);
    this.store.appendAudit({
      gateId,
      action: 'reject',
      rejectedBy,
      reason,
      timestamp: gate.updatedAt,
    });

    if (gate.executionId && gate.stageId) {
      await this.harness.resumeExecution(
        gate.executionId,
        gate.stageId,
        'reject',
      );
    }

    const message = `❌ *Gate Rejected*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Rejected By:* ${rejectedBy}${reason ? `\n*Reason:* ${reason}` : ''}`;
    await this._broadcastGateMessage(message);

    return gate;
  }

  getGateStatus(gateId: string): GateRecord | null {
    try {
      return this.store.read(gateId);
    } catch {
      return null;
    }
  }

  listGates(status?: string): GateRecord[] {
    return this.store.list(status);
  }

  deleteGate(gateId: string): boolean {
    return this.store.delete(gateId);
  }

  hasTelegram(): boolean {
    return Boolean(this.hasProviders.telegram && this.Providers.telegram);
  }

  hasSlack(): boolean {
    return Boolean(this.hasProviders.slack && this.Providers.slack);
  }

  hasDiscord(): boolean {
    return Boolean(this.hasProviders.discord && this.Providers.discord);
  }

  hasAnyMessagingProvider(): boolean {
    return this.hasTelegram() || this.hasSlack() || this.hasDiscord();
  }

  getEnabledPlatforms(): GatewayPlatform[] {
    const list: GatewayPlatform[] = [];
    if (this.hasTelegram()) list.push('telegram');
    if (this.hasSlack()) list.push('slack');
    if (this.hasDiscord()) list.push('discord');
    return list;
  }

  getProvider(platform: GatewayPlatform): any {
    return this.Providers[platform] || null;
  }

  registerProvider(provider: { platform: GatewayPlatform; [key: string]: any }): void {
    const platform = provider?.platform;
    if (platform !== 'telegram' && platform !== 'slack' && platform !== 'discord') {
      throw new Error(`Unsupported gateway provider platform: ${String(platform)}`);
    }
    this.Providers[platform] = provider as any;
    this.hasProviders[platform] = true;
  }

  async sendToPlatform(
    platform: GatewayPlatform,
    targetId: string | number,
    message: string,
    options: Record<string, any> = {}
  ): Promise<any> {
    const provider = this.getProvider(platform);
    if (!provider) {
      throw new Error(`Gateway provider '${platform}' is not configured`);
    }
    if (platform === 'telegram') {
      return provider.sendMessage(message, { ...options, chat_id: targetId });
    }
    if (platform === 'slack') {
      return provider.sendMessage(message, { ...options, channel: String(targetId) });
    }
    return provider.sendMessage(message, { ...options, channel_id: String(targetId) });
  }

  async sendPhotoToPlatform(
    platform: GatewayPlatform,
    targetId: string | number,
    photo: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = ''
  ): Promise<any> {
    const provider = this.getProvider(platform);
    if (!provider) {
      throw new Error(`Gateway provider '${platform}' is not configured`);
    }
    if (typeof provider.sendPhoto === 'function') {
      return provider.sendPhoto(photo, caption, {
        chat_id: targetId,
        channelId: String(targetId),
        channel: String(targetId),
      });
    }
    return this.sendToPlatform(platform, targetId, caption || '[Photo attachment]');
  }

  async sendVoiceToPlatform(
    platform: GatewayPlatform,
    targetId: string | number,
    voice: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption: string = '',
    options: Record<string, any> = {}
  ): Promise<any> {
    const provider = this.getProvider(platform);
    if (!provider) {
      throw new Error(`Gateway provider '${platform}' is not configured`);
    }
    const callOptions = {
      ...options,
      chat_id: targetId,
      channelId: String(targetId),
      channel: String(targetId),
    };
    if (typeof provider.sendVoice === 'function') {
      return provider.sendVoice(voice, caption, callOptions);
    }
    if (typeof provider.sendAudio === 'function') {
      return provider.sendAudio(voice, caption, callOptions);
    }
    return this.sendToPlatform(platform, targetId, caption || '[Voice reply unavailable on this channel]');
  }

  async sendHitlToPlatform(
    platform: GatewayPlatform,
    targetId: string | number,
    interruptId: string,
    message: string,
    locale?: SupportedLocale
  ): Promise<any> {
    const provider = this.getProvider(platform);
    if (!provider) {
      throw new Error(`Gateway provider '${platform}' is not configured`);
    }
    return provider.sendHitlKeyboard(interruptId, message, targetId, locale);
  }

  setHitlHandler(
    handler: (
      approved: boolean,
      interruptId: string,
      userName: string,
      chatId: string | number,
      platform?: GatewayPlatform,
      scope?: 'once' | 'session' | 'always',
      actor?: { userId?: string; userName?: string; platform?: GatewayPlatform; locale?: SupportedLocale }
    ) => Promise<any>
  ): void {
    this._hitlHandler = handler;
  }

  setStopHandler(handler: () => Promise<void> | void): void {
    this._stopHandler = handler;
  }

  private _killSwitchHandler?: (
    sessionId: string,
    userName: string,
    targetId: string | number,
    platform: GatewayPlatform,
    actor?: { userId?: string; userName?: string; platform?: GatewayPlatform; locale?: SupportedLocale }
  ) => Promise<any>;

  setKillSwitchHandler(
    handler: (
      sessionId: string,
      userName: string,
      targetId: string | number,
      platform: GatewayPlatform,
      actor?: { userId?: string; userName?: string; platform?: GatewayPlatform; locale?: SupportedLocale }
    ) => Promise<any>
  ): void {
    this._killSwitchHandler = handler;
  }

  async handleCallbackEvent(event: GatewayCallbackEvent): Promise<any> {
    const { action, gateId, userId, userName, targetId, platform } = event;
    if (action === 'approve') return this.approveGate(gateId, userName);
    if (action === 'reject') return this.rejectGate(gateId, userName);

    if (action === 'kill_switch') {
      if (this._killSwitchHandler) {
        return await this._killSwitchHandler(gateId, userName, targetId, platform, {
          userId,
          userName,
          platform,
          locale: event.locale,
        });
      }
      const trigger = getKillSwitchTrigger();
      if (!trigger) {
        return {
          action: 'kill_switch',
          sessionId: gateId,
          success: false,
          abortedSessions: [],
          liveHooksNotified: 0,
          triggeredAt: new Date().toISOString(),
          error: 'Kill-switch trigger not registered',
          platform,
        };
      }
      const res = await trigger(gateId || undefined, `${platform}-remote-kill-switch:@${userName}`);
      return { action: 'kill_switch', sessionId: gateId, ...res, platform };
    }

    if (
      action === 'hitl_approve' ||
      action === 'hitl_approve_once' ||
      action === 'hitl_approve_session' ||
      action === 'hitl_reject'
    ) {
      const isApproved = action !== 'hitl_reject';
      const resolvedScope: 'once' | 'session' | 'always' | undefined =
        event.scope ||
        (action === 'hitl_approve_once'
          ? 'once'
          : action === 'hitl_approve_session'
            ? 'session'
            : undefined);
      if (this._hitlHandler) {
        return await this._hitlHandler(isApproved, gateId, userName, targetId, platform, resolvedScope, {
          userId,
          userName,
          platform,
          locale: event.locale,
        });
      }
      return { success: true, interruptId: gateId, approved: isApproved, scope: resolvedScope, platform };
    }

    throw new Error(`Unknown callback action: ${action}`);
  }

  async handleTelegramCallback(callback: any): Promise<any> {
    if (!this.hasProviders.telegram || !this.Providers.telegram)
      throw new Error('Telegram is not configured');

    const { action, gateId, userName, chatId } =
      this.Providers.telegram.parseCallback(callback);
    const locale = gatewayLocale(undefined, gatewayChannelLocale('telegram', callback));

    // Verify callback sender authorization
    if (!this.Providers.telegram.isChatAllowed(chatId)) {
      console.warn(`[Telegram Security] Unauthorized callback blocked from chatId: ${chatId} (@${userName})`);
      if (callback.id) {
        await this.Providers.telegram.answerCallbackQuery(callback.id, '⛔ Unauthorized: Approval permission denied.');
      }
      return { success: false, error: 'Unauthorized chatId' };
    }
    console.log(
      'Callback action:',
      action,
      'gateId/interruptId:',
      gateId,
      'user:',
      userName,
    );

    if (callback.id) {
      await this.Providers.telegram.answerCallbackQuery(
        callback.id,
        action === 'kill_switch' ? gatewayLabel(locale, '🛑 Stopping active session...', '🛑 실행을 중단하고 있습니다...') : gatewayLabel(locale, 'Processing action...', '요청을 처리하고 있습니다...'),
      );
    }

    if (
      action === 'kill_switch' ||
      action === 'hitl_approve' ||
      action === 'hitl_approve_once' ||
      action === 'hitl_approve_session' ||
      action === 'hitl_reject'
    ) {
      // Idempotency and cleanup: remove inline keyboard immediately upon callback
      if (callback.message?.message_id && chatId) {
        try {
          await this.Providers.telegram.editMessageReplyMarkup(chatId, callback.message.message_id, { inline_keyboard: [] });
        } catch (markupErr: any) {
          logger.debug(`[Gateway] Telegram inline keyboard cleanup skipped: ${markupErr?.message || markupErr}`);
        }
      }
    }

    return this.handleCallbackEvent({
      platform: 'telegram',
      action,
      gateId,
      userId: String(callback.from?.id || 'unknown'),
      userName,
      targetId: String(chatId),
      locale: gatewayChannelLocale('telegram', callback),
    });
  }

  async getStatus(): Promise<any> {
    const status: any = {
      pid: process.pid,
      telegram: this.hasProviders.telegram ? 'connected' : 'not_configured',
      slack: this.hasProviders.slack ? 'connected' : 'not_configured',
      discord: this.hasProviders.discord ? 'connected' : 'not_configured',
      enabledPlatforms: this.getEnabledPlatforms(),
      ipcAddress: this._ipcSocketPath,
      gates: {
        total: this.store.list().length,
        pending: this.store.list('pending').length,
      },
    };

    if (this.hasProviders.telegram && this.Providers.telegram) {
      try {
        const me = await this.Providers.telegram.getMe();
        status.telegram = 'connected';
        status.botInfo = { username: me.username, id: me.id };
      } catch (error: any) {
        status.telegram = 'error';
        status.telegramError = error.message;
      }
    }

    if (this.hasProviders.slack && this.Providers.slack) {
      try {
        const me = await this.Providers.slack.getMe();
        status.slack = 'connected';
        status.slackBotInfo = { username: me.username, id: me.id, team: me.team };
      } catch (error: any) {
        status.slack = 'error';
        status.slackError = error.message;
      }
    }

    if (this.hasProviders.discord && this.Providers.discord) {
      try {
        const me = await this.Providers.discord.getMe();
        status.discord = 'connected';
        status.discordBotInfo = { username: me.username, id: me.id };
      } catch (error: any) {
        status.discord = 'error';
        status.discordError = error.message;
      }
    }

    return status;
  }
}

export default HarnessGateway;

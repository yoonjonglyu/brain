/**
 * Harness Gateway - Deployment Gate Approval Workflow
 * Windows 및 POSIX 환경을 모두 지원하는 하이브리드 IPC / 데몬 구조
 */

import path from 'path';
import net from 'net';
import fs from 'fs';
import GateStore, { GateRecord } from './gateStore';
import HarnessClient from './harnessClient';
import TelegramProvider from './providers/telegram';
import { findMissingKey } from './utils';

export interface HarnessGatewayOptions {
  dataDir?: string;
  botToken?: string;
  chatId?: string | number;
  apiUrl?: string;
  apiKey?: string;
  ipcSocket?: string;
  [key: string]: any;
}

export class HarnessGateway {
  public store: GateStore;
  public harness: HarnessClient;
  public hasProviders: { telegram: boolean };
  public Providers: { telegram: any };
  private _shutdownHandlers: Array<{ signal: string; handler: () => void }>;
  public _ipcServer: net.Server | null;
  private _options: HarnessGatewayOptions;
  public _ipcSocketPath: string;
  private _hitlHandler?: (approved: boolean, interruptId: string, userName: string, chatId: string | number) => Promise<any>;
  private _stopHandler?: () => Promise<void> | void;

  constructor(options: HarnessGatewayOptions = {}) {
    this.store = new GateStore({ dataDir: options.dataDir });
    this.harness = new HarnessClient(options);
    this.hasProviders = { telegram: !!(options.botToken && options.chatId) };
    this.Providers = { telegram: null };
    this._shutdownHandlers = [];
    this._ipcServer = null;
    this._options = options;

    // 크로스 플랫폼 IPC 주소 설정 (Windows: Named Pipe, POSIX: Unix Domain Socket)
    if (process.platform === 'win32') {
      this._ipcSocketPath = options.ipcSocket || '\\\\.\\pipe\\harness-gateway-sock';
    } else {
      this._ipcSocketPath =
        options.ipcSocket ||
        path.join(options.dataDir || './data/gateway', 'gateway.sock');
    }
    this.initialize();
  }

  initialize(): void {
    if (this.hasProviders.telegram) {
      this.Providers.telegram = new TelegramProvider(this._options);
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
          await this.Providers.telegram.answerCallbackQuery(
            callback.id,
            'Error processing request',
          );
        }
      }
    });
    console.log('Telegram callback query handler registered');
  }

  async close(): Promise<void> {
    if (this.Providers.telegram) {
      try { await this.Providers.telegram.stop(); } catch (_) {}
    }
    if (this._ipcServer) {
      try { this._ipcServer.close(); } catch (_) {}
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
   * Windows Named Pipe 지원 통합 IPC 서버
   */
  startIpcServer(): void {
    if (process.platform !== 'win32' && fs.existsSync(this._ipcSocketPath)) {
      try {
        fs.unlinkSync(this._ipcSocketPath);
      } catch (e) {}
    }

    try {
      this._ipcServer = net.createServer((socket) => {
        let buffer = '';

        socket.on('data', (data) => {
          buffer += data.toString();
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

      this._ipcServer.listen(this._ipcSocketPath, () => {
        console.log(`IPC server listening on ${this._ipcSocketPath}`);
      });

      this._ipcServer.on('error', (err) => {
        console.error('IPC server crash error:', err.message);
      });
    } catch (err: any) {
      console.error('IPC server creation failed:', err.message);
    }
    console.log('[Gateway] IPC Address:', this._ipcSocketPath);
  }

  sendIpcCommand = (action: string, payload: any = {}): Promise<any> => {
    return new Promise((resolve, reject) => {
      const client = net.connect(this._ipcSocketPath, () => {
        client.write(JSON.stringify({ action, payload }) + '\n');
      });

      client.on('data', (data) => {
        try {
          const res = JSON.parse(data.toString().trim());
          resolve(res);
        } catch {
          resolve(data.toString().trim());
        }
        client.end();
      });

      client.on('error', (err) => {
        reject(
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
            success: true,
            message: 'Gateway restart not implemented via IPC',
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
            } catch (_) {}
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
      } catch (e) {}
    }
  }

  watchMessage(
    run: (input: string, msg: any) => Promise<any>,
    command: (cmdInput: string, msg: any) => Promise<any>
  ): void {
    if (this.hasProviders.telegram && this.Providers.telegram) {
      this.Providers.telegram.webhook(run, command);
    } else {
      console.log('cli wait support');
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

    if (this.hasProviders.telegram && this.Providers.telegram) {
      const message = `🚀 *New Deployment Gate Created*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gate.gateId}
*Approver:* ${gate.approver}
${gate.description ? `*Description:* ${gate.description}` : ''}

Awaiting approval...`;
      await this.Providers.telegram.sendApprovalKeyboard(gate.gateId, message);
    }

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

    if (this.hasProviders.telegram && this.Providers.telegram) {
      const message = `✅ *Gate Approved*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Approved By:* ${approvedBy}${comment ? `\n*Comment:* ${comment}` : ''}`;
      await this.Providers.telegram.sendMessage(message);
    }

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

    if (this.hasProviders.telegram && this.Providers.telegram) {
      const message = `❌ *Gate Rejected*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Rejected By:* ${rejectedBy}${reason ? `\n*Reason:* ${reason}` : ''}`;
      await this.Providers.telegram.sendMessage(message);
    }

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

  setHitlHandler(handler: (approved: boolean, interruptId: string, userName: string, chatId: string | number) => Promise<any>): void {
    this._hitlHandler = handler;
  }

  setStopHandler(handler: () => Promise<void> | void): void {
    this._stopHandler = handler;
  }

  async handleTelegramCallback(callback: any): Promise<any> {
    if (!this.hasProviders.telegram || !this.Providers.telegram)
      throw new Error('Telegram is not configured');

    const { action, gateId, userName, chatId } =
      this.Providers.telegram.parseCallback(callback);

    // 콜백 발신자 인가 검증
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
        `Action ${action} processing...`,
      );
    }

    if (action === 'approve') return this.approveGate(gateId, userName);
    if (action === 'reject') return this.rejectGate(gateId, userName);

    if (action === 'hitl_approve' || action === 'hitl_reject') {
      const isApproved = action === 'hitl_approve';

      // 멱등성 및 잔여 버튼 제거: 콜백 즉시 인라인 키보드 제거
      if (callback.message?.message_id && chatId) {
        try {
          await this.Providers.telegram.editMessageReplyMarkup(chatId, callback.message.message_id, { inline_keyboard: [] });
        } catch (_) {}
      }

      if (this._hitlHandler) {
        return await this._hitlHandler(isApproved, gateId, userName, chatId);
      }
      return { success: true, interruptId: gateId, approved: isApproved };
    }

    throw new Error(`Unknown callback action: ${action}`);
  }

  async getStatus(): Promise<any> {
    const status: any = {
      telegram: this.hasProviders.telegram ? 'connected' : 'not_configured',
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

    return status;
  }
}

export default HarnessGateway;
module.exports = HarnessGateway;


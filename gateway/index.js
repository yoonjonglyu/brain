/**
 * Harness Gateway - Deployment Gate Approval Workflow
 * Windows 및 POSIX 환경을 모두 지원하는 하이브리드 IPC / 데몬 구조
 */

'use strict';

const path = require('path');
const net = require('net');
const fs = require('fs');
const GateStore = require('./gateStore');
const HarnessClient = require('./harnessClient');
const TelegramProvider = require('./providers/telegram');
const { findMissingKey } = require('./utils');

class HarnessGateway {
  constructor(options = {}) {
    this.store = new GateStore({ dataDir: options.dataDir });
    this.harness = new HarnessClient(options);
    this.hasProviders = { telegram: !!(options.botToken && options.chatId) };
    this.Providers = { telegram: null };
    this._shutdownHandlers = [];
    this._ipcServer = null;
    this._options = options;

    // 크로스 플랫폼 IPC 주소 설정 (Windows: Named Pipe, POSIX: Unix Domain Socket)
    if (process.platform === 'win32') {
      this._ipcSocketPath = '\\\\.\\pipe\\harness-gateway-sock';
    } else {
      this._ipcSocketPath =
        options.ipcSocket ||
        path.join(options.dataDir || './data/gateway', 'gateway.sock');
    }
    this.initialize();
  }
  initialize() {
    // Telegram
    if (this.hasProviders.telegram) {
      this.Providers.telegram = new TelegramProvider(this._options);
    }
  }

  registerTelegramHandlers() {
    if (!this.hasProviders.telegram) return;
    this.Providers.telegram.initialize();
    this.Providers.telegram.bot.on('callback_query', async (callback) => {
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

  registerShutdown() {
    const shutdown = async (signal) => {
      console.log(`[Gateway] Received ${signal}, shutting down gracefully...`);
      if (this.Providers.telegram) {
        await this.Providers.telegram.stop();
      }
      if (this._ipcServer) {
        this._ipcServer.close();
      }
      process.exit(0);
    };

    ['SIGTERM', 'SIGINT', 'SIGUSR2'].forEach((signal) => {
      const handler = () => shutdown(signal);
      process.on(signal, handler);
      this._shutdownHandlers.push({ signal, handler });
    });
  }

  /**
   * Windows Named Pipe 지원 통합 IPC 서버
   */
  startIpcServer() {
    // POSIX의 경우에만 기존 소켓 파일 청소 (Windows Named Pipe는 파일 청소가 필요 없음)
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
          buffer = lines.pop();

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
        // 서버 에러가 나도 프로세스는 계속 유지
      });
    } catch (err) {
      console.error('IPC server creation failed:', err.message);
      // 서버 생성 실패해도 프로세스는 계속 유지
    }
    console.log('[Gateway] IPC Address:', this._ipcSocketPath);
  }
  // IPC 데몬에게 안전하게 명령을 전달하는 통신 유틸리티
  sendIpcCommand = (action, payload = {}) => {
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
            `Gateway 데몬이 응답하지 않습니다. (시작 상태를 확인하세요): ${err.message}`,
          ),
        );
      });
    });
  };

  async _handleIpcCommand(line, socket) {
    try {
      const command = JSON.parse(line);
      let response;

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
          setTimeout(() => process.exit(0), 100);
          return;
        default:
          response = {
            success: false,
            error: `Unknown action: ${command.action}`,
          };
      }

      socket.write(JSON.stringify(response) + '\n');
    } catch (error) {
      try {
        socket.write(
          JSON.stringify({ success: false, error: error.message }) + '\n',
        );
      } catch (e) {}
    }
  }
  watchMessage(run, command) {
    if (this.hasProviders.telegram) {
      this.Providers.telegram.webhook(run, command);
    } else {
      console.log('cli wait support');
    }
  }

  /**
   * Create a new deployment gate.
   * @param {Object} gateInfo
   * @param {string} gateInfo.gateId
   * @param {string} gateInfo.pipelineName
   * @param {string} gateInfo.stageName
   * @param {string} gateInfo.approver
   * @param {string} [gateInfo.description]
   * @returns {Promise<Object>}
   */
  async createGate(gateInfo) {
    const missing = findMissingKey(gateInfo, [
      'gateId',
      'pipelineName',
      'stageName',
      'approver',
    ]);
    if (missing) throw new Error(`${missing} is required`);

    const gate = {
      ...gateInfo,
      description: gateInfo.description || '',
      status: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.store.write(gate);

    if (this.hasProviders.telegram) {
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

  /**
   * Approve a gate.
   * @param {string} gateId
   * @param {string} approvedBy
   * @param {string} [comment]
   * @returns {Promise<Object>}
   */
  async approveGate(gateId, approvedBy, comment = '') {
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

    if (this.hasProviders.telegram) {
      const message = `✅ *Gate Approved*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Approved By:* ${approvedBy}${comment ? `\n*Comment:* ${comment}` : ''}`;
      await this.Providers.telegram.sendMessage(message);
    }

    return gate;
  }

  /**
   * Reject a gate.
   * @param {string} gateId
   * @param {string} rejectedBy
   * @param {string} [reason]
   * @returns {Promise<Object>}
   */
  async rejectGate(gateId, rejectedBy, reason = '') {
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

    if (this.hasProviders.telegram) {
      const message = `❌ *Gate Rejected*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Rejected By:* ${rejectedBy}${reason ? `\n*Reason:* ${reason}` : ''}`;
      await this.Providers.telegram.sendMessage(message);
    }

    return gate;
  }

  /**
   * Get the status of a gate.
   * @param {string} gateId
   * @returns {Object|null}
   */
  getGateStatus(gateId) {
    return this.store.read(gateId);
  }

  /**
   * List all gates, optionally filtered by status.
   * @param {string} [status]
   * @returns {Object[]}
   */
  listGates(status) {
    return this.store.list(status);
  }

  /**
   * Delete a gate.
   * @param {string} gateId
   * @returns {boolean}
   */
  deleteGate(gateId) {
    return this.store.delete(gateId);
  }

  hasTelegram() {
    return this.hasProviders.telegram && this.Providers.telegram;
  }
  /**
   * Set callback query handler for HITL (Human-In-The-Loop) resume.
   * @param {Function} handler - (action, interruptId, userName, chatId) => Promise<any>
   */
  setHitlHandler(handler) {
    this._hitlHandler = handler;
  }

  /**
   * Handle a Telegram callback query.
   * @param {Object} callback
   * @returns {Promise<Object>}
   */
  async handleTelegramCallback(callback) {
    if (!this.hasProviders.telegram)
      throw new Error('Telegram is not configured');

    const { action, gateId, userName, chatId } =
      this.Providers.telegram.parseCallback(callback);
    console.log(
      'Callback action:',
      action,
      'gateId/interruptId:',
      gateId,
      'user:',
      userName,
    );

    // Answer callback query to remove loading indicator
    if (callback.id) {
      await this.Providers.telegram.answerCallbackQuery(
        callback.id,
        `Action ${action} processing...`,
      );
    }

    if (action === 'approve') return this.approveGate(gateId, userName);
    if (action === 'reject') return this.rejectGate(gateId, userName);

    // HITL Decision Callback
    if (action === 'hitl_approve' || action === 'hitl_reject') {
      const isApproved = action === 'hitl_approve';
      if (this._hitlHandler) {
        return await this._hitlHandler(isApproved, gateId, userName, chatId);
      }
      return { success: true, interruptId: gateId, approved: isApproved };
    }

    throw new Error(`Unknown callback action: ${action}`);
  }

  /**
   * Get gateway status for health checks.
   * @returns {Object}
   */
  async getStatus() {
    const status = {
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
      } catch (error) {
        status.telegram = 'error';
        status.telegramError = error.message;
      }
    }

    return status;
  }
}

module.exports = HarnessGateway;

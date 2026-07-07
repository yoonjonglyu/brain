/**
 * Harness Gateway - Deployment Gate Approval Workflow
 *
 * Supports both Telegram Bot and CLI usage modes.
 * When botToken/chatId are provided, Telegram notifications are sent.
 * Otherwise, operates in headless/CLI-only mode.
 */

'use strict';

const GateStore = require('./gateStore');
const HarnessClient = require('./harnessClient');
const { findMissingKey } = require('./utils');

class HarnessGateway {
  /**
   * @param {Object} options
   * @param {string} [options.botToken] - Telegram bot token (optional for CLI).
   * @param {string} [options.chatId] - Telegram chat ID (optional for CLI).
   * @param {string} [options.apiUrl] - Harness API URL.
   * @param {string} [options.apiKey] - Harness API key.
   * @param {string} [options.dataDir] - Directory for storing gate state data.
   */
  constructor(options = {}) {
    this.store = new GateStore({ dataDir: options.dataDir });
    this.harness = new HarnessClient(options);
    // Lazy-load Telegram only if credentials are provided
    if (options.botToken && options.chatId) {
      const TelegramBot = require('./providers/telegram');
      this.telegram = new TelegramBot(options);
      this._hasTelegram = true;
    } else {
      this.telegram = null;
      this._hasTelegram = false;
    }
  }
  watchMessage(run, command) {
    if(this._hasTelegram){
      this.telegram.webhook(run, command);
    }else {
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
    const missing = findMissingKey(gateInfo, ['gateId', 'pipelineName', 'stageName', 'approver']);
    if (missing) throw new Error(`${missing} is required`);

    const gate = {
      ...gateInfo,
      description: gateInfo.description || '',
      status: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.store.write(gate);

    if (this._hasTelegram) {
      const message = `🚀 *New Deployment Gate Created*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gate.gateId}
*Approver:* ${gate.approver}
${gate.description ? `*Description:* ${gate.description}` : ''}

Awaiting approval...`;
      await this.telegram.sendApprovalKeyboard(gate.gateId, message);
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
    if (gate.status !== 'pending') throw new Error(`Gate ${gateId} is already ${gate.status}`);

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
      await this.harness.resumeExecution(gate.executionId, gate.stageId, 'approve');
    }

    if (this._hasTelegram) {
      const message = `✅ *Gate Approved*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Approved By:* ${approvedBy}${comment ? `\n*Comment:* ${comment}` : ''}`;
      await this.telegram.sendMessage(message);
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
    if (gate.status !== 'pending') throw new Error(`Gate ${gateId} is already ${gate.status}`);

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
      await this.harness.resumeExecution(gate.executionId, gate.stageId, 'reject');
    }

    if (this._hasTelegram) {
      const message = `❌ *Gate Rejected*

*Pipeline:* ${gate.pipelineName}
*Stage:* ${gate.stageName}
*Gate ID:* ${gateId}
*Rejected By:* ${rejectedBy}${reason ? `\n*Reason:* ${reason}` : ''}`;
      await this.telegram.sendMessage(message);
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

  /**
   * Handle a Telegram callback query.
   * @param {Object} callback
   * @returns {Promise<Object>}
   */
  async handleTelegramCallback(callback) {
    if (!this._hasTelegram) throw new Error('Telegram is not configured');
    const { action, gateId, userName } = this.telegram.parseCallback(callback);
    console.log(action, gateId, userName);
    if (callback.id) {
      await this.telegram.answerCallbackQuery(callback.id, `Gate ${action}d`);
    }
    if (action === 'approve') return this.approveGate(gateId, userName);
    if (action === 'reject') return this.rejectGate(gateId, userName);
    throw new Error(`Unknown callback action: ${action}`);
  }
}

module.exports = HarnessGateway;

const { TelegramBot } = require('node-telegram-bot-api');
/**
 * TelegramBotProvider - Thin wrapper around the Telegram Bot API.
 */

('use strict');

/**
 * TelegramBotProvider class for sending messages and handling callbacks.
 */
class TelegramBotProvider {
  /**
   * @param {Object} options
   * @param {string} options.botToken - Telegram bot token.
   * @param {string} options.chatId - Default Telegram chat ID.
   */
  constructor(options = {}) {
    if (!options.botToken) {
      throw new Error('Telegram bot token is required');
    }
    if (!options.chatId) {
      throw new Error('Telegram chatId is required');
    }

    this.botToken = options.botToken;
    this.chatId = options.chatId;
    this.baseUrl = `https://api.telegram.org/bot${this.botToken}`;
    this.bot = null;
  }
  initialize() {
    console.log('[Telegram] Bot initialized with chatId:', this.chatId);
    this.bot = new TelegramBot(this.botToken, { polling: true });
  }

  /**
   * Set handler for regular text messages (non-commands).
   * @param {Function} handler - (text, msg) => Promise<result>
   */
  setMessageHandler(handler) {
    this.onMessage = handler;
  }

  /**
   * Set handler for commands (messages starting with /).
   * @param {Function} handler - (command, msg) => Promise<responseText>
   */
  setCommandHandler(handler) {
    this.onCommand = handler;
  }

  /**
   * Set handler for callback queries (inline buttons).
   * @param {Function} handler - (action, gateId, user) => Promise
   */
  setCallbackHandler(handler) {
    this.onCallback = handler;
  }

  /**
   * Send a text message.
   * @param {string} message - Message text.
   * @param {Object} options - Additional options for the message.
   * @returns {Promise<Object>}
   */
  /**
   * Send a text message (with 4096 character safe chunking).
   * @param {string} message - Message text.
   * @param {Object} options - Additional options for the message.
   * @returns {Promise<Object>}
   */
  async sendMessage(message, options = {}) {
    try {
      const text = typeof message === 'string' ? message : JSON.stringify(message, null, 2);
      const targetChatId = options.chat_id || this.chatId;

      // 텔레그램 단일 메시지 제한 (4096자) 대응 분할 전송
      if (text.length > 4000) {
        const chunks = [];
        for (let i = 0; i < text.length; i += 4000) {
          chunks.push(text.substring(i, i + 4000));
        }
        let lastRes = null;
        for (const chunk of chunks) {
          lastRes = await this._sendSingleMessage(chunk, targetChatId, options);
        }
        return lastRes;
      }

      return await this._sendSingleMessage(text, targetChatId, options);
    } catch (error) {
      throw new Error(`Telegram sendMessage failed: ${error.message}`);
    }
  }

  async _sendSingleMessage(text, chatId, options = {}) {
    const payload = {
      chat_id: chatId,
      text,
      ...options,
    };
    delete payload.chatId;

    const res = await fetch(`${this.baseUrl}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  }

  /**
   * Answer a callback query (removes loading indicator in Telegram).
   * @param {string} callbackQueryId
   * @param {string} [text]
   * @returns {Promise<Object>}
   */
  async answerCallbackQuery(callbackQueryId, text = '') {
    try {
      const res = await fetch(`${this.baseUrl}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: callbackQueryId,
          text,
        }),
      });
      return await res.json();
    } catch (error) {
      throw new Error(`Telegram answerCallbackQuery failed: ${error.message}`);
    }
  }

  /**
   * Send a message with inline approve/reject keyboard.
   * @param {string} gateId
   * @param {string} message
   * @param {string|number} [chatId]
   * @returns {Promise<Object>}
   */
  async sendApprovalKeyboard(gateId, message, chatId = null) {
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '✅ 승인 (Approve)', callback_data: `approve:${gateId}` },
          { text: '❌ 거절 (Reject)', callback_data: `reject:${gateId}` },
        ],
      ],
    };
    return this.sendMessage(message, { chat_id: chatId || this.chatId, reply_markup: replyMarkup });
  }

  /**
   * HITL 작업 승인/거절 인라인 키보드 전송
   * @param {string} interruptId
   * @param {string} message
   * @param {string|number} [chatId]
   * @returns {Promise<Object>}
   */
  async sendHitlKeyboard(interruptId, message, chatId = null) {
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '✅ 작업 승인 (Approve)', callback_data: `hitl_approve:${interruptId}` },
          { text: '❌ 작업 거절 (Reject)', callback_data: `hitl_reject:${interruptId}` },
        ],
      ],
    };
    return this.sendMessage(message, { chat_id: chatId || this.chatId, reply_markup: replyMarkup });
  }

  /**
   * Parse a callback query into a structured action object.
   * @param {Object} callback - Telegram callback query.
   * @returns {{action:string, gateId:string, userId:string, userName:string, chatId:string|number}}
   */
  parseCallback(callback) {
    const data = callback.data || '';
    const [action, gateId] = data.split(':');
    const userId = callback.from ? callback.from.id.toString() : 'unknown';
    const userName = callback.from
      ? callback.from.username || `User#${userId}`
      : 'Unknown';
    const chatId = callback.message?.chat?.id || this.chatId;
    return { action, gateId, userId, userName, chatId };
  }

  /**
   * Get bot info for health checks.
   * @returns {Promise<Object>}
   */
  async getMe() {
    return await this.bot.getMe();
  }

  /**
   * Stop the bot polling gracefully.
   * @returns {Promise<void>}
   */
  async stop() {
    if (!this.bot) {
      throw new Error('Telegram bot is not initialized. Call initialize() first.');
    }
    console.log('[Telegram] Stopping bot polling...');
    await this.bot.stopPolling();
    console.log('[Telegram] Bot stopped');
  }

  /**
   * Webhook handler for incoming messages (v2.0 architecture).
   * @param {Function} run - (text, msg) => Promise<{ output: string, stats?: Object, interrupted?: boolean, interruptId?: string }>
   * @param {Function} command - (cmdText, msg) => Promise<string|Object>
   */
  webhook(run, command) {
    if (!this.bot) {
      throw new Error('Telegram bot is not initialized. Call initialize() first.');
    }
    this.bot.on('message', async (msg) => {
      if (!msg.text) return;
      const chatId = msg.chat.id;

      try {
        if (msg.text.startsWith('/')) {
          const cmdRes = await command(msg.text, msg);
          const replyText = typeof cmdRes === 'string' ? cmdRes : (cmdRes.output || cmdRes.message || JSON.stringify(cmdRes));
          await this.sendMessage(replyText, { chat_id: chatId });
          return;
        }

        // 일반 메시지 추론 루프 실행
        await this.sendMessage('🤔 에이전트가 사고 및 분석 중입니다...', { chat_id: chatId });
        const res = await run(msg.text, msg);

        if (res.interrupted) {
          await this.sendHitlKeyboard(
            res.interruptId,
            `⏸️ [인간 개입 필요 (HITL)]\n${res.output}\n\n위 작업을 승인하시겠습니까?`,
            chatId,
          );
          return;
        }

        const outputText = res.output || res.error || '응답이 없습니다.';
        await this.sendMessage(outputText, { chat_id: chatId });
      } catch (err) {
        console.error('[Telegram] Message handling failed:', err);
        await this.sendMessage(`❌ 처리 오류: ${err.message}`, { chat_id: chatId });
      }
    });
  }
}

module.exports = TelegramBotProvider;

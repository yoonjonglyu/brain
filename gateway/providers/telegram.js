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
  async sendMessage(message, options = {}) {
    try {
      const res = await fetch(`${this.baseUrl}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.chatId,
          text: message,
          ...options,
        }),
      });
      return await res.json();
    } catch (error) {
      throw new Error(`Telegram sendMessage failed: ${error.message}`);
    }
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
   * @returns {Promise<Object>}
   */
  async sendApprovalKeyboard(gateId, message) {
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '✅ Approve', callback_data: `approve:${gateId}` },
          { text: '❌ Reject', callback_data: `reject:${gateId}` },
        ],
      ],
    };
    return this.sendMessage(message, { reply_markup: replyMarkup });
  }

  /**
   * Parse a callback query into a structured action object.
   * @param {Object} callback - Telegram callback query.
   * @returns {{action:string, gateId:string, userId:string, userName:string}}
   */
  parseCallback(callback) {
    const data = callback.data || '';
    const [action, gateId] = data.split(':');
    const userId = callback.from ? callback.from.id.toString() : 'unknown';
    const userName = callback.from
      ? callback.from.username || `User#${userId}`
      : 'Unknown';
    return { action, gateId, userId, userName };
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
   * Webhook handler for incoming messages (legacy compatibility).
   * @param {Function} run - Handler for regular messages
   * @param {Function} command - Handler for commands
   */
  webhook(run, command) {
    if (!this.bot) {
      throw new Error('Telegram bot is not initialized. Call initialize() first.');
    }
    this.bot.on('message', async (msg) => {
      if (msg.text && msg.text.startsWith('/')) {
        const result = await command(msg.text);
        await this.sendMessage(result);
        return;
      }
      const { result } = await run(msg.text);
      await this.sendMessage(
        result.status === 'completed' ? result.output : result.error,
      );
    });
  }
}

module.exports = TelegramBotProvider;

const { TelegramBot } = require('node-telegram-bot-api');
/**
 * TelegramBot - Thin wrapper around the Telegram Bot API.
 */

('use strict');

/**
 * TelegramBot class for sending messages and handling callbacks.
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
      throw new Error('Telegram chat ID is required');
    }

    this.botToken = options.botToken;
    this.chatId = options.chatId;
    this.baseUrl = `https://api.telegram.org/bot${this.botToken}`;
    this.bot = new TelegramBot(this.botToken, { polling: true });
  }
  webhook(run, command) {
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
}

module.exports = TelegramBotProvider;

/**
 * TelegramBotProvider - Thin wrapper around the Telegram Bot API.
 */

export interface TelegramOptions {
  botToken?: string;
  chatId?: string | number;
  allowedChatIds?: (string | number)[] | string;
  [key: string]: any;
}

export class TelegramBotProvider {
  public botToken: string;
  public chatId: string | number;
  public allowedChatIds: Set<string>;
  public baseUrl: string;
  public bot: any = null;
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

    this.botToken = options.botToken;
    this.chatId = options.chatId;
    const rawAllowed = options.allowedChatIds;
    let allowed: (string | number)[] = [];
    if (Array.isArray(rawAllowed)) {
      allowed = rawAllowed;
    } else if (typeof rawAllowed === 'string') {
      allowed = rawAllowed.split(',').map((s: string) => s.trim()).filter(Boolean);
    } else {
      allowed = [options.chatId];
    }
    this.allowedChatIds = new Set(allowed.filter(Boolean).map(String));
    this.baseUrl = `https://api.telegram.org/bot${this.botToken}`;
    this.bot = null;
  }

  isChatAllowed(chatId: string | number): boolean {
    if (this.allowedChatIds.size === 0) return true;
    return this.allowedChatIds.has(String(chatId));
  }

  initialize(): void {
    console.log('[Telegram] Bot initialized with chatId:', this.chatId);
    const TelegramBot = require('node-telegram-bot-api');
    const BotClass = TelegramBot.TelegramBot || TelegramBot;
    this.bot = new BotClass(this.botToken, { polling: true });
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

      if (text.length > 4000) {
        const chunks: string[] = [];
        for (let i = 0; i < text.length; i += 4000) {
          chunks.push(text.substring(i, i + 4000));
        }
        let lastRes: any = null;
        for (let idx = 0; idx < chunks.length; idx++) {
          const isLast = idx === chunks.length - 1;
          const chunkOpts = isLast ? options : { ...options, reply_markup: undefined };
          if (!isLast) delete chunkOpts.reply_markup;
          lastRes = await this._sendSingleMessage(chunks[idx], targetChatId, chunkOpts);
        }
        return lastRes;
      }

      return await this._sendSingleMessage(text, targetChatId, options);
    } catch (error: any) {
      throw new Error(`Telegram sendMessage failed: ${error.message}`);
    }
  }

  async _sendSingleMessage(text: string, chatId: string | number, options: Record<string, any> = {}): Promise<any> {
    const payload: any = {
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
    const data: any = await res.json();

    // Markdown/HTML 엔티티 파싱 오류(400) 발생 시 평문(Plain Text)으로 자동 폴백 재전송
    if (data && data.ok === false && data.error_code === 400 && payload.parse_mode) {
      const fallbackPayload = { ...payload };
      delete fallbackPayload.parse_mode;
      const retryRes = await fetch(`${this.baseUrl}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fallbackPayload),
      });
      return await retryRes.json();
    }

    return data;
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
      });
      return await res.json();
    } catch (error: any) {
      console.warn(`[TelegramProvider] editMessageReplyMarkup failed: ${error.message}`);
    }
  }

  async editMessageText(chatId: string | number, messageId: number, text: string, options: Record<string, any> = {}): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId,
          text,
          ...options,
        }),
      });
      return await res.json();
    } catch (error: any) {
      console.warn(`[TelegramProvider] editMessageText failed: ${error.message}`);
    }
  }

  async sendApprovalKeyboard(gateId: string, message: string, chatId: string | number | null = null): Promise<any> {
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '✅ Approve', callback_data: `approve:${gateId}` },
          { text: '❌ Reject', callback_data: `reject:${gateId}` },
        ],
      ],
    };
    return this.sendMessage(message, { chat_id: chatId || this.chatId, reply_markup: replyMarkup });
  }

  async sendHitlKeyboard(interruptId: string, message: string, chatId: string | number | null = null): Promise<any> {
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '✅ Approve Action', callback_data: `hitl_approve:${interruptId}` },
          { text: '❌ Reject Action', callback_data: `hitl_reject:${interruptId}` },
        ],
      ],
    };
    return this.sendMessage(message, { chat_id: chatId || this.chatId, reply_markup: replyMarkup });
  }

  parseCallback(callback: any): { action: string; gateId: string; userId: string; userName: string; chatId: string | number } {
    const data = String(callback.data || '');
    const colonIdx = data.indexOf(':');
    const action = colonIdx >= 0 ? data.slice(0, colonIdx) : data;
    const gateId = colonIdx >= 0 ? data.slice(colonIdx + 1) : '';
    const userId = callback.from ? callback.from.id.toString() : 'unknown';
    const userName = callback.from
      ? callback.from.username || `User#${userId}`
      : 'Unknown';
    const chatId = callback.message?.chat?.id || this.chatId;
    return { action, gateId, userId, userName, chatId };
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
      if (!msg.text) return;
      const chatId = msg.chat.id;

      // 발신자 인가 검증 (chatId 화이트리스트)
      if (!this.isChatAllowed(chatId)) {
        console.warn(`[Telegram Security] Unauthorized access attempt blocked from chatId: ${chatId} (@${msg.from?.username || 'unknown'})`);
        await this.sendMessage('⛔ Access Denied: Unauthorized chatId. Please request an administrator to whitelist your chatId.', { chat_id: chatId });
        return;
      }

      try {
        if (msg.text.startsWith('/')) {
          const cmdRes = await command(msg.text, msg);
          const replyText = typeof cmdRes === 'string' ? cmdRes : (cmdRes.output || cmdRes.message || JSON.stringify(cmdRes));
          await this.sendMessage(replyText, { chat_id: chatId });
          return;
        }

        await this.sendMessage('🤔 Agent is reasoning and processing...', { chat_id: chatId });
        const res = await run(msg.text, msg);

        if (res.interrupted) {
          let hitlMsg = `⏸️ [Human-In-The-Loop Approval Required (HITL)]\n${res.output}\n\nDo you approve executing this action?`;
          try {
            const { formatHitlRequestMessage } = require('../../modules/tasks/assistant');
            hitlMsg = formatHitlRequestMessage('Interactive Session', res.interruptId, res.interruptPayload);
          } catch (_) {}
          await this.sendHitlKeyboard(res.interruptId, hitlMsg, chatId);
          return;
        }

        const outputText = res.output || res.error || 'No response generated.';
        await this.sendMessage(outputText, { chat_id: chatId });
      } catch (err: any) {
        console.error('[Telegram] Message handling failed:', err);
        await this.sendMessage(`❌ Execution error: ${err.message}`, { chat_id: chatId });
      }
    });
  }
}

export default TelegramBotProvider;
module.exports = TelegramBotProvider;

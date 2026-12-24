// src/gateway/progress-updater.ts
// Debounced Live Progress Message Updater with Remote Kill-Switch Support for Gateway Channels

import { gatewayLabel, gatewayLocale } from './locale.js';
import type { SupportedLocale } from '../infra/i18n/index.js';

export interface ProgressMessageMeta {
  showKillSwitch?: boolean;
  sessionId?: string;
}

export interface ProgressUpdaterOptions {
  locale?: SupportedLocale;
  minIntervalMs?: number;
  killSwitchSessionId?: string;
  sendMessage: (text: string, meta?: ProgressMessageMeta) => Promise<string | number | null>;
  updateMessage: (messageId: string | number, text: string, meta?: ProgressMessageMeta) => Promise<any>;
  deleteMessage?: (messageId: string | number) => Promise<void>;
  sendTyping?: () => Promise<void>;
}

export class GatewayProgressStreamer {
  private locale: SupportedLocale;
  private minIntervalMs: number;
  private killSwitchSessionId?: string;
  private sendMessage: (text: string, meta?: ProgressMessageMeta) => Promise<string | number | null>;
  private updateMessage: (messageId: string | number, text: string, meta?: ProgressMessageMeta) => Promise<any>;
  private deleteMessage?: (messageId: string | number) => Promise<void>;
  private sendTyping?: () => Promise<void>;
  private messageId: string | number | null = null;
  private lastFlushAt: number = 0;
  private steps: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private typingTimer: NodeJS.Timeout | null = null;
  private closed: boolean = false;
  private startPromise: Promise<void> | null = null;
  private lastSentBody: string = '';

  constructor(options: ProgressUpdaterOptions) {
    this.locale = options.locale ?? gatewayLocale();
    this.minIntervalMs = Math.max(200, options.minIntervalMs ?? 1200);
    this.killSwitchSessionId = options.killSwitchSessionId;
    this.sendMessage = options.sendMessage;
    this.updateMessage = options.updateMessage;
    this.deleteMessage = options.deleteMessage;
    this.sendTyping = options.sendTyping;
  }

  private _activeMeta(): ProgressMessageMeta | undefined {
    if (!this.killSwitchSessionId) return undefined;
    return { showKillSwitch: true, sessionId: this.killSwitchSessionId };
  }

  public startTyping(): void {
    if (this.closed || !this.sendTyping || this.typingTimer) return;
    void this.sendTyping().catch(() => {});
    this.typingTimer = setInterval(() => {
      if (!this.closed && this.sendTyping) {
        void this.sendTyping().catch(() => {});
      }
    }, 4000);
    if (typeof this.typingTimer.unref === 'function') {
      this.typingTimer.unref();
    }
  }

  public stopTyping(): void {
    if (this.typingTimer) {
      clearInterval(this.typingTimer);
      this.typingTimer = null;
    }
  }

  public async start(initialText?: string): Promise<void> {
    if (this.closed || this.messageId !== null) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = (async () => {
      try {
        this.messageId = await this.sendMessage(initialText ?? gatewayLabel(this.locale, '⏳ Analyzing your request...', '⏳ 요청을 분석하고 있습니다...'), this._activeMeta());
        this.lastFlushAt = Date.now();
      } catch {
        this.messageId = null;
      } finally {
        this.startPromise = null;
      }
    })();
    return this.startPromise;
  }

  public async pushStep(label: string): Promise<void> {
    if (this.closed || !label) return;
    const clean = label.trim();
    if (!clean) return;
    const changed = this.steps[this.steps.length - 1] !== clean;
    if (changed) {
      this.steps.push(clean);
      if (this.steps.length > 6) {
        this.steps = this.steps.slice(-6);
      }
    }
    if (!changed && this.lastSentBody) return;

    const now = Date.now();
    const elapsed = now - this.lastFlushAt;
    if (elapsed >= this.minIntervalMs) {
      await this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.flush().catch(() => {});
      }, this.minIntervalMs - elapsed);
    }
  }

  public async flush(): Promise<void> {
    if (this.closed || this.messageId === null || this.steps.length === 0) return;
    const body = `${gatewayLabel(this.locale, '⏳ In Progress...', '⏳ 진행 중...')}\n${this.steps.map((s, i) => `${i === this.steps.length - 1 ? '▶️' : '✅'} ${s}`).join('\n')}`;
    if (body === this.lastSentBody) return;
    try {
      const res = await this.updateMessage(this.messageId, body, this._activeMeta());
      if (
        res &&
        res.ok === false &&
        /message to edit not found|MESSAGE_ID_INVALID|not Found/i.test(String(res.description || ''))
      ) {
        this.messageId = null;
        if (this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        return;
      }
      this.lastSentBody = body;
      this.lastFlushAt = Date.now();
    } catch {}
  }

  public async finish(summaryText?: string): Promise<void> {
    this.closed = true;
    this.stopTyping();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.startPromise) {
      await this.startPromise.catch(() => {});
    }
    if (this.messageId !== null) {
      if (summaryText && summaryText !== this.lastSentBody) {
        try {
          await this.updateMessage(
            this.messageId,
            summaryText,
            this.killSwitchSessionId ? { showKillSwitch: false, sessionId: this.killSwitchSessionId } : undefined
          );
          this.lastSentBody = summaryText;
        } catch {}
      } else if (!summaryText && this.deleteMessage) {
        try {
          await this.deleteMessage(this.messageId);
        } catch {}
      }
      this.messageId = null;
    }
  }
}

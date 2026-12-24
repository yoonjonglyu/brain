// src/cli/ui.ts
// Brain Personal AGI (J.A.R.V.I.S.) Modern Terminal UI Engine

import { configuredLocale } from '../infra/i18n/session-locale.js';
import type { SupportedLocale } from '../infra/i18n/index.js';
import { PACKAGE_VERSION } from '../infra/version.js';
import { DEFAULT_MODEL_ID } from '../core/seeds/index.js';

export class ModernUI {
  public presentationLocale: SupportedLocale = configuredLocale();
  private label(en: string, ko: string): string { return this.presentationLocale === 'ko' ? ko : en; }

  // ANSI 256-Color & Style Tokens (Brain J.A.R.V.I.S. Palette)
  public colors: Record<string, string> = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    italic: '\x1b[3m',
    underline: '\x1b[4m',

    // Brand Colors
    coral: '\x1b[38;5;209m',      // Warm Coral Accent
    amber: '\x1b[38;5;215m',      // Arc Gold/Amber
    purple: '\x1b[38;5;141m',     // Neural Violet
    cyan: '\x1b[38;5;75m',        // Cool Cyan
    emerald: '\x1b[38;5;114m',    // Success Green
    rose: '\x1b[38;5;203m',       // Error Red
    slate: '\x1b[38;5;244m',      // Muted Gray
    darkSlate: '\x1b[38;5;238m',  // Subtle Borders
    codeBg: '\x1b[48;5;236m',     // Code Block Background
    white: '\x1b[38;5;255m',
  };

  color(text: string, colorName: string): string {
    const code = this.colors[colorName] || '';
    return `${code}${text}${this.colors.reset}`;
  }

  /**
   * Startup header banner (Brain Personal AGI / J.A.R.V.I.S. terminal header)
   */
  printWelcome(sessionInfo: Record<string, any> = {}, commands: any = null): void {
    const model = sessionInfo.model || DEFAULT_MODEL_ID;
    const profile = sessionInfo.profile || 'developer';
    const width = 64;

    const top = `╭${'─'.repeat(width - 2)}╮`;
    const bottom = `╰${'─'.repeat(width - 2)}╯`;
    const titleSuffix = ` • Personal AGI Core v${PACKAGE_VERSION}`;

    console.log('');
    console.log(this.color(top, 'darkSlate'));
    console.log(
      this.color('│ ', 'darkSlate') +
      this.color('🧠 BRAIN', 'coral') +
      this.color(titleSuffix, 'slate') +
      ' '.repeat(Math.max(1, width - 12 - titleSuffix.length)) +
      this.color('│', 'darkSlate')
    );
    console.log(
      this.color('│ ', 'darkSlate') +
      this.color(`${this.label('Model', '모델')}: ${model}`, 'amber') +
      this.color(' │ ', 'darkSlate') +
      this.color(`${this.label('Profile', '프로필')}: ${profile}`, 'cyan') +
      ' '.repeat(Math.max(1, width - 16 - model.length - profile.length)) +
      this.color('│', 'darkSlate')
    );
    console.log(
      this.color('│ ', 'darkSlate') +
      this.color(this.label('Type /help for slash commands, exit to quit', '명령어 /help · 종료 exit'), 'slate') +
      ' '.repeat(Math.max(1, width - 46)) +
      this.color('│', 'darkSlate')
    );
    console.log(this.color(bottom, 'darkSlate'));
    console.log('');
  }

  /**
   * Generate prompt string
   */
  formatPrompt(session: any): string {
    const model = session?.context?.model || session?.context?.activeModel || 'gemma4-26b';
    const profile = session?.profile?.profileId || 'chat';
    return (
      this.color('●', 'coral') +
      ' ' +
      this.color('Brain', 'bold') +
      ' ' +
      this.color(`(${profile})`, 'slate') +
      ' ' +
      this.color('❯', 'cyan') +
      ' '
    );
  }

  // Spinner state
  private _spinnerTimer: NodeJS.Timeout | null = null;
  private _spinnerIndex: number = 0;
  private _spinnerFrames: string[] = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  private _spinnerStartTime: number = 0;
  private _spinnerMessage: string = '';

  /**
   * Start real-time rotating animation spinner
   */
  startSpinner(message: string = 'Thinking...'): void {
    if (this._spinnerTimer) {
      clearInterval(this._spinnerTimer);
    }

    this._spinnerMessage = message;
    this._spinnerStartTime = Date.now();
    this._spinnerIndex = 0;

    const render = () => {
      const frame = this._spinnerFrames[this._spinnerIndex];
      const elapsed = ((Date.now() - this._spinnerStartTime) / 1000).toFixed(1);
      const output =
        `\r  ${this.color(frame, 'amber')} ` +
        `${this.color(this._spinnerMessage, 'slate')} ` +
        `${this.color(`(${elapsed}s)`, 'dim')}  `;

      try {
        process.stdout.write(output);
      } catch (_) {}

      this._spinnerIndex = (this._spinnerIndex + 1) % this._spinnerFrames.length;
    };

    render();
    this._spinnerTimer = setInterval(render, 80);
  }

  /**
   * Dynamically update progress message while keeping the spinner running
   */
  updateSpinner(message: string): void {
    if (message) {
      this._spinnerMessage = message;
    }
  }

  /**
   * Stop spinner and clear the current line
   */
  stopSpinner(): void {
    if (this._spinnerTimer) {
      clearInterval(this._spinnerTimer);
      this._spinnerTimer = null;
    }
    try {
      process.stdout.write('\r' + ' '.repeat(80) + '\r');
    } catch (_) {}
  }

  printThinking(message: string = 'Thinking...'): void {
    this.startSpinner(message);
  }

  clearThinking(): void {
    this.stopSpinner();
  }

  /**
   * Tool execution indicator banner
   */
  printToolCall(skill: string, functionName: string, args: Record<string, any> = {}): void {
    this.stopSpinner();
    const argsSummary = Object.keys(args).length > 0 ? ` (${JSON.stringify(args).slice(0, 50)}...)` : '';
    console.log(
      this.color('  ⚡ [Tool] ', 'purple') +
      this.color(`${skill}.${functionName}`, 'bold') +
      this.color(argsSummary, 'slate')
    );
  }

  printToolResult(skill: string, functionName: string, success: boolean = true, summary: string = ''): void {
    this.stopSpinner();
    const icon = success ? this.color('✔', 'emerald') : this.color('✖', 'rose');
    console.log(
      `  ${icon} ` +
      this.color(`${skill}.${functionName} finished`, 'slate') +
      (summary ? this.color(`: ${summary.slice(0, 60)}`, 'dim') : '')
    );
  }

  /**
   * Print general message
   */
  printMessage(msg: string, type: 'info' | 'success' | 'error' | 'warn' | 'thinking' = 'info'): void {
    const prefixes: Record<string, string> = {
      info: this.color('ℹ ', 'cyan'),
      success: this.color('✔ ', 'emerald'),
      error: this.color('✖ ', 'rose'),
      warn: this.color('⚠ ', 'amber'),
      thinking: this.color('⠋ ', 'amber'),
    };
    console.log(`${prefixes[type] || ''}${msg}`);
  }

  /**
   * Lightweight terminal markdown formatter
   */
  formatMarkdown(text: string): string {
    if (!text || typeof text !== 'string') return '';

    return text
      // Headers (### Header -> Bold Cyan, ## Header -> Bold Coral)
      .replace(/^### (.*$)/gim, (_, p1) => `\n${this.color(p1, 'cyan')}`)
      .replace(/^## (.*$)/gim, (_, p1) => `\n${this.color(p1, 'coral')}`)
      .replace(/^# (.*$)/gim, (_, p1) => `\n${this.color(p1, 'amber')}`)
      // Bold (**text** -> Bold)
      .replace(/\*\*(.*?)\*\*/g, (_, p1) => this.color(p1, 'bold'))
      // Inline Code (`code` -> Amber)
      .replace(/`([^`]+)`/g, (_, p1) => this.color(p1, 'amber'))
      // Bullet points
      .replace(/^[*-] (.*$)/gim, (_, p1) => `  ${this.color('•', 'cyan')} ${p1}`)
      // Numbered lists
      .replace(/^(\d+)\. (.*$)/gim, (_, num, p1) => `  ${this.color(`${num}.`, 'coral')} ${p1}`);
  }

  /**
   * Print assistant execution result (Brain terminal style)
   */
  printExecutionResult(result: any): void {
    this.clearThinking();

    if (result.status === 'completed') {
      const cleanOutput = typeof result.output === 'string'
        ? result.output.replace(/\n\n---\n(?:⚡\s*)?API Calls: \d+ \| [^\n]+$/g, '').trim()
        : String(result.output || '');
      const formatted = this.formatMarkdown(cleanOutput);
      console.log(formatted);

      // Bottom meta stats (muted gray)
      if (result.stats && (result.stats.tokens || result.stats.apiCalls)) {
        const s = result.stats;
        const total = (s.tokens || 0).toLocaleString();
        const inTokens = (s.promptTokens || 0).toLocaleString();
        const outTokens = (s.completionTokens || 0).toLocaleString();
        const calls = s.apiCalls || 1;

        console.log('');
        console.log(
          this.color('  ─── ', 'darkSlate') +
          this.color(`⚡ ${calls} call${calls > 1 ? 's' : ''}`, 'slate') +
          this.color(' • ', 'darkSlate') +
          this.color(`🪙 ${total} tokens`, 'slate') +
          this.color(` (in: ${inTokens}, out: ${outTokens})`, 'dim') +
          this.color(' ───', 'darkSlate')
        );
      }
    } else if (result.status === 'interrupted') {
      // HITL pause banner (interactive approval modal)
      console.log('');
      console.log(this.color('╭── ⏸️ Human-In-The-Loop Approval Required ─────────────────────╮', 'amber'));
      console.log(this.color('│ ', 'amber') + this.color(this.label('Tier 4 Critical Action was paused for user verification.', 'Tier 4 중요 작업은 사용자 확인을 위해 중단되었습니다.'), 'bold'));
      console.log(this.color('│ ', 'amber') + this.color(result.output || this.label('Review the action before proceeding.', '진행 전에 작업을 확인하세요.'), 'slate'));
      console.log(this.color('│ ', 'amber') + this.color(this.label('Commands: /approve [once|session|always]  |  /reject [reason]  |  /yolo', '명령: /approve [once|session|always]  |  /reject [reason]  |  /yolo'), 'cyan'));
      console.log(this.color('╰───────────────────────────────────────────────────────────────╯', 'amber'));
    } else {
      console.log('');
      console.log(
        this.color(this.label('✖ Error: ', '✖ 오류: '), 'rose') +
        this.color(result.error || result.output || this.label('Unknown execution failure', '알 수 없는 실행 오류'), 'rose')
      );
    }
    console.log('');
  }

  /**
   * Display session list
   */
  printSessions(sessions: any): void {
    if (!sessions || (Array.isArray(sessions) && sessions.length === 0)) {
      console.log(this.color(this.label('No available sessions.', '사용 가능한 세션이 없습니다.'), 'slate'));
      return;
    }
    console.log(this.color(this.label('📂 Available Sessions:', '📂 사용 가능한 세션:'), 'coral'));
    const sessionList = Array.isArray(sessions) ? sessions : [sessions];
    sessionList.forEach((s, i) => {
      console.log(`  ${this.color(String(i + 1) + '.', 'cyan')} ${s}`);
    });
    console.log('');
  }

  /**
   * Display profile and template configuration
   */
  printProfilesAndTemplates(profiles: any, templates: any, activeTask: any): void {
    console.log('');
    console.log(this.color('📋 Current Profile Configuration:', 'coral'));
    console.log(`  ${this.color('Profiles:', 'slate')}  ${Array.isArray(profiles) ? profiles.join(', ') : profiles || 'None'}`);
    console.log(`  ${this.color('Templates:', 'slate')} ${Array.isArray(templates) ? templates.join(', ') : templates || 'None'}`);
    console.log(`  ${this.color('Plan Mode:', 'slate')} ${activeTask ? this.color('Active', 'emerald') : this.color('Inactive', 'slate')}`);
    console.log('');
  }
}

const defaultUI = new ModernUI();
export default defaultUI;

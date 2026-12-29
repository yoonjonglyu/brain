import { cliLabel } from './locale-messages.js';
// src/commands/registry.ts

import { Registry } from '../kernel/registry.js';
import { kernelCommandRegistry } from '../kernel/command-registry.js';
import type { SlashCommandHandler } from './types.js';

export class CommandRegistry extends Registry<SlashCommandHandler> {
  private readonly _backing: Registry<SlashCommandHandler> | null;

  constructor(backing?: Registry<SlashCommandHandler>) {
    super('slash-commands');
    this._backing = backing ?? null;
  }

  override register(item: SlashCommandHandler, overwrite = false): this {
    if (this._backing) {
      this._backing.register(item, overwrite);
      return this;
    }
    return super.register(item, overwrite);
  }

  override unregister(name: string): boolean {
    return this._backing ? this._backing.unregister(name) : super.unregister(name);
  }

  override get(nameOrAlias: string): SlashCommandHandler | undefined {
    return this._backing ? this._backing.get(nameOrAlias) : super.get(nameOrAlias);
  }

  override has(nameOrAlias: string): boolean {
    return this._backing ? this._backing.has(nameOrAlias) : super.has(nameOrAlias);
  }

  override list(): SlashCommandHandler[] {
    return this._backing ? this._backing.list() : super.list();
  }

  override clear(): void {
    if (this._backing) this._backing.clear();
    else super.clear();
  }

  override get size(): number {
    return this._backing ? this._backing.size : super.size;
  }

  generateHelpText(): string {
    const categories: Record<string, SlashCommandHandler[]> = {
      system: [],
      model: [],
      task: [],
      memory: [],
      session: [],
      tools: [],
      plugin: [],
    };

    for (const cmd of this.list()) {
      const cat = cmd.category || 'system';
      if (!categories[cat]) categories[cat] = [];
      categories[cat].push(cmd);
    }

    const lines: string[] = [cliLabel('=== Brain Agent Commands ===\n', '=== Brain 에이전트 명령 ===\n')];

    const catLabels: Record<string, string> = {
      system: cliLabel('⚙️ System & Environment', '⚙️ 시스템 및 환경'),
      model: cliLabel('🧠 Model & Presets', '🧠 모델 및 프리셋'),
      task: cliLabel('📋 Tasks & Automation', '📋 작업 및 자동화'),
      memory: cliLabel('💾 Memory & Chronicle', '💾 메모리 및 기록'),
      session: cliLabel('📂 Workspace & Session', '📂 작업 영역 및 세션'),
      tools: cliLabel('🛠️ Skills & Ecosystem', '🛠️ 스킬 및 생태계'),
      plugin: cliLabel('🔌 Plugins', '🔌 플러그인'),
    };

    for (const [cat, label] of Object.entries(catLabels)) {
      const list = categories[cat];
      if (list && list.length > 0) {
        lines.push(`${label}:`);
        for (const item of list) {
          const aliasText = item.aliases && item.aliases.length > 0 ? ` (${item.aliases.map((a) => `/${a}`).join(', ')})` : '';
          const usageText = item.usage ? ` ${item.usage}` : '';
          lines.push(`  • /${item.name}${aliasText}${usageText} - ${item.description}`);
        }
        lines.push('');
      }
    }

    return lines.join('\n').trim();
  }
}

export const commandRegistry = new CommandRegistry(kernelCommandRegistry);
export default commandRegistry;

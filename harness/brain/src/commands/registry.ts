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

  override subscribe(listener: () => void): () => void {
    return this._backing ? this._backing.subscribe(listener) : super.subscribe(listener);
  }

  override register(item: SlashCommandHandler, overwrite = false, ownerId?: string): this {
    if (this._backing) {
      this._backing.register(item, overwrite, ownerId);
      return this;
    }
    return super.register(item, overwrite, ownerId);
  }

  override unregister(name: string, expectedOwnerId?: string): boolean {
    return this._backing ? this._backing.unregister(name, expectedOwnerId) : super.unregister(name, expectedOwnerId);
  }

  override getOwner(nameOrAlias: string): string | undefined {
    return this._backing ? this._backing.getOwner(nameOrAlias) : super.getOwner(nameOrAlias);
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

  describeCommand(nameOrAlias: string): string | undefined {
    const command = this.get(nameOrAlias.replace(/^\/+/, ''));
    if (!command) return undefined;
    if (command.renderHelp) return command.renderHelp();
    const aliases = command.aliases?.length
      ? ` (${cliLabel('aliases', '별칭')}: ${command.aliases.map(a => `/${a}`).join(', ')})` : '';
    return [
      `=== 📘 ${cliLabel('Command', '명령')}: /${command.name}${aliases} ===`,
      `• ${cliLabel('Category', '분류')}: ${command.category}`,
      ...(command.usage ? [`• ${cliLabel('Usage', '사용법')}: /${command.name} ${command.usage}`] : []),
      `• ${cliLabel('Description', '설명')}: ${cliLabel(command.description, command.descriptionKo || command.description)}`,
      ...(command.examples || []).map(example => `  /${command.name} ${example}`),
    ].join('\n');
  }

  generateHelpText(prefix = '/'): string {
    const groups = [
      { categories: ['system'], label: cliLabel('[1. ⚙️ Quick Setup & Modes (Recommended)]', '[1. ⚙️ 빠른 설정 및 모드 (권장)]') },
      { categories: ['model', 'tools', 'plugin'], label: cliLabel('[2. 🛠️ Advanced Developer Settings (Custom)]', '[2. 🛠️ 고급 개발자 설정 (사용자 지정)]') },
      { categories: ['session', 'memory'], label: cliLabel('[3. Session & Memory Management]', '[3. 세션 및 메모리 관리]') },
      { categories: ['task'], label: cliLabel('[4. 24/7 Autonomous Assistant & Advanced Controls]', '[4. 24/7 자율 비서 및 고급 제어]') },
    ];
    const commands = this.list();
    const known = new Set(groups.flatMap(group => group.categories));
    const extras = [...new Set(commands.map(command => command.category))].filter(category => !known.has(category));
    for (const category of extras) groups.push({ categories: [category], label: `[${category}]` });
    const lines: string[] = [];
    for (const group of groups) {
      const entries = commands.filter(command => group.categories.includes(command.category));
      if (!entries.length) continue;
      lines.push(group.label);
      for (const command of entries) {
        const alias = command.aliases?.length ? ` (${command.aliases.map(a => `${prefix}${a}`).join(', ')})` : '';
        const usage = command.usage ? ` ${command.usage}` : '';
        lines.push(`  • ${prefix}${command.name}${usage}${alias} - ${cliLabel(command.description, command.descriptionKo || command.description)}`);
        for (const example of command.examples || []) lines.push(`    ${prefix}${command.name} ${example}`);
      }
      lines.push('');
    }
    lines.push(cliLabel(`💡 Tip: Run ${prefix}help <command> for detailed usage.`, `💡 자세한 사용법은 ${prefix}help <command>에서 확인하세요.`));
    return lines.join('\n').trim();
  }
}

export const commandRegistry = new CommandRegistry(kernelCommandRegistry);
export default commandRegistry;

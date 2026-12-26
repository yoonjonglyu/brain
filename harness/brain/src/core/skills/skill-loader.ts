// core/skill-loader.ts
// Antigravity & Claude Code compatible standard Skill ecosystem loader and JIT registry
// Spec: skills/<skill-name>/SKILL.md (YAML Frontmatter + Markdown Instructions)

import fs from 'fs';
import path from 'path';
import os from 'os';
import logger from '../../infra/log/index.js';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import FlagParser from '../utils/flag-parser.js';
import type { StandardSkill, StandardSkillMetadata, Session } from 'types';

export interface ParseSkillResult {
  metadata: StandardSkillMetadata;
  body: string;
}

export interface ValidateSkillDefinitionResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  metadata: StandardSkillMetadata;
  body: string;
}

function unescapeDoubleQuotedYaml(inner: string): string {
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next === '"' || next === '\\' || next === '/') {
        out += next;
        i++;
        continue;
      }
      if (next === 'n') {
        out += '\n';
        i++;
        continue;
      }
      if (next === 'r') {
        out += '\r';
        i++;
        continue;
      }
      if (next === 't') {
        out += '\t';
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function splitInlineYamlArray(inner: string): string[] {
  const items: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        current += ch + inner[i + 1];
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      current += ch;
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if (ch === ',') {
        if (current.trim()) items.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
  }
  if (current.trim()) items.push(current.trim());
  return items;
}

export class SkillLoader {
  public skills: Map<string, StandardSkill>;
  private _customDiscoveryPaths: string[] | null = null;
  private _lastFingerprint: string = '';
  private _lastCheckedAt: number = 0;
  private _freshnessTtlMs: number = 1500;

  get discoveryPaths(): string[] {
    if (this._customDiscoveryPaths) return this._customDiscoveryPaths;
    const raw = [
      PATHS.skills.local,    // Priority 1: Runtime/local override skills
      PATHS.skills.project,  // Priority 2: Built-in project skills
      PATHS.skills.global,   // Priority 3: User global skills (~/.brain/skills)
    ].filter(Boolean);
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const p of raw) {
      const resolved = path.resolve(p);
      if (!seen.has(resolved)) {
        seen.add(resolved);
        deduped.push(p);
      }
    }
    return deduped;
  }

  set discoveryPaths(paths: string[]) {
    this._customDiscoveryPaths = Array.isArray(paths) ? paths : null;
  }

  constructor() {
    this.skills = new Map<string, StandardSkill>();
    this.reload();
  }

  /**
   * Lightweight YAML Frontmatter parser (supports name, description, version, tools, tags, multiline/nested lists)
   */
  parseSkillMarkdown(rawContent: string): ParseSkillResult {
    if (!rawContent || typeof rawContent !== 'string') {
      return { metadata: {}, body: '' };
    }

    const trimmed = rawContent.trim();
    if (!trimmed.startsWith('---')) {
      return { metadata: {}, body: trimmed };
    }

    const match = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (!match) {
      return { metadata: {}, body: trimmed };
    }

    const yamlBlock = match[1];
    const body = match[2].trim();
    const metadata: Record<string, any> = {};

    const parseInlineValue = (rawVal: string): any => {
      const val = rawVal.trim();
      if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
        return unescapeDoubleQuotedYaml(val.slice(1, -1));
      }
      if (val.startsWith("'") && val.endsWith("'") && val.length >= 2) {
        return val.slice(1, -1).replace(/''/g, "'");
      }
      if (val.startsWith('[') && val.endsWith(']')) {
        return splitInlineYamlArray(val.slice(1, -1))
          .map((item) => {
            const trimmedItem = item.trim();
            if (trimmedItem.startsWith('"') && trimmedItem.endsWith('"') && trimmedItem.length >= 2) {
              return unescapeDoubleQuotedYaml(trimmedItem.slice(1, -1));
            }
            if (trimmedItem.startsWith("'") && trimmedItem.endsWith("'") && trimmedItem.length >= 2) {
              return trimmedItem.slice(1, -1).replace(/''/g, "'");
            }
            return trimmedItem;
          })
          .filter(Boolean);
      }
      return val;
    };

    const lines = yamlBlock.split(/\r?\n/);
    let blockKey: string | null = null;
    let blockMode: 'scalar-fold' | 'scalar-lit' | 'nested' | null = null;
    let blockIndent = 0;
    let blockLines: string[] = [];
    let nestedArrayKey: string | null = null;

    const flushBlock = () => {
      if (!blockKey) return;
      if (blockMode === 'scalar-fold') {
        metadata[blockKey] = blockLines.map((l) => l.trim()).filter(Boolean).join(' ');
      } else if (blockMode === 'scalar-lit') {
        metadata[blockKey] = blockLines.join('\n').trim();
      }
      blockKey = null;
      blockMode = null;
      blockLines = [];
      nestedArrayKey = null;
    };

    const normalizeListAlias = (keyName: string): string =>
      keyName === 'allowed-tools' || keyName === 'allowedTools' ? 'tools' : keyName;

    for (const line of lines) {
      if (!line.trim() || line.trim().startsWith('#')) {
        if (blockMode === 'scalar-lit' && blockLines.length > 0) blockLines.push('');
        continue;
      }

      const indentMatch = line.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1].length : 0;

      // Collecting active block scalar or nested/list items
      if (blockKey && (blockMode === 'scalar-fold' || blockMode === 'scalar-lit')) {
        if (indent > blockIndent) {
          blockLines.push(line.slice(Math.min(indent, blockIndent + 2)).trimEnd());
          continue;
        }
        flushBlock();
      } else if (blockKey && blockMode === 'nested') {
        if (indent > blockIndent) {
          const listMatch = line.match(/^\s*-\s+(.*)$/);
          if (listMatch) {
            const targetKey = nestedArrayKey || blockKey;
            if (!Array.isArray(metadata[targetKey])) metadata[targetKey] = [];
            metadata[targetKey].push(parseInlineValue(listMatch[1]));
            continue;
          }
          const subIdx = line.indexOf(':');
          if (subIdx > 0) {
            const rawSubKey = line.substring(0, subIdx).trim();
            const subKey = normalizeListAlias(rawSubKey);
            const subRawVal = line.substring(subIdx + 1).trim();
            if (!subRawVal) {
              nestedArrayKey = subKey;
              if (metadata[subKey] === undefined) metadata[subKey] = [];
            } else if (metadata[subKey] === undefined) {
              metadata[subKey] = parseInlineValue(subRawVal);
              nestedArrayKey = null;
            }
          }
          continue;
        }
        flushBlock();
      }

      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = normalizeListAlias(line.substring(0, idx).trim());
        const rawVal = line.substring(idx + 1).trim();

        if (rawVal === '>-' || rawVal === '>') {
          blockKey = key;
          blockMode = 'scalar-fold';
          blockIndent = indent;
          blockLines = [];
        } else if (rawVal === '|-' || rawVal === '|') {
          blockKey = key;
          blockMode = 'scalar-lit';
          blockIndent = indent;
          blockLines = [];
        } else if (rawVal === '') {
          // Defer list vs nested detection cleanly via generic nested collector
          blockKey = key;
          blockMode = 'nested';
          blockIndent = indent;
          blockLines = [];
          nestedArrayKey = key;
        } else {
          const parsedVal = parseInlineValue(rawVal);
          if (key === 'tools' && typeof parsedVal === 'string' && parsedVal.includes(',')) {
            metadata[key] = parsedVal.split(',').map((s) => s.trim()).filter(Boolean);
          } else {
            metadata[key] = parsedVal;
          }
        }
      }
    }
    flushBlock();

    if (metadata.nestedArrayKey) delete metadata.nestedArrayKey;

    // Ensure type consistency for tools and tags
    if (metadata.tags !== undefined && !Array.isArray(metadata.tags)) {
      metadata.tags = metadata.tags ? [String(metadata.tags)] : [];
    }
    if (metadata.tools !== undefined && !Array.isArray(metadata.tools)) {
      metadata.tools = metadata.tools ? [String(metadata.tools)] : [];
    }

    return { metadata: metadata as StandardSkillMetadata, body };
  }

  private _collectSubdirFingerprint(parts: string[], baseDir: string, prefix: string): void {
    if (!fs.existsSync(baseDir)) return;
    try {
      const dirStat = fs.statSync(baseDir);
      parts.push(`${prefix}:${dirStat.mtimeMs}`);
      const subEntries = fs.readdirSync(baseDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const sub of subEntries) {
        if (!sub.isFile()) continue;
        const fStat = fs.statSync(path.join(baseDir, sub.name));
        parts.push(`${prefix}/${sub.name}:${fStat.mtimeMs}`);
      }
    } catch (_) {}
  }

  private _computeDiscoveryFingerprint(): string {
    const parts: string[] = [];
    for (const basePath of this.discoveryPaths) {
      if (!fs.existsSync(basePath)) continue;
      try {
        const stat = fs.statSync(basePath);
        parts.push(`${path.resolve(basePath)}:${stat.mtimeMs}`);
        const entries = fs.readdirSync(basePath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const skillDir = path.join(basePath, entry.name);
          const skillFile = path.join(skillDir, 'SKILL.md');
          if (fs.existsSync(skillFile)) {
            parts.push(`${entry.name}:${fs.statSync(skillFile).mtimeMs}`);
            this._collectSubdirFingerprint(parts, path.join(skillDir, 'scripts'), `${entry.name}/scripts`);
            this._collectSubdirFingerprint(parts, path.join(skillDir, 'references'), `${entry.name}/references`);
          }
        }
      } catch (_) {}
    }
    return parts.join('|');
  }

  /**
   * Validate a raw SKILL.md document (YAML frontmatter + markdown body + optional tool alignment)
   */
  validateSkillDefinition(rawMarkdown: string, knownTools?: Set<string>): ValidateSkillDefinitionResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!rawMarkdown || typeof rawMarkdown !== 'string' || !rawMarkdown.trim()) {
      return { valid: false, errors: ['SKILL.md content is empty.'], warnings, metadata: {}, body: '' };
    }

    const trimmed = rawMarkdown.trim();
    if (!trimmed.startsWith('---')) {
      return {
        valid: false,
        errors: ['Standard YAML Frontmatter (starting with ---) is missing.'],
        warnings,
        metadata: {},
        body: trimmed,
      };
    }

    const match = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match) {
      return {
        valid: false,
        errors: ['Closing YAML Frontmatter delimiter (---) is missing or malformed.'],
        warnings,
        metadata: {},
        body: trimmed,
      };
    }

    const { metadata, body } = this.parseSkillMarkdown(rawMarkdown);
    const name = String(metadata.name || '').trim();
    if (!name) {
      errors.push('Frontmatter "name" is required.');
    } else if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
      errors.push(`Frontmatter "name" ('${name}') must match ^[a-z0-9][a-z0-9._-]{0,63}$`);
    }

    const description = String(metadata.description || '').trim();
    if (!description) {
      warnings.push('Frontmatter "description" is empty.');
    }

    if (!body || !body.trim()) {
      errors.push('Skill Markdown body (instructions) is empty.');
    }

    const tools = Array.isArray(metadata.tools) ? metadata.tools : [];
    if (knownTools && knownTools.size > 0 && tools.length > 0) {
      for (const toolName of tools) {
        if (!knownTools.has(toolName)) {
          warnings.push(`Declared tool '${toolName}' is not currently registered.`);
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      metadata,
      body,
    };
  }

  /**
   * Only rescan filesystem if discovery directories or SKILL.md mtimes actually changed.
   * Throttled by default (1.5s) outside tests to avoid repeated sync statSync calls within a turn.
   */
  ensureFresh(options?: { force?: boolean; minIntervalMs?: number }): number {
    const ttlMs = options?.force
      ? 0
      : typeof options?.minIntervalMs === 'number'
        ? Math.max(0, options.minIntervalMs)
        : isTestEnvironment()
          ? 0
          : this._freshnessTtlMs;
    const now = Date.now();
    if (this.skills.size > 0 && ttlMs > 0 && now - this._lastCheckedAt < ttlMs) {
      return this.skills.size;
    }
    this._lastCheckedAt = now;
    const fp = this._computeDiscoveryFingerprint();
    if (fp !== this._lastFingerprint || this.skills.size === 0) {
      return this.reload();
    }
    return this.skills.size;
  }

  /**
   * Scan and register all SKILL.md files across discovery paths
   */
  reload(): number {
    this.skills.clear();

    for (const basePath of this.discoveryPaths) {
      if (!fs.existsSync(basePath)) continue;

      try {
        const entries = fs.readdirSync(basePath, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;

          const skillDir = path.join(basePath, entry.name);
          const skillFile = path.join(skillDir, 'SKILL.md');

          if (fs.existsSync(skillFile)) {
            try {
              const raw = fs.readFileSync(skillFile, 'utf8');
              const { metadata, body } = this.parseSkillMarkdown(raw);
              const rawName = String(metadata.name || entry.name).trim();
              const safeName = rawName.replace(/[\\/]+/g, '-').replace(/^\.+/, '');
              const skillName = safeName || entry.name;

              // Do not overwrite if already registered with higher priority (local > project > global)
              if (!this.skills.has(skillName)) {
                const scriptsDir = path.join(skillDir, 'scripts');
                const refsDir = path.join(skillDir, 'references');
                const scripts = fs.existsSync(scriptsDir)
                  ? fs.readdirSync(scriptsDir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name)
                  : [];
                const references = fs.existsSync(refsDir)
                  ? fs.readdirSync(refsDir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name)
                  : [];

                const CORE_META_KEYS = new Set(['name', 'description', 'version', 'tools', 'tags']);
                const extraMetadata: Record<string, any> = {};
                for (const [k, v] of Object.entries(metadata)) {
                  if (!CORE_META_KEYS.has(k) && v !== undefined) {
                    extraMetadata[k] = v;
                  }
                }

                this.skills.set(skillName, {
                  name: skillName,
                  description: metadata.description || '',
                  version: metadata.version || '1.0.0',
                  tools: Array.isArray(metadata.tools) ? metadata.tools : (metadata.tools ? [metadata.tools] : []),
                  tags: Array.isArray(metadata.tags) ? metadata.tags : [],
                  instructions: body,
                  skillDir,
                  filePath: skillFile,
                  scripts,
                  references,
                  ...(Object.keys(extraMetadata).length > 0 ? { extraMetadata } : {}),
                });
              }
            } catch (err: any) {
              logger.warn(`[SkillLoader] Failed to parse ${skillFile}: ${err.message}`);
            }
          }
        }
      } catch (err: any) {
        logger.warn(`[SkillLoader] Error reading ${basePath}: ${err.message}`);
      }
    }

    this._lastFingerprint = this._computeDiscoveryFingerprint();
    this._lastCheckedAt = Date.now();
    logger.debug(`[SkillLoader] Loaded ${this.skills.size} standard skills.`);
    return this.skills.size;
  }

  /**
   * Matches only explicit user/system invocations ([skill:name], --skill name, or bracketed known skill [name]).
   * Supports Pull-First workflow where the LLM decides whether to fetch procedural SKILL.md instructions.
   */
  matchExplicitSkill(userInput: string): StandardSkill | null {
    if (!userInput || typeof userInput !== 'string') return null;
    const text = userInput.trim().toLowerCase();
    if (!text) return null;

    const parsed = FlagParser.parse(userInput, { promptMode: !userInput.trimStart().startsWith('/') });
    if (parsed.flags.skill && typeof parsed.flags.skill === 'string') {
      const explicitName = parsed.flags.skill.toLowerCase();
      if (this.skills.has(explicitName)) {
        return this.skills.get(explicitName)!;
      }
    }

    const explicitMatch = text.match(/\[skill:([a-z0-9_-]+)\]/i);
    if (explicitMatch) {
      const explicitName = explicitMatch[1].toLowerCase();
      if (this.skills.has(explicitName)) {
        return this.skills.get(explicitName)!;
      }
    }

    const bracketMatch = text.match(/\[([a-z0-9_-]+)\]/i);
    if (bracketMatch) {
      const candidate = bracketMatch[1].toLowerCase();
      if (this.skills.has(candidate)) {
        return this.skills.get(candidate)!;
      }
    }

    return null;
  }

  /**
   * Retrieve a single skill by name
   */
  getSkill(name: string): StandardSkill | null {
    if (!name) return null;
    return this.skills.get(name) || null;
  }

  /**
   * Return all registered skills
   */
  listSkills(): StandardSkill[] {
    return Array.from(this.skills.values()).map((s) => ({
      name: s.name,
      description: s.description,
      version: s.version,
      tools: s.tools,
      tags: s.tags,
      instructions: s.instructions,
      skillDir: s.skillDir,
      filePath: s.filePath,
      scripts: s.scripts || [],
      references: s.references || [],
      ...(s.extraMetadata ? { extraMetadata: { ...s.extraMetadata } } : {}),
    }));
  }

  /**
   * Automatically match the best skill for user query and context (JIT Intent Matching)
   */
  matchSkill(userInput: string, session: Partial<Session> = {}): StandardSkill | null {
    if (!userInput || typeof userInput !== 'string') return null;
    const text = userInput.trim().toLowerCase();
    if (!text) return null;

    // 1. Detect explicit skill tags/flags via universal FlagParser ([skill:name], --skill name, etc.)
    const parsed = FlagParser.parse(userInput, { promptMode: !userInput.trimStart().startsWith('/') });
    if (parsed.flags.skill && typeof parsed.flags.skill === 'string') {
      const explicitName = parsed.flags.skill.toLowerCase();
      if (this.skills.has(explicitName)) {
        return this.skills.get(explicitName)!;
      }
    }

    // 1-B. Support inline bracket matching: [skill:name] or [name]
    const explicitMatch = text.match(/\[(?:skill:)?([a-z0-9_-]+)\]/i);
    if (explicitMatch) {
      const explicitName = explicitMatch[1].toLowerCase();
      if (this.skills.has(explicitName)) {
        return this.skills.get(explicitName)!;
      }
    }

    // 2. Keyword and tag weight-based matching
    const STOP_WORDS = new Set([
      'and', 'the', 'for', 'with', 'from', 'that', 'this', 'use', 'when', 'into',
      'your', 'are', 'not', 'can', 'all', 'any', 'via', 'using', 'based', 'before',
      'after', 'without', 'only', 'also', 'more', 'most', 'such', 'than', 'then',
    ]);
    let bestMatch: StandardSkill | null = null;
    let highestScore = 0;

    const preferredSkills: string[] = Array.isArray(session?.profile?.standardSkills)
      ? session.profile!.standardSkills
      : Array.isArray((session?.context as any)?.standardSkills)
        ? (session!.context as any).standardSkills
        : [];

    for (const [name, skill] of this.skills.entries()) {
      let score = 0;

      // Direct name mention
      if (text.includes(name.toLowerCase())) {
        score += 10;
      }

      // Tag matching
      for (const tag of skill.tags || []) {
        const tagLower = tag.toLowerCase();
        if (text.includes(tagLower)) {
          score += 5;
        }
      }

      // Description matching (word-boundary match for ASCII >= 4 chars, substring match for non-ASCII >= 2 chars)
      const descWords = (skill.description || '').toLowerCase().split(/[\s,.;:()[\]/_-]+/);
      for (const word of descWords) {
        if (!word || STOP_WORDS.has(word)) continue;
        const isAscii = /^[a-z0-9]+$/.test(word);
        if (isAscii) {
          if (word.length >= 4 && new RegExp(`\\b${word}\\b`).test(text)) {
            score += 1;
          }
        } else if (word.length >= 2 && text.includes(word)) {
          score += 1;
        }
      }

      // Profile standardSkills affinity bonus on matched queries
      if (score > 0 && preferredSkills.includes(name)) {
        score += 2;
      }

      if (score > highestScore && score >= 3) {
        highestScore = score;
        bestMatch = skill;
      }
    }

    return bestMatch;
  }

  /**
   * Asynchronously match the best skill for user query (with SemanticMatcher integration)
   */
  async matchSkillAsync(userInput: string, session: Partial<Session> = {}): Promise<StandardSkill | null> {
    const fast = this.matchSkill(userInput, session);
    if (fast) return fast;

    try {
      const { default: semanticMatcher } = await import('../intent/semantic-matcher.js');
      const res = await semanticMatcher.match('skill', userInput, () => null);
      if (res && res.targetKey && this.skills.has(res.targetKey)) {
        return this.skills.get(res.targetKey)!;
      }
    } catch (_) {}

    return null;
  }

  /**
   * Serialize inactive skills into a <skills> child block for <pull_catalog> (Soft-Budget compression)
   */
  buildCatalogXml(
    excludeSkillName: string | null = null,
    maxDescLength: number = 40,
    preferredSkills: string[] = [],
    compactNamesOnly: boolean = false
  ): string {
    this.ensureFresh();
    const esc = (v: string) =>
      String(v || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const prefSet = new Set(Array.isArray(preferredSkills) ? preferredSkills : []);
    const entries = Array.from(this.skills.entries()).sort(([nameA], [nameB]) => {
      const idxA = prefSet.has(nameA) ? preferredSkills.indexOf(nameA) : Number.MAX_SAFE_INTEGER;
      const idxB = prefSet.has(nameB) ? preferredSkills.indexOf(nameB) : Number.MAX_SAFE_INTEGER;
      return idxA - idxB;
    });
    if (compactNamesOnly) {
      const names = entries.filter(([name]) => name !== excludeSkillName).map(([name]) => esc(name));
      return names.length > 0
        ? `    <skills via="skill.getSkillAsync(name)">${names.join(', ')}</skills>`
        : '';
    }
    const lines = ['    <skills via="skill.getSkillAsync(name)">'];
    for (const [name, skill] of entries) {
      if (name === excludeSkillName) continue;
      const desc = (skill.description || '').replace(/\s+/g, ' ').trim();
      const truncated = desc.length > maxDescLength ? desc.slice(0, maxDescLength - 3) + '...' : desc;
      lines.push(`      <s name="${esc(name)}">${esc(truncated)}</s>`);
    }
    lines.push('    </skills>');
    return lines.length > 2 ? lines.join('\n') : '';
  }
}

const skillLoader = new SkillLoader();
export default skillLoader;

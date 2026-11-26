// core/skill-loader.ts
// Antigravity & Claude Code compatible standard Skill ecosystem loader and JIT registry
// Spec: skills/<skill-name>/SKILL.md (YAML Frontmatter + Markdown Instructions)

import fs from 'fs';
import path from 'path';
import os from 'os';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import FlagParser from '../utils/flag-parser.js';
import type { StandardSkill, StandardSkillMetadata, Session } from 'types';

export interface ParseSkillResult {
  metadata: StandardSkillMetadata;
  body: string;
}

export class SkillLoader {
  public skills: Map<string, StandardSkill>;
  private _customDiscoveryPaths: string[] | null = null;
  private _lastFingerprint: string = '';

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
      let val: any = rawVal.trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.substring(1, val.length - 1);
      } else if (val.startsWith('[') && val.endsWith(']')) {
        val = val.substring(1, val.length - 1)
          .split(',')
          .map((item: string) => item.trim().replace(/^['"]|['"]$/g, ''))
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

  private _computeDiscoveryFingerprint(): string {
    const parts: string[] = [];
    for (const basePath of this.discoveryPaths) {
      if (!fs.existsSync(basePath)) continue;
      try {
        const stat = fs.statSync(basePath);
        parts.push(`${path.resolve(basePath)}:${stat.mtimeMs}`);
        const entries = fs.readdirSync(basePath, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const skillFile = path.join(basePath, entry.name, 'SKILL.md');
          if (fs.existsSync(skillFile)) {
            parts.push(`${entry.name}:${fs.statSync(skillFile).mtimeMs}`);
          }
        }
      } catch (_) {}
    }
    return parts.join('|');
  }

  /**
   * Only rescan filesystem if discovery directories or SKILL.md mtimes actually changed.
   */
  ensureFresh(): number {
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
   * Serialize inactive skills into a 1-line catalog XML for prompt injection (Soft-Budget compression)
   */
  buildCatalogXml(
    excludeSkillName: string | null = null,
    maxDescLength: number = 40,
    preferredSkills: string[] = [],
    compactNamesOnly: boolean = false
  ): string {
    this.ensureFresh();
    const prefSet = new Set(Array.isArray(preferredSkills) ? preferredSkills : []);
    const entries = Array.from(this.skills.entries()).sort(([nameA], [nameB]) => {
      const idxA = prefSet.has(nameA) ? preferredSkills.indexOf(nameA) : Number.MAX_SAFE_INTEGER;
      const idxB = prefSet.has(nameB) ? preferredSkills.indexOf(nameB) : Number.MAX_SAFE_INTEGER;
      return idxA - idxB;
    });
    if (compactNamesOnly) {
      const names = entries.filter(([name]) => name !== excludeSkillName).map(([name]) => name);
      return names.length > 0
        ? `  <available_skills_catalog pull_tool="skill.getSkillAsync(name)">${names.join(', ')}</available_skills_catalog>`
        : '';
    }
    const lines = ['<available_skills_catalog pull_tool="skill.getSkillAsync">'];
    for (const [name, skill] of entries) {
      if (name === excludeSkillName) continue;
      const desc = (skill.description || '').replace(/\s+/g, ' ').trim();
      const truncated = desc.length > maxDescLength ? desc.slice(0, maxDescLength - 3) + '...' : desc;
      lines.push(`  <skill name="${name}" desc="${truncated}" />`);
    }
    lines.push('</available_skills_catalog>');
    return lines.length > 2 ? lines.join('\n') : '';
  }
}

const skillLoader = new SkillLoader();
export default skillLoader;

// core/skill-loader.ts
// Antigravity & Claude Code 호환 표준 Skill 생태계 로더 및 JIT 레지스트리
// 규격: skills/<skill-name>/SKILL.md (YAML Frontmatter + Markdown Instructions)

import fs from 'fs';
import path from 'path';
import os from 'os';
import logger from '../../infra/log';
import PATHS from '../../infra/paths';
import FlagParser from '../utils/flag-parser';
import type { StandardSkill, StandardSkillMetadata, Session } from 'types';

export interface ParseSkillResult {
  metadata: StandardSkillMetadata;
  body: string;
}

export class SkillLoader {
  public skills: Map<string, StandardSkill>;
  public discoveryPaths: string[];

  constructor() {
    this.skills = new Map<string, StandardSkill>();
    this.discoveryPaths = [
      PATHS.skills.local,    // 1순위: 워크스페이스 로컬 커스텀 스킬
      PATHS.skills.project,  // 2순위: 프로젝트 기본 내장 스킬
      PATHS.skills.global,   // 3순위: 사용자 글로벌 스킬
    ];
    this.reload();
  }

  /**
   * YAML Frontmatter 경량 파서 (name, description, version, tools, tags, 멀티라인/중첩 리스트 지원)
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
    let blockMode: 'scalar-fold' | 'scalar-lit' | 'list' | 'nested' | null = null;
    let blockIndent = 0;
    let blockLines: string[] = [];
    let nestedArrayKey: string | null = null;

    const flushBlock = () => {
      if (!blockKey) return;
      if (blockMode === 'scalar-fold') {
        metadata[blockKey] = blockLines.map((l) => l.trim()).filter(Boolean).join(' ');
      } else if (blockMode === 'scalar-lit') {
        metadata[blockKey] = blockLines.join('\n').trim();
      } else if (blockMode === 'list') {
        metadata[blockKey] = blockLines;
      }
      blockKey = null;
      blockMode = null;
      blockLines = [];
      nestedArrayKey = null;
    };

    for (const line of lines) {
      if (!line.trim() || line.trim().startsWith('#')) {
        if (blockMode === 'scalar-lit' && blockLines.length > 0) blockLines.push('');
        continue;
      }

      const indentMatch = line.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1].length : 0;

      // 활성화된 블록 스칼라 또는 리스트 수집 중
      if (blockKey && (blockMode === 'scalar-fold' || blockMode === 'scalar-lit')) {
        if (indent > blockIndent) {
          blockLines.push(line.slice(Math.min(indent, blockIndent + 2)).trimEnd());
          continue;
        }
        flushBlock();
      } else if (blockKey && blockMode === 'list') {
        const listMatch = line.match(/^\s*-\s+(.*)$/);
        if (listMatch) {
          blockLines.push(parseInlineValue(listMatch[1]));
          continue;
        }
        flushBlock();
      } else if (blockKey && blockMode === 'nested') {
        if (indent > blockIndent) {
          const listMatch = line.match(/^\s*-\s+(.*)$/);
          if (listMatch && nestedArrayKey) {
            if (!Array.isArray(metadata[nestedArrayKey])) metadata[nestedArrayKey] = [];
            metadata[nestedArrayKey].push(parseInlineValue(listMatch[1]));
            continue;
          }
          const subIdx = line.indexOf(':');
          if (subIdx > 0) {
            const subKey = line.substring(0, subIdx).trim();
            const subRawVal = line.substring(subIdx + 1).trim();
            if (!subRawVal && (subKey === 'tags' || subKey === 'tools')) {
              nestedArrayKey = subKey;
              if (metadata[subKey] === undefined) metadata[subKey] = [];
            } else if ((subKey === 'tags' || subKey === 'tools') && metadata[subKey] === undefined) {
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
        const key = line.substring(0, idx).trim();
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
          // 다음 줄에 `- item` 리스트가 오거나 중첩 객체가 오는 경우
          blockKey = key;
          blockMode = (key === 'tags' || key === 'tools') ? 'list' : 'nested';
          blockIndent = indent;
          blockLines = [];
        } else {
          metadata[key] = parseInlineValue(rawVal);
        }
      }
    }
    flushBlock();

    // tools와 tags 타입 일관성 보장
    if (metadata.tags !== undefined && !Array.isArray(metadata.tags)) {
      metadata.tags = metadata.tags ? [String(metadata.tags)] : [];
    }
    if (metadata.tools !== undefined && !Array.isArray(metadata.tools)) {
      metadata.tools = metadata.tools ? [String(metadata.tools)] : [];
    }

    return { metadata: metadata as StandardSkillMetadata, body };
  }

  /**
   * 탐색 경로들에서 모든 SKILL.md 파일을 스캔하여 등록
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
              const skillName = metadata.name || entry.name;

              // 이미 등록된 스킬이 우선순위(로컬 > 프로젝트 > 글로벌)가 높으므로 덮어쓰지 않음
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

    logger.debug(`[SkillLoader] Loaded ${this.skills.size} standard skills.`);
    return this.skills.size;
  }

  /**
   * 스킬 이름으로 단일 스킬 조회
   */
  getSkill(name: string): StandardSkill | null {
    if (!name) return null;
    return this.skills.get(name) || null;
  }

  /**
   * 등록된 모든 스킬 목록 반환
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
   * 사용자 질의 및 맥락에 맞춰 최적의 스킬을 자동 매칭 (JIT Intent Matching)
   */
  matchSkill(userInput: string, _session: Partial<Session> = {}): StandardSkill | null {
    if (!userInput || typeof userInput !== 'string') return null;
    const text = userInput.trim().toLowerCase();
    if (!text) return null;

    // 1. 범용 FlagParser를 통한 명시적 스킬 태그/플래그 감지 ([skill:name], --skill name 등)
    const parsed = FlagParser.parse(userInput);
    if (parsed.flags.skill && typeof parsed.flags.skill === 'string') {
      const explicitName = parsed.flags.skill.toLowerCase();
      if (this.skills.has(explicitName)) {
        return this.skills.get(explicitName)!;
      }
    }

    // 1-B. 인라인 브래킷 매칭 지원: [skill:name] 또는 [name]
    const explicitMatch = text.match(/\[(?:skill:)?([a-z0-9_-]+)\]/i);
    if (explicitMatch) {
      const explicitName = explicitMatch[1].toLowerCase();
      if (this.skills.has(explicitName)) {
        return this.skills.get(explicitName)!;
      }
    }

    // 2. 키워드 및 태그 가중치 기반 매칭
    const STOP_WORDS = new Set([
      'and', 'the', 'for', 'with', 'from', 'that', 'this', 'use', 'when', 'into',
      'your', 'are', 'not', 'can', 'all', 'any', 'via', 'using', 'based', 'before',
      'after', 'without', 'only', 'also', 'more', 'most', 'such', 'than', 'then',
    ]);
    let bestMatch: StandardSkill | null = null;
    let highestScore = 0;

    for (const [name, skill] of this.skills.entries()) {
      let score = 0;

      // 이름 직접 언급
      if (text.includes(name.toLowerCase())) {
        score += 10;
      }

      // 태그 매칭
      for (const tag of skill.tags || []) {
        const tagLower = tag.toLowerCase();
        if (text.includes(tagLower)) {
          score += 5;
        }
      }

      // 설명 매칭 (영문 4자 이상 비-불용어 단어 경계 매칭, 한글 2자 이상 포함 매칭)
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

      if (score > highestScore && score >= 3) {
        highestScore = score;
        bestMatch = skill;
      }
    }

    return bestMatch;
  }

  /**
   * 사용자 질의에 맞춰 최적의 스킬을 비동기 시맨틱 매칭 (SemanticMatcher 연동)
   */
  async matchSkillAsync(userInput: string, session: Partial<Session> = {}): Promise<StandardSkill | null> {
    const fast = this.matchSkill(userInput, session);
    if (fast) return fast;

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const semanticMatcher = require('../intent/semantic-matcher').default || require('../intent/semantic-matcher');
      const res = await semanticMatcher.match('skill', userInput, () => null);
      if (res && res.targetKey && this.skills.has(res.targetKey)) {
        return this.skills.get(res.targetKey)!;
      }
    } catch (_) {}

    return null;
  }

  /**
   * 비활성 스킬들을 프롬프트에 주입할 1줄 카탈로그 XML로 직렬화 (Soft-Budget 압축)
   */
  buildCatalogXml(excludeSkillName: string | null = null, maxDescLength: number = 40): string {
    const lines = ['<available_skills_catalog>'];
    for (const [name, skill] of this.skills.entries()) {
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
module.exports = skillLoader;


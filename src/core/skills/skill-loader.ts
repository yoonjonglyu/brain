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
   * YAML Frontmatter 경량 파서 (name, description, version, tools, tags 등)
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

    yamlBlock.split(/\r?\n/).forEach((line) => {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = line.substring(0, idx).trim();
        let val: any = line.substring(idx + 1).trim();
        // 따옴표 제거
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.substring(1, val.length - 1);
        }
        // 배열 파싱 (예: [file, shell] or ["a", "b"])
        if (val.startsWith('[') && val.endsWith(']')) {
          val = val.substring(1, val.length - 1)
            .split(',')
            .map((item: string) => item.trim().replace(/^['"]|['"]$/g, ''))
            .filter(Boolean);
        }
        metadata[key] = val;
      }
    });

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
                this.skills.set(skillName, {
                  name: skillName,
                  description: metadata.description || '',
                  version: metadata.version || '1.0.0',
                  tools: Array.isArray(metadata.tools) ? metadata.tools : (metadata.tools ? [metadata.tools] : []),
                  tags: Array.isArray(metadata.tags) ? metadata.tags : [],
                  instructions: body,
                  skillDir,
                  filePath: skillFile,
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
        if (text.includes(tag.toLowerCase())) {
          score += 5;
        }
      }

      // 설명 매칭 (핵심 키워드)
      const descWords = (skill.description || '').toLowerCase().split(/[\s,.-]+/);
      for (const word of descWords) {
        if (word.length > 2 && text.includes(word)) {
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


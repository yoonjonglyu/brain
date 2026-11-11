// src/core/knowledge/system-knowledge.ts
// On-Demand System Knowledge & Architecture Guide Engine for Brain Agents

import fs from 'fs';
import path from 'path';
import PATHS from '../../infra/paths';
import logger from '../../infra/log';

export interface SystemKnowledgeTopic {
  id: string;
  title: string;
  description: string;
  fileName: string;
  content?: string;
}

export class SystemKnowledgeBase {
  private knowledgeDir: string;
  private cache: Map<string, SystemKnowledgeTopic> = new Map();

  constructor(customDir?: string) {
    this.knowledgeDir = customDir || path.join(PATHS.root, 'data', 'system_knowledge');
    this.reload();
  }

  /**
   * 지식 디렉터리 내 마크다운 파일들을 스캔하여 메모리 인덱스를 구축합니다.
   */
  public reload(): void {
    this.cache.clear();
    if (!fs.existsSync(this.knowledgeDir)) {
      try {
        fs.mkdirSync(this.knowledgeDir, { recursive: true });
      } catch (err: any) {
        logger.debug(`[SystemKnowledge] Failed to create knowledge dir: ${err.message}`);
        return;
      }
    }

    try {
      const files = fs.readdirSync(this.knowledgeDir);
      for (const file of files) {
        if (!file.endsWith('.md')) continue;
        const fullPath = path.join(this.knowledgeDir, file);
        const id = path.basename(file, '.md').toLowerCase();
        const content = fs.readFileSync(fullPath, 'utf8');

        // 첫 번째 H1 제목 추출
        const titleMatch = content.match(/^#\s+(.+)$/m);
        const title = titleMatch ? titleMatch[1].trim() : id;

        // 개요 또는 첫 번째 본문 문장 추출
        const descMatch = content.match(/##\s+1\.\s+개요\s*\n+([^\n#]+)/m) || content.match(/^([^#\n][^\n]+)/m);
        const description = descMatch ? descMatch[1].trim().slice(0, 150) : `Architecture guide for ${id}`;

        this.cache.set(id, {
          id,
          title,
          description,
          fileName: file,
          content,
        });
      }
    } catch (err: any) {
      logger.debug(`[SystemKnowledge] Failed to scan knowledge dir: ${err.message}`);
    }
  }

  /**
   * 등록된 모든 지식 가이드 주제 목록을 반환합니다.
   */
  public listTopics(): Array<{ id: string; title: string; description: string }> {
    return Array.from(this.cache.values()).map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
    }));
  }

  /**
   * 특정 주제의 시스템 가이드 전문을 반환합니다.
   */
  public readTopic(topicName?: string): { success: boolean; topic?: string; title?: string; content?: string; error?: string; availableTopics?: string[] } {
    if (!topicName || typeof topicName !== 'string') {
      return {
        success: false,
        error: 'Topic name is required.',
        availableTopics: Array.from(this.cache.keys()),
      };
    }

    const cleanId = topicName.trim().toLowerCase().replace(/\.md$/, '');
    const entry = this.cache.get(cleanId);
    if (!entry) {
      // 퍼지 매칭 시도 (부분 일치)
      const matched = Array.from(this.cache.values()).find(
        (t) => t.id.includes(cleanId) || cleanId.includes(t.id) || t.title.toLowerCase().includes(cleanId)
      );
      if (matched) {
        return {
          success: true,
          topic: matched.id,
          title: matched.title,
          content: matched.content,
        };
      }

      return {
        success: false,
        error: `System knowledge guide for topic '${topicName}' not found.`,
        availableTopics: Array.from(this.cache.keys()),
      };
    }

    return {
      success: true,
      topic: entry.id,
      title: entry.title,
      content: entry.content,
    };
  }

  /**
   * 자연어 질의로 관련 시스템 지식을 검색(Pull)합니다.
   */
  public search(query: string = '', limit: number = 3): Array<{ id: string; title: string; relevance: number; snippet: string }> {
    if (!query || typeof query !== 'string' || !query.trim()) {
      return [];
    }

    const keywords = query.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
    const results: Array<{ id: string; title: string; relevance: number; snippet: string }> = [];

    for (const [id, topic] of this.cache.entries()) {
      const fullText = (topic.content || '').toLowerCase();
      let matchCount = 0;

      for (const kw of keywords) {
        if (id.includes(kw) || topic.title.toLowerCase().includes(kw)) {
          matchCount += 3;
        } else if (fullText.includes(kw)) {
          matchCount += 1;
        }
      }

      if (matchCount > 0) {
        // 일치하는 첫 문단 스니펫 추출
        let snippet = topic.description;
        const kw = keywords.find((k) => fullText.includes(k));
        if (kw && topic.content) {
          const idx = fullText.indexOf(kw);
          const start = Math.max(0, idx - 100);
          const end = Math.min(topic.content.length, idx + 300);
          snippet = topic.content.slice(start, end).replace(/\n+/g, ' ').trim();
        }

        results.push({
          id,
          title: topic.title,
          relevance: matchCount,
          snippet,
        });
      }
    }

    results.sort((a, b) => b.relevance - a.relevance);
    return results.slice(0, limit);
  }
}

export const defaultSystemKnowledge = new SystemKnowledgeBase();
export default defaultSystemKnowledge;

// CJS dual-export bridge
(defaultSystemKnowledge as any).default = defaultSystemKnowledge;
(defaultSystemKnowledge as any).defaultSystemKnowledge = defaultSystemKnowledge;
(defaultSystemKnowledge as any).SystemKnowledgeBase = SystemKnowledgeBase;
if (typeof module !== 'undefined' && module.exports) {
  module.exports = defaultSystemKnowledge;
  module.exports.default = defaultSystemKnowledge;
  module.exports.defaultSystemKnowledge = defaultSystemKnowledge;
  module.exports.SystemKnowledgeBase = SystemKnowledgeBase;
}

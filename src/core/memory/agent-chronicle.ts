import fs from 'fs';
import path from 'path';
import { PATHS } from '../../infra/paths';

export interface ChronicleEpisode {
  id: string;
  timestamp: string;
  event: string;              // 사건/작업/대화 내용
  outcome?: string;           // 수행 결과 / 산출물 요약
  roleUsed?: string;          // 당시 착용했던 역할 (developer, architect 등)
  significance?: 'milestone' | 'general';
  tags?: string[];
}

export interface AgentChronicleData {
  agentId: string;
  episodes: ChronicleEpisode[];
  lastReflectedAt: string;
}

export class AgentChronicleManager {
  private _customPath?: string;
  get filePath(): string { return this._customPath || PATHS.agentChronicle || path.join(PATHS.data, 'agent', 'chronicle.json'); }

  constructor(customPathOrDir?: string) {
    if (customPathOrDir) {
      if (customPathOrDir.endsWith('.json')) {
        this._customPath = customPathOrDir;
      } else {
        this._customPath = path.join(customPathOrDir, 'chronicle.json');
      }
    } else {
      
    }
    this.ensureDir();
  }

  private ensureDir(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        // ignore in case of read-only / test
      }
    }
  }

  public getChronicle(): AgentChronicleData {
    this.ensureDir();
    if (!fs.existsSync(this.filePath)) {
      return {
        agentId: 'brain-agent',
        episodes: [],
        lastReflectedAt: new Date().toISOString(),
      };
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        agentId: parsed.agentId || 'brain-agent',
        episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
        lastReflectedAt: parsed.lastReflectedAt || new Date().toISOString(),
      };
    } catch {
      return {
        agentId: 'brain-agent',
        episodes: [],
        lastReflectedAt: new Date().toISOString(),
      };
    }
  }

  public saveChronicle(chronicle: AgentChronicleData): void {
    this.ensureDir();
    const tmpPath = `${this.filePath}.tmp.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(chronicle, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.filePath);
  }

  /**
   * 에이전트 자서전에 사건 및 결과를 기록합니다.
   */
  public recordEntry(
    entry: Omit<ChronicleEpisode, 'id' | 'timestamp'> & {
      id?: string;
      timestamp?: string;
      outerEvent?: string; // 하위 호환
      innerVoice?: string; // 하위 호환
    }
  ): ChronicleEpisode {
    const chronicle = this.getChronicle();

    const actualEvent = (entry.event || entry.outerEvent || '').trim();
    const actualOutcome = (entry.outcome || entry.innerVoice || '').trim();

    const record: ChronicleEpisode = {
      id: entry.id || `ego-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: entry.timestamp || new Date().toISOString(),
      event: actualEvent,
      outcome: actualOutcome || undefined,
      roleUsed: entry.roleUsed,
      significance: entry.significance || 'general',
      tags: entry.tags || [],
    };

    chronicle.episodes.push(record);
    chronicle.lastReflectedAt = record.timestamp;

    // 최대 50개 유지 (오래된 항목 슬라이딩 윈도우)
    if (chronicle.episodes.length > 50) {
      chronicle.episodes = chronicle.episodes.slice(chronicle.episodes.length - 40);
    }

    this.saveChronicle(chronicle);
    return record;
  }

  /**
   * 에이전트 자서전 연대기에서 사건 및 결과 회상
   */
  public recallChronicle(
    query: string = '',
    options: {
      significance?: 'milestone' | 'general';
      roleUsed?: string;
      limit?: number;
    } = {}
  ): ChronicleEpisode[] {
    const chronicle = this.getChronicle();
    let items = [...chronicle.episodes];

    if (options.significance) {
      items = items.filter((ep) => ep.significance === options.significance);
    }

    if (options.roleUsed) {
      items = items.filter((ep) => ep.roleUsed === options.roleUsed);
    }

    const trimmedQuery = query.trim().toLowerCase();
    if (trimmedQuery) {
      const tokens = trimmedQuery.split(/\s+/).filter((t) => t.length > 1);
      items.sort((a, b) => {
        const textA = `${a.event} ${a.outcome || ''} ${a.roleUsed || ''} ${a.tags?.join(' ') || ''}`.toLowerCase();
        const textB = `${b.event} ${b.outcome || ''} ${b.roleUsed || ''} ${b.tags?.join(' ') || ''}`.toLowerCase();

        let scoreA = 0;
        let scoreB = 0;
        for (const tok of tokens) {
          if (textA.includes(tok)) scoreA += 2;
          if (textB.includes(tok)) scoreB += 2;
        }
        if (a.significance === 'milestone') scoreA += 1;
        if (b.significance === 'milestone') scoreB += 1;

        return scoreB - scoreA;
      });
    } else {
      // Default: reverse chronological
      items.reverse();
    }

    const limit = options.limit || 5;
    return items.slice(0, limit);
  }

  /**
   * Minimal prompt anchor for Zero-Prompt overhead.
   * Tells the agent it possesses an autobiographical chronicle (~20 tokens).
   */
  public getSelfAwarenessAnchor(): string {
    const chronicle = this.getChronicle();
    const count = chronicle.episodes.length;
    const lastEp = chronicle.episodes[chronicle.episodes.length - 1];
    const lastSummary = lastEp ? ` last_event="${lastEp.event.slice(0, 45).replace(/"/g, "'")}"` : '';

    return `<agent_chronicle entries="${count}"${lastSummary} hint="Consult inner journal via memory.recallChronicle when recalling shared history or past milestones."/>`;
  }

  /**
   * 턴/태스크 완료 시 실제 발생한 사건과 결과를 사실적으로 기록
   */
  public autoReflect(
    context: {
      taskPrompt: string;
      output: string;
      roleUsed?: string;
      toolCalls?: any[];
      success: boolean;
    }
  ): ChronicleEpisode | null {
    const prompt = (context.taskPrompt || '').trim();
    if (!prompt) return null;

    // HITL(보안 승인 대기) 인터럽트 상태는 미완료 상태이므로 자서전에 오류로 기록하지 않음
    if (context.output && context.output.includes('[HITL 승인 대기]')) {
      return null;
    }

    const roleUsed = context.roleUsed || 'developer';
    const isError = !context.success;
    const hasTools = Array.isArray(context.toolCalls) && context.toolCalls.length > 0;

    const cleanPrompt = prompt.replace(/\s+/g, ' ').slice(0, 100);
    const cleanOutput = (context.output || '').replace(/<[^>]+>/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 120);

    let event = cleanPrompt;
    if (hasTools) {
      const toolNames = Array.from(new Set(context.toolCalls!.map((t) => t.tool))).join(', ');
      event = `[${toolNames}] ${cleanPrompt}`;
    }

    const outcome = isError
      ? `오류 발생: ${cleanOutput || '작업 실패'}`
      : (cleanOutput ? `완료: ${cleanOutput}` : '작업 완료');

    return this.recordEntry({
      event,
      outcome,
      roleUsed,
      significance: (isError || hasTools) ? 'milestone' : 'general',
      tags: hasTools ? ['tool_execution'] : ['conversation'],
    });
  }
}

export const agentChronicle = new AgentChronicleManager();

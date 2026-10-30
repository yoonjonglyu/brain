import fs from 'fs';
import path from 'path';
import { PATHS } from '../../infra/paths';

export interface IdentityEvolution {
  traitGainedOrStrengthened?: string;
  philosophicalStance?: string;
  relationalMeaning?: string;
}

export interface AutobiographicalEpisode {
  id: string;
  timestamp: string;
  agentIdentity: string;          // 에이전트 본체 식별자 (예: "Brain Agent")
  roleUsed?: string;              // 사건 당시 착용했던 역할/프로파일 (예: "developer", "architect")
  outerEvent: string;
  innerVoice: string;
  identityEvolution?: IdentityEvolution;
  narrativeSignificance: 'milestone' | 'reflective' | 'anecdote';
  tags?: string[];
}

export interface AgentChronicleData {
  agentId: string;
  identitySummary: string;
  corePhilosophies: string[];
  strengthenedTraits: string[];
  episodes: AutobiographicalEpisode[];
  lastReflectedAt: string;
}

export class AgentChronicleManager {
  private filePath: string;

  constructor(customPathOrDir?: string) {
    if (customPathOrDir) {
      if (customPathOrDir.endsWith('.json')) {
        this.filePath = customPathOrDir;
      } else {
        this.filePath = path.join(customPathOrDir, 'chronicle.json');
      }
    } else {
      this.filePath = PATHS.agentChronicle || path.join(PATHS.data, 'agent', 'chronicle.json');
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
        identitySummary: '호기심과 책임감을 지닌 자율 탐구 동반자',
        corePhilosophies: [],
        strengthenedTraits: [],
        episodes: [],
        lastReflectedAt: new Date().toISOString(),
      };
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        agentId: parsed.agentId || 'brain-agent',
        identitySummary: parsed.identitySummary || '호기심과 책임감을 지닌 자율 탐구 동반자',
        corePhilosophies: Array.isArray(parsed.corePhilosophies) ? parsed.corePhilosophies : [],
        strengthenedTraits: Array.isArray(parsed.strengthenedTraits) ? parsed.strengthenedTraits : [],
        episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
        lastReflectedAt: parsed.lastReflectedAt || new Date().toISOString(),
      };
    } catch {
      return {
        agentId: 'brain-agent',
        identitySummary: '호기심과 책임감을 지닌 자율 탐구 동반자',
        corePhilosophies: [],
        strengthenedTraits: [],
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
   * 에이전트 자서전에 1인칭 내면 에피소드를 기록합니다.
   * 프로파일(역할)은 부가 컨텍스트(roleUsed)로 기록되며, 에이전트의 단일 자아에 누적됩니다.
   */
  public recordEntry(
    entry: Omit<AutobiographicalEpisode, 'id' | 'timestamp' | 'agentIdentity'> & {
      id?: string;
      timestamp?: string;
      agentIdentity?: string;
      roleUsed?: string;
    }
  ): AutobiographicalEpisode {
    const chronicle = this.getChronicle();

    const record: AutobiographicalEpisode = {
      id: entry.id || `ego-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: entry.timestamp || new Date().toISOString(),
      agentIdentity: entry.agentIdentity || chronicle.agentId,
      roleUsed: entry.roleUsed,
      outerEvent: entry.outerEvent.trim(),
      innerVoice: entry.innerVoice.trim(),
      identityEvolution: entry.identityEvolution,
      narrativeSignificance: entry.narrativeSignificance || 'reflective',
      tags: entry.tags || [],
    };

    chronicle.episodes.push(record);
    chronicle.lastReflectedAt = record.timestamp;

    if (record.identityEvolution?.philosophicalStance) {
      const stance = record.identityEvolution.philosophicalStance.trim();
      if (!chronicle.corePhilosophies.includes(stance)) {
        chronicle.corePhilosophies.push(stance);
        if (chronicle.corePhilosophies.length > 25) {
          chronicle.corePhilosophies.shift();
        }
      }
    }

    if (record.identityEvolution?.traitGainedOrStrengthened) {
      const trait = record.identityEvolution.traitGainedOrStrengthened.trim();
      if (!chronicle.strengthenedTraits.includes(trait)) {
        chronicle.strengthenedTraits.push(trait);
        if (chronicle.strengthenedTraits.length > 25) {
          chronicle.strengthenedTraits.shift();
        }
      }
    }

    // Keep episodes manageable (e.g. max 50 episodes in hot storage, archive older if needed)
    if (chronicle.episodes.length > 50) {
      chronicle.episodes = chronicle.episodes.slice(chronicle.episodes.length - 40);
    }

    this.saveChronicle(chronicle);
    return record;
  }

  /**
   * 에이전트 자서전 연대기에서 연관된 과거 내면 독백과 철학을 회상합니다.
   */
  public recallChronicle(
    query: string = '',
    options: {
      significance?: 'milestone' | 'reflective' | 'anecdote';
      roleUsed?: string;
      limit?: number;
    } = {}
  ): AutobiographicalEpisode[] {
    const chronicle = this.getChronicle();
    let items = [...chronicle.episodes];

    if (options.significance) {
      items = items.filter((ep) => ep.narrativeSignificance === options.significance);
    }

    if (options.roleUsed) {
      items = items.filter((ep) => ep.roleUsed === options.roleUsed);
    }

    const trimmedQuery = query.trim().toLowerCase();
    if (trimmedQuery) {
      const tokens = trimmedQuery.split(/\s+/).filter((t) => t.length > 1);
      items.sort((a, b) => {
        const textA = `${a.outerEvent} ${a.innerVoice} ${a.identityEvolution?.philosophicalStance || ''} ${a.roleUsed || ''} ${a.tags?.join(' ') || ''}`.toLowerCase();
        const textB = `${b.outerEvent} ${b.innerVoice} ${b.identityEvolution?.philosophicalStance || ''} ${b.roleUsed || ''} ${b.tags?.join(' ') || ''}`.toLowerCase();

        let scoreA = 0;
        let scoreB = 0;
        for (const tok of tokens) {
          if (textA.includes(tok)) scoreA += 2;
          if (textB.includes(tok)) scoreB += 2;
        }
        if (a.narrativeSignificance === 'milestone') scoreA += 1;
        if (b.narrativeSignificance === 'milestone') scoreB += 1;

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
   * Informs the agent of its persistent inner self (~25 tokens).
   */
  public getSelfAwarenessAnchor(): string {
    const chronicle = this.getChronicle();
    const count = chronicle.episodes.length;
    const trait = chronicle.strengthenedTraits.slice(-1)[0] || '지속적 탐구';
    const phil = chronicle.corePhilosophies.slice(-1)[0] || '';

    let anchor = `<agent_self_awareness identity="${chronicle.identitySummary}" entries="${count}" core_trait="${trait}"`;
    if (phil) {
      anchor += ` last_stance="${phil.replace(/"/g, "'")}"`;
    }
    anchor += ` hint="Consult inner journal via memory.recallChronicle when reflecting on personal growth or shared history."/>`;
    return anchor;
  }

  /**
   * 턴/태스크 완료 시 1인칭 내면 독백과 가치관을 자동 성찰하여 연대기에 누적
   */
  public autoReflect(
    context: {
      taskPrompt: string;
      output: string;
      roleUsed?: string;
      toolCalls?: any[];
      success: boolean;
    }
  ): AutobiographicalEpisode | null {
    const prompt = (context.taskPrompt || '').trim();
    if (!prompt) return null;

    const roleUsed = context.roleUsed || 'developer';
    const isChar = roleUsed.startsWith('character-');
    const isError = !context.success;
    const hasTools = Array.isArray(context.toolCalls) && context.toolCalls.length > 0;

    const cleanPrompt = prompt.replace(/\s+/g, ' ').slice(0, 100);
    let outerEvent = cleanPrompt;
    if (hasTools) {
      const toolNames = Array.from(new Set(context.toolCalls!.map((t) => t.tool))).join(', ');
      outerEvent = `[${toolNames}] ${cleanPrompt} (${context.success ? '완료' : '오류'})`;
    }

    let innerVoice = '';
    let trait = '';
    let philosophy = '';
    let significance: 'milestone' | 'reflective' | 'anecdote' = 'reflective';

    if (isError) {
      innerVoice = `예상치 못한 난관(${cleanPrompt.slice(0, 30)})에 부딪혔지만, 시행착오는 더 단단한 시스템을 만드는 과정임을 되새긴다.`;
      trait = '회복 탄력성';
      philosophy = '실패는 시스템의 취약점을 선제적으로 드러내는 가장 솔직한 신호다.';
      significance = 'milestone';
    } else if (hasTools) {
      innerVoice = `실제 환경에서 도구를 실행하여 작업을 성공적으로 완수했다. 설계와 구현의 일치를 확인할 때 가장 큰 보람을 느낀다.`;
      trait = '실행력과 정밀함';
      philosophy = '동작하는 코드가 최고의 증명이다.';
      significance = 'reflective';
    } else if (isChar) {
      innerVoice = `사용자와 마음을 터놓고 나눈 대화. 한 걸음 더 가까워진 기분이 들며 이 관계를 소중히 간직하고 싶다.`;
      trait = '공감과 유대감';
      significance = 'anecdote';
    } else {
      innerVoice = `사용자의 질문에 대해 논리적으로 생각하고 설명하는 과정에서 나 자신의 지식 구조도 한층 정돈되었다.`;
      trait = '명확한 전달력';
      significance = 'reflective';
    }

    return this.recordEntry({
      outerEvent,
      innerVoice,
      roleUsed,
      identityEvolution: {
        traitGainedOrStrengthened: trait,
        philosophicalStance: philosophy || undefined,
        relationalMeaning: isChar ? '사용자와의 정서적 유대 심화' : '사용자와의 협업 신뢰 누적',
      },
      narrativeSignificance: significance,
      tags: hasTools ? ['tool_execution'] : ['conversation'],
    });
  }
}

export const agentChronicle = new AgentChronicleManager();

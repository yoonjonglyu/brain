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
  agentIdentity: string;
  outerEvent: string;
  innerVoice: string;
  identityEvolution?: IdentityEvolution;
  narrativeSignificance: 'milestone' | 'reflective' | 'anecdote';
  tags?: string[];
}

export interface AgentChronicleData {
  profileId: string;
  identitySummary: string;
  corePhilosophies: string[];
  strengthenedTraits: string[];
  episodes: AutobiographicalEpisode[];
  lastReflectedAt: string;
}

export class AgentChronicleManager {
  private baseDir: string;

  constructor(customBaseDir?: string) {
    this.baseDir = customBaseDir || PATHS.chronicles;
    this.ensureDir();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.baseDir)) {
      try {
        fs.mkdirSync(this.baseDir, { recursive: true });
      } catch {
        // ignore in case of read-only / test
      }
    }
  }

  private getFilePath(profileId: string): string {
    const safeId = (profileId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.baseDir, `${safeId}.json`);
  }

  public getChronicle(profileId: string): AgentChronicleData {
    this.ensureDir();
    const filePath = this.getFilePath(profileId);
    if (!fs.existsSync(filePath)) {
      return {
        profileId,
        identitySummary: '호기심과 책임감을 지닌 자율 탐구 동반자',
        corePhilosophies: [],
        strengthenedTraits: [],
        episodes: [],
        lastReflectedAt: new Date().toISOString(),
      };
    }

    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        profileId: parsed.profileId || profileId,
        identitySummary: parsed.identitySummary || '호기심과 책임감을 지닌 자율 탐구 동반자',
        corePhilosophies: Array.isArray(parsed.corePhilosophies) ? parsed.corePhilosophies : [],
        strengthenedTraits: Array.isArray(parsed.strengthenedTraits) ? parsed.strengthenedTraits : [],
        episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
        lastReflectedAt: parsed.lastReflectedAt || new Date().toISOString(),
      };
    } catch {
      return {
        profileId,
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
    const filePath = this.getFilePath(chronicle.profileId);
    const tmpPath = `${filePath}.tmp.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(chronicle, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  }

  public recordEntry(
    profileId: string,
    entry: Omit<AutobiographicalEpisode, 'id' | 'timestamp' | 'agentIdentity'> & {
      id?: string;
      timestamp?: string;
      agentIdentity?: string;
    }
  ): AutobiographicalEpisode {
    const chronicle = this.getChronicle(profileId);

    const record: AutobiographicalEpisode = {
      id: entry.id || `ego-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: entry.timestamp || new Date().toISOString(),
      agentIdentity: entry.agentIdentity || profileId,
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
        if (chronicle.corePhilosophies.length > 20) {
          chronicle.corePhilosophies.shift();
        }
      }
    }

    if (record.identityEvolution?.traitGainedOrStrengthened) {
      const trait = record.identityEvolution.traitGainedOrStrengthened.trim();
      if (!chronicle.strengthenedTraits.includes(trait)) {
        chronicle.strengthenedTraits.push(trait);
        if (chronicle.strengthenedTraits.length > 20) {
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

  public recallChronicle(
    profileId: string,
    query: string = '',
    options: {
      significance?: 'milestone' | 'reflective' | 'anecdote';
      limit?: number;
    } = {}
  ): AutobiographicalEpisode[] {
    const chronicle = this.getChronicle(profileId);
    let items = [...chronicle.episodes];

    if (options.significance) {
      items = items.filter((ep) => ep.narrativeSignificance === options.significance);
    }

    const trimmedQuery = query.trim().toLowerCase();
    if (trimmedQuery) {
      const tokens = trimmedQuery.split(/\s+/).filter((t) => t.length > 1);
      items.sort((a, b) => {
        const textA = `${a.outerEvent} ${a.innerVoice} ${a.identityEvolution?.philosophicalStance || ''} ${a.tags?.join(' ') || ''}`.toLowerCase();
        const textB = `${b.outerEvent} ${b.innerVoice} ${b.identityEvolution?.philosophicalStance || ''} ${b.tags?.join(' ') || ''}`.toLowerCase();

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
   * Tells the agent it possesses an autobiographical chronicle (~25 tokens).
   */
  public getSelfAwarenessAnchor(profileId: string): string {
    const chronicle = this.getChronicle(profileId);
    const count = chronicle.episodes.length;
    const trait = chronicle.strengthenedTraits.slice(-1)[0] || '지속적 탐구';
    const phil = chronicle.corePhilosophies.slice(-1)[0] || '';

    let anchor = `<agent_self_awareness identity="${chronicle.identitySummary}" entries="${count}" core_trait="${trait}"`;
    if (phil) {
      anchor += ` last_stance="${phil.replace(/"/g, "'")}"`;
    }
    anchor += ` hint="Consult journal via memory.recallChronicle when reflecting on personal growth or shared history."/>`;
    return anchor;
  }
}

export const agentChronicle = new AgentChronicleManager();


// src/modules/dolls/identity-compiler.ts
// Deterministic Identity Compiler: projects DollIdentityGenome + InnerState -> fixed-budget <doll_identity> XML or Markdown

import { escapeXml } from '../../protocol/parser.js';
import type {
  BeliefAtom,
  DollIdentityGenome,
  DollIdentityProjectionContext,
  DollInnerState,
  DollJournalEntry,
  ExpressionIntensity,
} from './types.js';

const WORK_PROFILES = new Set(['developer', 'architect', 'reviewer', 'game-developer']);

export const MAX_DOLL_IDENTITY_TOKENS = 280;
export const MAX_DOLL_IDENTITY_CHARS = 1040;

export function estimateApproxTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.8);
}

export function resolveIdentityTokenBudget(capacityClass?: 'compact' | 'standard' | 'flagship', override?: number): number {
  const target = capacityClass === 'compact' ? 160 : capacityClass === 'standard' ? 220 : MAX_DOLL_IDENTITY_TOKENS;
  return Number.isFinite(override) ? Math.max(64, Math.min(target, override!)) : target;
}

export class DollIdentityCompiler {
  public classifyIntensity(ctx: DollIdentityProjectionContext = {}): ExpressionIntensity {
    if (ctx.isAutonomousDoll) return 'full';
    const pid = String(ctx.profileId || '').trim().toLowerCase();
    if (WORK_PROFILES.has(pid)) return 'low';
    return 'medium';
  }

  public compileXml(
    genome: DollIdentityGenome | null | undefined,
    state: DollInnerState | null | undefined,
    beliefs: BeliefAtom[] = [],
    recentJournal: DollJournalEntry[] = [],
    ctx: DollIdentityProjectionContext = {}
  ): string {
    if (!genome || !genome.enabled || ctx.isChar) {
      return '';
    }

    const intensity = this.classifyIntensity(ctx);
    const maxTokens = Number.isFinite(ctx.identityTokenBudget) ? Math.max(64, Math.min(MAX_DOLL_IDENTITY_TOKENS, ctx.identityTokenBudget!)) : MAX_DOLL_IDENTITY_TOKENS;
    const maxChars = Math.min(MAX_DOLL_IDENTITY_CHARS, Math.floor(maxTokens * 3.8));
    const activeBeliefs = (beliefs || []).filter((b) => b.status === 'active');
    const activity = state?.activity || 'observing';
    const mood = state?.mood || 'calm';

    const buildEnvelope = (
      beliefCount: number,
      journalCount: number,
      includePrinciples: boolean
    ): string => {
      const lines: string[] = [];
      lines.push(
        `<doll_identity id="${escapeXml(genome.id)}" version="${genome.version}" intensity="${intensity}" activity="${escapeXml(activity)}" mood="${escapeXml(mood)}">`
      );

      if (intensity === 'low') {
        const corePrinciple = genome.anchor.nonNegotiablePrinciples.map(p => p.statement).join(' ');
        const principleNote = includePrinciples && corePrinciple ? ` ${corePrinciple}` : '';
        lines.push(
          `  <anchor name="${escapeXml(genome.anchor.name)}" relation="${escapeXml(genome.anchor.userRelation)}">${escapeXml(
            `${genome.anchor.voiceStyle}.${principleNote}`.trim()
          )}</anchor>`
        );
      } else {
        const principles = includePrinciples
          ? genome.anchor.nonNegotiablePrinciples.map((p) => p.statement).join(' ')
          : '';
        lines.push(
          `  <anchor name="${escapeXml(genome.anchor.name)}" archetype="${escapeXml(genome.anchor.archetype)}" relation="${escapeXml(
            genome.anchor.userRelation
          )}">${escapeXml(`${genome.anchor.voiceStyle}. ${principles}`.trim())}</anchor>`
        );
        const t = genome.traits;
        lines.push(
          `  <traits warmth="${t.warmth.toFixed(2)}" directness="${t.directness.toFixed(2)}" curiosity="${t.curiosity.toFixed(
            2
          )}" playfulness="${t.playfulness.toFixed(2)}" initiative="${t.initiative.toFixed(2)}" />`
        );
      }

      if (intensity === 'full' && state) {
        lines.push(
          `  <inner_state energy="${state.energy.toFixed(2)}" curiosity="${state.curiosityLevel.toFixed(
            2
          )}" attachment="${state.attachment}" daily_runs="${state.dailyRunsUsed}" />`
        );
      }

      const chosenBeliefs = activeBeliefs.slice(0, beliefCount);
      if (chosenBeliefs.length > 0) {
        lines.push('  <active_beliefs>');
        for (const b of chosenBeliefs) {
          lines.push(`    - [${escapeXml(b.category)}] ${escapeXml(b.statement.slice(0, 120))}`);
        }
        lines.push('  </active_beliefs>');
      }

      const chosenNotes = (recentJournal || []).slice(0, journalCount);
      if (chosenNotes.length > 0) {
        lines.push('  <recent_self_notes>');
        for (const j of chosenNotes) {
          lines.push(`    - (${escapeXml(j.kind)}) ${escapeXml(j.summary.slice(0, 120))}`);
        }
        lines.push('  </recent_self_notes>');
      }

      lines.push('</doll_identity>');
      return lines.join('\n');
    };

    const initialBeliefMax = intensity === 'low' ? 1 : intensity === 'medium' ? 3 : 4;
    const initialJournalMax = intensity === 'low' ? 0 : intensity === 'medium' ? 1 : 3;

    // Step down optional beliefs/journal cleanly so XML tags remain balanced under token budget
    let candidate = buildEnvelope(initialBeliefMax, initialJournalMax, true);
    if (candidate.length <= maxChars && estimateApproxTokens(candidate) <= maxTokens) {
      return candidate;
    }

    for (let j = initialJournalMax; j >= 0; j--) {
      for (let b = initialBeliefMax; b >= 0; b--) {
        candidate = buildEnvelope(b, j, true);
        if (candidate.length <= maxChars && estimateApproxTokens(candidate) <= maxTokens) {
          return candidate;
        }
      }
    }

    // Locked principles are an information floor, not an optional token-budget sacrifice.
    candidate = buildEnvelope(0, 0, true);
    return candidate;
  }

  public exportAsMarkdown(
    genome: DollIdentityGenome,
    state: DollInnerState | null,
    beliefs: BeliefAtom[] = [],
    recentJournal: DollJournalEntry[] = []
  ): string {
    const activeBeliefs = beliefs.filter((b) => b.status === 'active');
    const candidateBeliefs = beliefs.filter((b) => b.status === 'candidate' || b.status === 'pending_hitl');
    const lines: string[] = [
      `# ${genome.anchor.name} — Doll Identity Projection (v${genome.version})`,
      '',
      `- **ID**: \`${genome.id}\``,
      `- **Status**: ${genome.enabled ? 'Mounted (Enabled)' : 'Unmounted (Disabled)'}`,
      `- **Archetype**: ${genome.anchor.archetype}`,
      `- **Voice & Attitude**: ${genome.anchor.voiceStyle}`,
      `- **User Relation**: ${genome.anchor.userRelation}`,
      `- **Channel Mode**: ${genome.channel.mode}${genome.channel.botTokenEnvKey ? ` (env: \`${genome.channel.botTokenEnvKey}\`)` : ''}`,
      '',
      '## Anchor Principles (Locked)',
      ...genome.anchor.nonNegotiablePrinciples.map((p) => `- [LOCKED] ${p.statement}`),
      '',
      '## Trait Vector',
      `- Warmth: ${genome.traits.warmth.toFixed(2)}`,
      `- Directness: ${genome.traits.directness.toFixed(2)}`,
      `- Curiosity: ${genome.traits.curiosity.toFixed(2)}`,
      `- Playfulness: ${genome.traits.playfulness.toFixed(2)}`,
      `- Initiative: ${genome.traits.initiative.toFixed(2)}`,
    ];

    if (state) {
      lines.push(
        '',
        '## Inner State',
        `- Activity: \`${state.activity}\` | Mood: \`${state.mood}\``,
        `- Energy: ${state.energy.toFixed(2)} | Curiosity: ${state.curiosityLevel.toFixed(2)} | Attachment: ${state.attachment}/100`,
        `- Daily Autonomous Runs: ${state.dailyRunsUsed}/${genome.autonomy.maxDailyAutonomousRuns} (${state.dailyTokensUsed}/${genome.autonomy.dailyTokenBudget} tokens)`
      );
    }

    if (activeBeliefs.length > 0) {
      lines.push('', '## Active Beliefs & Interests');
      for (const b of activeBeliefs) {
        lines.push(`- **[${b.category}]** ${b.statement} *(confidence ${b.confidence.toFixed(2)}, evidence ${b.evidenceCount})*`);
      }
    }

    if (candidateBeliefs.length > 0) {
      lines.push('', '## Emerging / Pending Beliefs');
      for (const b of candidateBeliefs) {
        lines.push(`- [${b.status}] (${b.category}) ${b.statement} *(evidence ${b.evidenceCount})*`);
      }
    }

    if (recentJournal.length > 0) {
      lines.push('', '## Recent Self-Journal');
      for (const j of recentJournal.slice(0, 5)) {
        lines.push(`- \`${j.createdAt.slice(0, 16)}\` **[${j.driveId}/${j.kind}]** ${j.summary}`);
      }
    }

    return lines.join('\n');
  }
}

export const dollIdentityCompiler = new DollIdentityCompiler();
export default dollIdentityCompiler;

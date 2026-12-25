// src/modules/council/index.ts
// Multi-Profile Collaboration Roundtable & Worktree Handoff Orchestrator (/council)

import orchestrator from '../../core/skills/orchestrator.js';
import pathGuard from '../../guards/path-guard.js';
import worktreeManager, { type WorktreeInfo } from '../../core/sandbox/worktree.js';
import logger from '../../infra/log/index.js';
import type { Session } from 'types';

export type CouncilMode = 'engineering' | 'roundtable';

export type CouncilTurnExecutor = (
  profileId: string,
  prompt: string,
  stageLabel: string
) => Promise<string>;

export interface CouncilRunOptions {
  mode?: CouncilMode;
  profiles?: string[];
  rounds?: number;
  isolateWorktree?: boolean;
  parentCwd?: string;
  executeTurn?: CouncilTurnExecutor;
}

export interface CouncilTurnEntry {
  round: number;
  stage: string;
  profileId: string;
  profileName: string;
  output: string;
  durationMs: number;
}

export interface CouncilResult {
  topic: string;
  mode: CouncilMode;
  profiles: string[];
  turns: CouncilTurnEntry[];
  worktreeBranch?: string;
  worktreePath?: string;
  worktreeDiffStat?: string;
  summary: string;
}

import { getRunnerFacade } from '../../kernel/contracts/runner.js';

async function defaultExecuteTurn(profileId: string, prompt: string, stageLabel: string): Promise<string> {
  const runner = getRunnerFacade();
  if (!runner) {
    throw new Error('RunnerFacade is not registered for council execution.');
  }
  const session: Session = {
    sessionId: `council-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    history: [],
    context: {},
    metadata: { councilStage: stageLabel },
  };
  orchestrator.bindProfile(session, profileId);
  const res = await runner.run(session, prompt, []);
  return String(res?.output || '').trim();
}

export class CouncilOrchestrator {
  async run(topic: string, options: CouncilRunOptions = {}): Promise<CouncilResult> {
    const cleanTopic = (topic || '').trim();
    if (!cleanTopic) {
      throw new Error('Topic or engineering objective is required for /council.');
    }

    const requestedProfiles = Array.isArray(options.profiles)
      ? options.profiles.map((p) => p.trim()).filter(Boolean)
      : [];

    const mode: CouncilMode =
      options.mode ||
      (requestedProfiles.length > 0 && requestedProfiles.join(',') !== 'architect,developer,reviewer'
        ? 'roundtable'
        : 'engineering');

    const speakers =
      requestedProfiles.length > 0
        ? requestedProfiles
        : mode === 'engineering'
          ? ['architect', 'developer', 'reviewer']
          : ['architect', 'reviewer', 'chat'];

    const rounds = Math.max(1, Math.min(3, Math.floor(options.rounds ?? 1)));
    const executor = options.executeTurn || defaultExecuteTurn;
    const turns: CouncilTurnEntry[] = [];

    if (mode === 'engineering') {
      const parentCwd = options.parentCwd || pathGuard.getWorkspaceRoot();
      let wtInfo: WorktreeInfo | null = null;
      let worktreeDiffStat = '';
      let worktreeDiffPatch = '';

      // Stage 1: Architect
      const archId = speakers[0] || 'architect';
      const archName = orchestrator.getProfile(archId)?.name || archId;
      const archStart = Date.now();
      const archOutput = await executor(
        archId,
        `[Council Stage 1 — Architecture & Plan]\nAnalyze the goal carefully and produce a crisp implementation blueprint, target files, edge cases, and verification steps.\n\nObjective:\n${cleanTopic}`,
        'architecture'
      );
      turns.push({
        round: 1,
        stage: 'architecture',
        profileId: archId,
        profileName: archName,
        output: archOutput,
        durationMs: Date.now() - archStart,
      });

      // Stage 2: Developer (optionally inside isolated Git Worktree)
      const devId = speakers[1] || 'developer';
      const devName = orchestrator.getProfile(devId)?.name || devId;
      if (options.isolateWorktree) {
        try {
          wtInfo = await worktreeManager.createSubagentWorktree(parentCwd, `council-${Date.now().toString(36)}`);
        } catch (err: any) {
          logger.warn(`[Council] Worktree creation skipped: ${err?.message || err}`);
        }
      }

      let devOutput = '';
      const devStart = Date.now();
      const wtNotice = wtInfo ? `\n[Isolated Worktree]: Running on branch '${wtInfo.branch}' at ${wtInfo.path}` : '';
      const runStage2 = () =>
        executor(
          devId,
          `[Council Stage 2 — Implementation]${wtNotice}\nImplement cleanly following the Architect blueprint below.\n\nObjective:\n${cleanTopic}\n\n[Architect Blueprint]:\n${archOutput.slice(0, 3000)}`,
          'implementation'
        );
      try {
        devOutput = wtInfo
          ? await pathGuard.runWithWorkspaceRoot(wtInfo.path, runStage2)
          : await runStage2();
        turns.push({
          round: 1,
          stage: 'implementation',
          profileId: devId,
          profileName: devName,
          output: devOutput,
          durationMs: Date.now() - devStart,
        });

        if (wtInfo) {
          try {
            const diff = await worktreeManager.getWorktreeDiff(wtInfo.branch, parentCwd);
            worktreeDiffStat = diff.stat || '';
            worktreeDiffPatch = diff.patch || '';
          } catch (_) {}
        }

        // Stage 3: Reviewer (inspects diff & implementation output)
        const revId = speakers[2] || 'reviewer';
        const revName = orchestrator.getProfile(revId)?.name || revId;
        const revStart = Date.now();
        const diffSection = worktreeDiffPatch
          ? `\n\n[Worktree Diff (${wtInfo?.branch})]:\n${worktreeDiffPatch.slice(0, 3500)}`
          : worktreeDiffStat
            ? `\n\n[Worktree Diff Stat]:\n${worktreeDiffStat}`
            : '';
        const revOutput = await executor(
          revId,
          `[Council Stage 3 — Verification & Audit]\nReview the implementation against the Architect blueprint for bugs, regressions, security issues, and test gaps.\n\nObjective:\n${cleanTopic}\n\n[Developer Output]:\n${devOutput.slice(0, 2500)}${diffSection}`,
          'review'
        );
        turns.push({
          round: 1,
          stage: 'review',
          profileId: revId,
          profileName: revName,
          output: revOutput,
          durationMs: Date.now() - revStart,
        });

        return {
          topic: cleanTopic,
          mode,
          profiles: speakers,
          turns,
          ...(wtInfo ? { worktreeBranch: wtInfo.branch, worktreePath: wtInfo.path } : {}),
          ...(worktreeDiffStat ? { worktreeDiffStat } : {}),
          summary: revOutput.slice(0, 800),
        };
      } finally {
        if (wtInfo) {
          try {
            await worktreeManager.finalizeSubagentWorktree(wtInfo as any, { prune: true });
          } catch (_) {}
        }
      }
    }

    // Roundtable mode: sequential multi-speaker rounds sharing accumulating transcript
    for (let r = 1; r <= rounds; r++) {
      for (const speakerId of speakers) {
        const prof = orchestrator.getProfile(speakerId);
        const speakerName = prof?.name || speakerId;
        const transcript = turns
          .slice(-8)
          .map((t) => `[${t.profileName} (R${t.round})]: ${t.output.slice(0, 700)}`)
          .join('\n\n');

        const turnPrompt =
          `[Council Roundtable — Round ${r}/${rounds}]\n` +
          `Topic: ${cleanTopic}\n` +
          (transcript ? `\n[Discussion So Far]:\n${transcript}\n` : '') +
          `\nRespond concisely from your unique role/persona perspective ('${speakerName}'), adding concrete insights or reacting to prior speakers.`;

        const startedAt = Date.now();
        const out = await executor(speakerId, turnPrompt, `round-${r}`);
        turns.push({
          round: r,
          stage: `round-${r}`,
          profileId: speakerId,
          profileName: speakerName,
          output: out,
          durationMs: Date.now() - startedAt,
        });
      }
    }

    const lastTurn = turns[turns.length - 1];
    return {
      topic: cleanTopic,
      mode: 'roundtable',
      profiles: speakers,
      turns,
      summary: lastTurn ? lastTurn.output.slice(0, 800) : '',
    };
  }
}

export const councilOrchestrator = new CouncilOrchestrator();
export default councilOrchestrator;

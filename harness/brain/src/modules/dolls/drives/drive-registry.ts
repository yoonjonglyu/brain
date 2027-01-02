// src/modules/dolls/drives/drive-registry.ts
// Pluggable Drive Registry & Cooldown/Weight Scorer

import type { DriveCandidate, DriveConfig, DriveContext, DriveId, DrivePlugin } from '../types.js';

export interface ScoredDriveSelection {
  plugin: DrivePlugin;
  candidate: DriveCandidate;
  weight: number;
  score: number;
}

export class DriveRegistry {
  private _plugins = new Map<DriveId, DrivePlugin>();

  public register(plugin: DrivePlugin): void {
    this._plugins.set(plugin.id, plugin);
  }

  public unregister(id: DriveId): boolean {
    return this._plugins.delete(id);
  }

  public get(id: DriveId): DrivePlugin | undefined {
    return this._plugins.get(id);
  }

  public list(): DrivePlugin[] {
    return Array.from(this._plugins.values());
  }

  public isOnCooldown(cfg: DriveConfig | undefined, now: Date): boolean {
    if (!cfg || !cfg.lastTriggeredAt) return false;
    const cooldownMs = Math.max(0, Number(cfg.cooldownMinutes || 0)) * 60 * 1000;
    if (cooldownMs <= 0) return false;
    const lastMs = new Date(cfg.lastTriggeredAt).getTime();
    if (!Number.isFinite(lastMs)) return false;
    return now.getTime() - lastMs < cooldownMs;
  }

  public evaluateBest(
    ctx: DriveContext,
    configs: Record<DriveId, DriveConfig>
  ): ScoredDriveSelection | null {
    const candidates: ScoredDriveSelection[] = [];

    for (const plugin of this._plugins.values()) {
      const cfg = configs[plugin.id];
      if (!cfg || !cfg.enabled) continue;
      if (this.isOnCooldown(cfg, ctx.now)) continue;

      const weight = Math.max(0, Math.min(1, Number(cfg.weight ?? 0.5)));
      if (weight <= 0) continue;

      const cand = plugin.evaluate(ctx);
      if (!cand || cand.urgency <= 0) continue;

      const urgency = Math.max(0, Math.min(1, Number(cand.urgency)));
      const score = Number((urgency * weight).toFixed(4));
      candidates.push({
        plugin,
        candidate: { ...cand, urgency },
        weight,
        score,
      });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0];
  }
}

export function buildDriveTaskPrompt(
  driveLabel: string,
  candidate: DriveCandidate,
  ctx: DriveContext,
  objectiveInstruction: string
): string {
  return [
    `[Autonomous Doll Life Tick — Drive: ${driveLabel}]`,
    `Focus: ${candidate.focus}`,
    `Trigger Reason: ${candidate.reason}`,
    `Isolated Workspace: ${ctx.workspaceDir}`,
    `Objective: ${objectiveInstruction}`,
    '',
    'Respond concisely in JSON or short summary:',
    '{"summary": "<1-2 sentence journal note of what you observed/created>", "shareWithUser": <true|false>, "shareMessage": "<warm natural 1-2 sentence message when shareWithUser is true, else empty string>", "artifacts": []}',
  ].join('\n');
}

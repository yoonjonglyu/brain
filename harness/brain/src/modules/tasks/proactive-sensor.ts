// src/modules/tasks/proactive-sensor.ts
// Brain Safe In-Process Proactive Situational Awareness Sensor Engine
// Lock-free, debounced, cooldown-guarded proactive anomaly detector & actionable notifier.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import pathGuard from '../../guards/path-guard.js';
import config from '../../infra/config/index.js';
import dataManager from '../../infra/data-manager.js';
import { readJson, writeJsonAtomic } from '../../infra/fs-utils.js';
import { getProactiveAssistantBridge } from './types.js';
import profileMemory from '../../core/memory/profile-memory.js';
import unifiedTimeline from '../../core/memory/unified-timeline.js';
import {
  evaluateInterruptionGate,
  synthesizeImpulseMessageAsync,
} from './proactive-synthesizer.js';

export interface AnomalyReport {
  id: string;
  type: 'task_failure' | 'error_spike' | 'storage_limit' | 'stale_blocker' | 'git_conflict';
  severity: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  summary: string;
  suggestedActions: string[];
  metadata?: Record<string, any>;
  detectedAt: string;
}

export interface SensorOptions {
  cooldownHours?: number;
  errorThreshold?: number;
  storageThresholdBytes?: number;
  deliverTarget?: string;
}

export interface CompanionImpulseReport {
  id: string;
  profileId: string;
  profileName: string;
  type: 'due_commitment' | 'emotional_care' | 'absence_checkin';
  message: string;
  deliverTarget?: string;
  atomId?: string;
  synthesizedByLlm?: boolean;
  detectedAt: string;
}

export interface CompanionImpulseOptions {
  now?: Date;
  profileId?: string;
  forceOptIn?: boolean;
  ignoreQuietHours?: boolean;
  ignoreBackoff?: boolean;
  synthesize?: boolean;
  deliverTarget?: string;
  generateFn?: (prompt: string, system: string) => Promise<string>;
}

export class ProactiveSensorHub {
  private _customCooldownFile?: string;
  public cooldowns: Record<string, string>; // anomalyHash -> expiresAt ISO string
  public defaultCooldownMs: number;

  get cooldownFile(): string {
    return this._customCooldownFile || path.join(PATHS.tasks, 'sensor_cooldown.json');
  }
  set cooldownFile(val: string) {
    this._customCooldownFile = val;
    this.cooldowns = this._loadCooldowns();
  }

  constructor() {
    this.defaultCooldownMs = config.get('sensor.cooldownMs', 4 * 60 * 60 * 1000); // Default 4-hour cooldown
    this.cooldowns = {};
  }

  _loadCooldowns(): Record<string, string> {
    if (!this._customCooldownFile) return {};
    try {
      return readJson<Record<string, string>>(this._customCooldownFile, {}) || {};
    } catch {
      return {};
    }
  }

  _saveCooldowns(): void {
    if (!this._customCooldownFile) return;
    try {
      writeJsonAtomic(this._customCooldownFile, this.cooldowns);
    } catch (_) {}
  }

  /**
   * Suppress duplicate alerts (Cooldown Check - SQLite WAL default, compatible with custom file override)
   */
  isCoolingDown(hashKey: string): boolean {
    if (!this._customCooldownFile) {
      try {
        const assistant = getProactiveAssistantBridge();
  if (assistant?.store && typeof assistant.store.isCoolingDown === 'function') {
          return assistant.store.isCoolingDown(hashKey);
        }
      } catch (_) {}
    }

    const expiresAt = this.cooldowns[hashKey];
    if (!expiresAt) return false;
    if (new Date(expiresAt).getTime() > Date.now()) {
      return true; // Cooldown active
    }
    delete this.cooldowns[hashKey];
    return false;
  }

  markCooldown(hashKey: string, durationMs: number = this.defaultCooldownMs): void {
    if (!this._customCooldownFile) {
      try {
        const assistant = getProactiveAssistantBridge();
  if (assistant?.store && typeof assistant.store.markCooldown === 'function') {
          assistant.store.markCooldown(hashKey, durationMs);
          return;
        }
      } catch (_) {}
    }

    this.cooldowns[hashKey] = new Date(Date.now() + durationMs).toISOString();
    this._saveCooldowns();
  }

  /**
   * Git repository safety lock check (Lock-Free Fail-Safe)
   */
  isGitLocked(): boolean {
    const lockFile = path.join(pathGuard.getWorkspaceRoot(), '.git', 'index.lock');
    return fs.existsSync(lockFile);
  }

  /**
   * Run comprehensive proactive situational sensing (low-cost in-process checks)
   */
  async probeAnomalies(options: SensorOptions = {}): Promise<AnomalyReport[]> {
    const anomalies: AnomalyReport[] = [];

    // 1. Task queue consecutive/critical failure sensor
    try {
      const assistant = getProactiveAssistantBridge();
    const failedTasks = assistant?.listTasks ? assistant.listTasks({ status: 'failed' }) : [];
      for (const t of failedTasks.slice(0, 3)) {
        const hash = `task_failed_${t.id}_${(t.error || '').slice(0, 30)}`;
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: t.id,
            type: 'task_failure',
            severity: t.priority === 'critical' ? 'critical' : 'high',
            title: `Background Task Failed: "${t.title}"`,
            summary: `An error occurred while executing task [${t.id}]: ${t.error || 'Unknown error'}`,
            suggestedActions: [
              `/task status ${t.id} (View detailed logs)`,
              `/task cancel ${t.id} (Clear from queue)`,
            ],
            metadata: { taskId: t.id, error: t.error },
            detectedAt: new Date().toISOString(),
          });
          this.markCooldown(hash);
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Task failure probe skipped: ${err?.message || err}`);
    }

    // 2. System error rate spike sensor (check error rate over the last 15 minutes)
    try {
      const errorThreshold = options.errorThreshold || config.get('sensor.errorThreshold', 10);
      const recentErrors = dataManager.getRecentErrorRate(15);
      if (recentErrors.errorCount >= errorThreshold) {
        const hash = `error_spike_${Math.floor(Date.now() / (30 * 60 * 1000))}`; // 30-minute bucket hash
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: `err-spike-${Date.now()}`,
            type: 'error_spike',
            severity: 'critical',
            title: `System Error Spike in Last 15 Minutes (${recentErrors.errorCount} detected)`,
            summary: `${recentErrors.errorCount} errors were detected in recent logs. Top error: "${recentErrors.errors[0]?.message.slice(0, 80) || 'Unknown'}"`,
            suggestedActions: [
              `/logs errors (Check recent error list)`,
              `/status (Diagnose system health and pipeline)`,
            ],
            metadata: { count: recentErrors.errorCount },
            detectedAt: new Date().toISOString(),
          });
          this.markCooldown(hash, 2 * 60 * 60 * 1000); // 2-hour cooldown
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Error rate probe skipped: ${err?.message || err}`);
    }

    // 3. Disk and data storage capacity sensor (check data directory upper threshold)
    try {
      const storageThreshold = options.storageThresholdBytes || config.get('sensor.storageThresholdBytes', 500 * 1024 * 1024); // Default 500MB
      const storage = dataManager.getStorageStats();
      if (storage.totalBytes > storageThreshold) {
        const hash = `storage_limit_${Math.floor(storage.totalBytes / (50 * 1024 * 1024))}`;
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: `storage-limit-${Date.now()}`,
            type: 'storage_limit',
            severity: 'medium',
            title: `Data Storage Capacity Warning (${storage.totalFormatted})`,
            summary: `Logs and session data have reached ${storage.totalFormatted}. (Logs: ${storage.categories.logs.formatted}, Sessions: ${storage.categories.sessions.formatted})`,
            suggestedActions: [
              `/logs clean 7 (Automatically delete old logs older than 7 days)`,
              `/logs stats (View detailed storage breakdown)`,
            ],
            metadata: { totalBytes: storage.totalBytes, formatted: storage.totalFormatted },
            detectedAt: new Date().toISOString(),
          });
          this.markCooldown(hash, 24 * 60 * 60 * 1000); // 24-hour cooldown
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Storage probe skipped: ${err?.message || err}`);
    }

    // 4. Stale unresolved profile blocker sensor
    try {
      const devProfile = profileMemory.load('developer');
      if (devProfile && devProfile.recentBlocker && devProfile.recentBlocker.trim() !== 'None') {
        const hash = `blocker_${crypto.createHash('md5').update(devProfile.recentBlocker).digest('hex').slice(0, 8)}`;
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: `blocker-${Date.now()}`,
            type: 'stale_blocker',
            severity: 'medium',
            title: `Stale Work Blocker Detected: "${devProfile.recentBlocker.slice(0, 40)}"`,
            summary: `A long-standing blocker is registered in the developer profile: "${devProfile.recentBlocker}"`,
            suggestedActions: [
              `/plan ${devProfile.recentBlocker} (Execute a 3-step plan to resolve the blocker)`,
              `/profile update (Update blocker status)`,
            ],
            metadata: { blocker: devProfile.recentBlocker },
            detectedAt: new Date().toISOString(),
          });
          this.markCooldown(hash, 12 * 60 * 60 * 1000); // 12-hour cooldown
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Blocker probe skipped: ${err?.message || err}`);
    }

    return anomalies;
  }

  /**
   * Send proactive anomaly briefings to user messengers or channels
   */
  async notifyAnomalies(anomalies: AnomalyReport[], deliverTarget?: string): Promise<number> {
    if (!anomalies || anomalies.length === 0) return 0;

    let deliveredCount = 0;

    for (const anom of anomalies) {
      const severityIcon = anom.severity === 'critical' ? '🚨' : anom.severity === 'high' ? '⚠️' : 'ℹ️';
      const actionsText = anom.suggestedActions.map((act) => `  👉 ${act}`).join('\n');

      const message = `${severityIcon} [Proactive Assistant Alert] ${anom.title}\n\n` +
        `• Details: ${anom.summary}\n` +
        `• Detected At: ${new Date(anom.detectedAt).toLocaleTimeString('en-US')}\n\n` +
        `[Recommended Actions]\n${actionsText}`;

      const defaultGatewayTarget = config.get('gateway.telegram.chatId')
        ? 'telegram'
        : config.get('gateway.slack.channelId')
          ? 'slack'
          : config.get('gateway.discord.channelId')
            ? 'discord'
            : 'local';
      const target = deliverTarget || defaultGatewayTarget;
      try {
        const assistant = getProactiveAssistantBridge();
        if (!assistant?.dispatchDelivery) continue;
        const ok = await assistant.dispatchDelivery(target, { id: anom.id, title: anom.title } as any, message);
        if (ok === false) {
          logger.warn(`[ProactiveSensor] Anomaly notification delivery returned false for [${anom.type}] via ${target}`);
          continue;
        }
        deliveredCount++;
        logger.info(`[ProactiveSensor] Notified user about anomaly [${anom.type}] via ${target}`);
      } catch (err: any) {
        logger.warn(`[ProactiveSensor] Failed to deliver anomaly notification: ${err.message}`);
      }
    }

    return deliveredCount;
  }

  private _isWithinQuietHours(now: Date, quietHours?: { start: number; end: number }): boolean {
    const start = quietHours?.start ?? 23;
    const end = quietHours?.end ?? 8;
    const hour = now.getHours();
    if (start === end) return false;
    if (start > end) {
      return hour >= start || hour < end;
    }
    return hour >= start && hour < end;
  }

  /**
   * Dot-inspired Proactive Companion Impulse Sensor:
   * Checks profiles with memoryPolicy.enableProactive (or targeted profileId) for due commitments,
   * lingering emotional concern, or extended absence while enforcing quietHours, cooldowns, and daily caps.
   */
  async probeCompanionImpulses(options: CompanionImpulseOptions = {}): Promise<CompanionImpulseReport[]> {
    const reports: CompanionImpulseReport[] = [];
    const now = options.now || new Date();
    const nowMs = now.getTime();
    const todayStr = now.toISOString().slice(0, 10);

    try {
      const { default: orchestrator } = await import('../../core/skills/orchestrator.js');
      const allProfiles = orchestrator.listProfiles ? orchestrator.listProfiles() : [];
      const matched = options.profileId
        ? allProfiles.filter((p) => p.profileId === options.profileId)
        : allProfiles.filter((p) => p.memoryPolicy?.enableProactive === true || options.forceOptIn === true);
      const candidates =
        options.profileId && matched.length === 0 && options.forceOptIn
          ? [{ profileId: options.profileId, name: options.profileId } as any]
          : matched;

      for (const prof of candidates) {
        const policy = prof.memoryPolicy;
        if (!options.profileId && !options.forceOptIn && policy?.enableProactive !== true) continue;

        const proCfg = policy?.proactive || {};
        if (!options.ignoreQuietHours && this._isWithinQuietHours(now, proCfg.quietHours)) {
          continue;
        }

        const cooldownHours = Math.max(1, proCfg.minCooldownHours ?? 8);
        const cooldownKey = `impulse_${prof.profileId}`;
        if (this.isCoolingDown(cooldownKey)) {
          continue;
        }

        const memRecord = profileMemory.load(prof.profileId);
        const maxDaily = proCfg.maxDailyPings ?? 2;
        const dailyMeta = memRecord.relational?.proactiveDaily;
        const sentToday = dailyMeta?.date === todayStr ? Number(dailyMeta.count || 0) : 0;
        if (sentToday >= maxDaily) {
          continue;
        }

        if (!options.ignoreBackoff) {
          const gate = evaluateInterruptionGate({
            unansweredCount: memRecord.relational?.unansweredProactiveCount,
            maxUnansweredPings: proCfg.maxUnansweredPings,
          });
          if (!gate.allowed) {
            continue;
          }
        }

        const scopeId = policy?.writeScope || policy?.scopeId || prof.profileId;
        const target = options.deliverTarget || proCfg.deliverTarget;
        const synthEnabled = options.synthesize !== false && proCfg.enableVoiceSynthesis !== false;

        // 1. Due Commitment check-in (highest priority)
        const dueCommitments = profileMemory.listOpenCommitments(scopeId, now.toISOString());
        if (dueCommitments.length > 0) {
          const cm = dueCommitments[0];
          const displayName = prof.name || prof.profileId;
          const synth = await synthesizeImpulseMessageAsync(
            {
              profile: prof,
              type: 'due_commitment',
              commitmentContent: cm.content,
              recentMemories: memRecord.relational?.sharedMemories,
            },
            {
              enableLlm: synthEnabled,
              generateFn: options.generateFn,
            }
          );
          reports.push({
            id: `imp-commit-${cm.id}`,
            profileId: prof.profileId,
            profileName: displayName,
            type: 'due_commitment',
            atomId: cm.id,
            deliverTarget: target,
            message: synth.message,
            synthesizedByLlm: synth.synthesizedByLlm,
            detectedAt: now.toISOString(),
          });
          this.markCooldown(cooldownKey, cooldownHours * 60 * 60 * 1000);
          continue;
        }

        // 2. Emotional Care follow-up (mood === 'concerned' & 6h..48h since lastInteraction)
        const lastIso = memRecord.relational?.lastInteraction;
        if (lastIso) {
          const elapsedHours = (nowMs - Date.parse(lastIso)) / 3600000;
          if (memRecord.relational?.mood === 'concerned' && elapsedHours >= 6 && elapsedHours <= 48) {
            const displayName = prof.name || prof.profileId;
            const synth = await synthesizeImpulseMessageAsync(
              {
                profile: prof,
                type: 'emotional_care',
                elapsedHours,
                recentMemories: memRecord.relational?.sharedMemories,
              },
              {
                enableLlm: synthEnabled,
                generateFn: options.generateFn,
              }
            );
            reports.push({
              id: `imp-care-${prof.profileId}-${nowMs}`,
              profileId: prof.profileId,
              profileName: displayName,
              type: 'emotional_care',
              deliverTarget: target,
              message: synth.message,
              synthesizedByLlm: synth.synthesizedByLlm,
              detectedAt: now.toISOString(),
            });
            this.markCooldown(cooldownKey, cooldownHours * 60 * 60 * 1000);
            continue;
          }

          // 3. Absence Check-in (>= 72 hours since lastInteraction)
          if (elapsedHours >= 72) {
            const displayName = prof.name || prof.profileId;
            const synth = await synthesizeImpulseMessageAsync(
              {
                profile: prof,
                type: 'absence_checkin',
                elapsedHours,
                recentMemories: memRecord.relational?.sharedMemories,
              },
              {
                enableLlm: synthEnabled,
                generateFn: options.generateFn,
              }
            );
            reports.push({
              id: `imp-absent-${prof.profileId}-${nowMs}`,
              profileId: prof.profileId,
              profileName: displayName,
              type: 'absence_checkin',
              deliverTarget: target,
              message: synth.message,
              synthesizedByLlm: synth.synthesizedByLlm,
              detectedAt: now.toISOString(),
            });
            this.markCooldown(cooldownKey, Math.max(24, cooldownHours) * 60 * 60 * 1000);
          }
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Companion impulse probe skipped: ${err?.message || err}`);
    }

    return reports;
  }

  /**
   * Deliver companion proactive check-ins via Assistant delivery channels and mark commitments resolved + daily count.
   */
  async notifyCompanionImpulses(impulses: CompanionImpulseReport[], deliverTarget?: string): Promise<number> {
    if (!impulses || impulses.length === 0) return 0;
    let delivered = 0;

    for (const imp of impulses) {
      const defaultGatewayTarget = config.get('gateway.telegram.chatId')
        ? 'telegram'
        : config.get('gateway.slack.channelId')
          ? 'slack'
          : config.get('gateway.discord.channelId')
            ? 'discord'
            : 'local';
      const target = deliverTarget || imp.deliverTarget || defaultGatewayTarget;
      try {
        const assistant = getProactiveAssistantBridge();
    if (!assistant?.dispatchDelivery) continue;
    const ok = await assistant.dispatchDelivery(target, { id: imp.id, title: `${imp.profileName} Check-in` } as any, imp.message);
        if (ok === false) {
          logger.warn(`[ProactiveSensor] Companion impulse delivery returned false for '${imp.profileId}' via ${target}`);
          continue;
        }
        if (imp.atomId) {
          profileMemory.resolveAtom(imp.atomId, 'resolved');
        }
        const rec = profileMemory.load(imp.profileId);
        const todayStr = new Date().toISOString().slice(0, 10);
        if (!rec.relational) rec.relational = { affinity: 0, mood: 'neutral', sharedMemories: [] };
        const prevCount = rec.relational.proactiveDaily?.date === todayStr ? Number(rec.relational.proactiveDaily.count || 0) : 0;
        rec.relational.proactiveDaily = { date: todayStr, count: prevCount + 1 };
        rec.relational.unansweredProactiveCount = Number(rec.relational.unansweredProactiveCount || 0) + 1;
        profileMemory.save(imp.profileId, rec);

        // Echo proactive outreach into UnifiedTimeline so user replies across any channel stay in context
        try {
          const { default: orchestrator } = await import('../../core/skills/orchestrator.js');
          const prof = orchestrator.getProfile ? orchestrator.getProfile(imp.profileId) : null;
          const scopeId = prof?.memoryPolicy?.writeScope || prof?.memoryPolicy?.scopeId || imp.profileId;
          unifiedTimeline.recordEvent({
            scopeId,
            channel: 'proactive',
            sessionId: `proactive-${imp.profileId}`,
            role: 'proactive',
            content: imp.message,
          });
        } catch (_) {}

        delivered++;
      } catch (err: any) {
        logger.warn(`[ProactiveSensor] Failed to deliver companion impulse: ${err.message}`);
      }
    }
    return delivered;
  }
}

const defaultProactiveSensor = new ProactiveSensorHub();
export default defaultProactiveSensor;

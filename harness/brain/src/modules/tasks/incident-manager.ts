// src/modules/tasks/incident-manager.ts
// Durable Failure Incident Deduplication Engine
// Inspired by Hermes Agent Architecture: Prevents notification spamming by grouping recurring failures into incidents.

import { createHash } from 'crypto';

export interface IncidentRecord {
  id: string;
  taskId: string;
  signature: string;
  rawError: string;
  state: 'detected' | 'alerted' | 'closed';
  firstSeenAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
  alertedCount: number;
}

export class IncidentManager {
  private incidents: Map<string, IncidentRecord> = new Map();
  public alertCooldownMs: number;

  constructor(options: { alertCooldownMs?: number } = {}) {
    // Default 1-hour cooldown (prevents duplicate pings for the same error within 1 hour)
    this.alertCooldownMs = options.alertCooldownMs ?? 60 * 60 * 1000;
  }

  /**
   * Normalizes timestamps, UUIDs, and memory addresses in error messages to produce a stable signature
   */
  public normalizeErrorSignature(taskId: string, errorText: string): string {
    const normalized = (errorText || '')
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, '<TIMESTAMP>')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<UUID>')
      .replace(/0x[0-9a-fA-F]+/g, '<HEX>')
      .replace(/:\d+:\d+/g, ':<LINE>')
      .trim();

    return createHash('sha256').update(`${taskId}:${normalized}`).digest('hex').slice(0, 16);
  }

  /**
   * Records a failure and determines whether to notify the user (briefing, Telegram, etc.)
   */
  public recordFailure(taskId: string, rawError: string): { shouldAlert: boolean; incident: IncidentRecord } {
    const signature = this.normalizeErrorSignature(taskId, rawError);
    const now = new Date().toISOString();
    let incident = this.incidents.get(signature);

    if (!incident || incident.state === 'closed') {
      // Create new incident -> notify immediately
      incident = {
        id: `inc-${signature}`,
        taskId,
        signature,
        rawError: (rawError || '').slice(0, 300),
        state: 'alerted',
        firstSeenAt: now,
        lastSeenAt: now,
        occurrenceCount: 1,
        alertedCount: 1,
      };
      this.incidents.set(signature, incident);
      return { shouldAlert: true, incident };
    }

    // Recurring occurrence of an existing incident
    incident.occurrenceCount++;
    incident.lastSeenAt = now;

    // Cooldown check
    const lastSeenTime = new Date(incident.lastSeenAt).getTime();
    const firstSeenTime = new Date(incident.firstSeenAt).getTime();
    const timeSinceAlert = lastSeenTime - firstSeenTime;

    // Re-alert only after cooldown expires and at a specific interval (e.g., every 5 occurrences)
    if (timeSinceAlert > this.alertCooldownMs && incident.occurrenceCount % 5 === 0) {
      incident.alertedCount++;
      return { shouldAlert: true, incident };
    }

    return { shouldAlert: false, incident };
  }

  /**
   * Marks open incidents as 'closed' when a task succeeds
   */
  public resolveIncident(taskId: string): void {
    for (const [sig, inc] of this.incidents.entries()) {
      if (inc.taskId === taskId && inc.state !== 'closed') {
        inc.state = 'closed';
      }
    }
  }

  public getOpenIncidents(): IncidentRecord[] {
    return Array.from(this.incidents.values()).filter(i => i.state !== 'closed');
  }

  public clear(): void {
    this.incidents.clear();
  }
}

export const incidentManager = new IncidentManager();
export default incidentManager;

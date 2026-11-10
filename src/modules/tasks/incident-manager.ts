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
    // 기본 1시간 쿨다운 (동일 오류에 대해 1시간 내 중복 핑 방지)
    this.alertCooldownMs = options.alertCooldownMs ?? 60 * 60 * 1000;
  }

  /**
   * 에러 메시지에서 타임스탬프, UUID, 메모리 주소 등을 정규화하여 안정적인 시그니처 생성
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
   * 실패를 기록하고, 사용자에게 알림(브리핑/텔레그램 등)을 발송해야 하는지 판단
   */
  public recordFailure(taskId: string, rawError: string): { shouldAlert: boolean; incident: IncidentRecord } {
    const signature = this.normalizeErrorSignature(taskId, rawError);
    const now = new Date().toISOString();
    let incident = this.incidents.get(signature);

    if (!incident || incident.state === 'closed') {
      // 새로운 인시던트 생성 -> 즉시 알림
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

    // 기존 인시던트 반복 발생
    incident.occurrenceCount++;
    incident.lastSeenAt = now;

    // 쿨다운 검사
    const lastSeenTime = new Date(incident.lastSeenAt).getTime();
    const firstSeenTime = new Date(incident.firstSeenAt).getTime();
    const timeSinceAlert = lastSeenTime - firstSeenTime;

    // 쿨다운이 지났거나 특정 주기(예: 10회마다)일 때만 재알림
    if (timeSinceAlert > this.alertCooldownMs && incident.occurrenceCount % 5 === 0) {
      incident.alertedCount++;
      return { shouldAlert: true, incident };
    }

    return { shouldAlert: false, incident };
  }

  /**
   * 작업 성공 시 기존 열려있던 인시던트를 'closed' 처리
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


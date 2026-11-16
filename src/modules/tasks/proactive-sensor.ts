// src/modules/tasks/proactive-sensor.ts
// Brain Safe In-Process Proactive Situational Awareness Sensor Engine
// Lock-free, debounced, cooldown-guarded proactive anomaly detector & actionable notifier.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import dataManager from '../../infra/data-manager.js';
import { readJson, writeJsonAtomic } from '../../infra/fs-utils.js';
import assistant from './assistant.js';
import profileMemory from '../../core/memory/profile-memory.js';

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
    this.defaultCooldownMs = config.get('sensor.cooldownMs', 4 * 60 * 60 * 1000); // 기본 4시간 쿨다운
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
   * 중복 알림 억제 (Cooldown Check - SQLite WAL 기본, 커스텀 파일 오버라이드 호환)
   */
  isCoolingDown(hashKey: string): boolean {
    if (!this._customCooldownFile) {
      try {
        if (assistant?.store && typeof assistant.store.isCoolingDown === 'function') {
          return assistant.store.isCoolingDown(hashKey);
        }
      } catch (_) {}
    }

    const expiresAt = this.cooldowns[hashKey];
    if (!expiresAt) return false;
    if (new Date(expiresAt).getTime() > Date.now()) {
      return true; // 쿨다운 활성 상태
    }
    delete this.cooldowns[hashKey];
    return false;
  }

  markCooldown(hashKey: string, durationMs: number = this.defaultCooldownMs): void {
    if (!this._customCooldownFile) {
      try {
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
   * Git 저장소 안전 잠금 검사 (Lock-Free Fail-Safe)
   */
  isGitLocked(): boolean {
    const lockFile = path.join(PATHS.root, '.git', 'index.lock');
    return fs.existsSync(lockFile);
  }

  /**
   * 종합 선제적 상황 센싱 실행 (인프로세스 저비용 검사)
   */
  async probeAnomalies(options: SensorOptions = {}): Promise<AnomalyReport[]> {
    const anomalies: AnomalyReport[] = [];

    // 1. 태스크 큐 연속/심각 실패 센서
    try {
      const failedTasks = assistant.listTasks ? assistant.listTasks({ status: 'failed' }) : [];
      for (const t of failedTasks.slice(0, 3)) {
        const hash = `task_failed_${t.id}_${(t.error || '').slice(0, 30)}`;
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: t.id,
            type: 'task_failure',
            severity: t.priority === 'critical' ? 'critical' : 'high',
            title: `백그라운드 태스크 실패: "${t.title}"`,
            summary: `태스크 [${t.id}] 실행 중 오류가 발생했습니다: ${t.error || '알 수 없는 에러'}`,
            suggestedActions: [
              `/task status ${t.id} (상세 로그 확인)`,
              `/task cancel ${t.id} (큐에서 정리)`,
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

    // 2. 시스템 에러율 급증 센서 (최근 15분간 에러율 검사)
    try {
      const errorThreshold = options.errorThreshold || config.get('sensor.errorThreshold', 10);
      const recentErrors = dataManager.getRecentErrorRate(15);
      if (recentErrors.errorCount >= errorThreshold) {
        const hash = `error_spike_${Math.floor(Date.now() / (30 * 60 * 1000))}`; // 30분 단위 해시
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: `err-spike-${Date.now()}`,
            type: 'error_spike',
            severity: 'critical',
            title: `최근 15분간 시스템 에러 급증 (${recentErrors.errorCount}건 감지)`,
            summary: `최근 로그에서 ${recentErrors.errorCount}건의 에러가 감지되었습니다. 주요 오류: "${recentErrors.errors[0]?.message.slice(0, 80) || 'Unknown'}"`,
            suggestedActions: [
              `/logs errors (최근 에러 목록 확인)`,
              `/status (시스템 헬스 및 파이프라인 진단)`,
            ],
            metadata: { count: recentErrors.errorCount },
            detectedAt: new Date().toISOString(),
          });
          this.markCooldown(hash, 2 * 60 * 60 * 1000); // 2시간 쿨다운
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Error rate probe skipped: ${err?.message || err}`);
    }

    // 3. 디스크 및 데이터 용량 센서 (data 디렉토리 상한선 검사)
    try {
      const storageThreshold = options.storageThresholdBytes || config.get('sensor.storageThresholdBytes', 500 * 1024 * 1024); // 기본 500MB
      const storage = dataManager.getStorageStats();
      if (storage.totalBytes > storageThreshold) {
        const hash = `storage_limit_${Math.floor(storage.totalBytes / (50 * 1024 * 1024))}`;
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: `storage-limit-${Date.now()}`,
            type: 'storage_limit',
            severity: 'medium',
            title: `데이터 저장소 용량 경고 (${storage.totalFormatted})`,
            summary: `로그 및 세션 데이터가 ${storage.totalFormatted}에 도달했습니다. (로그: ${storage.categories.logs.formatted}, 세션: ${storage.categories.sessions.formatted})`,
            suggestedActions: [
              `/logs clean 7 (7일 지난 오래된 로그 자동 삭제)`,
              `/logs stats (상세 용량 분포 확인)`,
            ],
            metadata: { totalBytes: storage.totalBytes, formatted: storage.totalFormatted },
            detectedAt: new Date().toISOString(),
          });
          this.markCooldown(hash, 24 * 60 * 60 * 1000); // 24시간 쿨다운
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Storage probe skipped: ${err?.message || err}`);
    }

    // 4. 프로파일 장기 미해결 블로커 센서
    try {
      const devProfile = profileMemory.load('developer');
      if (devProfile && devProfile.recentBlocker && devProfile.recentBlocker.trim() !== 'None') {
        const hash = `blocker_${crypto.createHash('md5').update(devProfile.recentBlocker).digest('hex').slice(0, 8)}`;
        if (!this.isCoolingDown(hash)) {
          anomalies.push({
            id: `blocker-${Date.now()}`,
            type: 'stale_blocker',
            severity: 'medium',
            title: `작업 블로커 방치 감지: "${devProfile.recentBlocker.slice(0, 40)}"`,
            summary: `개발 프로파일에 장기 블로커가 등록되어 있습니다: "${devProfile.recentBlocker}"`,
            suggestedActions: [
              `/plan ${devProfile.recentBlocker} (블로커 해결을 위한 3단계 플랜 실행)`,
              `/profile update (블로커 상태 갱신)`,
            ],
            metadata: { blocker: devProfile.recentBlocker },
            detectedAt: new Date().toISOString(),
          });
          this.markCooldown(hash, 12 * 60 * 60 * 1000); // 12시간 쿨다운
        }
      }
    } catch (err: any) {
      logger.debug(`[ProactiveSensor] Blocker probe skipped: ${err?.message || err}`);
    }

    return anomalies;
  }

  /**
   * 감지된 이상 현상을 사용자 메신저나 채널로 선제적 브리핑 전송
   */
  async notifyAnomalies(anomalies: AnomalyReport[], deliverTarget?: string): Promise<number> {
    if (!anomalies || anomalies.length === 0) return 0;

    let deliveredCount = 0;

    for (const anom of anomalies) {
      const severityIcon = anom.severity === 'critical' ? '🚨' : anom.severity === 'high' ? '⚠️' : 'ℹ️';
      const actionsText = anom.suggestedActions.map((act) => `  👉 ${act}`).join('\n');

      const message = `${severityIcon} [선제적 비서 알림] ${anom.title}\n\n` +
        `• 내용: ${anom.summary}\n` +
        `• 감지 시각: ${new Date(anom.detectedAt).toLocaleTimeString('ko-KR')}\n\n` +
        `[추천 조치]\n${actionsText}`;

      const defaultGatewayTarget = config.get('gateway.telegram.chatId')
        ? 'telegram'
        : config.get('gateway.slack.channelId')
          ? 'slack'
          : config.get('gateway.discord.channelId')
            ? 'discord'
            : 'local';
      const target = deliverTarget || defaultGatewayTarget;
      try {
        await assistant.dispatchDelivery(target, { id: anom.id, title: anom.title } as any, message);
        deliveredCount++;
        logger.info(`[ProactiveSensor] Notified user about anomaly [${anom.type}] via ${target}`);
      } catch (err: any) {
        logger.warn(`[ProactiveSensor] Failed to deliver anomaly notification: ${err.message}`);
      }
    }

    return deliveredCount;
  }
}

const defaultProactiveSensor = new ProactiveSensorHub();
export default defaultProactiveSensor;

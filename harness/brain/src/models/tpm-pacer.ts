// src/models/tpm-pacer.ts
// Single Responsibility: 60-second Sliding Window TPM (Tokens Per Minute) Pacer

import logger from '../infra/log/index.js';

export class TpmPacer {
  private _tpmWindow = new Map<string, Array<{ time: number; tokens: number }>>();

  get tpmWindow(): Map<string, Array<{ time: number; tokens: number }>> {
    return this._tpmWindow;
  }

  recordUsage(modelId: string, tokens: number): void {
    if (!tokens || tokens <= 0) return;
    const now = Date.now();
    const list = this._tpmWindow.get(modelId) || [];
    list.push({ time: now, tokens });
    // Keep only entries from the last 60 seconds
    const filtered = list.filter((item) => now - item.time <= 60000);
    this._tpmWindow.set(modelId, filtered);
  }

  getAvailableTpm(modelId: string, tpmLimit: number = 0): number {
    if (!tpmLimit || tpmLimit <= 0) return Number.POSITIVE_INFINITY;
    const now = Date.now();
    const list = (this._tpmWindow.get(modelId) || []).filter((item) => now - item.time <= 60000);
    this._tpmWindow.set(modelId, list);
    const consumed = list.reduce((sum, item) => sum + item.tokens, 0);
    return Math.max(0, tpmLimit - consumed);
  }

  isQuotaExceeded(modelId: string, estimatedTokens: number, tpmLimit: number = 0): boolean {
    if (!tpmLimit || tpmLimit <= 0) return false;
    const available = this.getAvailableTpm(modelId, tpmLimit);
    if (available < estimatedTokens) {
      logger.warn(
        `[TpmPacer] TPM limit reached for [${modelId}]. Consumed recently, available ${available} < estimated ${estimatedTokens}.`
      );
      return true;
    }
    return false;
  }

  reset(): void {
    this._tpmWindow.clear();
  }
}

export const defaultTpmPacer = new TpmPacer();
export default defaultTpmPacer;

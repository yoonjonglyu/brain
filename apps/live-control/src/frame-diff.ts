// apps/live-control/src/frame-diff.ts
// Zero-dependency binary frame hashing and sampled byte-difference detector

import crypto from 'crypto';

export interface FrameDiffResult {
  changed: boolean;
  exactMatch: boolean;
  changeRatio: number;
  beforeHash: string;
  afterHash: string;
  sizeDeltaBytes: number;
}

export function computeBufferSha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function compareFrameBuffers(
  beforeBuf: Buffer,
  afterBuf: Buffer,
  changeThreshold: number = 0.005
): FrameDiffResult {
  const beforeHash = computeBufferSha256(beforeBuf);
  const afterHash = computeBufferSha256(afterBuf);
  const sizeDeltaBytes = Math.abs(afterBuf.length - beforeBuf.length);

  if (beforeHash === afterHash) {
    return {
      changed: false,
      exactMatch: true,
      changeRatio: 0,
      beforeHash,
      afterHash,
      sizeDeltaBytes: 0,
    };
  }

  const maxLen = Math.max(beforeBuf.length, afterBuf.length);
  const minLen = Math.min(beforeBuf.length, afterBuf.length);

  if (maxLen === 0) {
    return {
      changed: false,
      exactMatch: true,
      changeRatio: 0,
      beforeHash,
      afterHash,
      sizeDeltaBytes: 0,
    };
  }

  const sampleCount = Math.min(minLen, 4096);
  let diffSamples = 0;
  if (sampleCount > 0) {
    const step = Math.max(1, Math.floor(minLen / sampleCount));
    let checks = 0;
    for (let i = 0; i < minLen && checks < sampleCount; i += step) {
      checks++;
      if (beforeBuf[i] !== afterBuf[i]) {
        diffSamples++;
      }
    }
    const overlapRatio = diffSamples / Math.max(1, checks);
    const lengthRatio = sizeDeltaBytes / maxLen;
    const changeRatio = Math.min(1, Math.round((overlapRatio * 0.8 + lengthRatio * 0.2) * 10000) / 10000);
    return {
      changed: changeRatio >= changeThreshold,
      exactMatch: false,
      changeRatio,
      beforeHash,
      afterHash,
      sizeDeltaBytes,
    };
  }

  return {
    changed: true,
    exactMatch: false,
    changeRatio: 1,
    beforeHash,
    afterHash,
    sizeDeltaBytes,
  };
}

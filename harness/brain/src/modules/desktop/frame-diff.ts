// src/modules/desktop/frame-diff.ts
// Zero-dependency binary frame hashing and sampled byte-difference detector for Computer Use verification

import crypto from 'crypto';
import type { FrameDiffResult } from './types.js';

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

  // Sample up to 4096 evenly spaced positions across overlap + factor size delta ratio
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

export function compareBase64Frames(
  beforeBase64: string,
  afterBase64: string,
  changeThreshold: number = 0.005
): FrameDiffResult {
  const b1 = Buffer.from(String(beforeBase64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  const b2 = Buffer.from(String(afterBase64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  return compareFrameBuffers(b1, b2, changeThreshold);
}

/** Fixed-size RGB screenshot samples, captured before image encoding. Encoded bytes are not pixel evidence. */
export function comparePixelSamples(before?: string, after?: string, changeThreshold = 0.005): FrameDiffResult | null {
  if (!before || !after) return null;
  const a=Buffer.from(before,'base64'), b=Buffer.from(after,'base64');
  if (a.length !== 32*32*3 || b.length !== a.length) return null;
  let different=0;
  for (let i=0; i<a.length; i+=3) {
    if (Math.max(Math.abs(a[i]-b[i]), Math.abs(a[i+1]-b[i+1]), Math.abs(a[i+2]-b[i+2])) >= 12) different++;
  }
  const changeRatio=different/(a.length/3);
  return {changed:changeRatio>=changeThreshold, exactMatch:a.equals(b), changeRatio, beforeHash:computeBufferSha256(a), afterHash:computeBufferSha256(b), sizeDeltaBytes:0};
}

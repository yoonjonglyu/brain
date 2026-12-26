// src/core/engine/tool-dispatch-helpers.ts
// Zone B (Atomic Functional): Pure tool classification, vision-frame extraction,
// pull-hydration LRU eviction, and working-memory/cache state helpers.

import path from 'path';
import type { ToolCallParsed } from '../../protocol/parser.js';
import { formatCompactToolArgs } from '../../protocol/builder.js';
import { isDesktopInput, uncertainDesktopInput } from './adaptive-execution.js';
import {
  getPendingVisionImages,
  setDesktopActive,
  setOutboundAttachments,
  setPendingVisionImages,
} from '../session/turn-scope.js';

export const DESKTOP_GUI_TOOL_NAMES = new Set([
  'captureScreenAsync',
  'inspectDesktopAsync',
  'mouseMoveAsync',
  'mouseClickAsync',
  'clickElementAsync',
  'mouseDragAsync',
  'mouseScrollAsync',
  'typeKeysAsync',
  'sendHotkeyAsync',
  'focusWindowAsync',
  'openAppAsync',
  'setClipboardAsync',
]);

export function isDesktopGuiTool(tc?: { skill?: string; skillName?: string }): boolean {
  return Boolean(tc?.skill === 'system' && tc.skillName && DESKTOP_GUI_TOOL_NAMES.has(tc.skillName));
}

export function isMutatingToolCall(tc?: { skill?: string; skillName?: string }): boolean {
  const fn = String(tc?.skillName || '');
  return /(?:write|replace|append|delete|create|remove|rename|move|execute|patch|apply|set|update|run|install|commit|push|click|type|hotkey|drag)/i.test(
    fn
  );
}

export function isPollingToolCall(tc?: { skill?: string; skillName?: string }): boolean {
  return (
    (tc?.skill === 'shell' && tc?.skillName === 'getTaskStatusAsync') ||
    (tc?.skill === 'task' && tc?.skillName === 'getTaskAsync')
  );
}

export function canRunReadOnlyInParallel(
  tc: ToolCallParsed,
  getFunctionMetadataFn: (skill: string, skillName: string) => any,
  isReadOnlyShellCommandFn: (command: string) => boolean
): boolean {
  if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync') {
    return typeof tc.args?.command === 'string' && isReadOnlyShellCommandFn(tc.args.command);
  }
  const meta = getFunctionMetadataFn(tc.skill, tc.skillName);
  // Missing metadata is not evidence that an action is a safe independent read.
  return Boolean(meta && (meta.riskTier ?? meta.tier) === 1 && meta.idempotent === true && !isMutatingToolCall(tc));
}

export function computeDesktopInputSignature(tc: ToolCallParsed): string {
  if (!isDesktopInput(tc)) return '';
  return (
    tc.skillName +
    ':' +
    JSON.stringify(
      Object.keys(tc.args || {})
        .filter((k) => !['verifyChange', 'observationId'].includes(k))
        .sort()
        .map((k) => [k, tc.args[k]])
    )
  );
}

/**
 * Extracts temporary _visionImage attachments from tool results into session.context._pendingVisionImages
 * (capped at latest 2 frames) while stripping heavy base64 data before wire serialization & ledger persistence.
 */
export function extractAndStripVisionImages(
  session: any,
  toolResult: any,
  tc?: { skill?: string; skillName?: string }
): void {
  if (!session || !toolResult) return;
  if (!session.context) session.context = {};

  const desktop = isDesktopGuiTool(tc);
  if (desktop) {
    setDesktopActive(session, true);
  }

  let pending: Array<{ mimeType: string; base64: string; label?: string; desktopObservation?: boolean }> = [
    ...getPendingVisionImages(session),
  ];

  const mayHaveChanged = Boolean(
    desktop &&
      (isDesktopInput(tc) || tc?.skillName === 'focusWindowAsync' || tc?.skillName === 'openAppAsync') &&
      (toolResult.success || uncertainDesktopInput(tc, toolResult))
  );
  // Do not ask a model to interpret a pre-input screenshot as the current desktop. User-supplied images remain available.
  if (mayHaveChanged) pending = pending.filter((img) => !img.desktopObservation);

  const appended: typeof pending = [];
  const appendImage = (img: any) => {
    const entry = desktop ? { ...img, desktopObservation: true } : img;
    pending.push(entry);
    appended.push(entry);
  };

  let modified = false;
  if (toolResult._visionImage && typeof toolResult._visionImage === 'object' && toolResult._visionImage.base64) {
    appendImage(toolResult._visionImage);
    delete toolResult._visionImage;
    modified = true;
  }

  if (typeof toolResult.output === 'string' && toolResult.output.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(toolResult.output);
      if (parsed && typeof parsed === 'object') {
        if (parsed._visionImage && typeof parsed._visionImage === 'object' && parsed._visionImage.base64) {
          appendImage(parsed._visionImage);
          delete parsed._visionImage;
          modified = true;
        }
        if (Array.isArray(parsed._visionImages)) {
          for (const img of parsed._visionImages) {
            if (img && typeof img === 'object' && img.base64) {
              appendImage(img);
            }
          }
          delete parsed._visionImages;
          modified = true;
        }
        if (modified) {
          toolResult.output = JSON.stringify(parsed, null, 2);
        }
      }
    } catch {
      // Non-JSON output; leave untouched
    }
  } else if (toolResult.output && typeof toolResult.output === 'object') {
    const cloned = { ...toolResult.output };
    if (cloned._visionImage && typeof cloned._visionImage === 'object' && cloned._visionImage.base64) {
      appendImage(cloned._visionImage);
      delete cloned._visionImage;
      modified = true;
    }
    if (Array.isArray(cloned._visionImages)) {
      for (const img of cloned._visionImages) {
        if (img && typeof img === 'object' && img.base64) {
          appendImage(img);
        }
      }
      delete cloned._visionImages;
      modified = true;
    }
    if (modified) {
      toolResult.output = JSON.stringify(cloned, null, 2);
    }
  }

  if (pending.length > 0 || mayHaveChanged) {
    // Image Observation Decay: retain only the 2 most recent frames.
    setPendingVisionImages(session, pending.slice(-2));
  }
  if (desktop && appended.length > 0) toolResult.freshDesktopFrame = true;

  // Track latest desktop screenshot/inspection or generated image for automatic outbound delivery
  if (
    tc?.skill === 'system' &&
    (tc.skillName === 'captureScreenAsync' || tc.skillName === 'inspectDesktopAsync' || tc.skillName === 'generateImageAsync')
  ) {
    const latestImg = appended[appended.length - 1];
    if (latestImg && latestImg.base64) {
      let filePath: string | undefined;
      try {
        if (typeof toolResult.output === 'string' && toolResult.output.trim().startsWith('{')) {
          const parsedOut = JSON.parse(toolResult.output);
          if (typeof parsedOut?.filePath === 'string' && parsedOut.filePath.trim()) {
            filePath = parsedOut.filePath.trim();
          }
        }
      } catch {}
      const ext = String(latestImg.mimeType || '').includes('png') ? 'png' : 'jpg';
      setOutboundAttachments(session, [
        {
          type: 'photo',
          base64: latestImg.base64,
          mimeType: latestImg.mimeType || 'image/jpeg',
          ...(filePath ? { filePath } : {}),
          filename: filePath ? path.basename(filePath) : `desktop_${Date.now()}.${ext}`,
          caption: latestImg.label || 'Desktop Screenshot',
        },
      ]);
    }
  }
}

export function enrichBrainHomeEnoentHint(
  tc: ToolCallParsed,
  toolResult: any,
  brainPath: string,
  scratchPath: string
): void {
  if (
    tc.skill === 'file' &&
    (tc.skillName === 'readFileAsync' || tc.skillName === 'readDirAsync') &&
    !toolResult?.success &&
    typeof toolResult?.error === 'string' &&
    /ENOENT/i.test(toolResult.error)
  ) {
    const requestedPath = String(tc.args?.filePath || tc.args?.dirPath || tc.args?.path || '');
    if (requestedPath && /[/\\]\.brain(?:[/\\]|$)/i.test(requestedPath)) {
      toolResult.error = `${toolResult.error} (Hint: active Brain home is '${String(brainPath).replace(/\\/g, '/')}', scratchDir is '${String(scratchPath).replace(/\\/g, '/')}')`;
    }
  }
}

export function syncPullHydrationState(
  session: any,
  tc: ToolCallParsed,
  toolResult: any,
  maxHydratedTools: number = 4
): void {
  if (!session || !toolResult?.success || tc.skill !== 'skill') return;
  if (tc.skillName !== 'getSkillAsync' && tc.skillName !== 'hydrateToolsAsync') return;

  const parsedOut = typeof toolResult.output === 'string' ? JSON.parse(toolResult.output) : null;
  if (!parsedOut || !parsedOut.success) return;
  if (!session.context) session.context = {};

  const recordHydratedTools = (incoming: string[]) => {
    const prevTools: string[] = Array.isArray(session.context.hydratedTools) ? session.context.hydratedTools : [];
    const meta: Record<string, { useCount: number; lastUsedAt: number; lastUsedTurn?: number; hydratedAt: number }> =
      session.context.hydratedToolMeta && typeof session.context.hydratedToolMeta === 'object'
        ? session.context.hydratedToolMeta
        : {};
    const now = Date.now();
    const currentTurn = Number(session.context._userTurnIndex || 0);
    const merged = Array.from(new Set([...prevTools, ...incoming]));
    for (const name of incoming) {
      if (!meta[name]) {
        meta[name] = { useCount: 0, lastUsedAt: 0, lastUsedTurn: currentTurn, hydratedAt: now };
      } else {
        meta[name].hydratedAt = now;
        meta[name].lastUsedTurn = currentTurn;
      }
    }
    // Evict unused/least-recently-used hydrated tools first when exceeding cap
    while (merged.length > maxHydratedTools) {
      const evictCandidates = merged.filter((name) => !incoming.includes(name));
      const pool = evictCandidates.length > 0 ? evictCandidates : merged;
      pool.sort((a, b) => {
        const ma = meta[a] || { useCount: 0, lastUsedAt: 0, lastUsedTurn: 0, hydratedAt: 0 };
        const mb = meta[b] || { useCount: 0, lastUsedAt: 0, lastUsedTurn: 0, hydratedAt: 0 };
        if (ma.useCount !== mb.useCount) return ma.useCount - mb.useCount;
        if (ma.lastUsedAt !== mb.lastUsedAt) return ma.lastUsedAt - mb.lastUsedAt;
        return ma.hydratedAt - mb.hydratedAt;
      });
      const drop = pool[0];
      const idx = merged.indexOf(drop);
      if (idx >= 0) merged.splice(idx, 1);
      delete meta[drop];
    }
    session.context.hydratedTools = merged;
    session.context.hydratedToolMeta = meta;
  };

  if (tc.skillName === 'getSkillAsync' && parsedOut.skill?.name) {
    const prevSkills: string[] = Array.isArray(session.context.hydratedSkills) ? session.context.hydratedSkills : [];
    if (!prevSkills.includes(parsedOut.skill.name)) {
      session.context.hydratedSkills = [...prevSkills, parsedOut.skill.name].slice(-4);
    }
    if (Array.isArray(parsedOut.skill.tools) && parsedOut.skill.tools.length > 0) {
      recordHydratedTools(parsedOut.skill.tools);
    }
  } else if (tc.skillName === 'hydrateToolsAsync' && Array.isArray(parsedOut.hydrated)) {
    recordHydratedTools(parsedOut.hydrated);
  }
}

export function updateWorkingMemoryAndAssetCache(
  session: any,
  tc: ToolCallParsed,
  toolResult: any,
  summary: string,
  iteration: number,
  workingMemoryKeep: number = 12
): void {
  const wmList = Array.isArray(session.context.layer.working_memory?.item)
    ? [...session.context.layer.working_memory.item]
    : Array.isArray(session.context.layer.working_memory)
      ? [...session.context.layer.working_memory]
      : [];
  const compactArgHint = formatCompactToolArgs(tc.args, 64);
  const stepBrief = `[Step ${iteration + 1}] ${tc.skill}.${tc.skillName}${compactArgHint ? `(${compactArgHint})` : ''} -> ${toolResult.success ? 'OK' : 'FAIL'}`;
  if (!wmList.includes(stepBrief)) {
    wmList.push(stepBrief);
  }
  session.context.layer.working_memory = { item: wmList.slice(-workingMemoryKeep) };

  const targetAsset = tc.args?.filePath || tc.args?.dirPath || tc.args?.path;
  if (targetAsset && typeof targetAsset === 'string' && session.context.cache) {
    if (!Array.isArray(session.context.cache.processedAssets)) {
      session.context.cache.processedAssets = [];
    }
    if (!session.context.cache.processedAssets.includes(targetAsset)) {
      session.context.cache.processedAssets.push(targetAsset);
    }
    if (toolResult.success && summary) {
      if (!session.context.cache.findings || typeof session.context.cache.findings !== 'object') {
        session.context.cache.findings = {};
      }
      if (!session.context.cache.findings[targetAsset]) {
        session.context.cache.findings[targetAsset] = `${tc.skill}.${tc.skillName}: ${summary.substring(0, 120)}`;
      }
    }
  }
}

/**
 * Pure Zone B bounded-concurrency runner preserving input order.
 * Caps parallel read-only tool batches according to host proprioception pressure.
 */
export async function runWithConcurrencyLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(items.length, Math.floor(limit) || 1));
  if (concurrency >= items.length) {
    return Promise.all(items.map((item, idx) => worker(item, idx)));
  }
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
  return results;
}

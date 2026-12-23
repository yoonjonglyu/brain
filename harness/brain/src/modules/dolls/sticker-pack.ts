// src/modules/dolls/sticker-pack.ts
// Single Responsibility: Declarative Sticker Pack Manifest & Asset Resolution (PNG / Transparent WebP)

import fs from 'fs';
import path from 'path';
import PATHS from '../../infra/paths.js';
import type {
  DollExpressionState,
  DollStickerEntry,
  DollStickerManifest,
} from './types.js';

export const DEFAULT_EXPRESSION_STATES: readonly DollExpressionState[] = [
  'idle',
  'working',
  'observing',
  'awaiting',
  'sweating',
  'success',
  'resting',
];

const STATE_FALLBACK_ORDER: Record<DollExpressionState, DollExpressionState[]> = {
  idle: ['idle'],
  working: ['working', 'observing', 'idle'],
  observing: ['observing', 'working', 'idle'],
  awaiting: ['awaiting', 'observing', 'idle'],
  sweating: ['sweating', 'awaiting', 'idle'],
  success: ['success', 'idle'],
  resting: ['resting', 'idle'],
};

const BUILTIN_DEFAULTS: Record<DollExpressionState, { label: string; emoji: string }> = {
  idle: { label: '대기 중', emoji: '🐉' },
  working: { label: '작업 처리 중', emoji: '⚡' },
  observing: { label: '살펴보는 중', emoji: '🔍' },
  awaiting: { label: '확인 기다리는 중', emoji: '🙏' },
  sweating: { label: '복구/재시도 중', emoji: '💧' },
  success: { label: '완료!', emoji: '✨' },
  resting: { label: '휴식 시간', emoji: '🌙' },
};

export interface StickerPackOptions {
  userDollsDir?: string;
  packageAssetsDir?: string;
  webStickersDir?: string;
}

export class StickerPackManager {
  private _opts: StickerPackOptions;
  private _cache = new Map<string, { mtimeMs: number; manifest: DollStickerManifest }>();

  constructor(opts: StickerPackOptions = {}) {
    this._opts = opts;
  }

  private _getSearchDirs(dollId: string): Array<{ dir: string; webBasePath: string }> {
    const cleanId = String(dollId || 'aria').trim().toLowerCase() || 'aria';
    const userDir = this._opts.userDollsDir || path.join(PATHS.brain, 'dolls', cleanId, 'stickers');
    const distWebDir = path.join(PATHS.packageRoot, 'dist', 'src', 'server', 'web', 'stickers');
    const webDir = this._opts.webStickersDir || path.join(PATHS.packageRoot, 'src', 'server', 'web', 'stickers');
    const pkgDir = this._opts.packageAssetsDir || path.join(PATHS.packageRoot, 'assets', 'dolls', 'stickers');

    return [
      { dir: userDir, webBasePath: `/v1/dolls/stickers/file/${cleanId}` },
      { dir: distWebDir, webBasePath: './stickers' },
      { dir: webDir, webBasePath: './stickers' },
      { dir: pkgDir, webBasePath: `/v1/dolls/stickers/file/${cleanId}` },
    ];
  }

  private _buildFallbackManifest(dollId: string, webBasePath: string = './stickers'): DollStickerManifest {
    const stickers = {} as Record<DollExpressionState, DollStickerEntry>;
    for (const st of DEFAULT_EXPRESSION_STATES) {
      const def = BUILTIN_DEFAULTS[st];
      stickers[st] = {
        state: st,
        label: def.label,
        emoji: def.emoji,
        png: `${st}.png`,
        webp: `${st}.webp`,
        fallbackState: 'idle',
      };
    }
    return {
      packId: `${dollId}-sd-default`,
      dollId,
      version: 1,
      transparent: true,
      size: 512,
      webBasePath,
      stickers,
    };
  }

  private _resolveDirAndManifest(dollId: string): { dir: string | null; manifest: DollStickerManifest } {
    const cleanId = String(dollId || 'aria').trim().toLowerCase() || 'aria';
    for (const loc of this._getSearchDirs(cleanId)) {
      const manifestPath = path.join(loc.dir, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        try {
          const stat = fs.statSync(manifestPath);
          const cached = this._cache.get(manifestPath);
          if (cached && cached.mtimeMs === stat.mtimeMs) {
            return { dir: loc.dir, manifest: cached.manifest };
          }
          const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          const fallback = this._buildFallbackManifest(cleanId, loc.webBasePath);
          const mergedStickers = { ...fallback.stickers };
          if (raw?.stickers && typeof raw.stickers === 'object') {
            for (const st of DEFAULT_EXPRESSION_STATES) {
              if (raw.stickers[st]) {
                mergedStickers[st] = {
                  ...fallback.stickers[st],
                  ...raw.stickers[st],
                  state: st,
                };
              }
            }
          }
          const manifest: DollStickerManifest = {
            packId: String(raw?.packId || fallback.packId),
            dollId: String(raw?.dollId || cleanId),
            version: Number(raw?.version || 1),
            transparent: raw?.transparent !== false,
            size: Number(raw?.size || 512),
            webBasePath: String(raw?.webBasePath || loc.webBasePath),
            stickers: mergedStickers,
          };
          this._cache.set(manifestPath, { mtimeMs: stat.mtimeMs, manifest });
          return { dir: loc.dir, manifest };
        } catch {}
      }
      if (fs.existsSync(loc.dir)) {
        return { dir: loc.dir, manifest: this._buildFallbackManifest(cleanId, loc.webBasePath) };
      }
    }
    return { dir: null, manifest: this._buildFallbackManifest(cleanId, './stickers') };
  }

  public getManifest(dollId: string = 'aria'): DollStickerManifest {
    return this._resolveDirAndManifest(dollId).manifest;
  }

  public resolveStickerFile(
    dollId: string,
    state: DollExpressionState,
    format: 'webp' | 'png' = 'webp'
  ): { filePath: string; resolvedState: DollExpressionState; entry: DollStickerEntry } | null {
    const cleanId = String(dollId || 'aria').trim().toLowerCase() || 'aria';
    const { manifest } = this._resolveDirAndManifest(cleanId);
    const chain = STATE_FALLBACK_ORDER[state] || [state, 'idle'];
    const dirs = this._getSearchDirs(cleanId);

    for (const candState of chain) {
      const entry = manifest.stickers[candState];
      if (!entry) continue;
      const filename = format === 'webp' ? entry.webp : entry.png;
      if (!filename) continue;
      for (const loc of dirs) {
        const candidatePath = path.resolve(loc.dir, path.basename(filename));
        if (fs.existsSync(candidatePath)) {
          return { filePath: candidatePath, resolvedState: candState, entry };
        }
      }
    }
    return null;
  }

  public resolvePublicWebUrl(dollId: string, state: DollExpressionState): string {
    const manifest = this.getManifest(dollId);
    const resolved = this.resolveStickerFile(dollId, state, 'png');
    const st = resolved?.resolvedState || state;
    const entry = manifest.stickers[st] || manifest.stickers.idle;
    const base = String(manifest.webBasePath || './stickers').replace(/\/+$/, '');
    return `${base}/${entry.png}`;
  }

  public clearCache(): void {
    this._cache.clear();
  }
}

export const defaultStickerPackManager = new StickerPackManager();
export default defaultStickerPackManager;

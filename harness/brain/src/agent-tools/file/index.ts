// skillbook/file/index.ts
// Antigravity-grade file inspection, line-range reads, glob search, and file manipulation

import fs from 'fs';
import path from 'path';
import pathGuard from '../../guards/path-guard.js';
import { ensureDir, writeTextAtomic } from '../../infra/fs-utils.js';

/**
 * Blocks access outside the project root (Path Traversal) and returns a safe absolute path.
 */
export function assertSafePath(targetPath: string): string {
  return pathGuard.assertSafePath(targetPath);
}

/**
 * Validates path safety and active write-guards (e.g., RSI Tier 0 immutability) before mutations.
 */
export function assertSafeWritePath(targetPath: string): string {
  return pathGuard.assertSafeWritePath(targetPath);
}

/**
 * Read file content, optionally sliced by 1-based line range (startLine..endLine).
 */
export function readFileAsync(filePath: string, startLine?: number | string | null, endLine?: number | string | null): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      const safePath = assertSafePath(filePath);
      fs.readFile(safePath, 'utf8', (err, data) => {
        if (err) return reject(err);

        if (startLine !== undefined && startLine !== null) {
          const lines = data.split(/\r?\n/);
          const parsedStart = parseInt(String(startLine), 10);
          const start = Number.isFinite(parsedStart) ? Math.max(1, parsedStart) : 1;
          const parsedEnd = endLine !== undefined && endLine !== null ? parseInt(String(endLine), 10) : lines.length;
          const end = Number.isFinite(parsedEnd) ? Math.min(lines.length, Math.max(0, parsedEnd)) : lines.length;
          const sliced = lines.slice(start - 1, end).join('\n');
          return resolve(sliced);
        }

        resolve(data);
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function writeFileAsync(filePath: string, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      if (typeof data !== 'string') {
        return reject(new Error("Missing required string argument 'data' for file.writeFileAsync(filePath, data)."));
      }
      const safePath = assertSafeWritePath(filePath);
      ensureDir(path.dirname(safePath));
      if (!writeTextAtomic(safePath, data)) {
        return reject(new Error(`Failed to write file atomically: ${filePath}`));
      }
      resolve();
    } catch (err) {
      reject(err);
    }
  });
}

export function appendFileAsync(filePath: string, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      if (typeof data !== 'string') {
        return reject(new Error("Missing required string argument 'data' for file.appendFileAsync(filePath, data)."));
      }
      const safePath = assertSafeWritePath(filePath);
      ensureDir(path.dirname(safePath));
      fs.appendFile(safePath, data, 'utf8', (err) => {
        if (err) reject(err);
        else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function fileExistsAsync(filePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const safePath = assertSafePath(filePath);
      fs.access(safePath, fs.constants.F_OK, (err) => {
        resolve(!err);
      });
    } catch {
      resolve(false);
    }
  });
}

export function deleteFileAsync(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const safePath = assertSafeWritePath(filePath);
      fs.unlink(safePath, (err) => {
        if (err) reject(err);
        else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function readDirAsync(dirPath: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    try {
      const safePath = assertSafePath(dirPath);
      fs.readdir(safePath, (err, files) => {
        if (err) reject(err);
        else resolve(files);
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function createDirAsync(dirPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const safePath = assertSafeWritePath(dirPath);
      fs.mkdir(safePath, { recursive: true }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function deleteDirAsync(dirPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const safePath = assertSafeWritePath(dirPath);
      const wsRoot = path.resolve(pathGuard.getWorkspaceRoot());
      if (path.resolve(safePath) === wsRoot) {
        return reject(new Error('Security Violation: Refusing to recursively delete the active workspace root directory.'));
      }
      fs.rm(safePath, { recursive: true, force: true }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function statAsync(targetPath: string): Promise<fs.Stats> {
  return new Promise((resolve, reject) => {
    try {
      const safePath = assertSafePath(targetPath);
      fs.stat(safePath, (err, stats) => {
        if (err) reject(err);
        else resolve(stats);
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function copyFileAsync(src: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const safeSrc = assertSafePath(src);
      const safeDest = assertSafeWritePath(dest);
      ensureDir(path.dirname(safeDest));
      fs.copyFile(safeSrc, safeDest, (err) => {
        if (err) reject(err);
        else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Move or rename a file safely within workspace root (with EXDEV cross-device fallback).
 */
export function moveFileAsync(src: string, dest: string): Promise<{ success: boolean; src: string; dest: string }> {
  return new Promise((resolve, reject) => {
    try {
      const safeSrc = assertSafeWritePath(src);
      const safeDest = assertSafeWritePath(dest);
      ensureDir(path.dirname(safeDest));
      fs.rename(safeSrc, safeDest, (err: any) => {
        if (!err) {
          return resolve({ success: true, src, dest });
        }
        if (err.code === 'EXDEV') {
          try {
            fs.copyFileSync(safeSrc, safeDest);
            fs.unlinkSync(safeSrc);
            return resolve({ success: true, src, dest });
          } catch (exErr) {
            return reject(exErr);
          }
        }
        reject(err);
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Recursively search for files and directories matching a pattern or substring within directory.
 * Resilient to EPERM/EACCES, supports directory search, and enforces max traversal depth/file count limits.
 */
export function findFilesAsync(pattern?: string, dirPath?: string): Promise<any> {
  return new Promise((resolve, reject) => {
    try {
      const effectiveDir = dirPath && dirPath.trim() ? dirPath : pathGuard.getWorkspaceRoot();
      const root = assertSafePath(effectiveDir);
      const results: Array<{ path: string; name: string; type: 'file' | 'dir'; sizeBytes?: number }> = [];
      const regex = pattern
        ? new RegExp(pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.'), 'i')
        : null;
      const MAX_SEARCH_DEPTH = 6;
      const MAX_TOTAL_ENTRIES = 2000;
      let searchedCount = 0;

      function walk(currentDir: string, currentDepth: number) {
        if (currentDepth > MAX_SEARCH_DEPTH || searchedCount > MAX_TOTAL_ENTRIES) return;
        let entries: fs.Dirent[] = [];
        try {
          entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch (_) {
          // Safely skip restricted system directories (e.g., $RECYCLE.BIN) with EPERM/EACCES
          return;
        }

        for (const entry of entries) {
          searchedCount++;
          if (
            entry.name === 'node_modules' ||
            entry.name === '.git' ||
            entry.name.startsWith('$') ||
            entry.name === 'System Volume Information'
          ) {
            continue;
          }

          const full = path.join(currentDir, entry.name);
          if (entry.isSymbolicLink() || !pathGuard.isPathSafe(full).isSafe) continue;
          const wsRoot = pathGuard.getWorkspaceRoot();
          // When searching outside root (e.g. /external/dir), compute relative path from the base start point so it doesn't start with '..'
          const rel = (root === wsRoot ? path.relative(wsRoot, full) : path.relative(root, full)).replace(/\\/g, '/');
          const isDir = entry.isDirectory();

          if (!regex || regex.test(entry.name) || regex.test(rel)) {
            let size = 0;
            if (!isDir) {
              try { size = fs.statSync(full).size; } catch (_) {}
            }
            results.push({
              path: rel,
              name: entry.name,
              type: isDir ? 'dir' : 'file',
              sizeBytes: isDir ? undefined : size,
            });
          }

          if (isDir) {
            walk(full, currentDepth + 1);
          }
        }
      }

      walk(root, 1);
      const MAX_FILES = 25;
      const totalCount = results.length;
      const cappedFiles = results.slice(0, MAX_FILES);
      const truncated = totalCount > MAX_FILES;

      resolve({
        success: true,
        query: pattern || '*',
        count: totalCount,
        showing: cappedFiles.length,
        truncated,
        note: truncated ? `Showing top ${MAX_FILES} of ${totalCount} items. Use a more specific search pattern.` : undefined,
        files: cappedFiles,
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Briefs the directory's overall structure and top lines of key files (README, package.json, main configs/sources, etc.)
 * in a single call. Prevents unnecessary multi-turn loops (readDir -> 10x readFile).
 */
export function inspectDirectoryOverview(
  dirPath?: string,
  maxFiles: number = 8,
  previewLines: number = 25
): Promise<{
  directory: string;
  entries: { name: string; type: 'dir' | 'file'; sizeBytes?: number }[];
  previews: { filePath: string; preview: string }[];
}> {
  return new Promise((resolve, reject) => {
    try {
      const targetDir = assertSafePath(dirPath || pathGuard.getWorkspaceRoot());
      const rawEntries = fs.readdirSync(targetDir, { withFileTypes: true });

      const entries: { name: string; type: 'dir' | 'file'; sizeBytes?: number }[] = [];
      const fileCandidates: string[] = [];

      for (const entry of rawEntries) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.git' ||
          entry.name.startsWith('$') ||
          entry.name === 'System Volume Information'
        ) {
          continue;
        }

        const fullPath = path.join(targetDir, entry.name);
        if (entry.isSymbolicLink() || !pathGuard.isPathSafe(fullPath).isSafe) continue;
        const isDir = entry.isDirectory();
        let size: number | undefined;

        if (!isDir) {
          try {
            size = fs.statSync(fullPath).size;
          } catch (_) {}
          fileCandidates.push(entry.name);
        }

        entries.push({
          name: entry.name,
          type: isDir ? 'dir' : 'file',
          sizeBytes: size,
        });
      }

      // Prioritize key files by weight
      const keyPriorities = [
        /^readme(\.md|\.txt)?$/i,
        /^package\.json$/i,
        /^pyproject\.toml$/i,
        /^requirements\.txt$/i,
        /^cargo\.toml$/i,
        /^tsconfig\.json$/i,
        /^models\.json$/i,
        /^(index|main|app)\.(ts|js|py)$/i,
      ];

      fileCandidates.sort((a, b) => {
        const aIndex = keyPriorities.findIndex((regex) => regex.test(a));
        const bIndex = keyPriorities.findIndex((regex) => regex.test(b));
        const aScore = aIndex !== -1 ? aIndex : 99;
        const bScore = bIndex !== -1 ? bIndex : 99;
        return aScore - bScore;
      });

      const selectedFiles = fileCandidates.slice(0, Math.max(1, maxFiles));
      const previews: { filePath: string; preview: string }[] = [];

      for (const fileName of selectedFiles) {
        const fullPath = path.join(targetDir, fileName);
        try {
          const content = fs.readFileSync(fullPath, 'utf8');
          const lines = content.split(/\r?\n/);
          const previewContent = lines.slice(0, Math.max(5, previewLines)).join('\n');
          previews.push({
            filePath: fileName,
            preview: lines.length > previewLines ? `${previewContent}\n... [truncated, ${lines.length} lines total]` : previewContent,
          });
        } catch (_) {}
      }

      resolve({
        directory: targetDir,
        entries,
        previews,
      });
    } catch (err) {
      reject(err);
    }
  });
}

const IMAGE_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const MAX_READ_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Read a local image file within workspace bounds and attach it to the current multimodal vision turn.
 */
export async function readImageAsync(filePath: string): Promise<any> {
  const safePath = assertSafePath(filePath);
  if (!fs.existsSync(safePath)) {
    throw new Error(`Image file not found: ${filePath}`);
  }
  const ext = path.extname(safePath).toLowerCase();
  const mimeType = IMAGE_MIME_MAP[ext];
  if (!mimeType) {
    throw new Error(`Unsupported image extension '${ext}'. Allowed: [${Object.keys(IMAGE_MIME_MAP).join(', ')}]`);
  }
  const stat = fs.statSync(safePath);
  if (!stat.isFile()) {
    throw new Error(`Target is not a file: ${filePath}`);
  }
  if (stat.size > MAX_READ_IMAGE_BYTES) {
    throw new Error(`Image file exceeds 8MB limit (${stat.size} bytes).`);
  }
  const buf = fs.readFileSync(safePath);
  const base64 = buf.toString('base64');
  return {
    success: true,
    filePath: safePath,
    mimeType,
    sizeBytes: stat.size,
    _visionImage: {
      mimeType,
      base64,
      label: path.basename(safePath),
    },
  };
}

const fileSkill = {
  assertSafePath,
  assertSafeWritePath,
  readFileAsync,
  readImageAsync,
  writeFileAsync,
  appendFileAsync,
  fileExistsAsync,
  deleteFileAsync,
  readDirAsync,
  createDirAsync,
  deleteDirAsync,
  statAsync,
  copyFileAsync,
  moveFileAsync,
  findFilesAsync,
  inspectDirectoryOverview,
};

export default fileSkill;

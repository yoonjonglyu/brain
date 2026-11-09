// skillbook/file/index.ts
// Antigravity-grade file inspection, line-range reads, glob search, and file manipulation

import fs from 'fs';
import path from 'path';
import pathGuard from '../../guards/path-guard';

/**
 * 프로젝트 루트 외부 접근(Path Traversal)을 차단하고 안전한 절대 경로를 반환합니다.
 */
export function assertSafePath(targetPath: string): string {
  return pathGuard.assertSafePath(targetPath);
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
          const start = Math.max(1, parseInt(String(startLine), 10) || 1);
          const end = endLine !== undefined && endLine !== null ? Math.min(lines.length, parseInt(String(endLine), 10)) : lines.length;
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
      const safePath = assertSafePath(filePath);
      fs.writeFile(safePath, data, 'utf8', (err) => {
        if (err) reject(err);
        else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function appendFileAsync(filePath: string, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const safePath = assertSafePath(filePath);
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
      const safePath = assertSafePath(filePath);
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
      const safePath = assertSafePath(dirPath);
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
      const safePath = assertSafePath(dirPath);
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
      const safeDest = assertSafePath(dest);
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
 * Move or rename a file safely within workspace root.
 */
export function moveFileAsync(src: string, dest: string): Promise<{ success: boolean; src: string; dest: string }> {
  return new Promise((resolve, reject) => {
    try {
      const safeSrc = assertSafePath(src);
      const safeDest = assertSafePath(dest);
      fs.mkdirSync(path.dirname(safeDest), { recursive: true });
      fs.rename(safeSrc, safeDest, (err) => {
        if (err) reject(err);
        else resolve({ success: true, src, dest });
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Recursively search for files and directories matching a pattern or substring within directory.
 * EPERM/EACCES 내성, 디렉터리 검색 지원, 최대 탐색 깊이/파일 수 안전 상한 적용
 */
export function findFilesAsync(pattern?: string, dirPath?: string): Promise<any> {
  return new Promise((resolve, reject) => {
    try {
      const effectiveDir = dirPath && dirPath.trim() ? dirPath : pathGuard.getWorkspaceRoot();
      const root = assertSafePath(effectiveDir);
      const results: Array<{ path: string; name: string; type: 'file' | 'dir'; sizeBytes?: number }> = [];
      const regex = pattern ? new RegExp(pattern.replace(/\*/g, '.*'), 'i') : null;
      const MAX_SEARCH_DEPTH = 6;
      const MAX_TOTAL_ENTRIES = 2000;
      let searchedCount = 0;

      function walk(currentDir: string, currentDepth: number) {
        if (currentDepth > MAX_SEARCH_DEPTH || searchedCount > MAX_TOTAL_ENTRIES) return;
        let entries: fs.Dirent[] = [];
        try {
          entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch (_) {
          // EPERM, EACCES 등 권한 없는 시스템 폴더($RECYCLE.BIN 등)는 안전하게 통과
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
          const wsRoot = pathGuard.getWorkspaceRoot();
          // root 외부 디렉터리(예: E:\withc\Documents) 검색 시 relative가 ..가 되지 않도록 기본 시작점 기준 상대경로 계산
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
 * 디렉토리의 전체 구조와 핵심 파일(README, package.json, 주요 설정 및 소스 등)의 상단 내용을
 * 단 1회 호출로 브리핑합니다. 불필요한 다회 턴 반복 루프(readDir -> 10회 readFile)를 방지합니다.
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

      // 주요 파일 우선순위 가중치 부여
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
            preview: lines.length > previewLines ? `${previewContent}\n... [이하 생략, 총 ${lines.length}줄]` : previewContent,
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

const fileSkill = {
  assertSafePath,
  readFileAsync,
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
module.exports = fileSkill;


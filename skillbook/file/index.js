// skillbook/file/index.js
// Antigravity-grade file inspection, line-range reads, glob search, and file manipulation

'use strict';

const fs = require('fs');
const path = require('path');
const pathGuard = require('../../guards/path-guard');

/**
 * 프로젝트 루트 외부 접근(Path Traversal)을 차단하고 안전한 절대 경로를 반환합니다.
 */
function assertSafePath(targetPath) {
  return pathGuard.assertSafePath(targetPath);
}

module.exports = {
  assertSafePath,

  /**
   * Read file content, optionally sliced by 1-based line range (startLine..endLine).
   * @param {string} filePath
   * @param {number} [startLine]
   * @param {number} [endLine]
   */
  readFileAsync: function(filePath, startLine, endLine) {
    return new Promise((resolve, reject) => {
      try {
        const safePath = assertSafePath(filePath);
        fs.readFile(safePath, 'utf8', (err, data) => {
          if (err) return reject(err);

          if (startLine !== undefined && startLine !== null) {
            const lines = data.split(/\r?\n/);
            const start = Math.max(1, parseInt(startLine, 10) || 1);
            const end = endLine !== undefined && endLine !== null ? Math.min(lines.length, parseInt(endLine, 10)) : lines.length;
            const sliced = lines.slice(start - 1, end).join('\n');
            return resolve(sliced);
          }

          resolve(data);
        });
      } catch (err) {
        reject(err);
      }
    });
  },

  writeFileAsync: function(filePath, data) {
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
  },

  appendFileAsync: function(filePath, data) {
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
  },

  fileExistsAsync: function(filePath) {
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
  },

  deleteFileAsync: function(filePath) {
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
  },

  readDirAsync: function(dirPath) {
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
  },

  createDirAsync: function(dirPath) {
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
  },

  deleteDirAsync: function(dirPath) {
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
  },

  statAsync: function(targetPath) {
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
  },

  copyFileAsync: function(src, dest) {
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
  },

  /**
   * Move or rename a file safely within workspace root.
   */
  moveFileAsync: function(src, dest) {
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
  },

  /**
   * Recursively search for files matching a pattern or substring within directory.
   */
  findFilesAsync: function(pattern, dirPath = '.') {
    return new Promise((resolve, reject) => {
      try {
        const root = assertSafePath(dirPath);
        const results = [];
        const regex = pattern ? new RegExp(pattern.replace(/\*/g, '.*'), 'i') : null;

        function walk(currentDir) {
          const entries = fs.readdirSync(currentDir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.name === 'node_modules' || entry.name === '.git') continue;
            const full = path.join(currentDir, entry.name);
            const rel = path.relative(pathGuard.getWorkspaceRoot(), full).replace(/\\/g, '/');
            if (entry.isDirectory()) {
              walk(full);
            } else {
              if (!regex || regex.test(entry.name) || regex.test(rel)) {
                results.push({
                  path: rel,
                  name: entry.name,
                  sizeBytes: fs.statSync(full).size,
                });
              }
            }
          }
        }

        walk(root);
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
          note: truncated ? `총 ${totalCount}개 중 상위 ${MAX_FILES}개만 표시합니다. 더 구체적인 검색어를 사용하세요.` : undefined,
          files: cappedFiles,
        });
      } catch (err) {
        reject(err);
      }
    });
  },
};

const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '../../');

/**
 * 프로젝트 루트 외부 접근(Path Traversal)을 차단하고 안전한 절대 경로를 반환합니다.
 */
function assertSafePath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') {
    throw new Error('Invalid file path provided.');
  }
  const resolved = path.resolve(PROJECT_ROOT, targetPath);
  const rel = path.relative(PROJECT_ROOT, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Security Violation: Path traversal blocked - '${targetPath}' is outside project root.`);
  }
  return resolved;
}

module.exports = {
  assertSafePath,

  readFileAsync: function(filePath) {
    return new Promise((resolve, reject) => {
      try {
        const safePath = assertSafePath(filePath);
        fs.readFile(safePath, 'utf8', (err, data) => {
          if (err) reject(err);
          else resolve(data);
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
};

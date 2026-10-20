// skillbook/editor/index.js
// Precision code editing, grep search, and inline REPL execution skill

'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const logger = require('../../log');

const WORKSPACE_ROOT = path.resolve(__dirname, '../..');

/**
 * 1. 워크스페이스 내 정밀 grep 코드 검색
 */
async function grepSearchAsync(query, searchPath = '', isRegex = false, caseInsensitive = true, maxMatches = 30) {
  const targetDir = searchPath ? path.resolve(WORKSPACE_ROOT, searchPath) : WORKSPACE_ROOT;
  logger.info(`[EditorSkill] Grepping for "${query}" in ${targetDir}`);

  const matches = [];
  const flags = caseInsensitive ? 'i' : '';
  const regex = isRegex ? new RegExp(query, flags) : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);

  function walkDir(dir) {
    if (matches.length >= maxMatches) return;
    let list;
    try {
      list = fs.readdirSync(dir);
    } catch (_) {
      return;
    }

    for (const item of list) {
      if (matches.length >= maxMatches) break;
      if (item === 'node_modules' || item === '.git' || item === 'data' || item === 'dist' || item === '.gemini') {
        continue;
      }

      const fullPath = path.join(dir, item);
      let stat;
      try {
        stat = fs.statSync(fullPath);
      } catch (_) {
        continue;
      }

      if (stat.isDirectory()) {
        walkDir(fullPath);
      } else if (stat.isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        // Skip binary and image files
        if (['.png', '.jpg', '.jpeg', '.gif', '.zip', '.tar', '.obj', '.exe'].includes(ext)) {
          continue;
        }

        try {
          const content = fs.readFileSync(fullPath, 'utf8');
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            if (regex.test(lines[i])) {
              const relPath = path.relative(WORKSPACE_ROOT, fullPath);
              matches.push({
                file: relPath,
                lineNumber: i + 1,
                lineContent: lines[i].trim(),
              });
              if (matches.length >= maxMatches) break;
            }
          }
        } catch (_) {}
      }
    }
  }

  walkDir(targetDir);

  return {
    query,
    count: matches.length,
    matches,
  };
}

/**
 * 2. 정밀 코드 블록 치환 (Search & Replace Patch)
 */
async function replaceInFileAsync(filePath, targetContent, replacementContent) {
  const fullPath = path.resolve(WORKSPACE_ROOT, filePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  logger.info(`[EditorSkill] Patching file: ${path.relative(WORKSPACE_ROOT, fullPath)}`);
  const original = fs.readFileSync(fullPath, 'utf8');

  // Exact matching check
  if (!original.includes(targetContent)) {
    return {
      success: false,
      error: 'Target content not found in file. Ensure exact matching of indentation and newlines.',
    };
  }

  // Count occurrences
  const count = original.split(targetContent).length - 1;
  if (count > 1) {
    logger.warn(`[EditorSkill] Target content appears ${count} times. Replacing first occurrence.`);
  }

  const patched = original.replace(targetContent, replacementContent);
  fs.writeFileSync(fullPath, patched, 'utf8');

  return {
    success: true,
    filePath: path.relative(WORKSPACE_ROOT, fullPath),
    replacedOccurrences: 1,
    fileSizeBytes: fs.statSync(fullPath).size,
  };
}

/**
 * 3. 인라인 코드 스니펫 즉시 실행 (REPL Sandbox)
 */
async function executeSnippetAsync(language, code, timeoutMs = 5000) {
  logger.info(`[EditorSkill] Executing ${language} snippet (${code.length} chars, timeout: ${timeoutMs}ms)`);

  const lang = (language || 'javascript').toLowerCase();
  let cmd;
  let args;

  if (lang === 'javascript' || lang === 'js' || lang === 'node') {
    cmd = 'node';
    args = ['-e', code];
  } else if (lang === 'python' || lang === 'py') {
    cmd = 'python';
    args = ['-c', code];
  } else {
    throw new Error(`Unsupported snippet language: ${language}. Supported: javascript, python`);
  }

  return new Promise((resolve) => {
    const startTime = Date.now();
    const child = spawn(cmd, args, {
      cwd: WORKSPACE_ROOT,
      windowsHide: true,
      shell: false,
    });

    let stdout = '';
    let stderr = '';
    let isTimedOut = false;

    const timer = setTimeout(() => {
      isTimedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    child.on('close', (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - startTime;

      if (isTimedOut) {
        return resolve({
          success: false,
          language,
          durationMs,
          error: `Execution timed out after ${timeoutMs}ms`,
        });
      }

      resolve({
        success: code === 0,
        language,
        exitCode: code,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        durationMs,
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        success: false,
        language,
        error: `Spawn error: ${err.message}`,
        durationMs: Date.now() - startTime,
      });
    });
  });
}

module.exports = {
  grepSearchAsync,
  replaceInFileAsync,
  executeSnippetAsync,
};

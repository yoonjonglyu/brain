// skillbook/editor/index.ts
// Precision code editing, grep search, and inline REPL execution skill

import fs from 'fs';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import logger from '../../infra/log/index.js';
import pathGuard from '../../guards/path-guard.js';
import PATHS from '../../infra/paths.js';
import sandboxManager from '../../core/sandbox/index.js';
import artifactManager from '../../core/memory/artifact-manager.js';
import { resolvePythonCommand, validateScriptContent, buildScriptCommand } from '../../core/sandbox/drivers/host-jail-driver.js';

/**
 * 1. Precision grep code search within workspace
 */
export async function grepSearchAsync(
  query: string,
  searchPath: string = '',
  isRegex: boolean = false,
  caseInsensitive: boolean = true,
  maxMatches: number = 30
): Promise<any> {
  const targetDir = pathGuard.assertSafePath(searchPath || '.');
  logger.info(`[EditorSkill] Grepping for "${query}" in ${targetDir}`);

  const matches: Array<{ file: string; lineNumber: number; lineContent: string }> = [];
  const flags = caseInsensitive ? 'i' : '';
  const regex = isRegex ? new RegExp(query, flags) : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);

  function walkDir(dir: string) {
    if (matches.length >= maxMatches) return;
    let list: string[];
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
      let stat: fs.Stats;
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
              const relPath = path.relative(pathGuard.getWorkspaceRoot(), fullPath);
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
 * 2. Precision and fuzzy code block replacement (Hermes Precision & Fuzzy Search & Replace)
 */
export async function replaceInFileAsync(
  filePath: string,
  targetContent: string,
  replacementContent: string,
  options: { startLine?: number; endLine?: number } = {}
): Promise<any> {
  const fullPath = pathGuard.assertSafePath(filePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  logger.info(`[EditorSkill] Patching file: ${path.relative(pathGuard.getWorkspaceRoot(), fullPath)}`);
  const original = fs.readFileSync(fullPath, 'utf8');
  const isCrlf = original.includes('\r\n');
  const normOriginal = original.replace(/\r\n/g, '\n');
  const normTarget = targetContent.replace(/\r\n/g, '\n');
  const normReplacement = replacementContent.replace(/\r\n/g, '\n');

  let patchedNorm: string | null = null;
  let matchType = 'exact';

  // 1) When line range anchor options (startLine, endLine) are specified
  if (options.startLine !== undefined && options.endLine !== undefined) {
    const lines = normOriginal.split('\n');
    const startIdx = Math.max(0, options.startLine - 1);
    const endIdx = Math.min(lines.length, options.endLine);
    const sliceStr = lines.slice(startIdx, endIdx).join('\n');

    if (sliceStr.includes(normTarget)) {
      const patchedSlice = sliceStr.replace(normTarget, () => normReplacement);
      lines.splice(startIdx, endIdx - startIdx, patchedSlice);
      patchedNorm = lines.join('\n');
      matchType = 'line_range_anchor';
    }
  }

  // 2) Standard exact match
  if (!patchedNorm && normOriginal.includes(normTarget)) {
    patchedNorm = normOriginal.replace(normTarget, () => normReplacement);
    matchType = 'exact';
  }

  // 3) Trim / Indent-Fuzzy match (tolerates indentation differences)
  if (!patchedNorm) {
    const origLines = normOriginal.split('\n');
    const targetLines = normTarget.trim().split('\n').map((l) => l.trim());

    if (targetLines.length > 0 && targetLines[0].length > 0) {
      for (let i = 0; i <= origLines.length - targetLines.length; i++) {
        let matched = true;
        for (let j = 0; j < targetLines.length; j++) {
          if (origLines[i + j].trim() !== targetLines[j]) {
            matched = false;
            break;
          }
        }
        if (matched) {
          // Replace the matching original index range
          origLines.splice(i, targetLines.length, normReplacement);
          patchedNorm = origLines.join('\n');
          matchType = 'fuzzy_indent_anchor';
          break;
        }
      }
    }
  }

  // 4) Generate rich error diagnostics when matching fails
  if (!patchedNorm) {
    const origLines = normOriginal.split('\n');
    const firstTargetLine = normTarget.trim().split('\n')[0].trim();
    const candidateLines: Array<{ lineNumber: number; snippet: string }> = [];

    for (let i = 0; i < origLines.length; i++) {
      if (firstTargetLine && origLines[i].includes(firstTargetLine)) {
        candidateLines.push({
          lineNumber: i + 1,
          snippet: origLines.slice(Math.max(0, i - 2), Math.min(origLines.length, i + 3)).map((l, idx) => `${Math.max(1, i - 1) + idx}: ${l}`).join('\n'),
        });
        if (candidateLines.length >= 2) break;
      }
    }

    return {
      success: false,
      errorType: 'PatchTargetNotFound',
      error: 'Target content not found in file. Ensure exact matching of target lines.',
      hint: candidateLines.length > 0
        ? `Closest matching syntax was found near ${candidateLines.map(c => `line ${c.lineNumber}`).join(', ')}:\n${candidateLines[0].snippet}`
        : `Total line count is ${origLines.length}. Verify whitespace, indentation, and newlines in your target query.`,
    };
  }

  // Restore original line ending format and save
  const finalContent = isCrlf ? patchedNorm.replace(/\n/g, '\r\n') : patchedNorm;
  fs.writeFileSync(fullPath, finalContent, 'utf8');

  // Post-edit syntax integrity check (Syntax Check)
  let syntaxCheck: { valid: boolean; error?: string } = { valid: true };
  const ext = path.extname(fullPath).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    syntaxCheck = verifyJsSyntax(fullPath);
  } else if (ext === '.py') {
    syntaxCheck = verifyPythonSyntax(fullPath);
  }

  return {
    success: true,
    filePath: path.relative(pathGuard.getWorkspaceRoot(), fullPath),
    matchType,
    fileSizeBytes: fs.statSync(fullPath).size,
    syntaxVerified: syntaxCheck.valid,
    syntaxError: syntaxCheck.valid ? undefined : syntaxCheck.error,
  };
}

/**
 * 3. Direct line-number-based replacement (Hermes Fast Line Patcher)
 */
export async function replaceLinesAsync(
  filePath: string,
  startLine: number | string,
  endLine: number | string,
  replacementContent: string
): Promise<any> {
  const fullPath = pathGuard.assertSafePath(filePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  const original = fs.readFileSync(fullPath, 'utf8');
  const isCrlf = original.includes('\r\n');
  const lines = original.replace(/\r\n/g, '\n').split('\n');

  const s = Math.max(1, parseInt(String(startLine), 10));
  const e = Math.min(lines.length, parseInt(String(endLine), 10));

  if (s > e || s > lines.length) {
    return {
      success: false,
      errorType: 'InvalidLineRange',
      error: `Invalid line range: ${startLine}-${endLine}. File has ${lines.length} lines.`,
    };
  }

  lines.splice(s - 1, e - s + 1, replacementContent.replace(/\r\n/g, '\n'));
  const patched = lines.join(isCrlf ? '\r\n' : '\n');
  fs.writeFileSync(fullPath, patched, 'utf8');

  return {
    success: true,
    filePath: path.relative(pathGuard.getWorkspaceRoot(), fullPath),
    replacedLines: `${s}-${e}`,
    fileSizeBytes: fs.statSync(fullPath).size,
  };
}

function verifyJsSyntax(filePath: string): { valid: boolean; error?: string } {
  try {
    execFileSync('node', ['-c', filePath], { stdio: 'pipe', windowsHide: true });
    return { valid: true };
  } catch (err: any) {
    return { valid: false, error: err.stderr ? err.stderr.toString().trim() : err.message };
  }
}

function verifyPythonSyntax(filePath: string): { valid: boolean; error?: string } {
  try {
    execFileSync(resolvePythonCommand(), ['-m', 'py_compile', filePath], { stdio: 'pipe', windowsHide: true });
    return { valid: true };
  } catch (err: any) {
    return { valid: false, error: err.stderr ? err.stderr.toString().trim() : err.message };
  }
}

/**
 * 4. Immediate inline code snippet execution (REPL Sandbox via SandboxManager)
 */
export async function executeSnippetAsync(language: string, code: string, timeoutMs: number = 5000): Promise<any> {
  logger.info(`[EditorSkill] Executing ${language} snippet (${code.length} chars, timeout: ${timeoutMs}ms) via SandboxManager`);

  const securityCheck = validateScriptContent(code);
  if (!securityCheck.valid) {
    return {
      success: false,
      language,
      error: securityCheck.reason,
      durationMs: 0,
    };
  }

  try {
    const res = await sandboxManager.executeSnippet(language, code, { timeoutMs });
    return {
      success: res.success,
      language,
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs: res.durationMs,
      error: res.error,
    };
  } catch (err: any) {
    return {
      success: false,
      language,
      error: err.message,
      durationMs: 0,
    };
  }
}

/**
 * 5. Create a static scratch file (Antigravity Scratchpad)
 */
export async function writeScratchAsync(filename: string, content: string): Promise<any> {
  const fullPath = artifactManager.createScratchFile(filename, content);
  return {
    success: true,
    file: path.relative(PATHS.root, fullPath),
    sizeBytes: Buffer.byteLength(content, 'utf8'),
  };
}

/**
 * 5-B. Create and execute a one-off scratch script in sandbox (Antigravity Scratch Script Workflow)
 */
export async function runScratchScriptAsync(
  filename: string,
  content?: string,
  args: string[] = [],
  timeoutMs: number = 15000
): Promise<any> {
  const rawName = String(filename || '').trim();
  const safeFilename = path.basename(rawName);
  if (!safeFilename || safeFilename !== rawName || safeFilename === '.' || safeFilename === '..') {
    return { success: false, error: 'Valid scratch filename without path traversal is required.', durationMs: 0 };
  }

  let fullPath = path.join(artifactManager.scratchDir, safeFilename);

  if (typeof content === 'string' && content.length > 0) {
    const securityCheck = validateScriptContent(content);
    if (!securityCheck.valid) {
      return { success: false, file: safeFilename, error: securityCheck.reason, durationMs: 0 };
    }
    fullPath = artifactManager.createScratchFile(safeFilename, content);
  }

  if (!fs.existsSync(fullPath)) {
    return { success: false, file: safeFilename, error: `Scratch script not found: ${safeFilename}`, durationMs: 0 };
  }

  try {
    const { command, language } = buildScriptCommand(fullPath, args);
    logger.info(`[EditorSkill] Running scratch script (${language}): ${safeFilename}`);
    const res = await sandboxManager.execute(command, { timeoutMs });
    return {
      success: res.success,
      file: path.relative(PATHS.root, fullPath).replace(/\\/g, '/'),
      language,
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs: res.durationMs,
      error: res.error,
    };
  } catch (err: any) {
    return {
      success: false,
      file: safeFilename,
      error: err.message,
      durationMs: 0,
    };
  }
}

/**
 * 6. Clean up / delete static scratch files
 */
export async function cleanScratchAsync(filename: string | null = null): Promise<any> {
  if (filename) {
    const success = artifactManager.cleanupScratchFile(filename);
    return { success, file: filename };
  } else {
    const success = artifactManager.cleanupAllScratch();
    return { success, message: 'All scratch files cleaned up' };
  }
}

const editorSkill = {
  grepSearchAsync,
  replaceInFileAsync,
  replaceLinesAsync,
  executeSnippetAsync,
  writeScratchAsync,
  runScratchScriptAsync,
  cleanScratchAsync,
};

(editorSkill as any).editor = editorSkill;

export default editorSkill;

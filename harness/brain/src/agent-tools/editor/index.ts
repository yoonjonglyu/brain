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
import { writeTextAtomic } from '../../infra/fs-utils.js';
import { resolvePythonCommandSpec, validateScriptContent, buildScriptCommand } from '../../core/sandbox/drivers/host-jail-driver.js';

const SKIP_GREP_DIRS = new Set(['node_modules', '.git', 'data', 'dist', '.gemini']);
const SKIP_GREP_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.zip', '.tar', '.obj', '.exe', '.dll', '.pdf']);

function runSyntaxCheckIfApplicable(fullPath: string): { valid: boolean; error?: string } {
  const ext = path.extname(fullPath).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return verifyJsSyntax(fullPath);
  }
  if (ext === '.py') {
    return verifyPythonSyntax(fullPath);
  }
  return { valid: true };
}

/**
 * 1. Precision grep code search within workspace (supports file or directory target)
 */
export async function grepSearchAsync(
  query: string,
  searchPath: string = '',
  isRegex: boolean = false,
  caseInsensitive: boolean = true,
  maxMatches: number = 30
): Promise<any> {
  const targetPath = pathGuard.assertSafePath(searchPath || '.');
  logger.info(`[EditorSkill] Grepping for "${query}" in ${targetPath}`);

  if (typeof query !== 'string' || query.length === 0) {
    return { success: false, query: String(query ?? ''), count: 0, matches: [], error: 'Non-empty search query is required.' };
  }

  let regex: RegExp;
  const flags = caseInsensitive ? 'i' : '';
  try {
    regex = isRegex
      ? new RegExp(query, flags)
      : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  } catch (regexErr: any) {
    return {
      success: false,
      query,
      count: 0,
      matches: [],
      error: `Invalid regex pattern: ${regexErr.message}`,
    };
  }

  const matches: Array<{ file: string; lineNumber: number; lineContent: string }> = [];
  const cap = Math.max(1, Number(maxMatches) || 30);

  const scanFile = (fullPath: string) => {
    if (matches.length >= cap) return;
    const ext = path.extname(fullPath).toLowerCase();
    if (SKIP_GREP_EXTS.has(ext)) return;
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          const relPath = path.relative(pathGuard.getWorkspaceRoot(), fullPath);
          matches.push({
            file: relPath,
            lineNumber: i + 1,
            lineContent: lines[i].trim(),
          });
          if (matches.length >= cap) break;
        }
      }
    } catch (_) {}
  };

  function walkDir(dir: string) {
    if (matches.length >= cap) return;
    let list: string[];
    try {
      list = fs.readdirSync(dir);
    } catch (_) {
      return;
    }

    for (const item of list) {
      if (matches.length >= cap) break;
      if (SKIP_GREP_DIRS.has(item)) continue;

      const fullPath = path.join(dir, item);
      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(fullPath);
      } catch (_) {
        continue;
      }
      if (lstat.isSymbolicLink()) continue;
      if (!pathGuard.isPathSafe(fullPath).isSafe) continue;

      if (lstat.isDirectory()) {
        walkDir(fullPath);
      } else if (lstat.isFile()) {
        scanFile(fullPath);
      }
    }
  }

  try {
    const targetStat = fs.statSync(targetPath);
    if (targetStat.isFile()) {
      scanFile(targetPath);
    } else if (targetStat.isDirectory()) {
      walkDir(targetPath);
    }
  } catch (err: any) {
    return {
      success: false,
      query,
      count: 0,
      matches: [],
      error: `Search target not accessible: ${err.message}`,
    };
  }

  return {
    success: true,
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
  options: { startLine?: number; endLine?: number; replaceAll?: boolean } = {}
): Promise<any> {
  const fullPath = pathGuard.assertSafeWritePath(filePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  if (typeof targetContent !== 'string' || targetContent.length === 0) {
    return {
      success: false,
      errorType: 'InvalidPatchTarget',
      error: 'targetContent must be a non-empty string.',
    };
  }
  if (typeof replacementContent !== 'string') {
    return {
      success: false,
      errorType: 'InvalidPatchTarget',
      error: 'replacementContent must be a string.',
    };
  }

  logger.info(`[EditorSkill] Patching file: ${path.relative(pathGuard.getWorkspaceRoot(), fullPath)}`);
  const original = fs.readFileSync(fullPath, 'utf8');
  const isCrlf = original.includes('\r\n');
  const normOriginal = original.replace(/\r\n/g, '\n');
  const normTarget = targetContent.replace(/\r\n/g, '\n');
  const normReplacement = replacementContent.replace(/\r\n/g, '\n');
  const opts = options && typeof options === 'object' ? options : {};
  const allowReplaceAll = opts.replaceAll === true;
  const hasLineRange = opts.startLine !== undefined && opts.endLine !== undefined;

  let patchedNorm: string | null = null;
  let matchType = 'exact';

  // 1) When line range anchor options (startLine, endLine) are specified
  if (hasLineRange) {
    const startNum = Number(opts.startLine);
    const endNum = Number(opts.endLine);
    if (!Number.isInteger(startNum) || !Number.isInteger(endNum) || startNum < 1 || endNum < startNum) {
      return {
        success: false,
        errorType: 'InvalidLineRange',
        error: `Invalid anchor line range: ${opts.startLine}-${opts.endLine}.`,
      };
    }
    const lines = normOriginal.split('\n');
    const startIdx = Math.max(0, startNum - 1);
    const endIdx = Math.min(lines.length, endNum);
    const sliceStr = lines.slice(startIdx, endIdx).join('\n');

    if (sliceStr.includes(normTarget)) {
      const patchedSlice = allowReplaceAll
        ? sliceStr.split(normTarget).join(normReplacement)
        : sliceStr.replace(normTarget, () => normReplacement);
      lines.splice(startIdx, endIdx - startIdx, patchedSlice);
      patchedNorm = lines.join('\n');
      matchType = 'line_range_anchor';
    }
  }

  // 2) Standard exact match (with ambiguity guard unless replaceAll or line-range anchor is specified)
  if (patchedNorm === null && normOriginal.includes(normTarget)) {
    if (allowReplaceAll) {
      patchedNorm = normOriginal.split(normTarget).join(normReplacement);
      matchType = 'exact_all';
    } else {
      const matchLines: number[] = [];
      let pos = 0;
      let count = 0;
      while ((pos = normOriginal.indexOf(normTarget, pos)) !== -1) {
        count++;
        if (matchLines.length < 10) {
          matchLines.push(normOriginal.slice(0, pos).split('\n').length);
        }
        pos += Math.max(1, normTarget.length);
      }
      if (count > 1) {
        return {
          success: false,
          errorType: 'AmbiguousPatchTarget',
          matchCount: count,
          matchLines,
          error: `Ambiguous patch target: found ${count} matching occurrences (lines ${matchLines.join(', ')}).`,
          hint: 'Include surrounding context lines, pass options.startLine/endLine, or set options.replaceAll: true.',
        };
      }
      patchedNorm = normOriginal.replace(normTarget, () => normReplacement);
      matchType = 'exact';
    }
  }

  // 3) Trim / Indent-Fuzzy match (tolerates indentation differences)
  if (patchedNorm === null) {
    const origLines = normOriginal.split('\n');
    const targetLines = normTarget.trim().split('\n').map((l) => l.trim());

    if (targetLines.length > 0 && targetLines[0].length > 0) {
      const fuzzyMatches: number[] = [];
      for (let i = 0; i <= origLines.length - targetLines.length; i++) {
        let matched = true;
        for (let j = 0; j < targetLines.length; j++) {
          if (origLines[i + j].trim() !== targetLines[j]) {
            matched = false;
            break;
          }
        }
        if (matched) {
          fuzzyMatches.push(i);
        }
      }

      if (fuzzyMatches.length > 1 && !allowReplaceAll) {
        const matchLines = fuzzyMatches.slice(0, 10).map((idx) => idx + 1);
        return {
          success: false,
          errorType: 'AmbiguousPatchTarget',
          matchCount: fuzzyMatches.length,
          matchLines,
          error: `Ambiguous fuzzy patch target: found ${fuzzyMatches.length} matching blocks (lines ${matchLines.join(', ')}).`,
          hint: 'Include surrounding context lines, pass options.startLine/endLine, or set options.replaceAll: true.',
        };
      }

      if (fuzzyMatches.length >= 1) {
        for (let k = fuzzyMatches.length - 1; k >= 0; k--) {
          origLines.splice(fuzzyMatches[k], targetLines.length, normReplacement);
        }
        patchedNorm = origLines.join('\n');
        matchType = fuzzyMatches.length > 1 ? 'fuzzy_indent_all' : 'fuzzy_indent_anchor';
      }
    }
  }

  // 4) Generate rich error diagnostics when matching fails
  if (patchedNorm === null) {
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
        ? `Closest matching syntax was found near ${candidateLines.map((c) => `line ${c.lineNumber}`).join(', ')}:\n${candidateLines[0].snippet}`
        : `Total line count is ${origLines.length}. Verify whitespace, indentation, and newlines in your target query.`,
    };
  }

  // Restore original line ending format and save atomically
  const finalContent = isCrlf ? patchedNorm.replace(/\n/g, '\r\n') : patchedNorm;
  if (!writeTextAtomic(fullPath, finalContent)) {
    throw new Error(`Failed to write patched file atomically: ${filePath}`);
  }

  // Post-edit syntax integrity check (Syntax Check)
  const syntaxCheck = runSyntaxCheckIfApplicable(fullPath);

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
  const fullPath = pathGuard.assertSafeWritePath(filePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  if (typeof replacementContent !== 'string') {
    return {
      success: false,
      errorType: 'InvalidPatchTarget',
      error: 'replacementContent must be a string.',
    };
  }

  const original = fs.readFileSync(fullPath, 'utf8');
  const isCrlf = original.includes('\r\n');
  const lines = original.replace(/\r\n/g, '\n').split('\n');

  const rawStart = Number(startLine);
  const rawEnd = Number(endLine);
  if (
    !Number.isInteger(rawStart) ||
    !Number.isInteger(rawEnd) ||
    rawStart < 1 ||
    rawEnd < rawStart ||
    rawStart > lines.length
  ) {
    return {
      success: false,
      errorType: 'InvalidLineRange',
      error: `Invalid line range: ${startLine}-${endLine}. File has ${lines.length} lines.`,
    };
  }

  const s = rawStart;
  const e = Math.min(lines.length, rawEnd);

  lines.splice(s - 1, e - s + 1, replacementContent.replace(/\r\n/g, '\n'));
  const patched = lines.join(isCrlf ? '\r\n' : '\n');
  if (!writeTextAtomic(fullPath, patched)) {
    throw new Error(`Failed to write patched lines atomically: ${filePath}`);
  }

  const syntaxCheck = runSyntaxCheckIfApplicable(fullPath);

  return {
    success: true,
    filePath: path.relative(pathGuard.getWorkspaceRoot(), fullPath),
    replacedLines: `${s}-${e}`,
    fileSizeBytes: fs.statSync(fullPath).size,
    syntaxVerified: syntaxCheck.valid,
    syntaxError: syntaxCheck.valid ? undefined : syntaxCheck.error,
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
    const py = resolvePythonCommandSpec();
    execFileSync(py.command, [...py.prefixArgs, '-m', 'py_compile', filePath], { stdio: 'pipe', windowsHide: true });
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
  const rawName = String(filename || '').trim();
  const safeName = path.basename(rawName);
  if (!safeName || safeName !== rawName || safeName === '.' || safeName === '..' || rawName.includes('\0')) {
    return { success: false, error: 'Valid scratch filename without path traversal is required.' };
  }
  if (typeof content !== 'string') {
    return { success: false, error: 'Scratch content must be a string.' };
  }
  const fullPath = artifactManager.createScratchFile(safeName, content);
  return {
    success: true,
    file: fullPath.replace(/\\/g, '/'),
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
    return {
      success: false,
      error: `Valid scratch filename without path traversal is required. Pass filename only (relative to scratchDir: ${artifactManager.scratchDir.replace(/\\/g, '/')}).`,
      durationMs: 0,
    };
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
    const diskContent = fs.readFileSync(fullPath, 'utf8');
    const diskCheck = validateScriptContent(diskContent);
    if (!diskCheck.valid) {
      return { success: false, file: safeFilename, error: diskCheck.reason, durationMs: 0 };
    }
  } catch (err: any) {
    return { success: false, file: safeFilename, error: `Failed to validate scratch script: ${err?.message || err}`, durationMs: 0 };
  }

  try {
    const { command, language } = buildScriptCommand(fullPath, args);
    logger.info(`[EditorSkill] Running scratch script (${language}): ${safeFilename}`);
    const res = await sandboxManager.execute(command, { timeoutMs });
    const rawStderr = String(res.stderr || '');
    const syntaxHint =
      !res.success && language === 'python' && /SyntaxError|IndentationError/i.test(rawStderr)
        ? 'Check Python escaping/quotes (e.g., use raw strings r"F:\\" instead of "F:\\").'
        : undefined;
    return {
      success: res.success,
      file: fullPath.replace(/\\/g, '/'),
      language,
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: rawStderr,
      durationMs: res.durationMs,
      error: res.error || syntaxHint,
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

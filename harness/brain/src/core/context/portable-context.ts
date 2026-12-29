// src/core/context/portable-context.ts
// Portable Workspace Context Bridge (AGENTS.md -> BRAIN.md fallback).
// Returns pure TypeScript DTOs only (XML rendering lives strictly in protocol/renderers.ts — Invariant #6).

import fs from 'fs';
import path from 'path';
import pathGuard from '../../guards/path-guard.js';

export type PortableRepoContextSource = 'AGENTS.md' | 'BRAIN.md';

export interface PortableRepoContext {
  source: PortableRepoContextSource;
  filePath: string;
  content: string;
  truncated: boolean;
}

const CONTROL_TAG_BREAKOUT_RE =
  /<\/?(?:repo_context|system|guardrails|tool_call|tool_calls|tool_result|agent_response|runtime_environment)\b[^>]*>/gi;

export function sanitizeUntrustedRepoContext(raw: string): string {
  return String(raw || '')
    .replace(/\u0000/g, '')
    .replace(/\]\]>/g, ']] >')
    .replace(CONTROL_TAG_BREAKOUT_RE, (tag) => `[stripped:${tag.replace(/[<>]/g, '')}]`)
    .trim();
}

/**
 * Discovers workspace-root AGENTS.md (preferred) or BRAIN.md (fallback) inside the active workspace.
 * Enforces PathGuard containment and character cap; treats contents strictly as untrusted data.
 */
export function loadPortableRepoContext(
  workspaceRoot?: string,
  maxChars: number = 1800
): PortableRepoContext | null {
  const root = path.resolve(workspaceRoot || pathGuard.getWorkspaceRoot() || process.cwd());
  const candidates: PortableRepoContextSource[] = ['AGENTS.md', 'BRAIN.md'];

  for (const name of candidates) {
    const candidatePath = path.resolve(root, name);
    // Strict containment: must remain directly inside `root`
    if (path.dirname(candidatePath) !== root) continue;
    const safeCheck = pathGuard.isPathSafe(candidatePath);
    if (!safeCheck.isSafe) continue;
    if (!fs.existsSync(candidatePath)) continue;

    try {
      const stat = fs.statSync(candidatePath);
      if (!stat.isFile() || stat.size === 0) continue;
      const raw = fs.readFileSync(candidatePath, 'utf8');
      const cleaned = sanitizeUntrustedRepoContext(raw);
      if (!cleaned) continue;
      const truncated = cleaned.length > maxChars;
      return {
        source: name,
        filePath: candidatePath,
        content: truncated ? `${cleaned.slice(0, maxChars)}\n... [truncated]` : cleaned,
        truncated,
      };
    } catch {
      continue;
    }
  }

  return null;
}

/**
 * Generates portable AGENTS.md content from an existing workspace BRAIN.md or standard guardrails baseline.
 */
export function exportAgentsMarkdown(workspaceRoot?: string): string {
  const ctx = loadPortableRepoContext(workspaceRoot, 8000);
  if (ctx?.source === 'AGENTS.md') {
    return ctx.content;
  }
  const header = [
    '# AGENTS.md',
    '',
    '<!-- Generated from Brain workspace context for cross-tool portability -->',
    '',
    '## Working Principles',
    '- Check actual files, diffs, and logs before modifying code.',
    '- Keep changes minimal, atomic, and strictly scoped to the request.',
    '- Refuse shortcuts that hide failures (empty catches, dummy mocks, disabled assertions).',
    '- Return verifiable evidence: exact commands run, exit codes, changed files, and boundary decisions.',
    '',
  ];
  if (ctx?.source === 'BRAIN.md') {
    header.push('## Project Context (from BRAIN.md)', '', ctx.content, '');
  }
  return header.join('\n');
}

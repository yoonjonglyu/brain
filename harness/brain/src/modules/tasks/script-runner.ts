// src/modules/tasks/script-runner.ts
// Secure Deterministic Script Execution Engine for 'no_agent' Task Operations
// Zero LLM token cost, strict path/command security guards, and environment sanitization.

import fs from 'fs';
import { exec } from 'child_process';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import outputInterceptor from '../../guards/output-interceptor.js';
import pathGuard from '../../guards/path-guard.js';
import approvalGrantManager from '../../guards/approval-grants.js';
import envSanitizer from '../../core/sandbox/env-sanitizer.js';
import type { AssistantTask } from './types.js';

export interface ScriptExecutionResult {
  output: string;
  stats: {
    model: string;
    tokens: number;
  };
  error?: string;
}

export async function executeScriptTask(task: AssistantTask, signal?: AbortSignal): Promise<ScriptExecutionResult> {
  const scriptCmd = String(task.script || task.metadata?.script || task.prompt || '').trim();
  if (!scriptCmd) {
    return {
      output: '[Script Error]: Empty script command.',
      stats: { model: 'no-agent-script', tokens: 0 },
      error: 'Empty script command',
    };
  }

  // 1. Unbypassable Hardline Blocklist + global dangerous command check (SSOT)
  const hardline = approvalGrantManager.checkHardlineBlock({
    skill: 'shell',
    skillName: 'executeCommandAsync',
    args: { command: scriptCmd },
  });
  if (hardline.blocked) {
    logger.warn(`[ScriptRunner] Script command blocked by Hardline Blocklist: ${hardline.reason}`);
    return {
      output: `[Security Error]: Hardline Security Blocklist - ${hardline.reason}`,
      stats: { model: 'no-agent-script', tokens: 0 },
      error: hardline.reason || 'Hardline Security Blocklist',
    };
  }

  const securityCheck = outputInterceptor._checkGlobalSecurity(scriptCmd);
  if (!securityCheck.isValid) {
    logger.warn(`[ScriptRunner] Script command blocked by security interceptor: ${securityCheck.reason}`);
    return {
      output: `[Security Error]: Command blocked by safety guardrail - ${securityCheck.reason}`,
      stats: { model: 'no-agent-script', tokens: 0 },
      error: securityCheck.reason || undefined,
    };
  }

  // 2. Path traversal and parent directory access security check
  const pathCheck = pathGuard.isShellCommandPathSafe(scriptCmd);
  if (!pathCheck.isSafe) {
    logger.warn(`[ScriptRunner] Script command blocked by path guard: ${pathCheck.reason}`);
    return {
      output: `[Security Violation]: ${pathCheck.reason}`,
      stats: { model: 'no-agent-script', tokens: 0 },
      error: pathCheck.reason || undefined,
    };
  }

  // 3. Isolated execution in sanitized sandbox environment (prefer workspaceRoot at registration time)
  const preferredCwd = task.metadata?.workspaceRoot;
  const resolvedCwd =
    typeof preferredCwd === 'string' && preferredCwd.trim() && fs.existsSync(preferredCwd)
      ? preferredCwd
      : process.cwd();

  logger.info(`⚡ [ScriptRunner] Running no_agent script: "${scriptCmd}" (cwd: ${resolvedCwd})`);
  const scriptTimeoutMs = config.get('tasks.scriptTimeoutMs', 60000);
  return new Promise<ScriptExecutionResult>((resolve) => {
    exec(
      scriptCmd,
      {
        cwd: resolvedCwd,
        timeout: scriptTimeoutMs,
        signal,
        env: envSanitizer.sanitize(),
        windowsHide: true,
      },
      (err: any, stdout: any, stderr: any) => {
        if (err) {
          const errOutput = `[Script Error]: ${stderr || err.message}\n${stdout || ''}`;
          resolve({
            output: errOutput.trim(),
            stats: { model: 'no-agent-script', tokens: 0 },
            error: err.message,
          });
        } else {
          resolve({
            output: (stdout || stderr || '(No output)').trim(),
            stats: { model: 'no-agent-script', tokens: 0 },
          });
        }
      }
    );
  });
}

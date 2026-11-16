// src/modules/tasks/script-runner.ts
// Secure Deterministic Script Execution Engine for 'no_agent' Task Operations
// Zero LLM token cost, strict path/command security guards, and environment sanitization.

import fs from 'fs';
import { exec } from 'child_process';
import logger from '../../infra/log';
import outputInterceptor from '../../guards/output-interceptor';
import pathGuard from '../../guards/path-guard';
import envSanitizer from '../../core/sandbox/env-sanitizer';
import type { AssistantTask } from './types';

export interface ScriptExecutionResult {
  output: string;
  stats: {
    model: string;
    tokens: number;
  };
  error?: string;
}

export async function executeScriptTask(task: AssistantTask): Promise<ScriptExecutionResult> {
  const scriptCmd = task.script || task.metadata?.script || task.prompt;

  // 1. 보안 가드레일 및 글로벌 위험 명령어 차단 검사
  const securityCheck = outputInterceptor._checkGlobalSecurity(scriptCmd);
  if (!securityCheck.isValid) {
    logger.warn(`[ScriptRunner] Script command blocked by security interceptor: ${securityCheck.reason}`);
    return {
      output: `[Security Error]: Command blocked by safety guardrail - ${securityCheck.reason}`,
      stats: { model: 'no-agent-script', tokens: 0 },
      error: securityCheck.reason || undefined,
    };
  }

  // 2. 경로 탈출 및 상위 디렉터리 접근 보안 검사
  const pathCheck = pathGuard.isShellCommandPathSafe(scriptCmd);
  if (!pathCheck.isSafe) {
    logger.warn(`[ScriptRunner] Script command blocked by path guard: ${pathCheck.reason}`);
    return {
      output: `[Security Violation]: ${pathCheck.reason}`,
      stats: { model: 'no-agent-script', tokens: 0 },
      error: pathCheck.reason || undefined,
    };
  }

  // 3. 샌드박스 새니타이즈 환경에서 격리 실행 (등록 당시 workspaceRoot 우선 유지)
  const preferredCwd = task.metadata?.workspaceRoot;
  const resolvedCwd =
    typeof preferredCwd === 'string' && preferredCwd.trim() && fs.existsSync(preferredCwd)
      ? preferredCwd
      : process.cwd();

  logger.info(`⚡ [ScriptRunner] Running no_agent script: "${scriptCmd}" (cwd: ${resolvedCwd})`);
  return new Promise<ScriptExecutionResult>((resolve) => {
    exec(
      scriptCmd,
      {
        cwd: resolvedCwd,
        timeout: 60000,
        env: envSanitizer.sanitize(),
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


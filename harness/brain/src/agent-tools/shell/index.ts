// skillbook/shell/index.ts
// Antigravity-grade terminal execution with synchronous wait & async background task management

import { spawn, execSync, ChildProcess } from 'child_process';
import outputInterceptor from '../../guards/output-interceptor.js';
import pathGuard from '../../guards/path-guard.js';
import approvalGrantManager from '../../guards/approval-grants.js';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import envSanitizer from '../../core/sandbox/env-sanitizer.js';
import sandboxManager from '../../core/sandbox/sandbox-manager.js';

export interface TaskLogEntry {
  time: string;
  type: 'stdout' | 'stderr';
  text: string;
}

export interface TaskEntry {
  taskId: string;
  pid?: number;
  command: string;
  cwd: string;
  isDaemon: boolean;
  startTime: number;
  status: 'running' | 'completed' | 'failed' | 'error' | 'killed';
  exitCode: number | null;
  logs: TaskLogEntry[];
  child: ChildProcess;
  error?: string;
}

// Global registry for running and recent background tasks
const taskRegistry = new Map<string, TaskEntry>();

export function pruneFinishedTasks(maxFinished: number = 100): number {
  const finished: TaskEntry[] = [];
  for (const entry of taskRegistry.values()) {
    if (entry.status !== 'running') {
      finished.push(entry);
    }
  }
  if (finished.length <= maxFinished) return 0;
  finished.sort((a, b) => a.startTime - b.startTime);
  const toRemove = finished.length - maxFinished;
  for (let i = 0; i < toRemove; i++) {
    taskRegistry.delete(finished[i].taskId);
  }
  return toRemove;
}

function decodeProcessChunk(chunk: any): string {
  if (!chunk) return '';
  if (!Buffer.isBuffer(chunk)) return String(chunk);
  const utf8 = chunk.toString('utf8');
  if (process.platform === 'win32' && utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('euc-kr').decode(chunk);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

/**
 * Shell skill implementation
 */
export const shell = {
  /**
   * Executes a shell command with waitMsBeforeAsync timeout and automatic backgrounding.
   */
  async executeCommandAsync(command: string, waitMsBeforeAsync: number = 10000, isDaemon: boolean = false): Promise<string> {
    try {
      // 1. Runtime global security check + unbypassable Hardline Blocklist (SSOT)
      const hardline = approvalGrantManager.checkHardlineBlock({
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command },
      });
      if (hardline.blocked) {
        return `Execution Error: Hardline Security Blocklist - ${hardline.reason}`;
      }

      const securityCheck = outputInterceptor._checkGlobalSecurity(command);
      if (!securityCheck.isValid) {
        return `Execution Error: Command blocked by safety guardrail - ${securityCheck.reason}`;
      }

      // 2. Directory traversal and system path access guard check
      const pathCheck = pathGuard.isShellCommandPathSafe(command);
      if (!pathCheck.isSafe) {
        return `Execution Error: Security Violation - ${pathCheck.reason}`;
      }

      const cwd = pathGuard.getWorkspaceRoot();
      const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const waitLimit = isDaemon ? 500 : Math.max(500, Number(waitMsBeforeAsync) || 10000);

      // 3. Opt-in sandbox shell routing (default host-jail / configured docker or cloud driver)
      const enforceSandbox =
        !isDaemon &&
        (config.get('sandbox.enforceShell', false) === true || process.env.BRAIN_SANDBOX_SHELL === 'true');
      if (enforceSandbox) {
        const res = await sandboxManager.execute(command, {
          cwd,
          timeoutMs: waitLimit,
          env: envSanitizer.sanitize(),
        });
        if (res.success && (res.exitCode === 0 || res.exitCode === null)) {
          return res.stdout || res.stderr || 'Command executed successfully (no output).';
        }
        const details = [res.stdout?.trim(), res.stderr?.trim(), res.error?.trim()].filter(Boolean).join('\n');
        if (res.exitCode === null && res.error) {
          return `Execution Error: ${details}`;
        }
        return `Error (Exit Code ${res.exitCode ?? 1}): ${details || 'Command exited with non-zero status.'}`;
      }

      return new Promise<string>((resolve) => {
        let stdoutBuffer = '';
        let stderrBuffer = '';
        let isDone = false;
        let timedOut = false;

        const child = spawn(command, [], {
          cwd,
          shell: true,
          windowsHide: true,
          env: envSanitizer.sanitize(),
          stdio: isDaemon ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
        });

        const taskEntry: TaskEntry = {
          taskId,
          pid: child.pid,
          command,
          cwd,
          isDaemon: Boolean(isDaemon),
          startTime: Date.now(),
          status: 'running',
          exitCode: null,
          logs: [],
          child,
        };

        taskRegistry.set(taskId, taskEntry);
        pruneFinishedTasks();

        const appendLog = (type: 'stdout' | 'stderr', chunk: any) => {
          const text = decodeProcessChunk(chunk);
          if (type === 'stdout') stdoutBuffer += text;
          else stderrBuffer += text;

          taskEntry.logs.push({
            time: new Date().toISOString(),
            type,
            text,
          });
          // Cap logs to prevent memory leak
          if (taskEntry.logs.length > 500) {
            taskEntry.logs.splice(0, taskEntry.logs.length - 500);
          }
        };

        child.stdout?.on('data', (d) => appendLog('stdout', d));
        child.stderr?.on('data', (d) => appendLog('stderr', d));

        child.on('close', (code) => {
          isDone = true;
          taskEntry.status = code === 0 ? 'completed' : 'failed';
          taskEntry.exitCode = code;
          pruneFinishedTasks();

          if (!timedOut) {
            if (code !== 0) {
              const details = [stdoutBuffer.trim(), stderrBuffer.trim()].filter(Boolean).join('\n');
              resolve(`Error (Exit Code ${code}): ${details || 'Command exited with non-zero status.'}`);
            } else {
              resolve(stdoutBuffer || stderrBuffer || 'Command executed successfully (no output).');
            }
          }
        });

        child.on('error', (err: any) => {
          isDone = true;
          taskEntry.status = 'error';
          taskEntry.error = err.message;
          pruneFinishedTasks();
          if (!timedOut) {
            resolve(`Execution Error: ${err.message}`);
          }
        });

        // Background transition timer
        const timer = setTimeout(() => {
          if (!isDone) {
            timedOut = true;
            logger.info(`[ShellSkill] Command exceeded wait limit (${waitLimit}ms). Backgrounding task ${taskId} (PID: ${child.pid}).`);
            resolve(
              `[Background Task Started] Task ID: ${taskId} (PID: ${child.pid}).\nCommand "${command}" is continuing in the background.\nUse listTasksAsync, getTaskStatusAsync('${taskId}'), sendTaskInputAsync, or killTaskAsync to manage it.`
            );
          }
        }, waitLimit);

        // If completed early, clear timer
        child.on('close', () => clearTimeout(timer));
        child.on('error', () => clearTimeout(timer));
      });
    } catch (error: any) {
      return `Execution Error: ${error.message}`;
    }
  },

  /**
   * List all running or recent background tasks.
   */
  async listTasksAsync(): Promise<any> {
    const list = Array.from(taskRegistry.values()).map((t) => ({
      taskId: t.taskId,
      pid: t.pid,
      command: t.command,
      status: t.status,
      exitCode: t.exitCode,
      isDaemon: t.isDaemon,
      runningSeconds: Math.round((Date.now() - t.startTime) / 1000),
      logEntriesCount: t.logs.length,
    }));

    return {
      success: true,
      count: list.length,
      tasks: list,
    };
  },

  /**
   * Inspect task status and recent logs with adaptive smart wait (Long-Polling).
   */
  async getTaskStatusAsync(taskId: string, waitMs: number = 0): Promise<any> {
    const task = taskRegistry.get(taskId);
    if (!task) {
      return { success: false, error: `Task ${taskId} not found` };
    }

    // Wait for completion only when waitMs is explicitly specified
    if (task.status === 'running' && waitMs > 0) {
      const checkInterval = 100;
      const maxWait = Math.min(Math.max(waitMs, 100), 5000);
      const start = Date.now();
      while (task.status === 'running' && Date.now() - start < maxWait) {
        await new Promise((r) => setTimeout(r, checkInterval));
      }
    }

    const recentLogs = task.logs
      .slice(-30)
      .map((l) => `[${l.type}] ${l.text}`)
      .join('');

    return {
      success: true,
      taskId: task.taskId,
      pid: task.pid,
      command: task.command,
      status: task.status,
      exitCode: task.exitCode,
      runningSeconds: Math.round((Date.now() - task.startTime) / 1000),
      recentLogs: recentLogs || '(No log output yet)',
    };
  },

  /**
   * Send input to stdin of a running background task.
   */
  async sendTaskInputAsync(taskId: string, input: string): Promise<any> {
    const task = taskRegistry.get(taskId);
    if (!task) {
      return { success: false, error: `Task ${taskId} not found` };
    }

    if (task.status !== 'running' || !task.child || !task.child.stdin || !task.child.stdin.writable) {
      return { success: false, error: `Task ${taskId} is not running or stdin is closed` };
    }

    const inputStr = String(input ?? '');
    const hardline = approvalGrantManager.checkHardlineBlock({
      skill: 'shell',
      skillName: 'executeCommandAsync',
      args: { command: inputStr },
    });
    if (hardline.blocked) {
      return { success: false, error: `Security Violation: ${hardline.reason}` };
    }
    const pathCheck = pathGuard.isShellCommandPathSafe(inputStr);
    if (!pathCheck.isSafe) {
      return { success: false, error: `Security Violation: ${pathCheck.reason}` };
    }

    task.child.stdin.write(inputStr + '\n');
    return { success: true, taskId, message: 'Input delivered to task stdin' };
  },

  /**
   * Terminate a background task.
   */
  async killTaskAsync(taskId: string): Promise<any> {
    const task = taskRegistry.get(taskId);
    if (!task) {
      return { success: false, error: `Task ${taskId} not found` };
    }

    if (task.status === 'running' && task.pid) {
      try {
        if (process.platform === 'win32') {
          execSync(`taskkill /F /T /PID ${task.pid}`, { stdio: 'ignore', windowsHide: true });
        } else {
          process.kill(-task.pid, 'SIGKILL');
        }
      } catch (_) {
        try {
          task.child.kill('SIGKILL');
        } catch (_) {}
      }
      task.status = 'killed';
    }

    return { success: true, taskId, pid: task.pid, message: `Task ${taskId} terminated` };
  },

  /**
   * Gets the current working directory.
   */
  async getCwdAsync(): Promise<string> {
    try {
      return pathGuard.getWorkspaceRoot();
    } catch (error: any) {
      return `Error getting CWD: ${error.message}`;
    }
  },
};

export default shell;

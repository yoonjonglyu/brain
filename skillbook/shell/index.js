// skillbook/shell/index.js
// Antigravity-grade terminal execution with synchronous wait & async background task management

'use strict';

const { spawn, execSync } = require('child_process');
const outputInterceptor = require('../../guards/output-interceptor');
const pathGuard = require('../../guards/path-guard');
const logger = require('../../log');

// Global registry for running and recent background tasks
const taskRegistry = new Map();

/**
 * Shell skill implementation
 */
const shell = {
  /**
   * Executes a shell command with waitMsBeforeAsync timeout and automatic backgrounding.
   * @param {string} command - The shell command to execute
   * @param {number} [waitMsBeforeAsync=10000] - Max ms to wait synchronously
   * @param {boolean} [isDaemon=false] - Whether this command is intended to run as a daemon
   * @returns {Promise<string>} - Output or background task notification
   */
  async executeCommandAsync(command, waitMsBeforeAsync = 10000, isDaemon = false) {
    try {
      // 1. 런타임 글로벌 보안 검사 (금지 명령어/키워드)
      const securityCheck = outputInterceptor._checkGlobalSecurity(command);
      if (!securityCheck.isValid) {
        return `Execution Error: Command blocked by safety guardrail - ${securityCheck.reason}`;
      }

      // 2. 상위 디렉터리 탈출 및 시스템 경로 접근 가드 검사
      const pathCheck = pathGuard.isShellCommandPathSafe(command);
      if (!pathCheck.isSafe) {
        return `Execution Error: Security Violation - ${pathCheck.reason}`;
      }

      const cwd = pathGuard.getWorkspaceRoot();
      const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const waitLimit = isDaemon ? 500 : Math.max(500, Number(waitMsBeforeAsync) || 10000);

      return new Promise((resolve) => {
        let stdoutBuffer = '';
        let stderrBuffer = '';
        let isDone = false;
        let timedOut = false;

        const child = spawn(command, [], {
          cwd,
          shell: true,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });

        const taskEntry = {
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

        const appendLog = (type, chunk) => {
          const text = chunk.toString();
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

        child.stdout.on('data', (d) => appendLog('stdout', d));
        child.stderr.on('data', (d) => appendLog('stderr', d));

        child.on('close', (code) => {
          isDone = true;
          taskEntry.status = code === 0 ? 'completed' : 'failed';
          taskEntry.exitCode = code;

          if (!timedOut) {
            if (code !== 0 && stderrBuffer && !stdoutBuffer) {
              resolve(`Error (Exit Code ${code}): ${stderrBuffer.trim()}`);
            } else {
              resolve(stdoutBuffer || stderrBuffer || 'Command executed successfully (no output).');
            }
          }
        });

        child.on('error', (err) => {
          isDone = true;
          taskEntry.status = 'error';
          taskEntry.error = err.message;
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
    } catch (error) {
      return `Execution Error: ${error.message}`;
    }
  },

  /**
   * List all running or recent background tasks.
   */
  async listTasksAsync() {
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
   * Inspect task status and recent logs.
   * @param {string} taskId
   */
  async getTaskStatusAsync(taskId) {
    const task = taskRegistry.get(taskId);
    if (!task) {
      return { success: false, error: `Task ${taskId} not found` };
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
   * @param {string} taskId
   * @param {string} input
   */
  async sendTaskInputAsync(taskId, input) {
    const task = taskRegistry.get(taskId);
    if (!task) {
      return { success: false, error: `Task ${taskId} not found` };
    }

    if (task.status !== 'running' || !task.child || !task.child.stdin.writable) {
      return { success: false, error: `Task ${taskId} is not running or stdin is closed` };
    }

    task.child.stdin.write(input + '\n');
    return { success: true, taskId, message: 'Input delivered to task stdin' };
  },

  /**
   * Terminate a background task.
   * @param {string} taskId
   */
  async killTaskAsync(taskId) {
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
   * @returns {Promise<string>}
   */
  async getCwdAsync() {
    try {
      return pathGuard.getWorkspaceRoot();
    } catch (error) {
      return `Error getting CWD: ${error.message}`;
    }
  },
};

module.exports = shell;

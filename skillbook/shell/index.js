const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const outputInterceptor = require('../../guards/output-interceptor');
const pathGuard = require('../../guards/path-guard');

/**
 * Shell skill implementation
 * Provides capabilities to interact with the system terminal.
 */
const shell = {
  /**
   * Executes a shell command and returns the output.
   * @param {string} command - The shell command to execute
   * @returns {Promise<string>} - stdout or stderr
   */
  async executeCommandAsync(command) {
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

      // 3. 작업 디렉터리를 항상 워크스페이스 루트로 고정하여 격리 실행
      const { stdout, stderr } = await execPromise(command, {
        cwd: pathGuard.getWorkspaceRoot(),
        windowsHide: true,
      });

      if (stderr && !stdout) {
        return `Error: ${stderr}`;
      }

      return stdout || 'Command executed successfully (no output).';
    } catch (error) {
      return `Execution Error: ${error.message}`;
    }
  },

  /**
   * Gets the current working directory.
   * @returns {Promise<string>}
   */
  async getCwdAsync() {
    try {
      const { stdout } = await execPromise('pwd');
      return stdout.trim();
    } catch (error) {
      return `Error getting CWD: ${error.message}`;
    }
  },
};

module.exports = shell;

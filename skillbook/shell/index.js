const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const outputInterceptor = require('../../guards/output-interceptor');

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
      // 런타임 가드레일 보안 검사
      const securityCheck = outputInterceptor._checkGlobalSecurity(command);
      if (!securityCheck.isValid) {
        return `Execution Error: Command blocked by safety guardrail - ${securityCheck.reason}`;
      }

      const { stdout, stderr } = await execPromise(command);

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

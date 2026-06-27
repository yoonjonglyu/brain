const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

/**
 * Shell skill implementation
 * Provides capabilities to interact with the system terminal.
 */
const shell = {
  /**
   * Executes a shell command and returns the output.
   * @param {Object} args - { command: string }
   * @returns {Promise<string>} - stdout or stderr
   */
  async executeCommandAsync({ command }) {
    try {
      // Basic security check: prevent extremely dangerous commands if necessary
      // For this implementation, we allow the LLM to execute as requested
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
  }
};

module.exports = shell;
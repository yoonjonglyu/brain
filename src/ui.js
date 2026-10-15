/**
 * UI class handles all terminal output and formatting.
 * Encapsulates ANSI colors and prefix configurations for a consistent CLI experience.
 */
class UI {
    #colors = {
        reset: '\x1b[0m',
        blue: '\x1b[34m',
        green: '\x1b[32m',
        red: '\x1b[31m',
        bold: '\x1b[1m',
    };

    #prefixes = {
        info: 'ℹ️ ',
        success: '✅ ',
        error: '❌ ',
        warn: '⚠️ ',
        thinking: '🤖 ',
    };

    /**
     * Private helper to wrap text in ANSI colors
     */
    #colorText(text, color) {
        return `${this.#colors[color] || ''}${text}${this.#colors.reset}`;
    }

    /**
     * Prints the welcome message with a dynamic list of available commands
     * @param {Object} commands - Map of available CLI commands
     */
    printWelcome(commands) {
        const cmdList = commands ? Object.keys(commands).join(', ') : 'No commands available';
        console.log(`Brain Harness Ready. Commands: ${cmdList}, exit`);
    }

    /**
     * Prints a formatted message with a type-specific prefix
     * @param {string} msg - The message to display
     * @param {string} type - The type of message ('info', 'success', 'error', 'thinking', 'warn')
     */
    printMessage(msg, type = 'info') {
        console.log(`${this.#prefixes[type] || ''}${msg}`);
    }

    /**
     * Displays a list of available sessions
     * @param {string[]|string} sessions - Array of session IDs or a single session ID
     */
    printSessions(sessions) {
        if (!sessions || (Array.isArray(sessions) && sessions.length === 0)) {
            console.log('No available sessions.');
            return;
        }
        console.log('Available Sessions:');
        const sessionList = Array.isArray(sessions) ? sessions : [sessions];
        sessionList.forEach((s, i) => console.log(` ${i + 1}. ${s}`));
    }

    /**
     * Prints a structured summary of the current roles, templates configuration
     */
    printRolesAndTemplates(roles, templates, activeTask) {
        console.log('\n' + this.#colorText('Available Roles and Templates:', 'blue'));
        console.log(` Roles:     ${Array.isArray(roles) ? roles.join(', ') : roles || 'None'}`);
        console.log(` Templates: ${Array.isArray(templates) ? templates.join(', ') : templates || 'None'}`);
        console.log(this.#colorText(`Plan Mode(activeTask): ${activeTask}`, 'green'));
        console.log('');
    }

    /**
     * Prints the result of an execution with visual separators and status coloring
     * @param {Object} result - The execution result containing status and output/error
     */
    printExecutionResult(result) {
        const header = this.#colorText('--- Execution Result ---', 'blue');
        console.log(`\n${this.#colors.bold}${header}${this.#colors.reset}`);

        const separator = '─'.repeat(50);

        if (result.status === 'completed') {
            console.log(this.#colorText('✅ Status: Completed', 'green'));
            if (result.stats && (result.stats.tokens || result.stats.apiCalls)) {
                const s = result.stats;
                const tokensFormatted = (s.tokens || 0).toLocaleString();
                const p = (s.promptTokens || 0).toLocaleString();
                const c = (s.completionTokens || 0).toLocaleString();
                console.log(this.#colorText(`⚡ API Calls: ${s.apiCalls || 1} | 🪙 토큰: ${tokensFormatted} (입력: ${p}, 출력: ${c})`, 'blue'));
            }
            console.log(separator);
            console.log(result.output);
            console.log(separator);
        } else if (result.status === 'interrupted') {
            console.log(this.#colorText('⏸️ Status: Frozen (Awaiting HITL Approval)', 'blue'));
            if (result.stats && (result.stats.tokens || result.stats.apiCalls)) {
                console.log(this.#colorText(`⚡ API Calls: ${result.stats.apiCalls || 1} | 🪙 토큰: ${(result.stats.tokens || 0).toLocaleString()}`, 'blue'));
            }
            console.log(separator);
            console.log(result.output);
            console.log(separator);
        } else {
            console.log(this.#colorText('❌ Status: Failed', 'red'));
            console.log(separator);
            console.log(this.#colorText(result.error || result.output || 'Unknown error occurred', 'red'));
            console.log(separator);
        }
        console.log('');
    }
}

// Export as a singleton to maintain compatibility with existing imports
module.exports = new UI();
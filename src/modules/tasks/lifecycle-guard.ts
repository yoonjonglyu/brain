// src/modules/tasks/lifecycle-guard.ts
// Lifecycle Guard for Task & Cron Job Creation
// Inspired by Hermes Agent Architecture: Prevents self-termination, infinite restart loops, and host kill commands.

export class LifecycleGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LifecycleGuardError';
  }
}

// Dangerous commands that could crash, kill, or restart the agent host process
const DANGEROUS_LIFECYCLE_PATTERNS: Array<{ pattern: RegExp; description: string }> = [
  { pattern: /taskkill\s+.*\/im\s+node(\.exe)?/i, description: 'Force killing Node.js host process' },
  { pattern: /pkill\s+.*(node|brain)/i, description: 'Killing Node.js/Brain processes' },
  { pattern: /killall\s+.*(node|brain)/i, description: 'Killing Node.js/Brain processes' },
  { pattern: /process\.exit\s*\(/i, description: 'Direct process termination call' },
  { pattern: /shutdown\s+.*([/-][srfa]|\/p)/i, description: 'System shutdown/reboot command' },
  { pattern: /systemctl\s+(stop|restart|kill)\s+brain/i, description: 'Stopping or restarting Brain service' },
  { pattern: /launchctl\s+(bootout|kill|stop)/i, description: 'Stopping launchd daemon' },
];

/**
 * Validates whether a command, script, or prompt contains self-destructive lifecycle commands.
 * Throws LifecycleGuardError if a forbidden command is detected.
 */
export function validateLifecycleSafety(text: string | null | undefined, contextDesc: string = 'task/cron'): void {
  if (!text || typeof text !== 'string') return;

  for (const { pattern, description } of DANGEROUS_LIFECYCLE_PATTERNS) {
    if (pattern.test(text)) {
      throw new LifecycleGuardError(
        `[LifecycleGuard] Rejected unsafe lifecycle command in ${contextDesc} (${description}). ` +
        `Self-termination, host process kill, and reboot commands cannot be scheduled in tasks or cron jobs.`
      );
    }
  }
}

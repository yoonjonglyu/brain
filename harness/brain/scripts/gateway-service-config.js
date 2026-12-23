// Pure service registration configuration: does not touch the OS, environment or filesystem.
import path from 'node:path';

export function serviceLauncher(packageRoot, sourceRoot = packageRoot, pathApi = path) {
  // Source checkouts retain the root compatibility entry point across layout changes.
  return pathApi.join(sourceRoot, 'scripts', 'run_gateway.js');
}

function safeText(value) {
  const text = String(value);
  if (/[\r\n\0]/.test(text)) throw new Error('Invalid newline or NUL in service configuration.');
  return text;
}

function systemdQuote(value, expandExec = false) {
  return '"' + safeText(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, expandExec ? '$$$$' : '$$') + '"';
}

export function buildServicePlan({ platform, mode, packageRoot, sourceRoot, nodePath, home, dataDir, workspace, logFile, errorLogFile, user }) {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const runner = serviceLauncher(packageRoot, sourceRoot, pathApi);
  const env = { NODE_ENV: 'production', BRAIN_HOME: home, ...(dataDir ? { BRAIN_DATA_DIR: dataDir } : {}), BRAIN_WORKSPACE: workspace };
  const args = [runner, 'foreground', ...(platform === 'linux' ? ['--log-file'] : [])];
  /** @type {{platform: string, mode: string, application: string, args: string[], workingDirectory: string,
   * environment: Record<string,string>, logFile: string, errorLogFile: string, unit?: string,
   * appParameters?: string, environmentEntries?: string[], taskName?: string, launcher?: string}} */
  const result = { platform, mode, application: nodePath, args, workingDirectory: workspace, environment: env, logFile, errorLogFile };
  if (platform === 'linux') {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*[$]?$/.test(user || '')) throw new Error('Invalid systemd service user.');
    result.unit = [
      '[Unit]', 'Description=Brain Harness Gateway', 'After=network-online.target', 'Wants=network-online.target', '',
      '[Service]', 'Type=simple', 'User=' + user,
      'WorkingDirectory=' + systemdQuote(workspace),
      'ExecStart=' + [nodePath, ...args].map((arg) => systemdQuote(arg, true)).join(' '),
      'Restart=always', 'RestartSec=5',
      'StandardOutput=journal', 'StandardError=journal',
      ...Object.entries(env).map(([key,value]) => 'Environment=' + systemdQuote(key+'='+value)),
      '', '[Install]', 'WantedBy=multi-user.target', '',
    ].join('\n');
  }
  if (platform === 'win32') {
    result.appParameters = '"' + safeText(runner) + '" foreground';
    result.environmentEntries = Object.entries(env).map(([key,value]) => key+'='+safeText(value));
  }
  return result;
}

export function isCurrentServiceCommand(command, runner, packageRunner, platform) {
  const norm = (value) => {
    const normalized = String(value || '').replace(/\\/g, '/');
    return platform === 'win32' ? normalized.toLowerCase() : normalized;
  };
  const text = norm(command);
  if (!/\bforeground\b/.test(text)) return false;
  return [runner, packageRunner].some((candidate) => candidate && text.includes(norm(candidate))) ||
    (platform === 'linux' && /\/usr\/local\/bin\/brain\s+gateway\s+foreground\b/.test(text));
}

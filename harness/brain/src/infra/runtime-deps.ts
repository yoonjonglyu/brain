// src/infra/runtime-deps.ts
// Centralized runtime dependency manifest loader, SemVer comparison, Python resolver, and diagnostics.

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import PATHS from './paths.js';

export interface CoreNodeDepSpec {
  label: string;
  minVersion: string;
  downloadUrl: string;
  usedBy: string;
}

export interface CoreGitDepSpec {
  label: string;
  minVersion: string;
  requiredInModes: string[];
  downloadUrl: string;
  usedBy: string;
}

export interface OptionalPythonDepSpec {
  label: string;
  minVersion: string;
  recommendedVersion?: string;
  commands: {
    win32: string[][];
    default: string[][];
  };
  usedBy: string;
  installHint: string;
}

export interface OptionalPythonPackageSpec {
  id: string;
  label: string;
  importName: string;
  distName: string;
  minVersion: string;
  pipSpec: string;
  usedBy: string;
  installHint: string;
}

export interface OptionalCliDepSpec {
  id: string;
  label: string;
  command: string[];
  minVersion: string;
  usedBy: string;
  installHint: string;
}

export interface RuntimeDepsManifest {
  schemaVersion: number;
  description?: string;
  core: {
    node: CoreNodeDepSpec;
    git: CoreGitDepSpec;
  };
  optional: {
    python: OptionalPythonDepSpec;
    pythonPackages: OptionalPythonPackageSpec[];
    cli: OptionalCliDepSpec[];
  };
}

export type DependencyCheckStatus = 'ok' | 'outdated' | 'missing' | 'error';

export interface DependencyCheckItem {
  id: string;
  label: string;
  group: 'core' | 'optional';
  required: boolean;
  status: DependencyCheckStatus;
  detectedVersion?: string;
  minVersion?: string;
  recommendedVersion?: string;
  detail?: string;
  usedBy?: string;
  installHint?: string;
}

export interface PythonInvocation {
  command: string;
  prefixArgs: string[];
  version: string;
  displayCommand: string;
}

export interface RuntimeDependencyReport {
  manifestVersion: number;
  manifestPath: string;
  core: DependencyCheckItem[];
  optional: DependencyCheckItem[];
  pythonInvocation: PythonInvocation | null;
  hasCoreFailures: boolean;
  missingOptionalPipSpecs: string[];
}

export const DEFAULT_RUNTIME_DEPS_MANIFEST: RuntimeDepsManifest = {
  schemaVersion: 1,
  core: {
    node: {
      label: 'Node.js',
      minVersion: '22.12.0',
      downloadUrl: 'https://nodejs.org/',
      usedBy: 'Brain CLI, Gateway, Web Cockpit, and Yongyeon server',
    },
    git: {
      label: 'Git',
      minVersion: '2.30.0',
      requiredInModes: ['git'],
      downloadUrl: 'https://git-scm.com/downloads',
      usedBy: 'Git source install, /update apply, and git-insights plugin',
    },
  },
  optional: {
    python: {
      label: 'Python 3',
      minVersion: '3.9.0',
      recommendedVersion: '3.12.0',
      commands: {
        win32: [['python'], ['py', '-3'], ['python3']],
        default: [['python3'], ['python']],
      },
      usedBy: 'Python sandbox/syntax check, Yongyeon VRM/TTS, and GNM sidecar',
      installHint: 'https://www.python.org/downloads/',
    },
    pythonPackages: [
      {
        id: 'pillow',
        label: 'Pillow (PIL)',
        importName: 'PIL',
        distName: 'pillow',
        minVersion: '10.0.0',
        pipSpec: 'pillow>=10.0.0',
        usedBy: 'Yongyeon CC0 VRM avatar forge',
        installHint: 'pip install "pillow>=10.0.0"',
      },
      {
        id: 'edge-tts',
        label: 'edge-tts',
        importName: 'edge_tts',
        distName: 'edge-tts',
        minVersion: '6.1.0',
        pipSpec: 'edge-tts>=6.1.0',
        usedBy: 'Yongyeon Neural KO/EN TTS voice',
        installHint: 'pip install "edge-tts>=6.1.0"',
      },
    ],
    cli: [
      {
        id: 'uv',
        label: 'uv',
        command: ['uv', '--version'],
        minVersion: '0.4.0',
        usedBy: 'GNM Perception real-webcam sidecar',
        installHint: 'https://docs.astral.sh/uv/getting-started/installation/',
      },
    ],
  },
};

export function parseSemver(raw: string | null | undefined): [number, number, number] | null {
  if (!raw) return null;
  const match = String(raw).match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return [
    parseInt(match[1], 10),
    parseInt(match[2], 10),
    match[3] ? parseInt(match[3], 10) : 0,
  ];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function isVersionAtLeast(actual: string | null | undefined, minVersion: string): boolean {
  const pa = parseSemver(actual);
  const pb = parseSemver(minVersion);
  if (!pa || !pb) return false;
  return compareSemver(actual!, minVersion) >= 0;
}

export function resolveRuntimeDepsManifestPath(packageRoot?: string): string {
  const root = packageRoot || PATHS.packageRoot;
  return path.join(root, 'config', 'runtime-deps.json');
}

export function loadRuntimeDepsManifest(packageRoot?: string): RuntimeDepsManifest {
  const manifestPath = resolveRuntimeDepsManifestPath(packageRoot);
  try {
    if (fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (parsed && parsed.core?.node?.minVersion && parsed.optional?.python) {
        return parsed as RuntimeDepsManifest;
      }
    }
  } catch {
    // Fall back to embedded defaults if manifest cannot be read
  }
  return DEFAULT_RUNTIME_DEPS_MANIFEST;
}

function runProbeCommand(
  command: string,
  args: string[],
  timeoutMs: number = 3500
): { ok: boolean; output: string } {
  try {
    const out = execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      windowsHide: true,
    });
    return { ok: true, output: String(out || '').trim() };
  } catch (err: any) {
    // Some CLIs print version info to stderr even when returning 0, or fail when missing
    const combined = `${String(err?.stdout || '')}\n${String(err?.stderr || '')}`.trim();
    if (err?.status === 0 && combined) {
      return { ok: true, output: combined };
    }
    return { ok: false, output: combined };
  }
}

export function resolvePythonInvocation(
  manifest?: RuntimeDepsManifest,
  platform: NodeJS.Platform = process.platform
): PythonInvocation | null {
  const m = manifest || loadRuntimeDepsManifest();
  const candidates =
    platform === 'win32'
      ? m.optional.python.commands.win32 || [['python'], ['py', '-3'], ['python3']]
      : m.optional.python.commands.default || [['python3'], ['python']];

  for (const parts of candidates) {
    if (!parts || parts.length === 0) continue;
    const [command, ...prefixArgs] = parts;
    const res = runProbeCommand(command, [...prefixArgs, '--version'], 3000);
    if (!res.ok) continue;
    // Guard against Windows Store alias stub or Python 2
    const verMatch = res.output.match(/Python\s+(\d+\.\d+(?:\.\d+)?)/i);
    if (!verMatch) continue;
    const version = verMatch[1];
    const parsed = parseSemver(version);
    if (!parsed || parsed[0] < 3) continue;
    return {
      command,
      prefixArgs,
      version,
      displayCommand: parts.join(' '),
    };
  }
  return null;
}

function probePythonPackagesBatch(
  py: PythonInvocation,
  packages: OptionalPythonPackageSpec[]
): Record<string, { installed: boolean; version: string | null }> {
  const result: Record<string, { installed: boolean; version: string | null }> = {};
  if (!packages.length) return result;

  const specList = packages.map((p) => ({
    id: p.id,
    importName: p.importName,
    distName: p.distName,
  }));
  const script = [
    'import importlib.metadata, importlib.util, json, sys',
    'specs = json.loads(sys.argv[1])',
    'out = {}',
    'for s in specs:',
    '    found = importlib.util.find_spec(s["importName"]) is not None',
    '    ver = None',
    '    if found:',
    '        try:',
    '            ver = importlib.metadata.version(s["distName"])',
    '        except Exception:',
    '            ver = None',
    '    out[s["id"]] = {"installed": found, "version": ver}',
    'print(json.dumps(out))',
  ].join('\n');

  const res = runProbeCommand(
    py.command,
    [...py.prefixArgs, '-c', script, JSON.stringify(specList)],
    4500
  );
  if (res.ok && res.output) {
    try {
      const parsed = JSON.parse(res.output);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, { installed: boolean; version: string | null }>;
      }
    } catch {
      // Ignore malformed JSON output
    }
  }
  for (const pkg of packages) {
    result[pkg.id] = { installed: false, version: null };
  }
  return result;
}

export interface InspectRuntimeDepsOptions {
  packageRoot?: string;
  installMode?: string;
  userHome?: string;
  nodeVersion?: string;
}

export function inspectRuntimeDependencies(opts: InspectRuntimeDepsOptions = {}): RuntimeDependencyReport {
  const manifestPath = resolveRuntimeDepsManifestPath(opts.packageRoot);
  const manifest = loadRuntimeDepsManifest(opts.packageRoot);
  const installMode = opts.installMode || 'unknown';
  const userHome = opts.userHome || PATHS.userHome;

  const core: DependencyCheckItem[] = [];
  const optional: DependencyCheckItem[] = [];

  // 1. Core: Node.js
  const rawNodeVer = (opts.nodeVersion || process.version).replace(/^v/i, '');
  const nodeOk = isVersionAtLeast(rawNodeVer, manifest.core.node.minVersion);
  core.push({
    id: 'node',
    label: manifest.core.node.label,
    group: 'core',
    required: true,
    status: nodeOk ? 'ok' : 'outdated',
    detectedVersion: rawNodeVer,
    minVersion: manifest.core.node.minVersion,
    usedBy: manifest.core.node.usedBy,
    installHint: manifest.core.node.downloadUrl,
  });

  // 2. Core (in git mode) / Optional (in npm mode): Git
  const gitRequired = Array.isArray(manifest.core.git.requiredInModes)
    ? manifest.core.git.requiredInModes.includes(installMode)
    : false;
  const gitProbe = runProbeCommand('git', ['--version'], 2500);
  const gitVerMatch = gitProbe.ok ? gitProbe.output.match(/(\d+\.\d+(?:\.\d+)?)/) : null;
  const gitVer = gitVerMatch ? gitVerMatch[1] : undefined;
  let gitStatus: DependencyCheckStatus = 'missing';
  if (gitVer) {
    gitStatus = isVersionAtLeast(gitVer, manifest.core.git.minVersion) ? 'ok' : 'outdated';
  }
  core.push({
    id: 'git',
    label: manifest.core.git.label,
    group: 'core',
    required: gitRequired,
    status: gitStatus,
    detectedVersion: gitVer,
    minVersion: manifest.core.git.minVersion,
    detail: gitRequired ? 'required for git install/update' : 'optional in npm mode',
    usedBy: manifest.core.git.usedBy,
    installHint: manifest.core.git.downloadUrl,
  });

  // 3. Optional: Python 3
  const pyInv = resolvePythonInvocation(manifest);
  const pySpec = manifest.optional.python;
  let pyStatus: DependencyCheckStatus = 'missing';
  if (pyInv) {
    pyStatus = isVersionAtLeast(pyInv.version, pySpec.minVersion) ? 'ok' : 'outdated';
  }
  optional.push({
    id: 'python',
    label: pySpec.label,
    group: 'optional',
    required: false,
    status: pyStatus,
    detectedVersion: pyInv?.version,
    minVersion: pySpec.minVersion,
    recommendedVersion: pySpec.recommendedVersion,
    detail: pyInv ? `via '${pyInv.displayCommand}'` : undefined,
    usedBy: pySpec.usedBy,
    installHint: pySpec.installHint,
  });

  // 4. Optional: Python packages (batched in a single subprocess)
  const missingOptionalPipSpecs: string[] = [];
  const pkgResults = pyInv ? probePythonPackagesBatch(pyInv, manifest.optional.pythonPackages) : {};
  for (const pkg of manifest.optional.pythonPackages) {
    if (!pyInv) {
      optional.push({
        id: pkg.id,
        label: pkg.label,
        group: 'optional',
        required: false,
        status: 'missing',
        minVersion: pkg.minVersion,
        detail: 'requires Python 3',
        usedBy: pkg.usedBy,
        installHint: pkg.installHint,
      });
      missingOptionalPipSpecs.push(pkg.pipSpec);
      continue;
    }
    const probe = pkgResults[pkg.id];
    if (!probe?.installed) {
      optional.push({
        id: pkg.id,
        label: pkg.label,
        group: 'optional',
        required: false,
        status: 'missing',
        minVersion: pkg.minVersion,
        usedBy: pkg.usedBy,
        installHint: pkg.installHint,
      });
      missingOptionalPipSpecs.push(pkg.pipSpec);
    } else {
      const verOk = !probe.version || isVersionAtLeast(probe.version, pkg.minVersion);
      optional.push({
        id: pkg.id,
        label: pkg.label,
        group: 'optional',
        required: false,
        status: verOk ? 'ok' : 'outdated',
        detectedVersion: probe.version || 'installed',
        minVersion: pkg.minVersion,
        usedBy: pkg.usedBy,
        installHint: pkg.installHint,
      });
      if (!verOk) {
        missingOptionalPipSpecs.push(pkg.pipSpec);
      }
    }
  }

  // 5. Optional: Auxiliary CLIs (e.g., uv for GNM Perception)
  for (const cli of manifest.optional.cli || []) {
    const [cmd, ...args] = cli.command;
    const probe = cmd ? runProbeCommand(cmd, args, 2500) : { ok: false, output: '' };
    const verMatch = probe.ok ? probe.output.match(/(\d+\.\d+(?:\.\d+)?)/) : null;
    const ver = verMatch ? verMatch[1] : undefined;
    let status: DependencyCheckStatus = 'missing';
    if (probe.ok) {
      status = !ver || isVersionAtLeast(ver, cli.minVersion) ? 'ok' : 'outdated';
    }
    optional.push({
      id: cli.id,
      label: cli.label,
      group: 'optional',
      required: false,
      status,
      detectedVersion: ver,
      minVersion: cli.minVersion,
      usedBy: cli.usedBy,
      installHint: cli.installHint,
    });
  }

  // 6. Optional: Local STT venv (~/.brain/tools/stt/.venv)
  const sttScript = path.join(userHome, 'tools', 'stt', 'stt_cli.py');
  const sttVenvPy =
    process.platform === 'win32'
      ? path.join(userHome, 'tools', 'stt', '.venv', 'Scripts', 'python.exe')
      : path.join(userHome, 'tools', 'stt', '.venv', 'bin', 'python');
  const hasLocalStt = fs.existsSync(sttScript) && fs.existsSync(sttVenvPy);
  optional.push({
    id: 'local-stt-venv',
    label: 'Local STT (.venv)',
    group: 'optional',
    required: false,
    status: hasLocalStt ? 'ok' : 'missing',
    detail: hasLocalStt ? sttVenvPy : 'not configured (cloud/browser STT still works)',
    usedBy: 'Offline Whisper STT',
  });

  const hasCoreFailures = core.some((item) => item.required && item.status !== 'ok');

  return {
    manifestVersion: manifest.schemaVersion,
    manifestPath,
    core,
    optional,
    pythonInvocation: pyInv,
    hasCoreFailures,
    missingOptionalPipSpecs,
  };
}

export function formatRuntimeDependenciesLines(
  report: RuntimeDependencyReport,
  opts: { compact?: boolean } = {}
): string[] {
  const lines: string[] = [];

  if (opts.compact) {
    const coreIssues = report.core.filter((i) => i.required && i.status !== 'ok');
    if (coreIssues.length > 0) {
      for (const issue of coreIssues) {
        lines.push(
          `  ❌ ${issue.label}: ${issue.detectedVersion ? `v${issue.detectedVersion}` : 'missing'} (requires >= v${issue.minVersion})`
        );
      }
    } else {
      const nodeItem = report.core.find((i) => i.id === 'node');
      const gitItem = report.core.find((i) => i.id === 'git');
      lines.push(
        `  ✅ Core runtimes OK (Node v${nodeItem?.detectedVersion || '?'}${gitItem?.detectedVersion ? `, Git v${gitItem.detectedVersion}` : ''})`
      );
    }

    const pyItem = report.optional.find((i) => i.id === 'python');
    const optMissing = report.optional.filter(
      (i) => i.id !== 'local-stt-venv' && i.status !== 'ok'
    );
    if (optMissing.length === 0) {
      lines.push(
        `  ✅ Optional runtimes ready (Python ${pyItem?.detectedVersion || 'OK'}, Pillow, edge-tts, uv)`
      );
    } else {
      const names = optMissing.map((i) => i.label).join(', ');
      lines.push(`  ⚪ Optional runtimes missing/outdated: ${names} (run 'brain doctor' for details)`);
      if (report.pythonInvocation && report.missingOptionalPipSpecs.length > 0) {
        const pipCmd = `${report.pythonInvocation.displayCommand} -m pip install ${report.missingOptionalPipSpecs
          .map((s) => `"${s}"`)
          .join(' ')}`;
        lines.push(`     👉 Quick install (Yongyeon VRM/TTS): ${pipCmd}`);
      }
    }
    return lines;
  }

  for (const item of report.optional) {
    const icon = item.status === 'ok' ? '✅' : item.status === 'outdated' ? '⚠️' : '⚪';
    const verStr = item.detectedVersion
      ? item.detectedVersion === 'installed'
        ? 'installed'
        : `v${item.detectedVersion}`
      : 'Not installed';
    const reqStr = item.minVersion ? ` (min >= v${item.minVersion})` : '';
    const extra = item.detail ? ` [${item.detail}]` : '';
    const purpose = item.usedBy ? ` — ${item.usedBy}` : '';
    lines.push(`  ${icon} ${item.label}: ${verStr}${reqStr}${extra}${purpose}`);
  }

  if (report.missingOptionalPipSpecs.length > 0) {
    const pyCmd = report.pythonInvocation ? report.pythonInvocation.displayCommand : 'python';
    const pipCmd = `${pyCmd} -m pip install ${report.missingOptionalPipSpecs.map((s) => `"${s}"`).join(' ')}`;
    lines.push(`  💡 Optional Yongyeon VRM/TTS pack: ${pipCmd}`);
  }

  return lines;
}

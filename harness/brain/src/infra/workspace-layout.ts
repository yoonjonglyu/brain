import fs from 'node:fs';
import path from 'node:path';

export const HARNESS_WORKSPACE_PATH = 'harness/brain';

export interface BrainWorkspaceLayout {
  packageRoot: string;
  repoRoot: string;
  isWorkspace: boolean;
  packageRelativeRoot: string;
}

function isHarnessPackage(dir: string): boolean {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'ryuis-brain';
  } catch { return false; }
}

/** Recognize only the Brain workspace shape; do not traverse arbitrary installed packages into a user's Git repository. */
export function resolveBrainWorkspaceLayout(inputRoot: string): BrainWorkspaceLayout {
  const root = path.resolve(inputRoot);
  const candidates = [root, path.resolve(root, '..', '..')];
  for (const repoRoot of candidates) {
    const packageRoot = path.join(repoRoot, 'harness', 'brain');
    const isMatchingRoot = root === repoRoot || root === packageRoot;
    if (isMatchingRoot && fs.existsSync(path.join(repoRoot, 'pnpm-workspace.yaml')) && isHarnessPackage(packageRoot)) {
      return { packageRoot, repoRoot, isWorkspace: true, packageRelativeRoot: HARNESS_WORKSPACE_PATH };
    }
  }
  return { packageRoot: root, repoRoot: root, isWorkspace: false, packageRelativeRoot: '' };
}

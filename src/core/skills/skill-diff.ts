// src/core/skills/skill-diff.ts
// Compare user global skills (~/.brain/skills) against bundled package skills (skills/) via normalized SHA-256.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import PATHS from '../../infra/paths.js';

export type SkillSyncStatus = 'modified' | 'identical' | 'user-only';

export interface UserSkillDiffEntry {
  name: string;
  status: SkillSyncStatus;
  userPath: string;
  bundledPath?: string;
  userHash: string;
  bundledHash?: string;
}

function hashNormalizedText(filePath: string): string {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16);
}

export function listModifiedBundledSkills(options: {
  userSkillsDir?: string;
  bundledSkillsDir?: string;
} = {}): UserSkillDiffEntry[] {
  const userDir = path.resolve(options.userSkillsDir || PATHS.skills.global);
  const bundledDir = path.resolve(options.bundledSkillsDir || PATHS.skills.project);

  if (!fs.existsSync(userDir)) return [];

  const entries: UserSkillDiffEntry[] = [];
  let items: fs.Dirent[];
  try {
    items = fs.readdirSync(userDir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const item of items) {
    if (!item.isDirectory()) continue;
    const userSkillFile = path.join(userDir, item.name, 'SKILL.md');
    if (!fs.existsSync(userSkillFile)) continue;

    const bundledSkillFile = path.join(bundledDir, item.name, 'SKILL.md');
    const userHash = hashNormalizedText(userSkillFile);

    if (!fs.existsSync(bundledSkillFile)) {
      entries.push({
        name: item.name,
        status: 'user-only',
        userPath: userSkillFile,
        userHash,
      });
      continue;
    }

    const bundledHash = hashNormalizedText(bundledSkillFile);
    entries.push({
      name: item.name,
      status: userHash === bundledHash ? 'identical' : 'modified',
      userPath: userSkillFile,
      bundledPath: bundledSkillFile,
      userHash,
      bundledHash,
    });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

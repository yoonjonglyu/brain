// scripts/import_ecosystem_skills.ts
// Hermes Agent 및 Antigravity 에코시스템의 핵심 스킬을 Brain 스킬 카탈로그(skills/)로 가져옵니다.

import fs from 'fs';
import path from 'path';
import os from 'os';
import skillInstaller from '../src/core/skills/skill-installer.js';
import skillLoader from '../src/core/skills/skill-loader.js';

interface SkillSource {
  name: string;
  source: string;
  ecosystem: 'Hermes' | 'Antigravity';
  description: string;
}

const HOME_DIR = os.homedir();
const HERMES_SKILLS_ROOT = path.join(HOME_DIR, 'AppData', 'Local', 'hermes', 'skills');
const AGY_BUILTIN_SKILLS_ROOT = path.join(HOME_DIR, '.gemini', 'antigravity', 'builtin', 'skills');
const AGY_SCIENCE_SKILLS_ROOT = path.join(HOME_DIR, '.gemini', 'config', 'plugins', 'science', 'skills');

const CANDIDATE_SKILLS: SkillSource[] = [
  // --- Hermes Agent Skills ---
  {
    name: 'systematic-debugging',
    source: path.join(HERMES_SKILLS_ROOT, 'software-development', 'systematic-debugging'),
    ecosystem: 'Hermes',
    description: '4-phase root cause debugging: understand bugs before fixing',
  },
  {
    name: 'xml-native-agent-loop',
    source: path.join(HERMES_SKILLS_ROOT, 'software-development', 'xml-native-agent-loop'),
    ecosystem: 'Hermes',
    description: 'XML tags for streaming thoughts, tool calls, and observations',
  },
  {
    name: 'blocked-page-recovery',
    source: path.join(HERMES_SKILLS_ROOT, 'web', 'blocked-page-recovery'),
    ecosystem: 'Hermes',
    description: 'Web anti-bot and Cloudflare blocked page recovery techniques',
  },
  {
    name: 'grounded-citations',
    source: path.join(HERMES_SKILLS_ROOT, 'research', 'grounded-citations'),
    ecosystem: 'Hermes',
    description: 'Grounded citation and source verification for research',
  },
  {
    name: 'sdlc-review',
    source: path.join(HERMES_SKILLS_ROOT, 'devops', 'sdlc-review'),
    ecosystem: 'Hermes',
    description: 'Pull request quality gate and SDLC hygiene inspection',
  },
  {
    name: 'cronjob-telegram-delivery',
    source: path.join(HERMES_SKILLS_ROOT, 'productivity', 'cronjob-telegram-delivery'),
    ecosystem: 'Hermes',
    description: 'Scheduled report formatting and delivery via Telegram',
  },

  // --- Antigravity Builtin & Plugin Skills ---
  {
    name: 'generative_ui',
    source: path.join(AGY_BUILTIN_SKILLS_ROOT, 'generative_ui'),
    ecosystem: 'Antigravity',
    description: 'Render rich interactive HTML widgets inline in chat or standalone artifacts',
  },
  {
    name: 'automation',
    source: path.join(AGY_BUILTIN_SKILLS_ROOT, 'automation'),
    ecosystem: 'Antigravity',
    description: 'Interactive guide to design and create scheduled background automations',
  },
  {
    name: 'antigravity-guide',
    source: path.join(AGY_BUILTIN_SKILLS_ROOT, 'antigravity_guide'),
    ecosystem: 'Antigravity',
    description: 'Comprehensive guide and quick reference for Antigravity IDE and CLI',
  },
  {
    name: 'agy-customizations',
    source: path.join(AGY_BUILTIN_SKILLS_ROOT, 'agy-customizations'),
    ecosystem: 'Antigravity',
    description: 'Guide for Antigravity customizations: skills, rules, plugins, and hooks',
  },
  {
    name: 'literature-search-arxiv',
    source: path.join(AGY_SCIENCE_SKILLS_ROOT, 'literature_search_arxiv'),
    ecosystem: 'Antigravity',
    description: 'Search scientific papers, preprints, extract metadata, and download PDFs',
  },
  {
    name: 'biomolecular-structure-viewer',
    source: path.join(AGY_SCIENCE_SKILLS_ROOT, 'biomolecular_structure_viewer'),
    ecosystem: 'Antigravity',
    description: 'Interactive 3D biomolecular structure viewer via Mol*',
  },
];

async function importEcosystemSkills() {
  console.log('🚀 [Ecosystem Import] Starting skill import from Hermes & Antigravity...\n');

  let installedCount = 0;
  let skippedCount = 0;

  for (const item of CANDIDATE_SKILLS) {
    const skillPath = path.resolve(item.source);
    const skillMd = fs.existsSync(skillPath) && fs.statSync(skillPath).isDirectory()
      ? path.join(skillPath, 'SKILL.md')
      : skillPath;

    if (!fs.existsSync(skillMd)) {
      console.warn(`  ⚠️ [${item.ecosystem}] Source not found: ${skillPath}. Skipping.`);
      skippedCount++;
      continue;
    }

    try {
      const res = await skillInstaller.install(skillPath, {
        scope: 'project', // skills/ 디렉터리에 영속 저장
        overwrite: true,
      });

      console.log(`  ✅ [${item.ecosystem}] Installed skill: ${res.skillName} -> ${res.targetDir}`);
      installedCount++;
    } catch (err: any) {
      console.error(`  ❌ [${item.ecosystem}] Failed to install ${item.name}: ${err.message}`);
    }
  }

  skillLoader.reload();
  console.log(`\n🎉 [Import Complete] Total installed: ${installedCount}, Skipped: ${skippedCount}`);
  console.log(`📚 Total standard skills active in Brain: ${skillLoader.skills.size}`);
}

importEcosystemSkills().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});


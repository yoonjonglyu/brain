#!/usr/bin/env node
// scripts/install_skill.js
// Antigravity & Claude Code compatible standard Skill package installer CLI script

import path from 'path';
import fs from 'fs';
import { register } from 'tsx/esm/api';

const distInstaller = path.resolve(import.meta.dirname, '../dist/src/core/skills/skill-installer.js');
const distLoader = path.resolve(import.meta.dirname, '../dist/src/core/skills/skill-loader.js');
let installer;
let skillLoader;
if (fs.existsSync(distInstaller) && fs.existsSync(distLoader)) {
  ({ default: installer } = await import(distInstaller));
  ({ default: skillLoader } = await import(distLoader));
} else {
  register();
  ({ default: installer } = await import('../src/core/skills/skill-installer.ts'));
  ({ default: skillLoader } = await import('../src/core/skills/skill-loader.ts'));
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.log(`
=== 📦 Brain Standard Skill Installer CLI ===
Usage:
  node scripts/install_skill.js <source_url_or_path> [options]

Options:
  -g, --global      Install globally in user home directory (~/.brain/skills/)
  -p, --project     Install into built-in project directory (skills/)
  -l, --local       Install into runtime skill directory (~/.brain/skills/) (default)
  --name <name>     Override skill name
  --list            List all installed standard skills
  --uninstall <name> Uninstall a skill

Examples:
  # 1. Install from GitHub Raw SKILL.md URL
  node scripts/install_skill.js https://raw.githubusercontent.com/owner/repo/main/skills/docker/SKILL.md

  # 2. Install from GitHub web URL (global install)
  node scripts/install_skill.js https://github.com/owner/repo/blob/main/skills/docker/SKILL.md --global

  # 3. Install skill from a local file
  node scripts/install_skill.js ./my-skill/SKILL.md
`);
    process.exit(0);
  }

  // List installed skills
  if (args[0] === '--list') {
    const list = skillLoader.listSkills();
    console.log(`\nTotal ${list.length} standard skills active:`);
    list.forEach(s => {
      console.log(`  • 📦 ${s.name} (v${s.version}): ${s.description} [${s.skillDir}]`);
    });
    process.exit(0);
  }

  // Uninstall skill
  if (args[0] === '--uninstall' || args[0] === '-u') {
    const targetName = args[1];
    if (!targetName) {
      console.error('❌ Please specify the name of the skill to uninstall.');
      process.exit(1);
    }
    const res = installer.uninstall(targetName, { scope: 'all' });
    if (res.success) {
      console.log(`✅ Skill '${targetName}' uninstalled:`);
      res.removed.forEach(r => console.log(`   - ${r}`));
    } else {
      console.error(`❌ ${res.message || 'Uninstall failed'}`);
    }
    process.exit(0);
  }

  const source = args[0];
  let scope = 'local';
  let customName = null;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--global' || arg === '-g') scope = 'global';
    else if (arg === '--project' || arg === '-p') scope = 'project';
    else if (arg === '--local' || arg === '-l') scope = 'local';
    else if (arg === '--name' && args[i + 1]) {
      customName = args[i + 1];
      i++;
    }
  }

  console.log(`\n📥 Starting skill download and validation...`);
  console.log(`• Source: ${source}`);
  console.log(`• Scope: ${scope}`);

  try {
    const result = await installer.install(source, { scope, name: customName });
    console.log(`\n🎉 [Install Complete] Standard skill '${result.skillName}' installed successfully!`);
    console.log(`• Version: ${result.metadata.version || '1.0.0'}`);
    console.log(`• Description: ${result.metadata.description || '(none)'}`);
    console.log(`• Path: ${result.filePath}`);
    console.log(`• Scope: ${result.scope}`);
    console.log(`\n💡 Tip: Available immediately in agent prompts and via /profile or /skills without restarting your session.`);
  } catch (err) {
    console.error(`\n❌ [Install Failed]: ${err.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename);
if (isMain) {
  main();
}


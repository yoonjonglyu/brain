// scripts/post_build.js
const fs = require('fs');
const path = require('path');

const srcTools = path.join(__dirname, '..', 'src', 'agent-tools');
const distTools = path.join(__dirname, '..', 'dist', 'src', 'agent-tools');

if (fs.existsSync(distTools) && fs.existsSync(srcTools)) {
  fs.readdirSync(srcTools).forEach((dir) => {
    const srcJson = path.join(srcTools, dir, 'skill.json');
    const targetDir = path.join(distTools, dir);
    if (fs.existsSync(srcJson) && fs.existsSync(targetDir)) {
      fs.copyFileSync(srcJson, path.join(targetDir, 'skill.json'));
    }
  });
  console.log('✅ [Build] Successfully synced all skill.json manifests to dist.');
}


// scripts/post_build.js
import fs from 'fs';
import path from 'path';

// 1. Sync agent-tools skill.json manifests
const srcTools = path.join(import.meta.dirname, '..', 'src', 'agent-tools');
const distTools = path.join(import.meta.dirname, '..', 'dist', 'src', 'agent-tools');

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

// 2. Sync Web Dashboard static assets (index.html, style.css, etc.)
const srcWeb = path.join(import.meta.dirname, '..', 'src', 'server', 'web');
const distWeb = path.join(import.meta.dirname, '..', 'dist', 'src', 'server', 'web');

if (fs.existsSync(srcWeb)) {
  const syncWebDir = (srcDir, dstDir) => {
    fs.mkdirSync(dstDir, { recursive: true });
    let count = 0;
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const sPath = path.join(srcDir, entry.name);
      const dPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        count += syncWebDir(sPath, dPath);
      } else if (entry.isFile() && !/\.(ts|js|map)$/i.test(entry.name)) {
        fs.copyFileSync(sPath, dPath);
        count++;
      }
    }
    return count;
  };
  const copiedWeb = syncWebDir(srcWeb, distWeb);
  console.log(`✅ [Build] Successfully synced ${copiedWeb} web UI asset(s) to dist/src/server/web.`);
}

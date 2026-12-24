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

 // 3. Stage official runtime-only plugin assets in dist for installed npm consumers.
const workspacePlugins = path.resolve(import.meta.dirname, '../../../plugins');
const bundledPlugins = path.resolve(import.meta.dirname, '../dist/bundled-plugins');
const official = ['sdk', 'code-graph', 'markdown-vault', 'rss-briefing', 'env-doctor',
  'sqlite-explorer', 'git-insights', 'api-inspector', 'clipboard-tools', 'data-table'];
for (const name of official) {
  const files = ['package.json', 'index.js', 'index.d.ts', 'README.md'];
  if (name === 'sdk') files.push('LICENSE');
  if (name === 'code-graph') files.push('src/graph.js', 'src/parser.js');
  for (const file of files) {
    const target = path.join(bundledPlugins, name, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(workspacePlugins, name, file), target);
  }
}
fs.copyFileSync(path.join(workspacePlugins, 'README.md'), path.join(bundledPlugins, 'README.md'));

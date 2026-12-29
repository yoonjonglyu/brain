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

// 2. Stage Web Cockpit SPA (apps/cockpit) into dist/bundled-apps/cockpit for installed npm consumers.
const legacyDistWeb = path.join(import.meta.dirname, '..', 'dist', 'src', 'server', 'web');
if (fs.existsSync(legacyDistWeb)) {
  fs.rmSync(legacyDistWeb, { recursive: true, force: true });
}
const workspaceCockpit = path.resolve(import.meta.dirname, '../../../apps/cockpit');
const bundledCockpit = path.resolve(import.meta.dirname, '../dist/bundled-apps/cockpit');
if (fs.existsSync(path.join(workspaceCockpit, 'public', 'index.html'))) {
  const syncDir = (srcDir, dstDir) => {
    fs.mkdirSync(dstDir, { recursive: true });
    let count = 0;
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'tests' || entry.name.startsWith('.')) continue;
      const sPath = path.join(srcDir, entry.name);
      const dPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        count += syncDir(sPath, dPath);
      } else if (entry.isFile() && !/\.(ts|map)$/i.test(entry.name)) {
        fs.copyFileSync(sPath, dPath);
        count++;
      }
    }
    return count;
  };
  if (fs.existsSync(bundledCockpit)) {
    fs.rmSync(bundledCockpit, { recursive: true, force: true });
  }
  fs.mkdirSync(bundledCockpit, { recursive: true });
  let cockpitFiles = 0;
  for (const meta of ['package.json', 'README.md', 'src/server.js']) {
    const srcMeta = path.join(workspaceCockpit, meta);
    if (fs.existsSync(srcMeta)) {
      const dstMeta = path.join(bundledCockpit, meta);
      fs.mkdirSync(path.dirname(dstMeta), { recursive: true });
      fs.copyFileSync(srcMeta, dstMeta);
      cockpitFiles++;
    }
  }
  cockpitFiles += syncDir(path.join(workspaceCockpit, 'public'), path.join(bundledCockpit, 'public'));
  console.log(`✅ [Build] Successfully staged Cockpit (${cockpitFiles} file(s)) to dist/bundled-apps/cockpit.`);
}

// 2b. Stage Unified API app (apps/api) into dist/bundled-apps/api for installed npm consumers.
const legacyDistServer = path.join(import.meta.dirname, '..', 'dist', 'src', 'server');
if (fs.existsSync(legacyDistServer)) {
  fs.rmSync(legacyDistServer, { recursive: true, force: true });
}
const workspaceApi = path.resolve(import.meta.dirname, '../../../apps/api');
const bundledApi = path.resolve(import.meta.dirname, '../dist/bundled-apps/api');
if (fs.existsSync(path.join(workspaceApi, 'dist', 'server.js'))) {
  const syncApiDir = (srcDir, dstDir) => {
    fs.mkdirSync(dstDir, { recursive: true });
    let count = 0;
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name.endsWith('.map')) continue;
      const sPath = path.join(srcDir, entry.name);
      const dPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        count += syncApiDir(sPath, dPath);
      } else if (entry.isFile()) {
        fs.copyFileSync(sPath, dPath);
        count++;
      }
    }
    return count;
  };
  if (fs.existsSync(bundledApi)) {
    fs.rmSync(bundledApi, { recursive: true, force: true });
  }
  fs.mkdirSync(bundledApi, { recursive: true });
  let apiFiles = 0;
  for (const meta of ['package.json', 'README.md']) {
    const srcMeta = path.join(workspaceApi, meta);
    if (fs.existsSync(srcMeta)) {
      fs.copyFileSync(srcMeta, path.join(bundledApi, meta));
      apiFiles++;
    }
  }
  apiFiles += syncApiDir(path.join(workspaceApi, 'dist'), path.join(bundledApi, 'dist'));
  console.log(`✅ [Build] Successfully staged Unified API (${apiFiles} file(s)) to dist/bundled-apps/api.`);
}

// 2c. Stage Messenger & IPC Gateway app (apps/gateway) into dist/bundled-apps/gateway for installed npm consumers.
for (const legacy of ['dist/src/gateway', 'dist/src/gateway.js']) {
  const lp = path.join(import.meta.dirname, '..', legacy);
  if (fs.existsSync(lp)) fs.rmSync(lp, { recursive: true, force: true });
}
const workspaceGateway = path.resolve(import.meta.dirname, '../../../apps/gateway');
const bundledGateway = path.resolve(import.meta.dirname, '../dist/bundled-apps/gateway');
if (fs.existsSync(path.join(workspaceGateway, 'dist', 'daemon.js'))) {
  const syncGwDir = (srcDir, dstDir) => {
    fs.mkdirSync(dstDir, { recursive: true });
    let count = 0;
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name.endsWith('.map')) continue;
      const sPath = path.join(srcDir, entry.name);
      const dPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        count += syncGwDir(sPath, dPath);
      } else if (entry.isFile()) {
        fs.copyFileSync(sPath, dPath);
        count++;
      }
    }
    return count;
  };
  if (fs.existsSync(bundledGateway)) {
    fs.rmSync(bundledGateway, { recursive: true, force: true });
  }
  fs.mkdirSync(bundledGateway, { recursive: true });
  let gwFiles = 0;
  for (const meta of ['package.json', 'README.md']) {
    const srcMeta = path.join(workspaceGateway, meta);
    if (fs.existsSync(srcMeta)) {
      fs.copyFileSync(srcMeta, path.join(bundledGateway, meta));
      gwFiles++;
    }
  }
  gwFiles += syncGwDir(path.join(workspaceGateway, 'dist'), path.join(bundledGateway, 'dist'));
  console.log(`✅ [Build] Successfully staged Gateway (${gwFiles} file(s)) to dist/bundled-apps/gateway.`);
}

 // 3. Stage official runtime-only plugin assets in dist for installed npm consumers.
const workspacePlugins = path.resolve(import.meta.dirname, '../../../plugins');
const bundledPlugins = path.resolve(import.meta.dirname, '../dist/bundled-plugins');
const official = ['sdk', 'code-graph', 'markdown-vault', 'rss-briefing', 'env-doctor',
  'sqlite-explorer', 'git-insights', 'api-inspector', 'clipboard-tools', 'data-table', 'yongyeon-bridge'];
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
console.log(`✅ [Build] Successfully staged ${official.length - 1} official bundled plugin(s) + SDK to dist/bundled-plugins.`);

// 4. Stage Yongyeon (龍淵) Sanctuary & World Model app in dist for installed npm consumers.
const workspaceYongyeon = path.resolve(import.meta.dirname, '../../../apps/yongyeon');
const bundledYongyeon = path.resolve(import.meta.dirname, '../dist/bundled-apps/yongyeon');
if (fs.existsSync(path.join(workspaceYongyeon, 'src', 'cli.js'))) {
  const copyDir = (srcDir, dstDir) => {
    fs.mkdirSync(dstDir, { recursive: true });
    let count = 0;
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'tests' || entry.name.startsWith('.')) continue;
      const sPath = path.join(srcDir, entry.name);
      const dPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        count += copyDir(sPath, dPath);
      } else if (entry.isFile()) {
        fs.copyFileSync(sPath, dPath);
        count++;
      }
    }
    return count;
  };
  if (fs.existsSync(bundledYongyeon)) {
    fs.rmSync(bundledYongyeon, { recursive: true, force: true });
  }
  fs.mkdirSync(bundledYongyeon, { recursive: true });
  let yyFiles = 0;
  for (const meta of ['package.json', 'README.md']) {
    const srcMeta = path.join(workspaceYongyeon, meta);
    if (fs.existsSync(srcMeta)) {
      fs.copyFileSync(srcMeta, path.join(bundledYongyeon, meta));
      yyFiles++;
    }
  }
  yyFiles += copyDir(path.join(workspaceYongyeon, 'src'), path.join(bundledYongyeon, 'src'));
  const srcScriptsDir = path.join(workspaceYongyeon, 'scripts');
  if (fs.existsSync(srcScriptsDir)) {
    const dstScriptsDir = path.join(bundledYongyeon, 'scripts');
    fs.mkdirSync(dstScriptsDir, { recursive: true });
    for (const entry of fs.readdirSync(srcScriptsDir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith('.') || !/\.(py|mjs|js)$/i.test(entry.name)) continue;
      fs.copyFileSync(path.join(srcScriptsDir, entry.name), path.join(dstScriptsDir, entry.name));
      yyFiles++;
    }
  }
  console.log(`✅ [Build] Successfully staged Yongyeon (${yyFiles} file(s)) to dist/bundled-apps/yongyeon.`);
}

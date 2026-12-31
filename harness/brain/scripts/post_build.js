// scripts/post_build.js
import fs from 'fs';
import path from 'path';
import { createRequire } from 'node:module';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const WORKSPACE_APPS = path.resolve(PKG_ROOT, '../../apps');
const WORKSPACE_PLUGINS = path.resolve(PKG_ROOT, '../../plugins');

// 1. Sync agent-tools skill.json manifests
const srcTools = path.join(PKG_ROOT, 'src', 'agent-tools');
const distTools = path.join(PKG_ROOT, 'dist', 'src', 'agent-tools');

if (fs.existsSync(distTools) && fs.existsSync(srcTools)) {
  for (const dir of fs.readdirSync(srcTools)) {
    const srcJson = path.join(srcTools, dir, 'skill.json');
    const targetDir = path.join(distTools, dir);
    if (fs.existsSync(srcJson) && fs.existsSync(targetDir)) {
      fs.copyFileSync(srcJson, path.join(targetDir, 'skill.json'));
    }
  }
  console.log('✅ [Build] Successfully synced all skill.json manifests to dist.');
}

if (process.argv.includes('--core-only')) process.exit(0);

// 2. Shared helper for staging companion apps into dist/bundled-apps/<name>
function copyFilteredDir(srcDir, dstDir, filterFile = () => true) {
  fs.mkdirSync(dstDir, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'tests' || entry.name.startsWith('.')) continue;
    if (entry.name === 'package.json') {
      throw new Error(`Unexpected nested package scope in bundled app: ${path.join(srcDir, entry.name)}`);
    }
    const sPath = path.join(srcDir, entry.name);
    const dPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      count += copyFilteredDir(sPath, dPath, filterFile);
    } else if (entry.isFile() && filterFile(entry.name)) {
      fs.copyFileSync(sPath, dPath);
      count++;
    }
  }
  return count;
}

function stageBundledApp({ label, srcRel, dstRel, checkFile, legacyPaths = [], metaFiles = [], subdirs = [] }) {
  for (const legacy of legacyPaths) {
    const lp = path.join(PKG_ROOT, legacy);
    if (fs.existsSync(lp)) fs.rmSync(lp, { recursive: true, force: true });
  }
  const srcRoot = path.join(WORKSPACE_APPS, srcRel);
  const dstRoot = path.join(PKG_ROOT, dstRel);
  if (!fs.existsSync(path.join(srcRoot, checkFile))) {
    throw new Error(`Missing ${label} build entry: ${path.join(srcRoot, checkFile)}`);
  }

  if (fs.existsSync(dstRoot)) fs.rmSync(dstRoot, { recursive: true, force: true });
  fs.mkdirSync(dstRoot, { recursive: true });

  let total = 0;
  for (const meta of metaFiles) {
    // Companion apps are parts of ryuis-brain, not separately installed npm packages.
    // Retaining their workspace package.json creates a new Node package scope and
    // prevents the parent package's self-reference (ryuis-brain/runtime).
    if (meta === 'package.json') throw new Error(`Nested package manifest is not allowed: ${label}`);
    const s = path.join(srcRoot, meta);
    if (fs.existsSync(s)) {
      const d = path.join(dstRoot, meta);
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
      total++;
    }
  }
  for (const sub of subdirs) {
    const sDir = path.join(srcRoot, sub.dir);
    if (!fs.existsSync(sDir)) continue;
    if (sub.flat) {
      const dDir = path.join(dstRoot, sub.dir);
      fs.mkdirSync(dDir, { recursive: true });
      for (const entry of fs.readdirSync(sDir, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        if (sub.filter && !sub.filter(entry.name)) continue;
        fs.copyFileSync(path.join(sDir, entry.name), path.join(dDir, entry.name));
        total++;
      }
    } else {
      total += copyFilteredDir(sDir, path.join(dstRoot, sub.dir), sub.filter);
    }
  }
  console.log(`✅ [Build] Successfully staged ${label} (${total} file(s)) to ${dstRel}.`);
}

const BUNDLED_APPS = [
  {
    label: 'Cockpit',
    srcRel: 'cockpit',
    dstRel: 'dist/bundled-apps/cockpit',
    checkFile: 'public/index.html',
    legacyPaths: ['dist/src/server/web'],
    metaFiles: ['README.md', 'src/server.js'],
    subdirs: [{ dir: 'public', filter: (name) => !/\.(ts|map)$/i.test(name) }],
  },
  {
    label: 'Unified API',
    srcRel: 'api',
    dstRel: 'dist/bundled-apps/api',
    checkFile: 'dist/server.js',
    legacyPaths: ['dist/src/server'],
    metaFiles: ['README.md'],
    subdirs: [{ dir: 'dist', filter: (name) => !name.endsWith('.map') }],
  },
  {
    label: 'Gateway',
    srcRel: 'gateway',
    dstRel: 'dist/bundled-apps/gateway',
    checkFile: 'dist/daemon.js',
    legacyPaths: ['dist/src/gateway', 'dist/src/gateway.js'],
    metaFiles: ['README.md'],
    subdirs: [{ dir: 'dist', filter: (name) => !name.endsWith('.map') }],
  },
  {
    label: 'Yongyeon',
    srcRel: 'yongyeon',
    dstRel: 'dist/bundled-apps/yongyeon',
    checkFile: 'src/cli.js',
    metaFiles: ['README.md'],
    subdirs: [
      { dir: 'src' },
      { dir: 'scripts', flat: true, filter: (name) => /\.(py|mjs|js)$/i.test(name) },
    ],
  },
];

for (const appSpec of BUNDLED_APPS) {
  stageBundledApp(appSpec);
  const entry = path.join(PKG_ROOT, appSpec.dstRel, appSpec.checkFile);
  const expected = fs.realpathSync(path.join(PKG_ROOT, 'dist/src/runtime.js'));
  const actual = fs.realpathSync(createRequire(entry).resolve('ryuis-brain/runtime'));
  if (actual !== expected) throw new Error(`Bundled ${appSpec.label} resolved the wrong Brain runtime: ${actual}`);
}

// 3. Stage official runtime-only plugin assets in dist for installed npm consumers.
const bundledPlugins = path.join(PKG_ROOT, 'dist/bundled-plugins');
const official = [
  'sdk', 'code-graph', 'markdown-vault', 'rss-briefing', 'env-doctor',
  'sqlite-explorer', 'git-insights', 'api-inspector', 'clipboard-tools', 'data-table', 'yongyeon-bridge',
];
for (const name of official) {
  const files = ['package.json', 'index.js', 'index.d.ts', 'README.md'];
  if (name === 'sdk') files.push('LICENSE');
  if (name === 'code-graph') files.push('src/graph.js', 'src/parser.js');
  for (const file of files) {
    const target = path.join(bundledPlugins, name, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(WORKSPACE_PLUGINS, name, file), target);
  }
}
fs.copyFileSync(path.join(WORKSPACE_PLUGINS, 'README.md'), path.join(bundledPlugins, 'README.md'));
console.log(`✅ [Build] Successfully staged ${official.length - 1} official bundled plugin(s) + SDK to dist/bundled-plugins.`);

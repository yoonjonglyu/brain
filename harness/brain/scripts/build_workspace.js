// A clean workspace must compile the core before compiling its consumers.
// Install-time preparation must not depend on unbuilt workspace applications.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const core = path.resolve(import.meta.dirname, '..');
const workspace = path.resolve(core, '../..');
const prepare = process.argv.includes('--prepare');

function run(script, args, cwd) {
  const child = spawnSync(process.execPath, [script, ...args], { cwd, stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

function compile(cwd) {
  const require = createRequire(path.join(cwd, 'package.json'));
  run(require.resolve('typescript/bin/tsc'), ['-p', 'tsconfig.build.json'], cwd);
}

if (prepare) {
  // Published tarballs already contain dist and omit TypeScript source.
  if (!fs.existsSync(path.join(core, 'src/main.ts'))) process.exit(0);
  if (!['dist/src/main.js', 'dist/src/runtime.js', 'dist/src/runtime.d.ts']
      .every(file => fs.existsSync(path.join(core, file)))) compile(core);
  run(path.join(core, 'scripts/post_build.js'), ['--core-only'], core);
} else {
  compile(core);
  compile(path.join(workspace, 'apps/api'));
  compile(path.join(workspace, 'apps/gateway'));
  run(path.join(core, 'scripts/post_build.js'), [], core);
}
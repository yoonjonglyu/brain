// tests/infra/runtime-deps.test.ts
// Unit tests for centralized runtime-deps.json manifest, SemVer checks, and diagnostic formatting.

import assert from 'node:assert/strict';
import path from 'node:path';
import {
  parseSemver,
  compareSemver,
  isVersionAtLeast,
  loadRuntimeDepsManifest,
  inspectRuntimeDependencies,
  formatRuntimeDependenciesLines,
} from '../../src/infra/runtime-deps.js';

const pkgRoot = path.resolve(import.meta.dirname, '..', '..');

// 1. SemVer parsing & comparison (catches the v22.11 vs v22.12 minor-version regression)
assert.deepEqual(parseSemver('v22.12.0'), [22, 12, 0]);
assert.deepEqual(parseSemver('Python 3.12.4'), [3, 12, 4]);
assert.deepEqual(parseSemver('3.9'), [3, 9, 0]);
assert.equal(parseSemver('not-a-version'), null);

assert.equal(compareSemver('22.12.0', '22.12.0'), 0);
assert.equal(compareSemver('22.11.9', '22.12.0'), -1);
assert.equal(compareSemver('22.13.0', '22.12.0'), 1);

assert.equal(isVersionAtLeast('v22.11.9', '22.12.0'), false);
assert.equal(isVersionAtLeast('v22.12.0', '22.12.0'), true);
assert.equal(isVersionAtLeast('v24.1.0', '22.12.0'), true);
assert.equal(isVersionAtLeast('3.8.18', '3.9.0'), false);
assert.equal(isVersionAtLeast('3.12.2', '3.9.0'), true);

// 2. Manifest loading from config/runtime-deps.json
const manifest = loadRuntimeDepsManifest(pkgRoot);
assert.equal(manifest.schemaVersion, 1);
assert.equal(manifest.core.node.minVersion, '22.12.0');
assert.equal(manifest.optional.python.minVersion, '3.9.0');
assert.ok(manifest.optional.pythonPackages.some((p) => p.id === 'pillow'));
assert.ok(manifest.optional.pythonPackages.some((p) => p.id === 'edge-tts'));
assert.ok(manifest.optional.cli.some((c) => c.id === 'uv'));

// 3. Report evaluation with explicit Node version override (outdated vs compliant)
const outdatedReport = inspectRuntimeDependencies({
  packageRoot: pkgRoot,
  installMode: 'npm-global',
  nodeVersion: 'v22.11.0',
});
assert.equal(outdatedReport.core.find((c) => c.id === 'node')?.status, 'outdated');
assert.equal(outdatedReport.hasCoreFailures, true);
const compactOutdated = formatRuntimeDependenciesLines(outdatedReport, { compact: true }).join('\n');
assert.match(compactOutdated, /Node\.js: v22\.11\.0 \(requires >= v22\.12\.0\)/);

const okReport = inspectRuntimeDependencies({
  packageRoot: pkgRoot,
  installMode: 'npm-global',
  nodeVersion: 'v22.12.0',
});
assert.equal(okReport.core.find((c) => c.id === 'node')?.status, 'ok');
assert.equal(okReport.hasCoreFailures, false);
const fullLines = formatRuntimeDependenciesLines(okReport).join('\n');
assert.match(fullLines, /Python 3/);
assert.match(fullLines, /Pillow \(PIL\)/);
assert.match(fullLines, /edge-tts/);

console.log('✅ runtime-deps.test.ts passed');

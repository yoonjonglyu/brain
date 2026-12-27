import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin from './index.js';

function createFixtureRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-code-graph-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });

  fs.writeFileSync(
    path.join(root, 'src', 'core.ts'),
    `
export interface Service {
  run(): void;
}

export function formatLabel(name: string) {
  return name.toUpperCase();
}
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, 'src', 'worker.ts'),
    `
import { formatLabel, Service } from './core.js';

export class Worker implements Service {
  run() {
    return formatLabel('worker');
  }
}

export function startWorker() {
  const w = new Worker();
  return w.run();
}
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, 'src', 'cycleA.ts'),
    `import { bFn } from './cycleB.js';\nexport function aFn() { return bFn(); }\n`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, 'src', 'cycleB.ts'),
    `import { aFn } from './cycleA.js';\nexport function bFn() { return aFn(); }\n`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, 'src', 'orphan.py'),
    `def standalone():\n    return 42\n`,
    'utf8'
  );

  return root;
}

test('code-graph plugin manifest follows Brain plugin contract', () => {
  assert.equal(plugin.name, 'code-graph');
  assert.equal(plugin.tools.length, 1);
  const tool = plugin.tools[0];
  assert.equal(tool.name, 'code_graph');
  assert.equal(tool.invocationMode, 'object');
  assert.equal(tool.functions.length, 7);
});

test('code-graph indexes files, resolves TS .js imports, detects cycles, impact, call graph, and DOT', async () => {
  const root = createFixtureRepo();
  const cachePath = path.join(root, '.cache', 'graph.json');
  const exec = plugin.tools[0].execute;

  try {
    const indexed = await exec.indexRepositoryAsync({ rootDir: root, cachePath });
    assert.equal(indexed.success, true);
    assert.equal(indexed.stats.files, 5);
    assert.ok(indexed.stats.symbols >= 6);
    assert.equal(indexed.savedTo, null);
    assert.equal(fs.existsSync(cachePath), false);

    const search = await exec.searchSymbolsAsync({ rootDir: root, query: 'formatLabel' });
    assert.equal(search.success, true);
    assert.equal(search.results[0].name, 'formatLabel');

    const impact = await exec.analyzeImpactAsync({ rootDir: root, target: 'src/core.ts' });
    assert.equal(impact.success, true);
    assert.ok(impact.affectedFiles.includes('src/worker.ts'));

    const callGraph = await exec.getCallGraphAsync({ rootDir: root, symbol: 'formatLabel' });
    assert.equal(callGraph.success, true);
    assert.ok(callGraph.callers.length >= 1);

    const arch = await exec.getArchitectureSummaryAsync({ rootDir: root, topN: 5 });
    assert.equal(arch.success, true);
    assert.ok(arch.cycles.length >= 1, 'Expected circular import between cycleA.ts and cycleB.ts');
    assert.ok(arch.orphans.includes('src/orphan.py'));

    const dot = await exec.exportDotAsync({ rootDir: root, focus: 'src/core.ts', depth: 2 });
    assert.equal(dot.success, true);
    assert.match(dot.dot, /digraph CodeGraph/);
    assert.match(dot.dot, /src\/worker\.ts/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

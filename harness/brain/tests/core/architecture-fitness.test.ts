// tests/core/architecture-fitness.test.ts
// Ratcheted Architecture Fitness Guard for the 6-Layer Modular Monolith Refactoring.
// Budgets only move DOWN as phases complete (never loosened without architectural review).

import assert from 'assert';
import fs from 'fs';
import path from 'path';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SRC_DIR = path.join(PROJECT_ROOT, 'src');

// ── Ratcheted Architectural Budgets (Phase 0 Baseline @ f34c3e7) ─────────────
export const ARCHITECTURE_BUDGETS = {
  MAX_SCC_SIZE: 91,
  MAX_KERNEL_UPWARD: 14,
  MAX_INFRA_UPWARD: 33,
  MAX_GUARDS_UPWARD: 5,
  MAX_MODELS_TO_CORE: 6,
  MAX_PROMPTS_TO_MODULES: 1,
  MAX_GLOBAL_SYMBOL_BACKCHANNELS: 3,
} as const;

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

function measureArchitecture() {
  const files = walkTsFiles(SRC_DIR);
  const rel = (f: string) => path.relative(SRC_DIR, f).replace(/\\/g, '/');
  const fileSet = new Set(files.map(rel));

  const adj = new Map<string, string[]>();
  const upward = {
    kernel: [] as string[],
    infra: [] as string[],
    guards: [] as string[],
    modelsToCore: [] as string[],
    promptsToModules: [] as string[],
  };
  const globalSymbols = new Set<string>();

  for (const f of files) {
    const from = rel(f);
    const fromLayer = from.split('/')[0];
    const txt = fs.readFileSync(f, 'utf8');
    const deps: string[] = [];

    for (const m of txt.matchAll(/(?:from|import\s*\()\s*['"](\.[^'"]+)['"]/g)) {
      let target = path.posix
        .normalize(path.posix.join(path.posix.dirname(from), m[1]))
        .replace(/\.js$/, '.ts');
      if (!fileSet.has(target) && fileSet.has(`${target}/index.ts`)) {
        target = `${target}/index.ts`;
      }
      if (!fileSet.has(target) || target === from) continue;
      deps.push(target);

      const toLayer = target.split('/')[0];
      const edge = `${from} -> ${target}`;
      if (fromLayer === 'kernel' && !['kernel', 'types'].includes(toLayer)) {
        upward.kernel.push(edge);
      } else if (fromLayer === 'infra' && !['infra', 'types', 'kernel'].includes(toLayer)) {
        upward.infra.push(edge);
      } else if (fromLayer === 'guards' && !['guards', 'infra', 'types', 'kernel', 'protocol'].includes(toLayer)) {
        upward.guards.push(edge);
      } else if (fromLayer === 'models' && toLayer === 'core') {
        upward.modelsToCore.push(edge);
      } else if (fromLayer === 'prompts' && ['modules', 'gateway', 'server', 'cli', 'commands'].includes(toLayer)) {
        upward.promptsToModules.push(edge);
      }
    }
    adj.set(from, deps);

    for (const m of txt.matchAll(/Symbol\.for\(['"]([^'"]+)['"]\)/g)) {
      globalSymbols.add(m[1]);
    }
  }

  // Tarjan SCC detection
  let idx = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  let maxSccSize = 0;
  let sccCount = 0;

  function strongconnect(v: string) {
    indices.set(v, idx);
    lowlink.set(v, idx);
    idx++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) {
        sccCount++;
        if (comp.length > maxSccSize) maxSccSize = comp.length;
      }
    }
  }

  for (const v of adj.keys()) {
    if (!indices.has(v)) strongconnect(v);
  }

  return {
    fileCount: files.length,
    sccCount,
    maxSccSize,
    upward,
    globalSymbols: Array.from(globalSymbols).sort(),
  };
}

function checkSkillManifestParity() {
  const toolsDir = path.join(SRC_DIR, 'agent-tools');
  const mismatches: string[] = [];
  for (const entry of fs.readdirSync(toolsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(toolsDir, entry.name, 'skill.json');
    const indexPath = path.join(toolsDir, entry.name, 'index.ts');
    if (!fs.existsSync(manifestPath) || !fs.existsSync(indexPath)) continue;

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const code = fs.readFileSync(indexPath, 'utf8');
    const declared = (manifest.functions || []).map((f: any) => String(f.name));

    for (const fn of declared) {
      if (!new RegExp(`\\b${fn}\\b`).test(code)) {
        mismatches.push(`${entry.name}: declared '${fn}' missing in index.ts`);
      }
    }
    for (const m of code.matchAll(/export\s+async\s+function\s+(\w+Async)\b/g)) {
      const fn = m[1];
      if (!declared.includes(fn)) {
        mismatches.push(`${entry.name}: exported '${fn}' missing in skill.json`);
      }
    }
  }
  return mismatches;
}

async function run() {
  console.log('🏛️ [Architecture Fitness] Verifying layer purity, SCC cycle, backchannel & manifest budgets...\n');
  const report = measureArchitecture();
  console.log(
    `  📊 Metrics: files=${report.fileCount}, sccCount=${report.sccCount}, maxSccSize=${report.maxSccSize}, ` +
      `kernelUp=${report.upward.kernel.length}, infraUp=${report.upward.infra.length}, ` +
      `guardsUp=${report.upward.guards.length}, modelsToCore=${report.upward.modelsToCore.length}, ` +
      `promptsToModules=${report.upward.promptsToModules.length}, globalSymbols=${report.globalSymbols.length}`
  );

  // 1. skill.json <-> *Async export parity
  const manifestIssues = checkSkillManifestParity();
  assert.deepStrictEqual(manifestIssues, [], `skill.json manifest mismatch: ${manifestIssues.join('; ')}`);
  console.log('  ✅ 1. Tool manifest (skill.json) <-> *Async TS export parity verified');

  // 2. Ratcheted upward layer budgets
  assert.ok(
    report.upward.kernel.length <= ARCHITECTURE_BUDGETS.MAX_KERNEL_UPWARD,
    `kernel upward edges regressed: ${report.upward.kernel.length} > ${ARCHITECTURE_BUDGETS.MAX_KERNEL_UPWARD}\n${report.upward.kernel.join('\n')}`
  );
  assert.ok(
    report.upward.infra.length <= ARCHITECTURE_BUDGETS.MAX_INFRA_UPWARD,
    `infra upward edges regressed: ${report.upward.infra.length} > ${ARCHITECTURE_BUDGETS.MAX_INFRA_UPWARD}`
  );
  assert.ok(
    report.upward.guards.length <= ARCHITECTURE_BUDGETS.MAX_GUARDS_UPWARD,
    `guards upward edges regressed: ${report.upward.guards.length} > ${ARCHITECTURE_BUDGETS.MAX_GUARDS_UPWARD}`
  );
  assert.ok(
    report.upward.modelsToCore.length <= ARCHITECTURE_BUDGETS.MAX_MODELS_TO_CORE,
    `models->core edges regressed: ${report.upward.modelsToCore.length} > ${ARCHITECTURE_BUDGETS.MAX_MODELS_TO_CORE}`
  );
  assert.ok(
    report.upward.promptsToModules.length <= ARCHITECTURE_BUDGETS.MAX_PROMPTS_TO_MODULES,
    `prompts->modules edges regressed: ${report.upward.promptsToModules.length} > ${ARCHITECTURE_BUDGETS.MAX_PROMPTS_TO_MODULES}`
  );
  console.log('  ✅ 2. Upward layer dependency budgets verified');

  // 3. globalThis[Symbol.for(...)] backchannel budget
  assert.ok(
    report.globalSymbols.length <= ARCHITECTURE_BUDGETS.MAX_GLOBAL_SYMBOL_BACKCHANNELS,
    `globalThis Symbol.for backchannels regressed: ${report.globalSymbols.length} > ${ARCHITECTURE_BUDGETS.MAX_GLOBAL_SYMBOL_BACKCHANNELS} [${report.globalSymbols.join(', ')}]`
  );
  console.log('  ✅ 3. globalThis[Symbol.for(...)] backchannel budget verified');

  // 4. Max SCC cycle size budget
  assert.ok(
    report.maxSccSize <= ARCHITECTURE_BUDGETS.MAX_SCC_SIZE,
    `Max circular dependency SCC size regressed: ${report.maxSccSize} > ${ARCHITECTURE_BUDGETS.MAX_SCC_SIZE}`
  );
  console.log('  ✅ 4. Circular dependency SCC size budget verified');

  console.log('\n🎉 [Success] Architecture fitness checks passed within budgets!');
}

run().catch((err) => {
  console.error('❌ Architecture fitness test failed:', err);
  process.exit(1);
});

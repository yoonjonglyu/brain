// tests/core/phase6-transport-lifecycle.test.ts
// Verifies Phase 6 deliverables:
// 1. Layer-0 RunnerFacade registration & lookup
// 2. SelfIntrospectionHooks partial patch merge & retrieval
// 3. bootstrapBrainComposition() registers unified disposal services on defaultBrainRuntime
// 4. TaskWorker & JobWorker polling timers call .unref()

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  registerRunnerFacade,
  getRunnerFacade,
} from '../../src/kernel/contracts/runner.js';
import {
  registerSelfIntrospectionHooks,
  getSelfIntrospectionHooks,
  clearSelfIntrospectionHooks,
} from '../../src/agent-tools/self/introspection-hooks.js';
import { bootstrapBrainComposition } from '../../src/composition/bootstrap.js';
import { defaultBrainRuntime } from '../../src/composition/brain-runtime.js';

async function run() {
  console.log('🧪 [Phase 6] Verifying RunnerFacade, SelfIntrospectionHooks, BrainRuntime & timer hygiene...\n');

  // 1. RunnerFacade registration & lookup
  const prevRunner = getRunnerFacade();
  const fakeRunner = {
    run: async (_session: any, input: string) => ({ output: `echo:${input}` }),
  };
  registerRunnerFacade(fakeRunner);
  const resolved = getRunnerFacade();
  assert.ok(resolved);
  const res = await resolved!.run({}, 'ping');
  assert.strictEqual(res.output, 'echo:ping');
  registerRunnerFacade(prevRunner);
  console.log('  ✅ 1. Layer-0 RunnerFacade contract verified');

  // 2. SelfIntrospectionHooks merge & retrieval
  const prevHooks = { ...getSelfIntrospectionHooks() };
  clearSelfIntrospectionHooks();
  registerSelfIntrospectionHooks({ getToolRegistry: () => ({ ok: 'tools' }) });
  registerSelfIntrospectionHooks({ getCommandRegistry: () => ({ ok: 'cmds' }) });
  assert.strictEqual(getSelfIntrospectionHooks().getToolRegistry?.().ok, 'tools');
  assert.strictEqual(getSelfIntrospectionHooks().getCommandRegistry?.().ok, 'cmds');
  clearSelfIntrospectionHooks();
  registerSelfIntrospectionHooks(prevHooks);
  console.log('  ✅ 2. SelfIntrospectionHooks merge semantics verified');

  // 3. bootstrapBrainComposition() populates defaultBrainRuntime lifecycle services
  bootstrapBrainComposition();
  const serviceNames = defaultBrainRuntime.healthSnapshot().services.map((s) => s.name);
  for (const required of ['mcp-client', 'plugin-loader', 'desktop-driver']) {
    assert.ok(serviceNames.includes(required), `Missing BrainRuntime service '${required}' in [${serviceNames.join(', ')}]`);
  }
  console.log(`  ✅ 3. BrainRuntime disposal services verified (${serviceNames.join(', ')})`);

  // 4. TaskWorker & JobWorker setInterval .unref() checks
  const workerSrc = fs.readFileSync(path.resolve('src/modules/tasks/worker.ts'), 'utf8');
  const jobWorkerSrc = fs.readFileSync(path.resolve('src/server/agent-backend/queue/job-worker.ts'), 'utf8');
  assert.ok(workerSrc.includes('this.timer.unref?.();'), 'TaskWorker timer must call .unref?.()');
  assert.ok(jobWorkerSrc.includes('this.pollInterval.unref?.();'), 'JobWorker pollInterval must call .unref?.()');
  console.log('  ✅ 4. Background worker timer .unref() hygiene verified');

  console.log('\n🎉 All Phase 6 transport & lifecycle tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

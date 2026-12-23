import assert from 'assert';
import path from 'node:path';
import fs from 'node:fs';
import agentTools from '../../src/agent-tools/index.js';
import pluginLoader from '../../src/plugins/index.js';
import commandRegistry from '../../src/commands/index.js';
import runner from '../../src/core/engine/runner.js';

async function runPluginTests() {
  console.log('🧪 Starting Plugin System Integration Tests (Local & External)...\n');

  let hookFired = false;

  // 1. In-memory / External package simulation plugin
  const testPlugin = {
    name: 'npm-brain-plugin-sample',
    version: '1.2.0',
    description: 'Sample external npm plugin simulation',
    commands: [
      {
        name: 'npm-echo',
        description: 'Echo test command from external package',
        category: 'plugin' as const,
        async execute(args: string[]) {
          return { output: `ECHO: ${args.join(' ')}`, stats: { apiCalls: 0, tokens: 0 } };
        },
      },
    ],
    async onLoad() {
      hookFired = true;
    },
  };

  await pluginLoader.registerPlugin(testPlugin);

  assert.strictEqual(hookFired, true, 'onLoad hook should be triggered');
  assert.strictEqual(pluginLoader.getLoadedPlugins().length, 1);
  assert.ok(commandRegistry.has('npm-echo'), 'Plugin command should be registered in CommandRegistry');

  const session = await runner.initialize();
  const res = await runner.handleSlashCommand(session, '/npm-echo hello world from package');
  assert.strictEqual(res?.output, 'ECHO: hello world from package');
  console.log('   ✅ External npm-style plugin command dispatched cleanly.');

  // 2. Unload
  await pluginLoader.unloadPlugin('npm-brain-plugin-sample');
  assert.strictEqual(pluginLoader.getLoadedPlugins().length, 0);
  assert.strictEqual(commandRegistry.has('npm-echo'), false);

  const workspaceExample = path.resolve(import.meta.dirname, '../../../../plugins/example');
  if (fs.existsSync(path.join(workspaceExample, 'package.json'))) {
    const loaded = await pluginLoader.loadFromDirectory(workspaceExample);
    assert.equal(loaded?.name, 'workspace-example');
    try {
      const output = await agentTools.run('workspace_example', 'echoAsync', { input: 'fixture' });
      assert.deepStrictEqual(output, { success: true, echo: 'fixture' });
    } finally {
      await pluginLoader.unloadPlugin('workspace-example');
    }
  }
  console.log('   ✅ Plugin unloaded cleanly and removed from registry.');

  console.log('\n🎉 ALL PLUGIN SYSTEM TESTS PASSED CLEANLY!\n');
}

runPluginTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

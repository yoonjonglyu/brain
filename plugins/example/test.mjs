import test from 'node:test';
import assert from 'node:assert/strict';
import plugin from './index.js';
test('example exports a plugin with a read-only callable tool', async () => {
  assert.equal(plugin.name, 'workspace-example');
  assert.deepEqual(await plugin.tools[0].execute.echoAsync({ input: 'fixture' }), {success: true, echo: 'fixture'});
});

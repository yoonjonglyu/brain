import test from 'node:test';
import assert from 'node:assert/strict';
import { definePlugin } from './index.js';
test('identity helper accepts plugin manifest and rejects invalid metadata', () => {
  const plugin = { name: 'sample', version: '0.1.0', tools: [] };
  assert.equal(definePlugin(plugin), plugin);
  assert.throws(() => definePlugin({ name: '', version: '0.1.0' }), /name and version/);
  assert.throws(() => definePlugin({ name: 'sample', version: '0.1.0', tools: {} }), /array/);
});

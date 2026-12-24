import assert from 'node:assert/strict';
import test from 'node:test';
import plugin, { inferJsonSchema } from './index.js';

test('api-inspector infers nested JSON schemas cleanly', async () => {
  const schema = inferJsonSchema({
    id: 42,
    name: 'brain',
    tags: ['local', 'agi'],
    meta: { active: true },
  });
  assert.equal(schema.type, 'object');
  assert.equal(schema.properties.id.type, 'number');
  assert.equal(schema.properties.tags.type, 'array');
  assert.equal(schema.properties.tags.items.type, 'string');
  assert.equal(schema.properties.meta.properties.active.type, 'boolean');

  const res = await plugin.tools[0].execute.inferSchemaFromJsonAsync({ json: '{"ok":true}' });
  assert.equal(res.schema.properties.ok.type, 'boolean');
});

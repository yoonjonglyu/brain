import assert from 'node:assert/strict';
import test from 'node:test';
import { assertReadOnlySql } from './index.js';

test('sqlite-explorer blocks mutating SQL and allows single SELECT queries', () => {
  assert.equal(assertReadOnlySql('SELECT * FROM sessions LIMIT 5;'), 'SELECT * FROM sessions LIMIT 5');
  assert.throws(() => assertReadOnlySql('DELETE FROM sessions'), /read-only/i);
  assert.throws(() => assertReadOnlySql('SELECT 1; DROP TABLE sessions'), /Multiple SQL/i);
});

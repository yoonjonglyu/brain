import assert from 'node:assert/strict';
import test from 'node:test';
import { maskSensitiveClipboardText } from './index.js';

test('clipboard-tools masks API keys and Bearer tokens automatically', () => {
  const sample = 'key=AIzaSyDummyKeyValue1234567890 auth=Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig';
  const res = maskSensitiveClipboardText(sample);
  assert.equal(res.redactedCount, 2);
  assert.ok(!res.text.includes('AIzaSyDummy'));
  assert.ok(!res.text.includes('eyJhbGci'));
  assert.ok(res.text.includes('[REDACTED_SECRET]'));
  assert.ok(res.text.includes('Bearer [REDACTED]'));
});

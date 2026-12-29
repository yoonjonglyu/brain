// tests/gateway/gateway-web-toggles.test.ts
import '../../src/composition/bootstrap.js';
import assert from 'assert';
import { test } from 'node:test';
import { resolveGatewayWebOptions } from '../../src/gateway.js';

test('resolveGatewayWebOptions defaults to messenger-bots-only (both API and Cockpit disabled)', () => {
  const defaults = resolveGatewayWebOptions({}, () => undefined);
  assert.strictEqual(defaults.enableApi, false);
  assert.strictEqual(defaults.enableCockpit, false);

  const apiOnly = resolveGatewayWebOptions({ BRAIN_GATEWAY_API: 'true' }, () => undefined);
  assert.strictEqual(apiOnly.enableApi, true);
  assert.strictEqual(apiOnly.enableCockpit, false);

  const cockpitOnly = resolveGatewayWebOptions({}, (k) => (k === 'gateway.web.enableCockpit' ? true : undefined));
  assert.strictEqual(cockpitOnly.enableApi, false);
  assert.strictEqual(cockpitOnly.enableCockpit, true);

  const bothWithPort = resolveGatewayWebOptions(
    { BRAIN_GATEWAY_API: '1', BRAIN_GATEWAY_COCKPIT: 'true', BRAIN_GATEWAY_PORT: '4123' },
    () => undefined
  );
  assert.strictEqual(bothWithPort.enableApi, true);
  assert.strictEqual(bothWithPort.enableCockpit, true);
  assert.strictEqual(bothWithPort.port, 4123);
});

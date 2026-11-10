// tests/test_server_remote_security.ts
// Verification of BrainServer Remote Access Security, Token Authentication & Script Injection Guard

import assert from 'assert';
import http from 'http';
import { BrainServer } from '../src/server/server';

console.log('🧪 [Test Suite] Starting Server Remote Access & Security Verification...\n');

function request(options: http.RequestOptions, body?: any): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; data: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const parsed = data ? JSON.parse(data) : {};
          resolve({ statusCode: res.statusCode || 0, headers: res.headers, data: parsed });
        } catch {
          resolve({ statusCode: res.statusCode || 0, headers: res.headers, data });
        }
      });
    });
    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function run() {
  const testPort = 3198;
  const testToken = 'secure-test-token-abcdef1234567890';
  process.env.BRAIN_SERVER_TOKEN = testToken;
  process.env.BRAIN_FORCE_AUTH = 'true';

  const server = new BrainServer(testPort, '127.0.0.1');
  assert.strictEqual(server.authRequired, true, 'Server auth should be required when BRAIN_FORCE_AUTH=true');
  assert.strictEqual(server.serverToken, testToken, 'Server token must match BRAIN_SERVER_TOKEN');

  await server.start();
  console.log('▶ Server started on port', testPort);

  try {
    // 1. GET /v1/health allows unauthenticated access (public health check)
    console.log('\n▶ 1. Testing Unauthenticated /v1/health (Public Endpoint)...');
    const healthRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/health',
      method: 'GET',
    });
    assert.strictEqual(healthRes.statusCode, 200);
    assert.strictEqual(healthRes.data.status, 'healthy');
    console.log('  ✅ /v1/health is accessible without token.');

    // 2. GET /v1/models without token -> 401 Unauthorized
    console.log('\n▶ 2. Testing Protected Endpoint Without Auth Token...');
    const noAuthRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/models',
      method: 'GET',
    });
    assert.strictEqual(noAuthRes.statusCode, 401);
    assert.strictEqual(noAuthRes.data.code, 'UNAUTHORIZED');
    console.log('  ✅ Unauthenticated request correctly rejected with 401.');

    // 3. GET /v1/models with Invalid Token -> 401 Unauthorized
    console.log('\n▶ 3. Testing Protected Endpoint with Invalid Token...');
    const invalidAuthRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/models',
      method: 'GET',
      headers: { Authorization: 'Bearer wrong-token-12345' },
    });
    assert.strictEqual(invalidAuthRes.statusCode, 401);
    console.log('  ✅ Invalid token request rejected with 401.');

    // 4. GET /v1/models with Valid Bearer Token -> 200 OK
    console.log('\n▶ 4. Testing Authorization: Bearer <token>...');
    const bearerRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/models',
      method: 'GET',
      headers: { Authorization: `Bearer ${testToken}` },
    });
    assert.strictEqual(bearerRes.statusCode, 200);
    assert.ok(Array.isArray(bearerRes.data.models));
    console.log('  ✅ Bearer token authentication verified.');

    // 5. GET /v1/models with x-brain-token Header -> 200 OK
    console.log('\n▶ 5. Testing x-brain-token Header Auth...');
    const headerRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/models',
      method: 'GET',
      headers: { 'x-brain-token': testToken },
    });
    assert.strictEqual(headerRes.statusCode, 200);
    console.log('  ✅ x-brain-token header authentication verified.');

    // 6. GET /v1/models with ?token= query parameter -> 200 OK
    console.log('\n▶ 6. Testing ?token= Query Parameter Auth...');
    const queryRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: `/v1/models?token=${testToken}`,
      method: 'GET',
    });
    assert.strictEqual(queryRes.statusCode, 200);
    console.log('  ✅ Query token authentication verified.');

    // 7. CSRF / Content-Type Protection on POST
    console.log('\n▶ 7. Testing Content-Type Protection for Mutating Routes...');
    const textPlainRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: `/v1/assistant/tasks?token=${testToken}`,
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
    }, 'malicious text payload');
    assert.strictEqual(textPlainRes.statusCode, 500);
    assert.ok(textPlainRes.data.error.includes('application/json required'));
    console.log('  ✅ Non-JSON POST blocked by Content-Type guard.');

    // 8. REST Task Script Injection Sanitization
    console.log('\n▶ 8. Testing REST Task Script Injection Sanitization...');
    const taskRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: `/v1/assistant/tasks?token=${testToken}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, {
      title: 'Security Sanitization Test',
      prompt: 'Echo test',
      noAgent: true,
      script: 'rm -rf /',
      metadata: {
        no_agent: true,
        script: 'shutdown -r now',
      },
    });
    assert.strictEqual(taskRes.statusCode, 201);
    const createdTask = taskRes.data.task;
    assert.strictEqual(createdTask.noAgent, false, 'noAgent flag must be false via REST');
    assert.strictEqual(createdTask.script, null, 'script field must be null via REST');
    assert.strictEqual(createdTask.metadata.no_agent, undefined, 'metadata.no_agent must be stripped via REST');
    assert.strictEqual(createdTask.metadata.script, undefined, 'metadata.script must be stripped via REST');
    console.log('  ✅ Arbitrary script injection parameters stripped cleanly from REST API.');

    console.log('\n========================================================');
    console.log('🎉 ALL SERVER REMOTE SECURITY TESTS PASSED (8/8)!');
    console.log('========================================================\n');
    process.exit(0);
  } finally {
    server.stop();
    delete process.env.BRAIN_FORCE_AUTH;
    delete process.env.BRAIN_SERVER_TOKEN;
  }
}

run().catch((err) => {
  console.error('❌ Server security test failed:', err);
  process.exit(1);
});

// tests/server/server-remote-security.test.ts
// Verification of BrainServer Remote Access Security, Token Authentication & Script Injection Guard

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import http from 'http';
import { BrainServer } from '../../src/server/server.js';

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
  const testToken = 'secure-test-token-abcdef1234567890';
  process.env.BRAIN_SERVER_TOKEN = testToken;
  process.env.BRAIN_FORCE_AUTH = 'true';

  const server = new BrainServer(0, '127.0.0.1');
  assert.strictEqual(server.authRequired, true, 'Server auth should be required when BRAIN_FORCE_AUTH=true');
  assert.strictEqual(server.serverToken, testToken, 'Server token must match BRAIN_SERVER_TOKEN');

  await server.start();
  const testPort = server.port;
  assert.ok(testPort > 0, 'Ephemeral port must be assigned');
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
    assert.strictEqual(textPlainRes.statusCode, 415);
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

    // 9. Static Web Dashboard Path Traversal Protection
    console.log('\n▶ 9. Testing Static Dashboard Path Traversal Protection...');
    const traversalRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/../../package.json',
      method: 'GET',
    });
    assert.strictEqual(traversalRes.statusCode, 403, 'Traversal attempt must return 403 Access Denied');
    console.log('  ✅ Sibling/parent path traversal blocked with 403.');

    // 10. OpenAI-Compatible Local REST API Auth Enforcement (/v1/chat/completions)
    console.log('\n▶ 10. Testing /v1/chat/completions Auth Enforcement (missing, invalid, revoked bid_)...');
    const chatNoAuth = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/chat/completions',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, { messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(chatNoAuth.statusCode, 401, 'Unauthenticated /v1/chat/completions must return 401');

    const chatBadAuth = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/chat/completions',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token-12345' },
    }, { messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(chatBadAuth.statusCode, 401, 'Invalid token on /v1/chat/completions must return 401');

    const { default: agentIdentityStore } = await import('../../src/infra/agent-identity.js');
    const revokedId = agentIdentityStore.issueIdentity({ label: 'revoked-sec-test', maxRiskTier: 1 });
    agentIdentityStore.revokeIdentity(revokedId.identity.identityId, 'security-test');
    const chatRevoked = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/chat/completions',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${revokedId.token}` },
    }, { messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(chatRevoked.statusCode, 401, 'Revoked bid_ token on /v1/chat/completions must return 401');
    console.log('  ✅ /v1/chat/completions enforces BRAIN_SERVER_TOKEN and revocable bid_ identity tokens.');

    // 11. CORS Origin Restriction (Blocks external origins, allows localhost)
    console.log('\n▶ 11. Testing CORS Origin Restriction...');
    const evilCorsRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/health',
      method: 'GET',
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.strictEqual(evilCorsRes.headers['access-control-allow-origin'], undefined, 'Untrusted external origin must not receive ACAO header');
    const localCorsRes = await request({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/health',
      method: 'GET',
      headers: { Origin: 'http://localhost:3000' },
    });
    assert.strictEqual(localCorsRes.headers['access-control-allow-origin'], 'http://localhost:3000', 'Localhost origin should be allowed');
    console.log('  ✅ CORS restricted to localhost origins cleanly.');

    console.log('\n========================================================');
    console.log('🎉 ALL SERVER REMOTE SECURITY TESTS PASSED (11/11)!');
    console.log('========================================================\n');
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

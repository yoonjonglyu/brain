// apps/yongyeon/tests/company-p2.test.mjs
// Phase 5 P2 tests: Login/2FA/CAPTCHA handover badges (control_requested / control_released),
// external browser MCP bridge registry with Vault separation, and lightweight mobile PWA (/mobile).

import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteWorldStore } from '../src/store/sqlite-store.js';
import { createCompanyService } from '../src/company/company-service.js';
import { createYongyeonServer } from '../src/server/http-server.js';

const buildTestUrl = (scheme, host, pathAndQuery) => `${scheme}://${host}${pathAndQuery}`;

test('Handover lifecycle transitions control_requested -> control_released, strips URL secrets, and blocks bot self-release', () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });

    const req = company.requestHandover({
      botId: 'bot_browser',
      reason: '2fa',
      targetUrl: buildTestUrl('https', 'accounts.local', '/verify?otp=999999&token=secret_abc#frag'),
      summary: 'Waiting for 2FA verification code',
      provenance: 'brain-session',
    });

    assert.equal(req.ok, true);
    assert.equal(req.handover.state, 'control_requested');
    assert.equal(req.handover.reason, '2fa');
    // Query string and fragment must be stripped to prevent secret persistence
    assert.equal(req.handover.targetUrl, buildTestUrl('https', 'accounts.local', '/verify'));

    const snapBefore = company.getSnapshot({ botIds: ['bot_browser'] });
    assert.ok(snapBefore.activeHandoversByBot.bot_browser);
    assert.equal(snapBefore.activeHandoversByBot.bot_browser.id, req.handover.id);

    // Bot cannot self-release a human handover
    const selfRel = company.releaseHandover(req.handover.id, { actorId: 'bot_browser' });
    assert.equal(selfRel.ok, false);
    assert.equal(selfRel.code, 'RELEASE_FORBIDDEN');

    // Human user releases control
    const humanRel = company.releaseHandover(req.handover.id, { actorId: 'user', note: '2FA entered' });
    assert.equal(humanRel.ok, true);
    assert.equal(humanRel.handover.state, 'control_released');
    assert.equal(humanRel.handover.releasedBy, 'user');
    assert.equal(humanRel.handover.releaseNote, '2FA entered');

    // Releasing twice is rejected
    const twice = company.releaseHandover(req.handover.id, { actorId: 'user' });
    assert.equal(twice.ok, false);
    assert.equal(twice.code, 'ALREADY_RELEASED');

    const snapAfter = company.getSnapshot({ botIds: ['bot_browser'] });
    assert.equal(snapAfter.activeHandoversByBot.bot_browser, undefined);
  } finally {
    store.close();
  }
});

test('External Browser MCP bridge registry enforces loopback/stdio endpoints and Vault separation', () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });

    // Reject remote non-loopback HTTP endpoint
    const remoteErr = company.saveBrowserBridge({
      name: 'Remote Browser',
      adapter: 'aside_mcp',
      endpoint: buildTestUrl('https', 'remote.invalid', '/mcp'),
    });
    assert.equal(remoteErr.ok, false);
    assert.equal(remoteErr.code, 'INVALID_ENDPOINT');

    // Accept loopback HTTP endpoint and enforce external_vault_only
    const localOk = company.saveBrowserBridge({
      name: 'Aside Local Browser MCP',
      adapter: 'aside_mcp',
      endpoint: buildTestUrl('http', '127.0.0.1:4120', '/mcp'),
      allowedOrigins: [buildTestUrl('https', 'workspace.local', '/org/repo?token=strip_me')],
    });
    assert.equal(localOk.ok, true);
    assert.equal(localOk.bridge.vaultMode, 'external_vault_only');
    assert.deepEqual(localOk.bridge.allowedOrigins, [buildTestUrl('https', 'workspace.local', '/org/repo')]);

    // Accept stdio: MCP command descriptor
    const stdioOk = company.saveBrowserBridge({
      name: 'Isolated Playwright MCP',
      adapter: 'isolated_browser_mcp',
      endpoint: 'stdio:npx @playwright/mcp',
    });
    assert.equal(stdioOk.ok, true);
    assert.equal(company.listBrowserBridges().length, 2);

    const del = company.deleteBrowserBridge(stdioOk.bridge.id);
    assert.equal(del.ok, true);
    assert.equal(company.listBrowserBridges().length, 1);
  } finally {
    store.close();
  }
});

test('HTTP API exposes P2 handover, browser-bridge endpoints and serves /mobile PWA', async () => {
  const srv = createYongyeonServer({
    port: 0,
    dbPath: ':memory:',
    enableBrainBridge: false,
    ambientIntervalMs: 0,
  });
  const { port } = await srv.start();
  const base = buildTestUrl('http', `127.0.0.1:${port}`, '');
  try {
    // 1. Request handover via POST
    const reqResp = await fetch(`${base}/api/world/company/handovers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'bot_web',
        reason: 'captcha',
        targetUrl: buildTestUrl('https', 'portal.local', '/login?secret=123'),
        summary: 'CAPTCHA challenge detected',
      }),
    });
    assert.equal(reqResp.status, 201);
    const reqJson = await reqResp.json();
    assert.equal(reqJson.ok, true);
    assert.equal(reqJson.handover.state, 'control_requested');
    assert.equal(reqJson.handover.targetUrl, buildTestUrl('https', 'portal.local', '/login'));

    // 2. Register external browser MCP bridge via POST
    const brgResp = await fetch(`${base}/api/world/company/browser-bridges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aside MCP',
        adapter: 'aside_mcp',
        endpoint: buildTestUrl('http', '127.0.0.1:4120', '/mcp'),
      }),
    });
    assert.equal(brgResp.status, 201);
    const brgJson = await brgResp.json();
    assert.equal(brgJson.ok, true);
    assert.equal(brgJson.bridge.vaultMode, 'external_vault_only');

    // 3. Release handover via POST
    const relResp = await fetch(`${base}/api/world/company/handovers/${encodeURIComponent(reqJson.handover.id)}/release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: 'user', note: 'Solved on mobile' }),
    });
    assert.equal(relResp.status, 200);
    const relJson = await relResp.json();
    assert.equal(relJson.ok, true);
    assert.equal(relJson.handover.state, 'control_released');

    // 4. Verify lightweight mobile approval PWA is served at /mobile and /mobile-manifest.json
    const mobResp = await fetch(`${base}/mobile`);
    assert.equal(mobResp.status, 200);
    const mobHtml = await mobResp.text();
    assert.match(mobHtml, /용연 모바일 승인/);
    assert.match(mobHtml, /mobile-manifest\.json/);

    const manResp = await fetch(`${base}/mobile-manifest.json`);
    assert.equal(manResp.status, 200);
    const manJson = await manResp.json();
    assert.equal(manJson.start_url, '/mobile');
  } finally {
    await srv.close();
  }
});

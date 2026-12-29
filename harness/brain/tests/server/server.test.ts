// tests/server/server-and-budget.test.ts
// Multichannel Web Dashboard & REST API Server Endpoint Tests

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import http from 'http';
import BrainServer from '../../src/server/server.js';

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

async function makeRequest(port: number, path: string, method = 'GET', body: any = null): Promise<{ statusCode?: number; data: string; json: any; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const options: http.RequestOptions = {
      hostname: '127.0.0.1',
      port,
      path,
      method,
      headers: {
        'Content-Type': 'application/json',
      },
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        resolve({ statusCode: res.statusCode, data, json, headers: res.headers });
      });
    });

    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('🧪 [Test Suite] Starting Web Server Integration Tests...\n');

  console.log('▶ Test: Web Dashboard & REST API Endpoints');
  const server = new BrainServer(0);
  await server.start();
  const testPort = server.port;
  assert.ok(testPort > 0, 'Ephemeral port must be assigned');

  try {
    // 1. Health Check
    const healthRes = await makeRequest(testPort, '/v1/health');
    assert.strictEqual(healthRes.statusCode, 200, 'Health endpoint should return 200');
    assert.strictEqual(healthRes.json?.status, 'healthy');
    console.log('  ✅ GET /v1/health verified: status=healthy');

    // 2. Profiles list
    const profilesRes = await makeRequest(testPort, '/v1/profiles');
    assert.strictEqual(profilesRes.statusCode, 200);
    assert(Array.isArray(profilesRes.json?.profiles), 'Profiles should be an array');
    console.log(`  ✅ GET /v1/profiles verified: [${profilesRes.json.profiles.map((p: any) => p.profileId).join(', ')}]`);

    // 3. Static Web Dashboard UI
    const staticRes = await makeRequest(testPort, '/');
    assert.strictEqual(staticRes.statusCode, 200);
    assert(staticRes.data.includes('Personal AGI') && staticRes.data.includes('Brain'), 'Web UI HTML should contain Brain Personal AGI title');
    console.log('  ✅ GET / (Web Dashboard SPA) served successfully.');

    // 3.5 Custom Profile Create & Delete API (/v1/profiles)
    const createProfApiRes = await makeRequest(testPort, '/v1/profiles', 'POST', {
      profileId: 'api-jarvis-test',
      name: 'API Jarvis',
      baseProfileId: 'developer',
      instruction: 'Act as a concise personal assistant.',
    });
    assert.strictEqual(createProfApiRes.statusCode, 201, 'POST /v1/profiles must return 201 on create');
    assert.strictEqual(createProfApiRes.json?.profile?.profileId, 'api-jarvis-test');
    const delProfApiRes = await makeRequest(testPort, '/v1/profiles/api-jarvis-test', 'DELETE');
    assert.strictEqual(delProfApiRes.statusCode, 200, 'DELETE /v1/profiles/:id must return 200');
    assert.strictEqual(delProfApiRes.json?.removed, 'api-jarvis-test');

    // 3.6 Character Card v2 Import & Single Profile GET API
    const importCardRes = await makeRequest(testPort, '/v1/profiles/import', 'POST', {
      card: {
        spec: 'chara_card_v2',
        data: {
          name: 'Sera',
          description: 'Cyberpunk netrunner in Neo-Seoul.',
          personality: 'witty, sharp, protective',
          scenario: 'Rainy rooftop hideout',
          first_mes: '*Adjusting her visor* Late again, {{user}}?',
          mes_example: '<START>\n{{user}}: Need backup\n{{char}}: *Tapping wrist deck* Already on it.',
        },
      },
    });
    assert.strictEqual(importCardRes.statusCode, 201, 'POST /v1/profiles/import must import Character Card v2');
    assert.strictEqual(importCardRes.json?.profile?.profileId, 'character-sera');
    assert.ok(importCardRes.json?.profile?.character?.greeting?.includes('Late again, User?'));
    assert.strictEqual(importCardRes.json?.profile?.character?.examples?.length, 1);

    const getCardRes = await makeRequest(testPort, '/v1/profiles/character-sera');
    assert.strictEqual(getCardRes.statusCode, 200, 'GET /v1/profiles/:id must return profile details');
    assert.strictEqual(getCardRes.json?.profile?.traits?.tone, 'witty, sharp, protective');
    await makeRequest(testPort, '/v1/profiles/character-sera', 'DELETE');
    console.log('  ✅ POST /v1/profiles, Character Card v2 /import, GET /:id & DELETE /:id verified.');

    // 3.7 Unified Memory Management REST API (/v1/memory/*)
    const memOverviewRes = await makeRequest(testPort, '/v1/memory');
    assert.strictEqual(memOverviewRes.statusCode, 200, 'GET /v1/memory must return 200');
    assert.ok(memOverviewRes.json?.ltm?.sections, 'GET /v1/memory must return ltm sections');

    const memAddRes = await makeRequest(testPort, '/v1/memory/ltm', 'POST', {
      section: 'User Preferences & Guidelines',
      entry: 'ApiMemTest: Prefer concise Korean replies',
    });
    assert.strictEqual(memAddRes.statusCode, 201, 'POST /v1/memory/ltm must return 201');

    const memSearchRes = await makeRequest(testPort, '/v1/memory?q=Korean%20ApiMemTest');
    assert.strictEqual(memSearchRes.statusCode, 200);
    assert.ok(memSearchRes.json?.ltmMatches?.some((m: string) => m.includes('ApiMemTest')), 'GET /v1/memory?q= must find multi-token LTM match');

    const memDelRes = await makeRequest(testPort, '/v1/memory/ltm?keyword=ApiMemTest', 'DELETE');
    assert.strictEqual(memDelRes.statusCode, 200);
    assert.ok(memDelRes.json?.removed >= 1, 'DELETE /v1/memory/ltm must remove matching entry');

    const chronPostRes = await makeRequest(testPort, '/v1/memory/chronicle', 'POST', {
      event: 'Memory Hub API verification milestone',
      outcome: 'All memory endpoints passed',
      roleUsed: 'developer',
    });
    assert.strictEqual(chronPostRes.statusCode, 201);
    const chronGetRes = await makeRequest(testPort, '/v1/memory/chronicle?q=Memory%20Hub');
    assert.strictEqual(chronGetRes.statusCode, 200);
    assert.ok(chronGetRes.json?.episodes?.length >= 1, 'GET /v1/memory/chronicle?q= must find recorded milestone');

    const profPatchRes = await makeRequest(testPort, '/v1/memory/profiles/character-elena', 'PATCH', {
      currentScene: 'Starlit rooftop',
      affinity: 42,
      mood: 'touched',
      fact: { key: 'userName', value: 'Joon' },
      addMemory: 'Watched shooting stars together',
    });
    assert.strictEqual(profPatchRes.statusCode, 200);
    assert.strictEqual(profPatchRes.json?.memory?.currentScene, 'Starlit rooftop');
    assert.strictEqual(profPatchRes.json?.memory?.relational?.affinity, 42);
    assert.strictEqual(profPatchRes.json?.memory?.userFacts?.userName, 'Joon');

    const profGetRes = await makeRequest(testPort, '/v1/memory/profiles/character-elena');
    assert.strictEqual(profGetRes.statusCode, 200);
    assert.strictEqual(profGetRes.json?.memory?.userFacts?.userName, 'Joon');
    console.log('  ✅ /v1/memory (GET, search, LTM POST/DELETE, Profile PATCH/GET) verified.');

    // 4. Profile Switch via API
    const switchRes = await makeRequest(testPort, '/v1/sessions/test-session/switch', 'POST', { profileId: 'chat' });
    assert.strictEqual(switchRes.statusCode, 200);
    assert.strictEqual(switchRes.json?.session?.profile?.profileId, 'chat');
    console.log('  ✅ POST /v1/sessions/:id/switch verified.');

    // 5. Get Session History & Profile via API
    const sessionGetRes = await makeRequest(testPort, '/v1/sessions/test-session');
    assert.strictEqual(sessionGetRes.statusCode, 200);
    assert.strictEqual(sessionGetRes.json?.profileId, 'chat');
    assert.ok(Array.isArray(sessionGetRes.json?.history), 'Session history must be an array');
    console.log('  ✅ GET /v1/sessions/:id verified.');

    // 6. Missing Static Asset returns 404 (not SPA index.html)
    const missingAssetRes = await makeRequest(testPort, '/nonexistent-bundle.js');
    assert.strictEqual(missingAssetRes.statusCode, 404, 'Missing static .js asset must return 404');
    console.log('  ✅ Missing static asset 404 handling verified.');

    // 7. HITL Approval Grants Management API (/v1/approvals/grants)
    const { default: approvalGrantManager } = await import('../../src/guards/approval-grants.js');
    approvalGrantManager.clearGrants();
    approvalGrantManager.recordApproval(
      null,
      { skill: 'shell', skillName: 'executeCommandAsync', args: { command: 'node -v' } },
      'always',
      'always'
    );

    const grantsListRes = await makeRequest(testPort, '/v1/approvals/grants');
    assert.strictEqual(grantsListRes.statusCode, 200);
    assert.ok(Array.isArray(grantsListRes.json?.grants) && grantsListRes.json.grants.length >= 1, 'Grants list must include recorded grant');

    const revokeRes = await makeRequest(testPort, '/v1/approvals/grants/revoke', 'POST', { target: '1' });
    assert.strictEqual(revokeRes.statusCode, 200);
    assert.strictEqual(revokeRes.json?.success, true, 'Revoking grant #1 must succeed');

    const clearRes = await makeRequest(testPort, '/v1/approvals/grants', 'DELETE');
    assert.strictEqual(clearRes.statusCode, 200);
    assert.deepStrictEqual(clearRes.json?.grants, [], 'DELETE /v1/approvals/grants must clear all grants');
    console.log('  ✅ /v1/approvals/grants GET/POST revoke/DELETE endpoints verified.');

    // 8. Structured Memory Atoms, Snapshots, Companion Impulse Probe & Worktrees API
    const testAtomScope = `test-api-scope-${Date.now()}`;
    const atomCreateRes = await makeRequest(testPort, '/v1/memory/atoms', 'POST', {
      scopeId: testAtomScope,
      kind: 'commitment',
      content: 'API release readiness verification',
      dueAt: new Date(Date.now() + 3600_000).toISOString(),
      importance: 0.9,
    });
    assert.ok(
      atomCreateRes.statusCode === 200 || atomCreateRes.statusCode === 201,
      `POST /v1/memory/atoms must succeed (got ${atomCreateRes.statusCode})`
    );
    const createdAtomId = atomCreateRes.json?.atom?.id;
    assert.ok(createdAtomId, 'Created atom must return an id');

    const atomQueryRes = await makeRequest(
      testPort,
      `/v1/memory/atoms?scopeId=${encodeURIComponent(testAtomScope)}&q=release`
    );
    assert.strictEqual(atomQueryRes.statusCode, 200);
    assert.ok(
      atomQueryRes.json?.atoms?.some((a: any) => a.id === createdAtomId),
      'GET /v1/memory/atoms?q= must return matching atom'
    );

    const atomResolveRes = await makeRequest(
      testPort,
      `/v1/memory/atoms/${encodeURIComponent(createdAtomId)}`,
      'PATCH',
      { status: 'resolved' }
    );
    assert.strictEqual(atomResolveRes.statusCode, 200);
    assert.strictEqual(atomResolveRes.json?.atom?.status, 'resolved');

    const snapExportRes = await makeRequest(
      testPort,
      `/v1/memory/snapshots/${encodeURIComponent(testAtomScope)}`
    );
    assert.strictEqual(snapExportRes.statusCode, 200);
    assert.strictEqual(snapExportRes.json?.snapshot?.profileId, testAtomScope);

    const clonedScope = `${testAtomScope}-clone`;
    const snapImportRes = await makeRequest(testPort, '/v1/memory/snapshots', 'POST', {
      snapshot: snapExportRes.json.snapshot,
      targetProfileId: clonedScope,
      merge: false,
    });
    assert.ok(snapImportRes.statusCode === 200 || snapImportRes.statusCode === 201);
    const clonedAtomsRes = await makeRequest(
      testPort,
      `/v1/memory/atoms?scopeId=${encodeURIComponent(clonedScope)}&status=resolved`
    );
    assert.strictEqual(clonedAtomsRes.statusCode, 200);
    assert.ok(
      Array.isArray(clonedAtomsRes.json?.atoms) && clonedAtomsRes.json.atoms.length >= 1,
      'Imported snapshot clone must contain exported atom'
    );

    const probeRes = await makeRequest(testPort, '/v1/memory/impulses/probe', 'POST', {
      profileId: testAtomScope,
      forceOptIn: true,
      ignoreQuietHours: true,
      notify: false,
    });
    assert.strictEqual(probeRes.statusCode, 200);
    assert.ok(Array.isArray(probeRes.json?.impulses), 'POST /v1/memory/impulses/probe must return impulses array');

    const atomDelRes = await makeRequest(
      testPort,
      `/v1/memory/atoms/${encodeURIComponent(createdAtomId)}`,
      'DELETE'
    );
    assert.strictEqual(atomDelRes.statusCode, 200);
    for (const a of clonedAtomsRes.json.atoms) {
      await makeRequest(testPort, `/v1/memory/atoms/${encodeURIComponent(a.id)}`, 'DELETE');
    }

    const worktreesRes = await makeRequest(testPort, '/v1/worktrees');
    assert.strictEqual(worktreesRes.statusCode, 200);
    assert.ok(Array.isArray(worktreesRes.json?.worktrees), 'GET /v1/worktrees must return worktrees array');
    console.log('  ✅ /v1/memory/atoms, /v1/memory/snapshots, /v1/memory/impulses/probe, and /v1/worktrees verified.');

    // 9. PNG Card Import + Avatar Endpoint, Policy Patch, Knowledge Ingest, and CompanionState Payload
    const { createMinimalPngBuffer, embedCharaJsonIntoPng } = await import('../../src/modules/character/card-png.js');
    const pngId = `character-apipng-${Date.now()}`;
    const pngCard = embedCharaJsonIntoPng(
      createMinimalPngBuffer(),
      {
        spec: 'chara_card_v2',
        data: { name: 'ApiPngChar', description: 'API PNG avatar card', first_mes: 'Hi via PNG!' },
      },
      'chara'
    );
    const pngImportRes = await makeRequest(testPort, '/v1/profiles/import', 'POST', {
      profileId: pngId,
      pngBase64: `data:image/png;base64,${pngCard.toString('base64')}`,
    });
    assert.ok(pngImportRes.statusCode === 200 || pngImportRes.statusCode === 201, `PNG import failed: ${pngImportRes.statusCode}`);
    assert.ok(pngImportRes.json?.profile?.character?.avatar, 'Imported PNG profile must populate character.avatar URL');

    // Fetch avatar image directly via raw http to inspect Content-Type and binary PNG header
    const avatarStatus = await new Promise<{ statusCode?: number; contentType?: string; magicOk: boolean }>((resolve, reject) => {
      http.get(`http://127.0.0.1:${testPort}/v1/profiles/${encodeURIComponent(pngId)}/avatar`, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode,
            contentType: String(res.headers['content-type'] || ''),
            magicOk: buf.length > 8 && buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
          });
        });
      }).on('error', reject);
    });
    assert.strictEqual(avatarStatus.statusCode, 200);
    assert.ok(String(avatarStatus.contentType || '').includes('image/png'));
    assert.strictEqual(avatarStatus.magicOk, true);

    // Switch session to imported PNG character & verify companionState payload
    const switchPngRes = await makeRequest(testPort, '/v1/sessions/test-session-comp/switch', 'POST', { profileId: pngId });
    assert.strictEqual(switchPngRes.statusCode, 200);
    assert.strictEqual(switchPngRes.json?.companionState?.profileId, pngId);
    assert.strictEqual(switchPngRes.json?.companionState?.isPersona, true);
    assert.ok(switchPngRes.json?.companionState?.avatar, 'companionState must carry avatar URL');

    // Test MemoryPolicy PATCH/GET + /v1/memory/ingest
    const profGet = await makeRequest(testPort, `/v1/memory/profiles/${encodeURIComponent(pngId)}`, 'GET');
    assert.strictEqual(profGet.statusCode, 200);
    assert.ok(Array.isArray(profGet.json?.timeline), 'GET /v1/memory/profiles/:id must return cross-channel timeline array');

    const polPatchRes = await makeRequest(testPort, `/v1/memory/profiles/${encodeURIComponent(pngId)}`, 'PATCH', {
      memoryPolicy: {
        enableProactive: true,
        enableConsolidation: true,
        enableAutoRecall: true,
        enableCrossChannelContinuity: true,
      },
    });
    assert.strictEqual(polPatchRes.statusCode, 200);
    assert.strictEqual(polPatchRes.json?.memoryPolicy?.enableProactive, true);
    assert.strictEqual(polPatchRes.json?.memoryPolicy?.enableAutoRecall, true);
    assert.strictEqual(polPatchRes.json?.memoryPolicy?.enableCrossChannelContinuity, true);

    const ingestRes = await makeRequest(testPort, '/v1/memory/ingest', 'POST', {
      scopeId: pngId,
      label: 'api-test-doc',
      text: '- Always validate PNG CRC checksums before decoding chunks.\n- Keep FTS5 and dense vectors synchronized.',
    });
    assert.strictEqual(ingestRes.statusCode, 200);
    assert.ok(ingestRes.json?.atoms?.length >= 1, 'POST /v1/memory/ingest must persist extracted atoms');

    for (const a of (ingestRes.json?.atoms || [])) {
      await makeRequest(testPort, `/v1/memory/atoms/${encodeURIComponent(a.id)}`, 'DELETE');
    }
    await makeRequest(testPort, `/v1/profiles/${encodeURIComponent(pngId)}`, 'DELETE');
    console.log('  ✅ PNG card import/avatar, companionState, memoryPolicy PATCH, and /v1/memory/ingest verified.');

    // ── 10. System Update & Safe Home Sync Endpoints ────────────────────────
    console.log('\n▶ 10. Testing System Update & Sync API (/v1/system/update*)...');
    const hRes = await makeRequest(testPort, '/v1/health', 'GET');
    assert.strictEqual(hRes.statusCode, 200);
    assert.ok(typeof hRes.json?.version === 'string' && hRes.json.version.length > 0, '/v1/health must expose version');
    assert.ok(typeof hRes.json?.installMode === 'string', '/v1/health must expose installMode');

    const updGet = await makeRequest(testPort, '/v1/system/update', 'GET');
    assert.strictEqual(updGet.statusCode, 200);
    assert.strictEqual(updGet.json?.success, true);
    assert.ok(typeof updGet.json?.currentVersion === 'string');

    const updCheck = await makeRequest(testPort, '/v1/system/update/check', 'POST', {});
    assert.strictEqual(updCheck.statusCode, 200);
    assert.strictEqual(updCheck.json?.success, true);

    const updSync = await makeRequest(testPort, '/v1/system/update/sync', 'POST', { createBackup: false });
    assert.strictEqual(updSync.statusCode, 200);
    assert.strictEqual(updSync.json?.success, true);
    assert.ok(updSync.json?.sync?.userHome, '/v1/system/update/sync must return sync report');

    const updApplyDry = await makeRequest(testPort, '/v1/system/update/apply', 'POST', { dryRun: true });
    assert.strictEqual(updApplyDry.statusCode, 200);
    assert.strictEqual(updApplyDry.json?.success, true);
    assert.strictEqual(updApplyDry.json?.dryRun, true);
    assert.ok(Array.isArray(updApplyDry.json?.steps), '/v1/system/update/apply dryRun must return planned steps');
    console.log('  ✅ System update check, home sync, and dry-run apply APIs verified.');

    // ── 11. Remote Desktop Control API (/v1/desktop/*) ───────────────────────
    console.log('\n▶ 11. Testing Remote Desktop API (/v1/desktop/*)...');
    const { desktopDriver, computerUseGuard } = await import('../../src/modules/desktop/index.js');
    computerUseGuard.reset();
    const apiScreen = {
      virtualLeft: 0, virtualTop: 0, virtualWidth: 1920, virtualHeight: 1080,
      primaryWidth: 1920, primaryHeight: 1080, dpiScale: 1,
    };
    let srvActiveWin = {
      handle: '101', pid: 100, processName: 'Code', title: 'Brain - VS Code',
      bounds: { x: 0, y: 0, width: 1200, height: 800 }, isActive: true, isMinimized: false, isMaximized: false,
    };
    const srvEvents: any[] = [];
    desktopDriver.setCustomExecutor({
      async getScreenInfo() { return apiScreen; },
      async getCursorPosition() { return { x: 100, y: 100 }; },
      async listWindows() {
        return [
          srvActiveWin,
          { handle: '202', pid: 200, processName: 'Photoshop', title: 'hero.psd', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isActive: false, isMinimized: false, isMaximized: true },
        ];
      },
      async getActiveWindow() { return srvActiveWin; },
      async focusWindow(target) {
        if (String(target).includes('202') || String(target).toLowerCase().includes('photoshop')) {
          srvActiveWin = { handle: '202', pid: 200, processName: 'Photoshop', title: 'hero.psd', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isActive: true, isMinimized: false, isMaximized: true };
        }
        return { success: true, window: srvActiveWin };
      },
      async capture(opts) {
        return {
          format: opts.format,
          width: 1280,
          height: 720,
          originalWidth: 1920,
          originalHeight: 1080,
          screen: apiScreen,
          activeWindow: srvActiveWin,
          base64: Buffer.from('mock-jpeg-stream').toString('base64'),
          sizeBytes: 16,
          uiElements: [{ name: 'Save', controlType: 'Button', isEnabled: true, isOffscreen: false, boundsPhysical: { x: 100, y: 50, width: 80, height: 30 } }],
        };
      },
      async move(x, y) { srvEvents.push({ op: 'move', x, y }); },
      async click(x, y, button, doubleClick) { srvEvents.push({ op: 'click', x, y, button, doubleClick }); },
      async drag(x1, y1, x2, y2, button) { srvEvents.push({ op: 'drag', x1, y1, x2, y2, button }); },
      async scroll(x, y, dx, dy) { srvEvents.push({ op: 'scroll', x, y, dx, dy }); },
      async typeText(text) { srvEvents.push({ op: 'type', text }); },
      async sendHotkey(keys) { srvEvents.push({ op: 'hotkey', keys }); },
      async getUiTree() { return []; },
    });

    try {
      const dStatus = await makeRequest(testPort, '/v1/desktop/status', 'GET');
      assert.strictEqual(dStatus.statusCode, 200);
      assert.strictEqual(dStatus.json?.success, true);
      assert.strictEqual(dStatus.json?.screen?.virtualWidth, 1920);
      assert.strictEqual(dStatus.json?.remoteAccess?.localPort, testPort, '/v1/desktop/status must reflect bound server port');

      // Session model switch persistence + SSE /chat/stream endpoint check
      const modSwitch = await makeRequest(testPort, '/v1/models/active', 'POST', {
        modelId: 'gemma-4-31b',
        sessionId: 'audit-sse-session',
      });
      assert.strictEqual(modSwitch.statusCode, 200);
      const sessInfo = await makeRequest(testPort, '/v1/sessions/audit-sse-session', 'GET');
      assert.strictEqual(sessInfo.statusCode, 200);
      assert.strictEqual(sessInfo.json?.activeModel, 'gemma-4-31b', 'Model switch must persist into session');

      const sseRes = await makeRequest(testPort, '/v1/sessions/audit-sse-session/chat/stream', 'POST', {
        message: '/help',
      });
      assert.strictEqual(sseRes.statusCode, 200);
      assert.ok(String(sseRes.headers['content-type'] || '').includes('text/event-stream'), '/chat/stream must return SSE content-type');
      assert.ok(sseRes.data.includes('event: done') && sseRes.data.includes('"isCommand":true'), '/chat/stream must emit SSE done payload');

      const dWins = await makeRequest(testPort, '/v1/desktop/windows', 'GET');
      assert.strictEqual(dWins.statusCode, 200);
      assert.strictEqual(dWins.json?.count, 2);

      const dFrameJson = await makeRequest(testPort, '/v1/desktop/frame?encoding=json&som=1&grid=1', 'GET');
      assert.strictEqual(dFrameJson.statusCode, 200);
      assert.strictEqual(dFrameJson.json?.width, 1280);
      assert.ok(dFrameJson.json?.base64);

      const dInputType = await makeRequest(testPort, '/v1/desktop/input', 'POST', { action: 'type', text: '한글 테스트 입력' });
      assert.strictEqual(dInputType.statusCode, 200);
      assert.strictEqual(srvEvents.find((e) => e.op === 'type')?.text, '한글 테스트 입력');

      // Window Scope Lock check
      const dPol = await makeRequest(testPort, '/v1/desktop/policy', 'PATCH', { allowApps: ['Photoshop'] });
      assert.strictEqual(dPol.statusCode, 200);
      const dBlockedScope = await makeRequest(testPort, '/v1/desktop/input', 'POST', { action: 'click', x: 500, y: 500 });
      assert.strictEqual(dBlockedScope.statusCode, 403);
      assert.strictEqual(dBlockedScope.json?.code, 'SCOPE_LOCK_VIOLATION');

      // Focus allowed app & clear lock
      const dFocus = await makeRequest(testPort, '/v1/desktop/focus', 'POST', { target: 'Photoshop' });
      assert.strictEqual(dFocus.statusCode, 200);
      await makeRequest(testPort, '/v1/desktop/policy', 'PATCH', { allowApps: [] });

      // Kill-Switch stop -> 403 -> resume -> 200
      const dStop = await makeRequest(testPort, '/v1/desktop/stop', 'POST', {});
      assert.strictEqual(dStop.statusCode, 200);
      assert.strictEqual(dStop.json?.policy?.killSwitchEngaged, true);
      const dBlockedStop = await makeRequest(testPort, '/v1/desktop/input', 'POST', { action: 'click', x: 500, y: 500 });
      assert.strictEqual(dBlockedStop.statusCode, 403);
      assert.strictEqual(dBlockedStop.json?.code, 'KILL_SWITCH_ENGAGED');

      const dResume = await makeRequest(testPort, '/v1/desktop/resume', 'POST', {});
      assert.strictEqual(dResume.statusCode, 200);
      const dStaleClick = await makeRequest(testPort, '/v1/desktop/input', 'POST', { action: 'click', x: 500, y: 500 });
      assert.strictEqual(dStaleClick.statusCode, 403);
      assert.strictEqual(dStaleClick.json?.code, 'WINDOW_DRIFT_DETECTED');
      const refreshed = await makeRequest(testPort, '/v1/desktop/frame?encoding=json&som=1', 'GET');
      assert.strictEqual(refreshed.statusCode, 200);
      assert.notStrictEqual(refreshed.json?.observationId, dFrameJson.json?.observationId);
      const staleMark = await makeRequest(testPort, '/v1/desktop/input', 'POST', { action: 'clickElement', markId: 1, expectedName: 'Save', observationId: dFrameJson.json?.observationId });
      assert.strictEqual(staleMark.statusCode, 403);
      assert.strictEqual(staleMark.json?.code, 'STALE_SOM_CACHE');
      const dClickOk = await makeRequest(testPort, '/v1/desktop/input', 'POST', { action: 'clickElement', markId: 1, expectedName: 'Save', observationId: refreshed.json?.observationId });
      assert.strictEqual(dClickOk.statusCode, 200);
      const duplicateObservation = await makeRequest(testPort, '/v1/desktop/input', 'POST', { action: 'click', x: 500, y: 500, observationId: refreshed.json?.observationId });
      assert.strictEqual(duplicateObservation.statusCode, 403);
      assert.strictEqual(duplicateObservation.json?.code, 'STALE_SOM_CACHE');
      const freshBinary = await makeRequest(testPort, '/v1/desktop/frame', 'GET');
      assert.strictEqual(freshBinary.statusCode, 200);
      assert.ok(freshBinary.headers['x-desktop-observation-id']);
      console.log('  ✅ Remote Desktop REST API (/v1/desktop/*) verified.');
    } finally {
      desktopDriver.setCustomExecutor(null);
      computerUseGuard.reset();
    }

  } finally {
    server.stop();
  }

  console.log('\n🎉 ALL WEB SERVER INTEGRATION TESTS PASSED SUCCESSFULLY!');
}

runTests().catch((err) => {
  console.error('❌ Integration test failed:', err);
  process.exit(1);
});

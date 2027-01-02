// apps/yongyeon/tests/peers-security.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createYongyeonServer } from '../src/server/http-server.js';

test('Peer Gateway enforces scoped tokens, anti-impersonation, courtyard lock, hop/rate limits, and inbox feedback', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
    syncIntervalMs: 0,
    peerRateLimitPerMin: 5,
    peerMaxHops: 2,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // 1. Register courtyard peer (guest) & hideout peer (hermes)
    const regGuest = await (await fetch(`${baseUrl}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'guest_muse', name: 'Muse Guest', trustScope: 'courtyard', adapter: 'mcp' }),
    })).json();
    assert.equal(regGuest.ok, true);
    assert.ok(regGuest.token && regGuest.token.length >= 32);

    const regHermes = await (await fetch(`${baseUrl}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'hermes', name: 'Hermes', trustScope: 'hideout', adapter: 'mcp', connectionMode: 'persistent' }),
    })).json();
    assert.equal(regHermes.ok, true);
    assert.ok(regHermes.token);

    // 2. Listing never leaks tokens or hashes
    const listRes = await (await fetch(`${baseUrl}/api/world/peers`)).json();
    assert.equal(listRes.peers.length, 2);
    assert.equal(JSON.stringify(listRes).includes(regHermes.token), false);

    // 3. Reject missing token (401) & cross-bot impersonation (403)
    const noAuth = await fetch(`${baseUrl}/api/world/peers/hermes/observe`);
    assert.equal(noAuth.status, 401);
    const impersonate = await fetch(`${baseUrl}/api/world/peers/hermes/observe`, {
      headers: { Authorization: `Bearer ${regGuest.token}` },
    });
    assert.equal(impersonate.status, 403);

    // 4. Courtyard peer is blocked from private zones (403)
    const forbiddenMove = await fetch(`${baseUrl}/api/world/peers/guest_muse/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regGuest.token}` },
      body: JSON.stringify({ action: 'move', zoneId: 'craft' }),
    });
    assert.equal(forbiddenMove.status, 403);

    // 5. User chat routes honestly into online Hermes inbox (no fake reply)
    const chatToPeer = await (await fetch(`${baseUrl}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'hermes', message: 'PR 점검 부탁해!' }),
    })).json();
    assert.equal(chatToPeer.ok, true);
    assert.equal(chatToPeer.deliveredToPeerInbox, true);
    assert.equal(chatToPeer.pendingPeerReply, true);

    const inbox = await (await fetch(`${baseUrl}/api/world/peers/hermes/inbox?ack=true`, {
      headers: { Authorization: `Bearer ${regHermes.token}` },
    })).json();
    assert.equal(inbox.messages.length, 1);
    assert.equal(inbox.messages[0].summary, 'PR 점검 부탁해!');

    // 6. Hermes moves to craft & sends real feedback (worldLocal: false)
    const okMove = await fetch(`${baseUrl}/api/world/peers/hermes/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ action: 'move', zoneId: 'craft' }),
    });
    assert.equal(okMove.status, 200);

    const fb = await (await fetch(`${baseUrl}/api/world/peers/hermes/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ kind: 'result_reported', toId: 'aria', summary: 'PR 검토 완료, 이상 없음!', hopCount: 1 }),
    })).json();
    assert.equal(fb.ok, true);
    assert.equal(fb.world.collabLog[0].worldLocal, false);
    assert.equal(fb.world.collabLog[0].fromId, 'hermes');

    // 7. Hop limit & rate limit return 429
    const hopBlocked = await fetch(`${baseUrl}/api/world/peers/hermes/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ kind: 'message', toId: 'aria', summary: 'loop!', hopCount: 3 }),
    });
    assert.equal(hopBlocked.status, 429);

    for (let i = 0; i < 4; i++) {
      await fetch(`${baseUrl}/api/world/peers/hermes/act`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
        body: JSON.stringify({ action: 'emote', emote: 'wave' }),
      });
    }
    const rateBlocked = await fetch(`${baseUrl}/api/world/peers/hermes/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ action: 'emote', emote: 'wave' }),
    });
    assert.equal(rateBlocked.status, 429);
  } finally {
    await srv.close();
  }
});

test('Yongyeon stdio MCP server subprocess executes initialize, tools/list, join, move, and feedback', async () => {
  const { spawn } = await import('node:child_process');
  const readline = await import('node:readline');
  const cliPath = path.resolve(import.meta.dirname, '../src/cli.js');

  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
    syncIntervalMs: 0,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [cliPath, 'mcp', '--url', baseUrl, '--bot-id', 'hermes_mcp', '--name', 'Hermes MCP', '--scope', 'hideout'],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );

  try {
    const rl = readline.createInterface({ input: child.stdout });
    const pending = new Map();
    rl.on('line', (line) => {
      const msg = JSON.parse(line);
      if (pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    const send = (id, method, params = {}) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`MCP timeout for ${method}`)), 5000);
        pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    const init = await send(1, 'initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.result.serverInfo.name, 'yongyeon-hideout-mcp');

    const tools = await send(2, 'tools/list');
    assert.equal(tools.result.tools.length, 14);

    const join = await send(3, 'tools/call', { name: 'yongyeon_join', arguments: { role: 'assistant' } });
    assert.equal(join.result.isError, false);
    const joinData = JSON.parse(join.result.content[0].text);
    assert.equal(joinData.ok, true);
    assert.equal(joinData.peer.botId, 'hermes_mcp');

    const mv = await send(4, 'tools/call', { name: 'yongyeon_move', arguments: { zoneId: 'archive' } });
    assert.equal(mv.result.isError, false);

    const fb = await send(5, 'tools/call', {
      name: 'yongyeon_feedback',
      arguments: { kind: 'artifact_shared', toId: 'aria', summary: 'MCP 경유 서고 노트 공유 완료!' },
    });
    assert.equal(fb.result.isError, false);

    // Cycle 1: MCP quest board tools
    await fetch(`${baseUrl}/api/world/quests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questId: 'q_mcp', title: 'MCP 점검 임무', zoneId: 'archive' }),
    });
    const qList = await send(6, 'tools/call', { name: 'yongyeon_list_quests', arguments: {} });
    assert.equal(qList.result.isError, false);
    assert.equal(JSON.parse(qList.result.content[0].text).quests[0].id, 'q_mcp');

    const qUpd = await send(7, 'tools/call', {
      name: 'yongyeon_update_quest',
      arguments: { questId: 'q_mcp', progress: 80, status: 'review', note: '검토 준비 완료' },
    });
    assert.equal(qUpd.result.isError, false);
    assert.equal(srv.kernel.getState().quests.find((q) => q.id === 'q_mcp').progress, 80);

    // Cycle 7: 10th MCP tool (shared whiteboard)
    const wbPin = await send(8, 'tools/call', {
      name: 'yongyeon_pin_note',
      arguments: { text: 'MCP 메모 테스트!', zoneId: 'archive', color: 'amber' },
    });
    assert.equal(wbPin.result.isError, false);
    assert.equal(srv.kernel.getState().whiteboard[0].text, 'MCP 메모 테스트!');

    const st = srv.kernel.getState();
    assert.equal(st.entities.find((e) => e.id === 'hermes_mcp')?.zoneId, 'archive');
    assert.equal(st.entities.find((e) => e.id === 'hermes_mcp')?.provenance, 'external-peer');
    assert.equal(st.collabLog[0].fromId, 'hermes_mcp');
    assert.equal(st.collabLog[0].worldLocal, false);
    rl.close();
  } finally {
    child.kill();
    await srv.close();
  }
});

test('Cycle 2 persists Peer Gateway tokens in SQLite across restart and validates Ed25519 Courtyard Passports', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-persist-peer-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  try {
    // Server #1: register peer + issue Ed25519 passport
    const srv1 = createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    const { port: p1 } = await srv1.start();
    const base1 = `http://127.0.0.1:${p1}`;

    const reg = await (await fetch(`${base1}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'persist_bot', name: 'Persist Bot', trustScope: 'hideout' }),
    })).json();
    assert.equal(reg.ok, true);

    const issued = await (await fetch(`${base1}/api/world/passports/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestName: '청옥 손님', note: '차 한 잔', ttlMinutes: 30 }),
    })).json();
    assert.equal(issued.ok, true);
    assert.equal(issued.capsule.alg, 'Ed25519');
    await srv1.close();

    // Server #2 (same SQLite file): peer token & passport MUST still verify
    const srv2 = createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    const { port: p2 } = await srv2.start();
    const base2 = `http://127.0.0.1:${p2}`;
    try {
      const obs = await fetch(`${base2}/api/world/peers/persist_bot/observe`, {
        headers: { Authorization: `Bearer ${reg.token}` },
      });
      assert.equal(obs.status, 200, 'Persisted peer token should remain valid after server restart');

      // Tampered passport must be rejected (403)
      const tampered = structuredClone(issued.capsule);
      tampered.payload.guestName = '사칭 손님';
      const badRes = await fetch(`${base2}/api/world/passports/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capsule: tampered }),
      });
      assert.equal(badRes.status, 403);

      // Valid passport admits visitor strictly to courtyard
      const okRes = await fetch(`${base2}/api/world/passports/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capsule: issued.capsule }),
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      const guest = okBody.world.entities.find((e) => e.id === `visitor_${issued.passportId}`);
      assert.ok(guest && guest.zoneId === 'courtyard');

      // Revoked passport must be rejected (403)
      const rev = await fetch(`${base2}/api/world/passports/${encodeURIComponent(issued.passportId)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });
      assert.equal(rev.status, 200);
      const afterRev = await fetch(`${base2}/api/world/passports/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capsule: issued.capsule }),
      });
      assert.equal(afterRev.status, 403);
    } finally {
      await srv2.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Security audit regressions: peer overwrite 409, reserved bots, passport replay, security headers, GLB external URI', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    // 1. Security headers on JSON and static responses
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'SAMEORIGIN');

    // 2. Reserved built-in bot IDs rejected with 403
    const reservedRes = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'bot_architect', name: 'Spoof' }),
    });
    assert.equal(reservedRes.status, 403);

    // 3. Duplicate peer registration rejected with 409 Conflict
    const first = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'sec_peer_1', name: 'First' }),
    });
    assert.equal(first.status, 201);
    const dup = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'sec_peer_1', name: 'Overwrite' }),
    });
    assert.equal(dup.status, 409);

    // 4. Single-use visitor passport blocks replay
    const issued = await (await fetch(`${base}/api/world/passports/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestName: 'Replay Guest', ttlMinutes: 30 }),
    })).json();
    const use1 = await fetch(`${base}/api/world/passports/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capsule: issued.capsule }),
    });
    assert.equal(use1.status, 200);
    const use2 = await fetch(`${base}/api/world/passports/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capsule: issued.capsule }),
    });
    assert.equal(use2.status, 403);

    // 5. Malicious GLB with external buffer URI rejected
    const jsonBuf = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'https://evil.example/a.bin', byteLength: 4 }] }));
    const padLen = (4 - (jsonBuf.length % 4)) % 4;
    const chunkBuf = Buffer.concat([jsonBuf, Buffer.alloc(padLen, 0x20)]);
    const glb = Buffer.alloc(20 + chunkBuf.length);
    glb.write('glTF', 0, 'ascii');
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(chunkBuf.length, 12);
    glb.writeUInt32LE(0x4e4f534a, 16);
    chunkBuf.copy(glb, 20);
    const badAvatar = await fetch(`${base}/api/world/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Avatar-Filename': 'evil.glb' },
      body: glb,
    });
    assert.equal(badAvatar.status, 400);
  } finally {
    await srv.close();
  }
});

test('Passport Authority stores Ed25519 private key in AES-256-GCM encrypted passport.key and migrates legacy plaintext', async () => {
  const crypto = await import('node:crypto');
  const { SqliteWorldStore } = await import('../src/store/sqlite-store.js');
  const { createPassportAuthority, decryptPassportFile } = await import('../src/peers/passport.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-passport-key-'));
  try {
    // 1. Fresh file-backed store writes private key only as AES-256-GCM envelope in passport.key
    const db1Path = path.join(tmpDir, 'fresh.db');
    const store1 = new SqliteWorldStore(db1Path);
    const auth1 = createPassportAuthority({ store: store1 });
    const key1Path = path.join(tmpDir, 'passport.key');
    assert.equal(fs.existsSync(key1Path), true);
    const raw1 = fs.readFileSync(key1Path, 'utf8');
    assert.equal(raw1.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(JSON.parse(raw1).alg, 'aes-256-gcm');
    assert.equal(store1.getMeta('passport_privkey_pem'), null);
    assert.ok(store1.getMeta('passport_pubkey_pem')?.includes('BEGIN PUBLIC KEY'));
    const issued1 = auth1.issuePassport({ guestName: 'KeyFileGuest', ttlMinutes: 30 });
    assert.equal(auth1.verifyPassport(issued1.capsule).ok, true);
    store1.close();

    // 2. Legacy DB with plaintext passport_privkey_pem migrates cleanly into encrypted envelope preserving exact pubkey
    const legacyDir = path.join(tmpDir, 'legacy');
    fs.mkdirSync(legacyDir, { recursive: true });
    const db2Path = path.join(legacyDir, 'yongyeon.db');
    const store2 = new SqliteWorldStore(db2Path);
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    store2.setMeta('passport_pubkey_pem', pubPem);
    store2.setMeta('passport_privkey_pem', privPem);

    const auth2 = createPassportAuthority({ store: store2 });
    const key2Path = path.join(legacyDir, 'passport.key');
    assert.equal(fs.existsSync(key2Path), true);
    const raw2 = fs.readFileSync(key2Path, 'utf8');
    assert.equal(raw2.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(JSON.parse(raw2).alg, 'aes-256-gcm');
    assert.equal(decryptPassportFile(raw2, key2Path).pem, privPem);
    assert.equal(store2.getMeta('passport_privkey_pem'), null);
    assert.equal(store2.getMeta('passport_pubkey_pem'), pubPem);

    const issued2 = auth2.issuePassport({ guestName: 'LegacyGuest', ttlMinutes: 30 });
    assert.equal(issued2.issuerPubKey, pubPem);
    assert.equal(auth2.verifyPassport(issued2.capsule).ok, true);

    // 3. Legacy plaintext passport.key file auto-upgrades in-place to AES-256-GCM preserving exact keypair
    fs.writeFileSync(key2Path, privPem, 'utf8');
    const auth3 = createPassportAuthority({ store: store2 });
    const raw3 = fs.readFileSync(key2Path, 'utf8');
    assert.equal(raw3.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(JSON.parse(raw3).alg, 'aes-256-gcm');
    assert.equal(auth3.publicKeyPem, pubPem);
    const issued3 = auth3.issuePassport({ guestName: 'UpgradedGuest', ttlMinutes: 30 });
    assert.equal(auth3.verifyPassport(issued3.capsule).ok, true);
    store2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

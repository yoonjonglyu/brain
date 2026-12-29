// apps/yongyeon/tests/play-phase2.test.mjs
// End-to-end tests for Yongyeon v2 Phase 2A (Track A):
// 1. Zone interactive gimmicks & cooldowns (429) with Play progression & codex rewards.
// 2. Autonomous NPC schedule reacting to sanctuary lighting.
// 3. Persistent Photo Booth gallery (PNG magic-byte validation, restart persistence, delete, SVG rejection).
// 4. .yymod v1.1 declarative `game.define` capability, security guards, and live GamePlugin sync.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createYongyeonServer } from '../src/server/http-server.js';
import { validateManifest } from '../src/mods/manifest.js';
import { resolveSingleModContent } from '../src/mods/resolver.js';
import { MOD_ERROR_CODES } from '../src/mods/errors.js';

const VALID_1PX_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const VALID_1PX_PNG_DATA_URL = `data:image/png;base64,${VALID_1PX_PNG_BASE64}`;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeDemoGameModPack(rootDir, { modId = 'ryuislabs.dice-pack', gameId = 'ryuislabs.dice-pack:lantern-dice', includeCap = true, extraGameFields = {} } = {}) {
  const dir = path.join(rootDir, modId);
  fs.mkdirSync(path.join(dir, 'content'), { recursive: true });
  const filesMap = new Map();

  const noticeBuf = Buffer.from('CC0-1.0\n', 'utf8');
  const provBuf = Buffer.from(JSON.stringify({ source: 'test' }), 'utf8');
  const gamesBuf = Buffer.from(JSON.stringify({
    games: [
      {
        id: gameId,
        title: { ko: '등불 점괘 주사위', en: 'Lantern Fortune Dice' },
        description: { ko: '선언형 주사위 미니게임', en: 'Declarative fortune dice game' },
        template: 'dice_fortune',
        rewardJade: 12,
        outcomes: [
          { ko: '대길: 청옥빛이 맑게 빛납니다.', en: 'Great Fortune: jade light shines clear.' },
          { ko: '중길: 좋은 소식이 찾아옵니다.', en: 'Good Fortune: warm news approaches.' },
        ],
        ...extraGameFields,
      },
    ],
  }), 'utf8');

  filesMap.set('LICENSE.txt', noticeBuf);
  filesMap.set('PROVENANCE.json', provBuf);
  filesMap.set('content/games.json', gamesBuf);

  const fileEntries = [];
  for (const [rel, buf] of filesMap.entries()) {
    fs.writeFileSync(path.join(dir, rel), buf);
    fileEntries.push({ path: rel, sha256: sha256(buf), bytes: buf.length });
  }

  const manifest = {
    schemaVersion: 1,
    id: modId,
    version: '1.0.0',
    engineApi: '1',
    title: { ko: '주사위 모드팩', en: 'Dice Mod Pack' },
    summary: { ko: '선언형 game.define 테스트', en: 'Declarative game.define test' },
    kind: ['rules'],
    author: 'Test',
    license: { content: 'CC0-1.0', notice: 'LICENSE.txt', provenance: 'PROVENANCE.json' },
    capabilities: includeCap ? ['game.define'] : ['quest.define'],
    entries: { games: 'content/games.json' },
    files: fileEntries,
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, manifest, filesMap };
}

test('game.define resolver rejects missing capability and forbidden script keys', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-gamedef-sec-'));
  try {
    const noCap = writeDemoGameModPack(tmpDir, { modId: 'ryuislabs.nocap', gameId: 'ryuislabs.nocap:g1', includeCap: false });
    const parsedNoCap = validateManifest(noCap.manifest);
    assert.throws(
      () => resolveSingleModContent(parsedNoCap, noCap.filesMap),
      (err) => err?.code === MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED
    );

    const badKey = writeDemoGameModPack(tmpDir, {
      modId: 'ryuislabs.badkey',
      gameId: 'ryuislabs.badkey:g1',
      includeCap: true,
      extraGameFields: { script: 'alert(1)' },
    });
    const parsedBadKey = validateManifest(badKey.manifest);
    assert.throws(
      () => resolveSingleModContent(parsedBadKey, badKey.filesMap),
      (err) => err?.code === MOD_ERROR_CODES.ERR_MOD_SCHEMA
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Phase 2A: zone gimmicks, NPC schedule, persistent photo gallery, and declarative .yymod game.define', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-phase2a-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  let srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  let info = await srv.start();
  let baseUrl = `http://127.0.0.1:${info.port}`;

  const postJson = (p, body = {}, headers = {}) =>
    fetch(`${baseUrl}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  const getProg = async () => (await (await fetch(`${baseUrl}/api/play/progression`)).json()).progression;

  try {
    // 1. Zone gimmicks & cooldown guard
    const gimList = await (await fetch(`${baseUrl}/api/play/world/gimmicks`)).json();
    assert.equal(gimList.ok, true);
    assert.equal(gimList.gimmicks.length, 6);

    assert.equal((await postJson('/api/play/world/gimmick', { zoneId: 'unknown_zone' })).status, 400);

    const g1 = await postJson('/api/play/world/gimmick', { zoneId: 'pond' });
    assert.equal(g1.status, 200);
    const g1Json = await g1.json();
    assert.equal(g1Json.ok, true);
    assert.equal(g1Json.jadeReward, 4);
    assert.ok(g1Json.progression.codex.some((c) => c.entryId === 'gimmick:pond_chime'));

    const gDup = await postJson('/api/play/world/gimmick', { zoneId: 'pond' });
    assert.equal(gDup.status, 429);
    assert.equal((await gDup.json()).code, 'GIMMICK_COOLDOWN');

    // 2. Autonomous NPC schedule reacts to lighting
    await postJson('/api/play/atmosphere', { lightingOverride: 'night' });
    const schedNight = await (await fetch(`${baseUrl}/api/play/world/schedule`)).json();
    assert.equal(schedNight.ok, true);
    assert.equal(schedNight.schedule.lighting, 'night');
    assert.equal(schedNight.schedule.entries[0].npcId, 'aria');
    assert.equal(schedNight.schedule.entries[0].zoneId, 'observatory');

    await postJson('/api/play/atmosphere', { lightingOverride: 'day' });
    const schedDay = await (await fetch(`${baseUrl}/api/play/world/schedule`)).json();
    assert.equal(schedDay.schedule.entries[0].zoneId, 'craft');

    // 3. Photo Booth Gallery: reject SVG/corrupt, save PNG, serve binary, persist across restart, delete
    const badSvg = await postJson('/api/play/photos', { dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
    assert.equal(badSvg.status, 400);
    const badPng = await postJson('/api/play/photos', { dataUrl: 'data:image/png;base64,bm90LWEtcG5nLWF0LWFsbA==' });
    assert.equal(badPng.status, 400);

    const savedRes = await postJson('/api/play/photos', {
      dataUrl: VALID_1PX_PNG_DATA_URL,
      caption: '달빛 스냅',
      filter: 'ink',
      zoneId: 'pond',
    });
    assert.equal(savedRes.status, 201);
    const { photo } = await savedRes.json();
    assert.equal(photo.filter, 'ink');
    assert.equal(photo.mimeType, 'image/png');

    const imgRes = await fetch(`${baseUrl}${photo.imageUrl}`);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('content-type'), 'image/png');
    assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.deepEqual(imgBuf, Buffer.from(VALID_1PX_PNG_BASE64, 'base64'));

    const pAfterPhoto = await getProg();
    assert.equal(pAfterPhoto.profile.jade, 35 + 4 + 10); // initial + pond gimmick + first_snap

    // 4. Declarative .yymod v1.1 game.define install -> enable -> play -> disable
    const modPack = writeDemoGameModPack(tmpDir);
    const authHeader = { Authorization: `Bearer ${srv.ownerToken}` };
    const instRes = await postJson('/api/mods/install', { packPath: modPack.dir, allowUnsigned: true }, authHeader);
    assert.equal(instRes.status, 201);
    const instJson = await instRes.json();
    assert.equal(instJson.preview.additions.games, 1);

    const enRes = await postJson(`/api/mods/${encodeURIComponent(instJson.modId)}/enable`, {
      version: instJson.version,
      digest: instJson.digest,
    }, authHeader);
    assert.equal(enRes.status, 200);

    const regAfterEnable = await (await fetch(`${baseUrl}/api/play/games/registry`)).json();
    assert.ok(regAfterEnable.games.some((g) => g.id === 'ryuislabs.dice-pack:lantern-dice'));

    const playModGame = await (await postJson(`/api/play/games/registry/${encodeURIComponent('ryuislabs.dice-pack:lantern-dice')}/play`, { roll: 0 })).json();
    assert.equal(playModGame.ok, true);
    assert.equal(playModGame.jadeReward, 12);
    assert.ok(playModGame.outcome?.ko);

    const pAfterModGame = await getProg();
    assert.equal(pAfterModGame.profile.jade, 35 + 4 + 10 + 12);
    assert.ok(pAfterModGame.codex.some((c) => c.entryId === 'mod_game:ryuislabs.dice-pack:lantern-dice'));

    const disRes = await postJson(`/api/mods/${encodeURIComponent(instJson.modId)}/disable`, {}, authHeader);
    assert.equal(disRes.status, 200);
    const regAfterDisable = await (await fetch(`${baseUrl}/api/play/games/registry`)).json();
    assert.equal(regAfterDisable.games.some((g) => g.id === 'ryuislabs.dice-pack:lantern-dice'), false);

    // 5. Restart server on same SQLite DB -> photo metadata & binary persist cleanly
    await srv.close();
    srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    info = await srv.start();
    baseUrl = `http://127.0.0.1:${info.port}`;

    const photosReloaded = await (await fetch(`${baseUrl}/api/play/photos`)).json();
    assert.equal(photosReloaded.ok, true);
    assert.equal(photosReloaded.photos.length, 1);
    const imgReloaded = await fetch(`${baseUrl}${photo.imageUrl}`);
    assert.equal(imgReloaded.status, 200);

    const delRes = await fetch(`${baseUrl}/api/play/photos/${encodeURIComponent(photo.id)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(delRes.status, 200);
    assert.equal((await fetch(`${baseUrl}${photo.imageUrl}`)).status, 404);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

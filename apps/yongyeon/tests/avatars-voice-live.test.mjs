// apps/yongyeon/tests/avatars-voice-live.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createYongyeonServer } from '../src/server/http-server.js';

test('v0.4 VRM/GLB avatar store validates magic header, persists/serves/deletes binary & exposes VRM UI hooks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-avatar-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const srv = createYongyeonServer({
    dbPath,
    port: 0,
    enableBrainBridge: false,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Initially empty
    const initRes = await (await fetch(`${baseUrl}/api/world/avatar`)).json();
    assert.equal(initRes.ok, true);
    assert.equal(initRes.hasCustomAvatar, false);

    // Reject invalid binary payload without glTF magic header
    const badRes = await fetch(`${baseUrl}/api/world/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Avatar-Filename': 'fake.vrm' },
      body: Buffer.from('not-a-valid-glb-file'),
    });
    assert.equal(badRes.status, 400);

    // Accept minimal valid GLB v2 binary (glTF header + chunk 0 JSON)
    const glbJsonRaw = Buffer.from(JSON.stringify({ asset: { version: '2.0' } }), 'utf8');
    const glbPad = (4 - (glbJsonRaw.length % 4)) % 4;
    const glbChunk = Buffer.concat([glbJsonRaw, Buffer.alloc(glbPad, 0x20)]);
    const fakeGlb = Buffer.alloc(20 + glbChunk.length);
    fakeGlb.write('glTF', 0, 'ascii');
    fakeGlb.writeUInt32LE(2, 4);
    fakeGlb.writeUInt32LE(fakeGlb.length, 8);
    fakeGlb.writeUInt32LE(glbChunk.length, 12);
    fakeGlb.writeUInt32LE(0x4e4f534a, 16);
    glbChunk.copy(fakeGlb, 20);
    const upRes = await fetch(`${baseUrl}/api/world/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Avatar-Filename': encodeURIComponent('aria-custom.vrm') },
      body: fakeGlb,
    });
    assert.equal(upRes.status, 200);
    const upJson = await upRes.json();
    assert.equal(upJson.ok, true);
    assert.equal(upJson.hasCustomAvatar, true);
    assert.equal(upJson.avatar.format, 'vrm');
    assert.ok(upJson.avatar.url.startsWith('/api/assets/avatar/current'));

    // Download binary matches uploaded payload
    const binRes = await fetch(`${baseUrl}${upJson.avatar.url}`);
    assert.equal(binRes.status, 200);
    assert.equal(binRes.headers.get('content-type'), 'model/gltf-binary');
    const downloaded = Buffer.from(await binRes.arrayBuffer());
    assert.deepEqual(downloaded, fakeGlb);

    // Delete restores default
    const delRes = await (await fetch(`${baseUrl}/api/world/avatar`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })).json();
    assert.equal(delRes.ok, true);
    assert.equal(delRes.hasCustomAvatar, false);
    assert.equal((await fetch(`${baseUrl}/api/assets/avatar/current`)).status, 404);

    // Static serving of vrm-avatar.js & HTML importmap/dropzone hooks
    const vrmModRes = await fetch(`${baseUrl}/vrm-avatar.js`);
    assert.equal(vrmModRes.status, 200);
    assert.match(vrmModRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await vrmModRes.text(), /export async function loadExternalAvatar/);
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /@pixiv\/three-vrm/);
    assert.match(html, /id="avatar-dropzone"/);
    assert.match(html, /id="avatar-file-input"/);
    assert.match(html, /id="btn-avatar-preset"/);
    assert.match(html, /id="btn-avatar-reset"/);
    assert.match(html, /id="btn-face-mirror"/);

    const avatarCtrlRes = await fetch(`${baseUrl}/ui/avatar-controller.js`);
    assert.equal(avatarCtrlRes.status, 200);
    const avatarCtrlJs = await avatarCtrlRes.text();
    assert.match(avatarCtrlJs, /\/api\/world\/avatar\/setup/);
    assert.match(avatarCtrlJs, /127\.0\.0\.1:3399/);
    assert.match(avatarCtrlJs, /\/api\/stream/);

    // Static serving & functional check for pure ESM OpenXR->VRM mapper
    const mapperRes = await fetch(`${baseUrl}/openxr-vrm-mapper.js`);
    assert.equal(mapperRes.status, 200);
    const { mapOpenXrToVrm, createFaceTrackingSmoother } = await import('../src/renderers/web-play/openxr-vrm-mapper.js');
    const mapped = mapOpenXrToVrm({
      blendshapes: { lipCornerPullerL: 0.8, lipCornerPullerR: 0.8, eyesClosedL: 1.0, eyesClosedR: 0.2, jawDrop: 0.6 },
      headPose: { pitch: 1.5, yaw: -2.0, roll: 0.1 },
      confidence: 0.9,
    });
    assert.ok(mapped.expressions.happy > 0.8);
    assert.equal(mapped.expressions.blinkLeft, 1);
    assert.equal(mapped.expressions.blinkRight, 0.2);
    assert.ok(mapped.expressions.aa > 0.5);
    assert.equal(mapped.headPose.pitch, 0.35);
    assert.equal(mapped.headPose.yaw, -0.48);
    const smoother = createFaceTrackingSmoother(14);
    assert.ok(smoother.step(mapped, 0.016).expressions.happy > 0.8);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('avatar-status and avatar-reset CLI subcommands work cleanly and forge script is present', async () => {
  const { execFileSync } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-avatar-cli-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const avatarsDir = path.join(tmpDir, 'avatars');
  const cliPath = path.resolve(import.meta.dirname, '..', 'src', 'cli.js');
  const forgeScript = path.resolve(import.meta.dirname, '..', 'scripts', 'build_aria_vrm.py');

  try {
    assert.equal(fs.existsSync(forgeScript), true);
    assert.match(fs.readFileSync(forgeScript, 'utf8'), /Sendagaya_Shibu\.vrm/);

    const statusEmpty = execFileSync(process.execPath, [cliPath, 'avatar-status', '--db', dbPath], { encoding: 'utf8' });
    assert.match(statusEmpty, /built-in procedural 3D Aria/i);

    fs.mkdirSync(avatarsDir, { recursive: true });
    fs.writeFileSync(path.join(avatarsDir, 'aria.vrm'), Buffer.from('glTF\x02\x00\x00\x00'));
    fs.writeFileSync(
      path.join(avatarsDir, 'avatar.meta.json'),
      JSON.stringify({ filename: 'test.vrm', format: 'vrm', size: 8, uploadedAt: '2026-12-25T00:00:00Z' })
    );

    const statusCustom = execFileSync(process.execPath, [cliPath, 'avatar-status', '--db', dbPath], { encoding: 'utf8' });
    assert.match(statusCustom, /test\.vrm/);

    const resetOut = execFileSync(process.execPath, [cliPath, 'avatar-reset', '--db', dbPath], { encoding: 'utf8' });
    assert.match(resetOut, /Removed custom avatar/i);
    assert.equal(fs.existsSync(path.join(avatarsDir, 'aria.vrm')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('motion-player supports VRM1->VRM0 basis conversion, interpolation, playlist rotation, crossfade, and paused mode', async () => {
  const {
    MOTION_SCHEMA,
    convertVrm1RotToBasis,
    convertVrm1PosToBasis,
    sampleClipPose,
    createMotionPlayer,
  } = await import('../src/renderers/web-play/motion-player.js');

  assert.deepEqual(convertVrm1RotToBasis([0.2, 0.3, -0.4], false), [0.2, 0.3, -0.4]);
  assert.deepEqual(convertVrm1RotToBasis([0.2, 0.3, -0.4], true), [-0.2, 0.3, 0.4]);
  assert.deepEqual(convertVrm1PosToBasis([0.1, -0.02, 0.3], true), [-0.1, -0.02, -0.3]);

  const idleA = {
    schema: MOTION_SCHEMA,
    id: 'idle_a',
    name: 'Idle A',
    category: 'idle',
    loop: true,
    durationSec: 1.0,
    tracks: {
      leftUpperArm: [{ t: 0, r: [0, 0, -1.2] }, { t: 1.0, r: [0, 0, -1.0] }],
    },
    hipsPos: [{ t: 0, p: [0, 0, 0] }, { t: 1.0, p: [0.1, 0, 0] }],
    fingerCurl: [{ t: 0, l: 0.2, r: 0.4 }, { t: 1.0, l: 0.6, r: 0.4 }],
    orbFocus: [{ t: 0, v: 0 }, { t: 1.0, v: 1 }],
  };
  const idleB = {
    schema: MOTION_SCHEMA,
    id: 'idle_b',
    name: 'Idle B',
    category: 'idle',
    loop: true,
    durationSec: 1.0,
    tracks: {
      leftUpperArm: [{ t: 0, r: [0.2, 0, -0.8] }, { t: 1.0, r: [0.2, 0, -0.8] }],
    },
  };
  const emoteWave = {
    schema: MOTION_SCHEMA,
    id: 'emote_wave',
    name: 'Wave',
    category: 'emote',
    loop: false,
    durationSec: 0.5,
    tracks: {
      rightUpperArm: [{ t: 0, r: [0, 0, 1.2] }, { t: 0.5, r: [0, 0, -0.4] }],
    },
    expressionHint: 'success',
  };

  // Smoothstep midpoint check (0.5 -> exact midpoint 0.5)
  const mid1 = sampleClipPose(idleA, 0.5, { isVrm0: false });
  const mid0 = sampleClipPose(idleA, 0.5, { isVrm0: true });
  assert.ok(Math.abs(mid1.bones.leftUpperArm[2] - (-1.1)) < 1e-6);
  assert.ok(Math.abs(mid0.bones.leftUpperArm[2] - 1.1) < 1e-6);
  assert.ok(Math.abs(mid0.hipsPos[0] - (-0.05)) < 1e-6);
  assert.ok(Math.abs(mid1.fingerCurl.left - 0.4) < 1e-6);
  assert.ok(Math.abs(mid1.orbFocus - 0.5) < 1e-6);

  const player = createMotionPlayer({ clips: [idleA, idleB, emoteWave], crossfadeSec: 0.2 });
  assert.equal(player.getState().activeClipId, 'idle_a');

  // Initial sample, then verify paused=true does not advance time
  const s0 = player.sample(0, { isVrm0: false });
  assert.equal(s0.activeClipId, 'idle_a');
  const sPaused = player.sample(0.25, { isVrm0: false }, { paused: true });
  assert.equal(sPaused.clipTime, 0);

  // Advance across full idle_a cycle (5 x 0.2s = 1.0s) -> rotates to idle_b and starts crossfade
  for (let i = 0; i < 5; i++) player.sample(0.2, { isVrm0: false });
  assert.equal(player.getState().activeClipId, 'idle_b');
  assert.equal(player.getState().isCrossfading, true);

  // Next 0.2s completes the crossfade cleanly
  player.sample(0.2, { isVrm0: false });
  assert.equal(player.getState().isCrossfading, false);

  // Play one-shot emote and verify auto-return to idle after duration
  assert.equal(player.play('emote_wave', { once: true }), true);
  assert.equal(player.getState().activeClipId, 'emote_wave');
  const midEmote = player.sample(0.2, { isVrm0: false });
  assert.equal(midEmote.expressionHint, 'success');
  for (let i = 0; i < 3; i++) player.sample(0.2, { isVrm0: false });
  assert.equal(player.getState().activeCategory, 'idle');
});

test('Yongyeon serves motion-player.js, motions/manifest.json, and all curated vrma.json clips', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const modRes = await fetch(`${baseUrl}/motion-player.js`);
    assert.equal(modRes.status, 200);
    assert.match(modRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await modRes.text(), /createMotionPlayer/);

    const mRes = await fetch(`${baseUrl}/motions/manifest.json`);
    assert.equal(mRes.status, 200);
    assert.match(mRes.headers.get('content-type') || '', /application\/json/);
    const manifest = await mRes.json();
    assert.equal(manifest.schema, 'yongyeon.vrma.v1');
    assert.equal(manifest.clips.length, 10);

    const loadedClips = [];
    for (const entry of manifest.clips) {
      const cRes = await fetch(`${baseUrl}/motions/${entry.file}`);
      assert.equal(cRes.status, 200, `Clip ${entry.file} should return 200`);
      const clip = await cRes.json();
      assert.equal(clip.schema, 'yongyeon.vrma.v1');
      assert.equal(clip.id, entry.id);
      assert.ok(clip.tracks && Object.keys(clip.tracks).length >= 10);
      // Guard against inverted VRM 0.x arm signs in canonical VRM 1.0 clips
      if (Array.isArray(clip.tracks.leftUpperArm) && clip.tracks.leftUpperArm[0]) {
        assert.ok(clip.tracks.leftUpperArm[0].r[2] < 0, `${clip.id} leftUpperArm.z at t=0 must be negative (VRM 1.0 arms down)`);
      }
      if (Array.isArray(clip.tracks.rightUpperArm) && clip.tracks.rightUpperArm[0]) {
        assert.ok(clip.tracks.rightUpperArm[0].r[2] > 0, `${clip.id} rightUpperArm.z at t=0 must be positive (VRM 1.0 arms down)`);
      }
      if (Array.isArray(clip.tracks.leftLowerArm) && clip.tracks.leftLowerArm[0]) {
        assert.ok(clip.tracks.leftLowerArm[0].r[1] <= 0, `${clip.id} leftLowerArm.y at t=0 must be <= 0 (forward bend)`);
      }
      if (Array.isArray(clip.tracks.rightLowerArm) && clip.tracks.rightLowerArm[0]) {
        assert.ok(clip.tracks.rightLowerArm[0].r[1] >= 0, `${clip.id} rightLowerArm.y at t=0 must be >= 0 (forward bend)`);
      }
      loadedClips.push(clip);
    }

    const { createMotionPlayer } = await import('../src/renderers/web-play/motion-player.js');
    const player = createMotionPlayer({ clips: loadedClips });
    const idleList = player.getState().idlePlaylist;
    assert.ok(!idleList.includes('idle_pond_sit'), 'idle_pond_sit should not auto-cycle into standing idle playlist');
    const pondSit = loadedClips.find((c) => c.id === 'idle_pond_sit');
    assert.ok(Array.isArray(pondSit?.hipsPos) && pondSit.hipsPos[0]?.p?.[1] < 0, 'idle_pond_sit should use hipsPos with negative Y');
  } finally {
    await srv.close();
  }
});

test('retarget_gnm_motion.py retargets a synthetic GNM 64-joint JSON sequence with foot-grounding clamp', async () => {
  const { spawnSync } = await import('node:child_process');
  const scriptPath = path.resolve(import.meta.dirname, '../scripts/retarget_gnm_motion.py');
  assert.ok(fs.existsSync(scriptPath));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-gnm-retarget-'));
  const inFile = path.join(tmpDir, 'synthetic_gnm.json');
  const outFile = path.join(tmpDir, 'out.vrma.json');
  try {
    fs.writeFileSync(
      inFile,
      JSON.stringify({
        fps: 10,
        frames: [
          {
            joints: {
              pelvis: [0, 0, 0],
              spine1: [0.1, 0, 0],
              l_shoulder: [-0.05, -0.05, -1.2],
              r_shoulder: [-0.05, 0.05, 1.2],
              l_elbow: [0, -0.35, 0],
              r_elbow: [0, 0.35, 0],
            },
            pelvis_offset: [0.02, -0.25, 0.01], // below floor clamp -0.06
            finger_curl: { left: 0.3, right: 0.2 },
          },
          {
            joints: {
              pelvis: [0, 0.05, 0],
              spine1: [0.15, 0, 0],
              l_shoulder: [-0.1, -0.05, -1.1],
              r_shoulder: [-0.1, 0.05, 1.1],
              l_elbow: [0, -0.45, 0],
              r_elbow: [0, 0.45, 0],
            },
            pelvis_offset: [0.0, 0.03, 0.0],
            finger_curl: { left: 0.35, right: 0.15 },
          },
        ],
      }),
      'utf8'
    );
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    const res = spawnSync(
      pyBin,
      [scriptPath, '--input', inFile, '--output', outFile, '--id', 'gnm_test', '--category', 'emote'],
      { encoding: 'utf8' }
    );
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    const clip = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.equal(clip.schema, 'yongyeon.vrma.v1');
    assert.equal(clip.id, 'gnm_test');
    assert.ok(clip.tracks.hips && clip.tracks.spine && clip.tracks.leftUpperArm && clip.tracks.rightLowerArm);
    assert.equal(clip.hipsPos[0].p[1], -0.06, 'pelvis_offset.y should clamp at -0.06');
    assert.equal(clip.hipsPos[1].p[1], 0.03);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Blender 3D landmark/bot/dragon GLBs and 10 motion clips are valid and served with caching headers', async () => {
  const webDir = path.resolve(import.meta.dirname, '../src/renderers/web-play');
  const expectedGlbs = [
    'pavilion.glb',
    'iljumun.glb',
    'pine.glb',
    'tea_set.glb',
    'armillary.glb',
    'aria_dragon_kit.glb',
    'hideout_bot.glb',
    'mirror_stone.glb',
    'lotus.glb',
    'bell_tower.glb',
    'lantern.glb',
    'stone_lantern.glb',
    'obsidian_crag.glb',
    'craft_bench.glb',
    'scroll_rack.glb',
    'spirit_wisp.glb',
    'relic_jade.glb',
  ];
  for (const name of expectedGlbs) {
    const fp = path.join(webDir, 'models', name);
    assert.ok(fs.existsSync(fp), `Missing GLB: ${name}`);
    const buf = fs.readFileSync(fp);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', `${name} must start with glTF magic header`);
    assert.ok(buf.length > 1000 && buf.length < 300_000, `${name} should be lean (got ${buf.length} bytes)`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(webDir, 'motions', 'manifest.json'), 'utf8'));
  assert.equal(manifest.clips.length, 10, 'manifest.json must list 10 clips (6 curated + 4 Blender-authored)');
  const { sampleClipPose } = await import('../src/renderers/web-play/motion-player.js');
  for (const entry of manifest.clips) {
    const clip = JSON.parse(fs.readFileSync(path.join(webDir, 'motions', entry.file), 'utf8'));
    assert.equal(clip.schema, 'yongyeon.vrma.v1');
    const pose = sampleClipPose(clip, Math.min(0.5, clip.durationSec * 0.5));
    assert.ok(pose && typeof pose === 'object', `sampleClipPose must return pose for ${entry.id}`);
  }

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  try {
    for (const name of expectedGlbs) {
      const res = await fetch(`http://127.0.0.1:${port}/models/${name}`);
      assert.equal(res.status, 200, `GET /models/${name} must return 200`);
      assert.equal(res.headers.get('content-type'), 'model/gltf-binary');
      assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
      const ab = await res.arrayBuffer();
      assert.equal(Buffer.from(ab).subarray(0, 4).toString('ascii'), 'glTF');
    }
  } finally {
    await srv.close();
  }
});

test('lipsync-engine maps Korean Hangul Jamo & formant spectra to valid 5-vowel visemes', async () => {
  const {
    textToVisemeTimeline,
    sampleVisemeTimeline,
    computeFormantVisemes,
  } = await import('../src/renderers/web-play/lipsync-engine.js');

  const tl = textToVisemeTimeline('안녕하세요 아리아예요! Hello world~');
  assert.ok(tl.length > 10, 'timeline should contain syllable segments');
  const seen = new Set(tl.map((s) => s.viseme));
  for (const v of ['aa', 'ih', 'ou', 'ee', 'oh']) {
    assert.ok(seen.has(v), `expected viseme ${v} in Korean/English phrase, saw: ${[...seen].join(',')}`);
  }

  const zeroBefore = sampleVisemeTimeline(tl, -0.1);
  assert.equal(zeroBefore.volume, 0);
  const midSample = sampleVisemeTimeline(tl, tl[1].startSec + 0.04);
  assert.ok(midSample.volume > 0 && midSample.volume <= 1);
  const zeroAfter = sampleVisemeTimeline(tl, tl[tl.length - 1].endSec + 0.5);
  assert.equal(zeroAfter.volume, 0);

  // Silence yields zeros
  const silentFreq = new Uint8Array(512);
  const silentTime = new Uint8Array(1024).fill(128);
  const silentOut = computeFormantVisemes(silentFreq, silentTime, 48000);
  assert.equal(silentOut.volume, 0);
  assert.equal(silentOut.aa, 0);

  // Energetic vowel-like spectrum around F1_high (700Hz) yields non-zero aa/volume
  const activeFreq = new Uint8Array(512);
  for (let i = 10; i < 24; i++) activeFreq[i] = 220;
  const activeTime = new Uint8Array(1024);
  for (let i = 0; i < activeTime.length; i++) activeTime[i] = Math.round(128 + 60 * Math.sin(i * 0.25));
  const activeOut = computeFormantVisemes(activeFreq, activeTime, 48000);
  assert.ok(activeOut.volume > 0.2 && activeOut.volume <= 1);
  assert.ok(activeOut.aa > 0 || activeOut.oh > 0 || activeOut.ee > 0);
});

test('live studio parser strips stage tags and HTTP routes enforce isolation & validation', async () => {
  const { parseLiveStudioReply } = await import('../src/embodiment/live-studio.js');
  const { sanitizeSpeechText, pcmToWavBuffer, buildGeminiActingPrompt } = await import('../src/voice/tts-engine.js');

  const fakePcm = Buffer.alloc(4800, 1);
  const wav = pcmToWavBuffer(fakePcm, { sampleRate: 24000 });
  assert.equal(wav.length, 44 + fakePcm.length);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  const actingPrompt = buildGeminiActingPrompt('안녕 **아리아** [emotion:shy]', 'shy');
  assert.match(actingPrompt, /bashful/i);
  assert.ok(!actingPrompt.includes('['), 'acting prompt must strip stage markup');

  const parsed = parseLiveStudioReply(
    '오늘 방송도 반가워! [emotion:shy] [motion:emote_warm_wave] [choices: 귀엽네 | 차 마시자 | 주제 바꿔줘]',
    { mode: 'visual_novel', message: '안녕' }
  );
  assert.equal(parsed.emotion, 'shy');
  assert.equal(parsed.expression, 'shy');
  assert.equal(parsed.motionClip, 'emote_warm_wave');
  assert.equal(parsed.choices.length, 3);
  assert.ok(!parsed.cleanReply.includes('['), 'stage tags must be stripped from reply');
  assert.equal(sanitizeSpeechText('안녕 **아리아** [emotion:happy] https://example.com'), '안녕 아리아');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    const htmlRes = await fetch(`${base}/live`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /아리아 라이브/);

    const ttsStatus = await (await fetch(`${base}/api/voice/status`)).json();
    assert.equal(ttsStatus.ok, true);
    assert.equal(ttsStatus.providers.browserFallback, true);

    const badTts = await fetch(`${base}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '   ' }),
    });
    assert.equal(badTts.status, 400);

    const badOrigin = await fetch(`${base}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ text: 'hello' }),
    });
    assert.equal(badOrigin.status, 403);

    const beforeWorld = await (await fetch(`${base}/api/world/state`)).json();
    const beforeTick = beforeWorld.world.clock.tickSeq;
    const beforeEvents = (await (await fetch(`${base}/api/world/events`)).json()).events.length;

    const liveState0 = await (await fetch(`${base}/api/live/state`)).json();
    assert.equal(liveState0.ok, true);
    assert.equal(liveState0.live.config.idleMonologue, false);

    const legacyCfg = await (await fetch(`${base}/api/live/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'visual_novel' }),
    })).json();
    assert.equal(legacyCfg.live.config.mode, 'broadcast', 'legacy visual_novel mode must normalize to broadcast');

    const cfgRes = await (await fetch(`${base}/api/live/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'study_with_me', backdrop: 'studio_desk', topic: '달빛 차회' }),
    })).json();
    assert.equal(cfgRes.live.config.mode, 'study_with_me');
    assert.equal(cfgRes.live.config.backdrop, 'studio_desk');
    assert.equal(cfgRes.live.config.topic, '달빛 차회');

    const chatRes = await (await fetch(`${base}/api/live/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '따뜻한 차 한 잔 마시자' }),
    })).json();
    assert.equal(chatRes.ok, true);
    assert.ok(chatRes.turn.text.length > 0);
    assert.ok(Array.isArray(chatRes.turn.choices) && chatRes.turn.choices.length >= 2);
    assert.equal(chatRes.turn.motionClip, 'emote_tea_ceremony');

    // STRICT SESSION ISOLATION: sanctuary tickSeq and events MUST be untouched
    const afterWorld = await (await fetch(`${base}/api/world/state`)).json();
    const afterEvents = (await (await fetch(`${base}/api/world/events`)).json()).events.length;
    assert.equal(afterWorld.world.clock.tickSeq, beforeTick, 'live chat must NOT advance sanctuary tickSeq');
    assert.equal(afterEvents, beforeEvents, 'live chat must NOT pollute sanctuary event log');

    const resetRes = await (await fetch(`${base}/api/live/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })).json();
    assert.equal(resetRes.ok, true);
    assert.notEqual(resetRes.live.sessionId, liveState0.live.sessionId, 'reset must rotate isolated sessionId');
    assert.equal(resetRes.live.turns.length, 1);
  } finally {
    await srv.close();
  }
});

test('broadcast pending turns are fenced against reset and concurrent requests', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  const post = (route, body) => fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let entered, release;
  const started = new Promise(r => { entered = r; });
  const delayedReply = new Promise(r => { release = r; });
  let oldSignal;
  srv.bridge.chatInLiveStudio = async (_message, ctx) => {
    oldSignal = ctx.signal;
    entered();
    return delayedReply;
  };
  try {
    const pending = post('/api/live/chat', { message: 'old turn' });
    await started;
    const duplicate = await post('/api/live/chat', { message: 'concurrent turn' });
    assert.equal(duplicate.status, 409);
    const reset = await (await post('/api/live/reset', {})).json();
    assert.equal(oldSignal.aborted, true);
    release({ reply: 'stale reply', choices: [], source: 'fixture' });
    assert.equal((await pending).status, 409);
    const current = await (await post('/api/live/config', {})).json();
    assert.equal(current.live.sessionId, reset.live.sessionId);
    assert.equal(current.live.turns.length, 1);
    assert.equal((await post('/api/live/chat', { isIdleMonologue: true })).status, 409);
  } finally {
    release?.({ reply: 'cleanup' });
    await srv.close();
  }
});

test('TTS selection is explicit and cache separates all normalized synthesis parameters', async () => {
  const { resolveTtsSelection } = await import('../src/voice/tts-engine.js');
  assert.equal(resolveTtsSelection({ text: 'test' }).provider, 'browser:local');
  assert.equal(resolveTtsSelection({ voice: 'edge:ko-KR-SunHiNeural', configuredProvider: 'gemini-tts' }).provider, 'edge-tts');
  assert.equal(resolveTtsSelection({ voice: 'gemini:Leda', configuredProvider: 'custom-url' }).provider, 'gemini-tts');
  const base = { text: 'same', voice: 'edge:ko-KR-SunHiNeural', rate: 1, pitch: 1 };
  const a = resolveTtsSelection(base);
  assert.equal(a.key, resolveTtsSelection({ ...base, rate: '1' }).key);
  assert.notEqual(a.key, resolveTtsSelection({ ...base, rate: 1.1 }).key);
  assert.notEqual(a.key, resolveTtsSelection({ ...base, pitch: 1.1 }).key);
  assert.notEqual(a.key, resolveTtsSelection({ ...base, voice: 'gemini:Leda' }).key);
});

test('cached agent VRM presets are available without mutating custom avatar assignments', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-vrm-presets-'));
  const json = Buffer.from('{"asset":{"version":"2.0"}} ');
  const glb = Buffer.alloc(20 + json.length);
  glb.write('glTF', 0, 'ascii');
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(json.length, 12);
  glb.writeUInt32LE(0x4e4f534a, 16);
  json.copy(glb, 20);
  fs.writeFileSync(path.join(cacheDir, 'claude.vrm'), glb);
  fs.writeFileSync(path.join(cacheDir, 'grok.vrm'), glb);
  fs.writeFileSync(path.join(cacheDir, 'gemini.vrm'), Buffer.from('corrupt'));
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0, agentVrmCacheDir: cacheDir });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    const data = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.deepEqual(Object.keys(data.presets), ['claude', 'grok']);
    const grok = await fetch(base + data.presets.grok.url);
    assert.equal(grok.status, 200);
    assert.deepEqual(Buffer.from(await grok.arrayBuffer()), glb);
    assert.deepEqual(data.avatars, {});
    const file = await fetch(base + data.presets.claude.url);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'model/gltf-binary');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), glb);
    for (const name of ['gemini', 'codex', 'unlisted']) {
      assert.equal((await fetch(base + '/api/assets/avatar/preset/' + name)).status, 404);
    }
    const after = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.deepEqual(after.avatars, {}, 'reading a default asset must not equip/replace a stored custom avatar');
    const save = await fetch(base + '/api/world/agents/test-bot/avatar', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-avatar-filename': 'custom.vrm' }, body: glb });
    assert.equal(save.status, 200);
    const stored = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.ok(stored.avatars['test-bot']?.url);
    assert.ok(stored.presets.claude?.url);
    assert.ok(stored.presets.grok?.url);
    // Remove the test-only cache to simulate a fresh installation, not an
    // operator's real cache. The distributed model must be served directly.
    fs.unlinkSync(path.join(cacheDir, 'grok.vrm'));
    const cold = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.ok(cold.presets.grok?.url);
    const bundled = await fetch(base + cold.presets.grok.url);
    assert.equal(bundled.status, 200);
    const expected = fs.readFileSync(new URL('../examples/mods/ai-companions/assets/grok.vrm', import.meta.url));
    assert.deepEqual(Buffer.from(await bundled.arrayBuffer()), expected);
    const applied = await fetch(base + '/api/world/agents/grok-test/avatar/preset', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({archetype:'grok'}),
    });
    assert.equal(applied.status, 200);
    const assigned = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.ok(assigned.avatars['grok-test']?.url);
    assert.deepEqual(Buffer.from(await (await fetch(base + assigned.avatars['grok-test'].url)).arrayBuffer()), expected);

  } finally {
    await srv.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('external agent VRM animation receives a numeric clock and rejects invalid frames', async () => {
  const { updateAgentAvatarFrame } = await import('../src/renderers/web-play/agent-avatar-frame.js');
  const calls = [];
  const avatar = { update: (...args) => calls.push(args) };
  assert.equal(updateAgentAvatarFrame(avatar, 1 / 60, 1.25, { expression: 'idle' }), true);
  assert.deepEqual(calls, [[1 / 60, 1.25, { expression: 'idle' }]]);
  assert.equal(updateAgentAvatarFrame(avatar, 1 / 60, { elapsed: 1.25 }), false);
  assert.equal(updateAgentAvatarFrame(avatar, NaN, 1.25), false);
  assert.equal(updateAgentAvatarFrame(avatar, 1 / 60, Infinity), false);
  assert.equal(calls.length, 1);
});

test('sanctuary and live voice preferences keep remote selection explicit and use provider availability', async () => {
  const { resolveVoiceParams, isVoiceAvailable } = await import('../src/renderers/web-play/voice-preferences.js');
  assert.equal(resolveVoiceParams().voice, 'browser:local');
  assert.deepEqual(resolveVoiceParams('gemini:Leda'), { voice: 'gemini:Leda', rate: 1, pitch: 1 });
  assert.deepEqual(resolveVoiceParams('edge:ko-KR-SunHiNeural@calm'), { voice: 'edge:ko-KR-SunHiNeural', rate: 0.96, pitch: 1 });
  assert.equal(isVoiceAvailable('browser:local', {}), true);
  assert.equal(isVoiceAvailable('gemini:Leda', {}), false);
  assert.equal(isVoiceAvailable('gemini:Leda', { geminiTts: true }), true);
  assert.equal(isVoiceAvailable('edge:ko-KR-SunHiNeural', { edgeTts: true }), true);
  assert.equal(isVoiceAvailable('unknown', { edgeTts: true }), false);
});

test('custom TTS vendor endpoint reads operator settings and isolates its credential and request protocol', async () => {
  const { buildCustomTtsRequest, readTtsSetting, resolveTtsSelection } = await import('../src/voice/tts-engine.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-custom-tts-'));
  try {
    fs.writeFileSync(path.join(dir, '.env'), [
      'YONGYEON_TTS_URL=http://127.0.0.1:9999/v1/audio/speech',
      'YONGYEON_TTS_PROTOCOL=openai-compatible',
      'YONGYEON_TTS_MODEL=local-voice-model',
      'YONGYEON_TTS_VOICE=voice-a',
      'YONGYEON_TTS_API_KEY=synthetic-test-token',
      'GEMINI_API_KEY=never-forward-this',
    ].join('\n'));
    const env = { BRAIN_HOME: dir, OPENAI_API_KEY: 'also-never-forward' };
    const req = buildCustomTtsRequest('A synthetic test reply.', { rate: 0.9, env });
    assert.deepEqual(req.body, { model: 'local-voice-model', input: 'A synthetic test reply.', voice: 'voice-a', speed: 0.9, response_format: 'wav' });
    assert.equal(req.headers.Authorization, 'Bearer synthetic-test-token');
    assert.equal(readTtsSetting('GEMINI_API_KEY', env), '');
    assert.equal(resolveTtsSelection({ voice: 'browser:local', configuredProvider: 'custom-url' }).provider, 'browser:local');
    const legacy = buildCustomTtsRequest('A reply.', { env: { ...env, YONGYEON_TTS_PROTOCOL: 'generic', YONGYEON_TTS_API_KEY: '' } });
    assert.deepEqual(legacy.body, { input: 'A reply.', text: 'A reply.', voice: 'voice-a', speed: 1 });
    assert.equal(legacy.headers.Authorization, undefined);
    assert.throws(() => buildCustomTtsRequest('x', { env: { ...env, YONGYEON_TTS_URL: 'http://example.invalid/tts' } }), /HTTPS/);
    assert.throws(() => buildCustomTtsRequest('x', { env: { ...env, YONGYEON_TTS_MODEL: '' } }), /model is required/);
    assert.throws(() => buildCustomTtsRequest('x', { env: { ...env, YONGYEON_TTS_PROTOCOL: 'unrecognized' } }), /Unsupported/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

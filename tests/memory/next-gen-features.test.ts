// tests/memory/next-gen-features.test.ts
// Verification Suite for Next-Gen Modules: PNG Card v2/v3, Hybrid RRF Vector Search, /council, and /ingest

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import profileMemory, { ProfileMemoryManager } from '../../src/core/memory/profile-memory.js';
import { setCustomEmbedder } from '../../src/core/memory/vector-index.js';
import {
  createMinimalPngBuffer,
  embedCharaJsonIntoPng,
  extractCharaJsonFromPng,
  saveProfileAvatar,
  getProfileAvatarPath,
  deleteProfileAvatar,
  normalizeImportedCharacterCard,
} from '../../src/modules/character/character-forge.js';
import councilOrchestrator from '../../src/modules/council/index.js';
import inboxIngestor from '../../src/modules/knowledge/inbox-ingestor.js';
import memoryTool from '../../src/agent-tools/memory/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

function buildCompressedItxtChunk(keyword: string, text: string): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const compressed = zlib.deflateSync(Buffer.from(text, 'utf8'));
  const payload = Buffer.concat([
    Buffer.from(keyword, 'latin1'),
    Buffer.from([0, 1, 0, 0, 0]), // null, compFlag=1, compMethod=0, empty lang\0, empty trans\0
    compressed,
  ]);
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const typeBuf = Buffer.from('iTXt', 'ascii');
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, payload])), 0);
  return Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
}

async function testPngCharacterCard() {
  console.log('\n--- 1. Testing PNG Character Card v2/v3 Extraction & Avatar Store ---');
  const basePng = createMinimalPngBuffer();
  const cardV2 = {
    spec: 'chara_card_v2',
    data: {
      name: 'Lyra',
      description: 'Observatory astronomer mapping constellations.',
      personality: 'Curious, serene, lyrical',
      scenario: 'On top of the glass observatory dome at midnight.',
      first_mes: '*Looking up from the brass telescope*\nThe Perseids are peaking tonight.',
      tags: ['astronomy', 'companion'],
    },
  };

  const embeddedPng = embedCharaJsonIntoPng(basePng, cardV2, 'chara');
  const extractedV2 = extractCharaJsonFromPng(embeddedPng);
  assert.strictEqual(extractedV2.spec, 'chara_card_v2');
  assert.strictEqual(extractedV2.data.name, 'Lyra');

  const normalized = normalizeImportedCharacterCard(extractedV2);
  assert.strictEqual(normalized.profileId, 'character-lyra');
  assert.strictEqual(normalized.category, 'persona');
  assert.ok(normalized.greeting?.includes('Perseids'));

  // Test iTXt compressed ccv3 chunk overriding tEXt chara
  const cardV3 = { spec: 'chara_card_v3', data: { name: 'Lyra V3', first_mes: 'Hello V3' } };
  const ccv3Chunk = buildCompressedItxtChunk('ccv3', Buffer.from(JSON.stringify(cardV3)).toString('base64'));
  const iendIdx = embeddedPng.indexOf(Buffer.from('IEND')) - 4;
  const bothPng = Buffer.concat([embeddedPng.subarray(0, iendIdx), ccv3Chunk, embeddedPng.subarray(iendIdx)]);
  const extractedV3 = extractCharaJsonFromPng(bothPng);
  assert.strictEqual(extractedV3.data.name, 'Lyra V3', 'Compressed iTXt ccv3 chunk must take precedence over tEXt chara');

  const tmpId = `character-pngtest-${Date.now()}`;
  const avatarUrl = saveProfileAvatar(tmpId, embeddedPng);
  assert.ok(avatarUrl.includes(`/v1/profiles/${tmpId}/avatar`));
  assert.ok(getProfileAvatarPath(tmpId), 'Avatar file must exist on disk');
  deleteProfileAvatar(tmpId);
  assert.strictEqual(getProfileAvatarPath(tmpId), null, 'Avatar file must clean up properly');
  console.log('  ✔ PNG Character Card tEXt/iTXt parsing, embedding, and avatar storage verified');
}

async function testHybridVectorRrfSearch() {
  console.log('\n--- 2. Testing Hybrid FTS5 + Vector Embedding RRF Search ---');
  const tempDir = path.join(PROJECT_ROOT, '.brain', 'scratch', `test_vec_${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });
  const mgr = new ProfileMemoryManager(tempDir);

  try {
    setCustomEmbedder(async (text: string) => {
      if (/아침|에스프레소|coffee|morning|drink/i.test(text)) return [0.98, 0.1, 0];
      if (/배포|백업|deploy|backup|server/i.test(text)) return [0.05, 0.99, 0];
      return [0.2, 0.2, 0.95];
    });

    const a1 = mgr.upsertAtom({
      scopeId: 'vec-test',
      kind: 'preference',
      content: '매일 아침 진한 에스프레소로 하루를 시작하는 습관',
      importance: 3,
    });
    const a2 = mgr.upsertAtom({
      scopeId: 'vec-test',
      kind: 'fact',
      content: '프로덕션 배포 전에는 반드시 데이터베이스 스냅샷 백업 확인',
      importance: 4,
    });

    const ok1 = await mgr.indexAtomEmbeddingAsync(a1.id);
    const ok2 = await mgr.indexAtomEmbeddingAsync(a2.id);
    assert.strictEqual(ok1 && ok2, true, 'Both atoms must be vector-indexed');

    // Zero lexical overlap between English query "coffee morning habit" and Korean content "에스프레소..."
    const lexOnly = mgr.queryAtoms('vec-test', 'coffee morning habit');
    assert.strictEqual(lexOnly.length, 0, 'Lexical search alone has zero keyword overlap');

    const semHits = await mgr.queryAtomsSemanticAsync('vec-test', 'coffee morning habit', {
      limit: 5,
      touchRecall: false,
    });
    assert.ok(semHits.length >= 1, 'Semantic RRF search must surface vector-similar atom');
    assert.strictEqual(semHits[0].id, a1.id, 'Coffee query must rank morning espresso habit #1 despite zero lexical overlap');
    console.log('  ✔ SQLite BLOB vector indexing & RRF semantic recall verified cleanly');
  } finally {
    setCustomEmbedder(null);
    mgr.close();
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function testCouncilOrchestrator() {
  console.log('\n--- 3. Testing Multi-Profile Council Orchestrator ---');
  const seenStages: string[] = [];

  const engRes = await councilOrchestrator.run('Add rate limiter middleware', {
    mode: 'engineering',
    isolateWorktree: false,
    executeTurn: async (profileId, prompt, stageLabel) => {
      seenStages.push(`${stageLabel}:${profileId}`);
      if (stageLabel === 'architecture') return 'Blueprint: sliding window Map keyed by IP.';
      if (stageLabel === 'implementation') {
        assert.ok(prompt.includes('sliding window Map'), 'Developer stage must receive Architect blueprint');
        return 'Implemented limiter with 429 Retry-After headers.';
      }
      assert.ok(prompt.includes('429 Retry-After'), 'Reviewer stage must receive Developer output');
      return 'Approved: zero memory leaks and clean boundary checks.';
    },
  });

  assert.strictEqual(engRes.mode, 'engineering');
  assert.deepStrictEqual(seenStages, ['architecture:architect', 'implementation:developer', 'review:reviewer']);
  assert.ok(engRes.summary.includes('Approved'));

  const rtRes = await councilOrchestrator.run('Late-night tea & alchemy talk', {
    mode: 'roundtable',
    profiles: ['character-bori', 'character-elena'],
    rounds: 2,
    executeTurn: async (profileId, prompt, stage) => {
      if (profileId === 'character-elena' && stage === 'round-2') {
        assert.ok(prompt.includes('chamomile tea'), 'Later speaker round must receive accumulating roundtable transcript');
      }
      return profileId === 'character-bori' ? 'Would you like chamomile tea tonight?' : 'Cham-what? Sounds cozy!';
    },
  });
  assert.strictEqual(rtRes.turns.length, 4, '2 speakers * 2 rounds must produce 4 turns');
  console.log('  ✔ Council engineering handoff & multi-persona roundtable verified');
}

async function testInboxIngestor() {
  console.log('\n--- 4. Testing Knowledge Inbox Watcher & ingestKnowledgeAsync ---');
  const tempRoot = path.join(PROJECT_ROOT, '.brain', 'scratch', `test_inbox_${Date.now()}`);
  const tempInbox = path.join(tempRoot, 'inbox');
  const origStorageDir = (profileMemory as any).storageDir;
  profileMemory.close();
  (profileMemory as any).storageDir = tempRoot;
  (profileMemory as any).cache.clear();
  fs.mkdirSync(tempInbox, { recursive: true });

  try {
    fs.writeFileSync(
      path.join(tempInbox, 'deploy-notes.md'),
      '# Release Checklist\n- Always run pnpm run typecheck before staging changes.\n- Verify SQLite WAL checkpoint integrity after migrations.\n',
      'utf8'
    );

    const scan1 = await inboxIngestor.scanInboxAsync({
      inboxDir: tempInbox,
      scopeId: 'inbox-scope',
      moveProcessed: true,
    });
    assert.strictEqual(scan1.scanned, 1);
    assert.strictEqual(scan1.ingested, 1);
    assert.ok(scan1.files[0].atomsAdded >= 2, 'Markdown bullets must become structured MemoryAtoms');
    assert.strictEqual(fs.existsSync(path.join(tempInbox, 'deploy-notes.md')), false, 'Processed file should move to .processed');

    const hits = profileMemory.queryAtoms('inbox-scope', 'typecheck WAL', { touchRecall: false });
    assert.ok(hits.length >= 1, 'Ingested inbox rules must be immediately queryable via queryAtoms');

    const toolRes = await memoryTool.ingestKnowledgeAsync(
      '- Prefer atomic writes via writeJsonAtomic across all persistent stores.',
      'inbox-scope',
      'software-engineering'
    );
    assert.strictEqual(toolRes.success, true);
    assert.ok(toolRes.atomsAdded >= 1);
    console.log('  ✔ Inbox scanning, archival move, and ingestKnowledgeAsync tool verified');
  } finally {
    profileMemory.close();
    (profileMemory as any).storageDir = origStorageDir;
    (profileMemory as any).cache.clear();
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

async function main() {
  console.log('========================================================');
  console.log('🚀 Next-Gen Brain Capabilities Verification (4/4)');
  console.log('========================================================');
  await testPngCharacterCard();
  await testHybridVectorRrfSearch();
  await testCouncilOrchestrator();
  await testInboxIngestor();
  console.log('\n🎉 ALL NEXT-GEN CAPABILITY TESTS PASSED (4/4)!\n');
}

main().catch((err) => {
  console.error('\n❌ Next-gen test failed:', err);
  process.exit(1);
});

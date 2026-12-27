import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProfileMemoryManager } from '../../src/core/memory/profile-memory.js';
import { resolveEmbeddingSelection, requestEmbedding } from '../../src/core/memory/vector-index.js';

const credentials = { googleKey: 'mock-google', openaiKey: 'mock-openai' };

test('explicit Ollama and OpenAI selection override Google credentials; unsupported modes fail closed', () => {
  const local = resolveEmbeddingSelection({ ...credentials, provider: 'ollama' });
  assert.equal(local?.provider, 'ollama');
  assert.equal(local?.apiKey, undefined);
  assert.match(local?.space || '', /^ollama:/);
  const openai = resolveEmbeddingSelection({ ...credentials, provider: 'openai' });
  assert.equal(openai?.provider, 'openai');
  assert.equal(openai?.space, 'openai:text-embedding-3-small');
  assert.equal(resolveEmbeddingSelection({ ...credentials, provider: 'none' }), null);
  assert.equal(resolveEmbeddingSelection({ ...credentials, provider: 'local', ollamaBaseUrl: 'https://remote.example' }), null);
  assert.equal(resolveEmbeddingSelection({ ...credentials, provider: 'local', ollamaBaseUrl: 'http://127.0.0.1:11434' })?.provider, 'ollama');
  assert.equal(resolveEmbeddingSelection({ ...credentials, provider: 'unknown' }), null);
  assert.equal(resolveEmbeddingSelection({ googleKey: 'mock-google', provider: 'openai' }), null);
  assert.equal(resolveEmbeddingSelection({ ...credentials, provider: 'gemini' })?.provider, 'google');
  const google = resolveEmbeddingSelection({ googleKey: 'mock-google' });
  assert.equal(google?.provider, 'google');
  assert.equal(google?.model, 'gemini-embedding-001');
  assert.equal(google?.space, 'google:gemini-embedding-001');
  assert.equal(resolveEmbeddingSelection(credentials), null, 'multiple cloud credentials require a provider selection');
});

test('selected embedding adapter issues exactly one mock request; failure does not spill to another provider', async () => {
  for (const provider of ['ollama', 'openai', 'google']) {
    const selection = resolveEmbeddingSelection({ ...credentials, provider })!;
    const requests: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      requests.push(String(input));
      assert.equal(init?.redirect, 'error');
      const headers = new Headers(init?.headers);
      if (provider === 'ollama') {
        assert.equal(headers.has('Authorization'), false);
        assert.equal(headers.has('x-goog-api-key'), false);
      }
      if (provider === 'openai') {
        assert.equal(headers.get('Authorization'), 'Bearer mock-openai');
        assert.equal(headers.has('x-goog-api-key'), false);
      }
      return new Response(null, { status: 503 });
    };
    assert.equal(await requestEmbedding(selection, 'fixture only', mockFetch), null);
    assert.deepEqual(requests, [selection.endpoint]);
  }
  const local = resolveEmbeddingSelection({ ...credentials, provider: 'ollama' })!;
  const embedded = await requestEmbedding(local, 'fixture only', async () =>
    new Response(JSON.stringify({ embedding: [1, 0.5] })));
  assert.equal(embedded?.model, local.space);
  assert.deepEqual(Array.from(embedded?.vector || []), [1, 0.5]);
});

test('equal-dimensional embeddings from distinct models are excluded from semantic hits, preserving atoms', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-embedding-space-test-'));
  const mgr = new ProfileMemoryManager(tempDir);
  try {
    const a = mgr.upsertAtom({ scopeId: 'embedding-test', kind: 'fact', content: 'alpha fixture', importance: 3 });
    const b = mgr.upsertAtom({ scopeId: 'embedding-test', kind: 'fact', content: 'beta fixture', importance: 3 });
    const old = mgr.upsertAtom({ scopeId: 'embedding-test', kind: 'fact', content: 'gamma fixture', importance: 3 });
    mgr.setAtomVector(a.id, 'embedding-test', [1, 0], 'openai:model-a');
    mgr.setAtomVector(b.id, 'embedding-test', [1, 0], 'google:model-b');
    mgr.setAtomVector(old.id, 'embedding-test', [1, 0], 'model-a'); // historical unqualified name
    const hits = await mgr.queryAtomsSemanticAsync('embedding-test', '', {
      queryVector: [1, 0], queryVectorModel: 'openai:model-a', touchRecall: false,
    });
    assert.deepEqual(hits.map(hit => hit.id), [a.id]);
    const retained = mgr.queryAtoms('embedding-test', '', { limit: 10, touchRecall: false });
    assert.ok(retained.some(atom => atom.id === b.id));
    assert.ok(retained.some(atom => atom.id === old.id));
    mgr.setAtomVector(old.id, 'embedding-test', [1, 0], 'openai:model-a');
    const reindexed = await mgr.queryAtomsSemanticAsync('embedding-test', '', {
      queryVector: [1, 0], queryVectorModel: 'openai:model-a', touchRecall: false,
    });
    assert.equal(reindexed.length, 2);
    assert.ok(reindexed.some(hit => hit.id === old.id));
  } finally {
    mgr.close();
    const resolved = path.resolve(tempDir);
    const root = path.resolve(os.tmpdir());
    assert.equal(path.dirname(resolved), root);
    assert.ok(path.basename(resolved).startsWith('brain-embedding-space-test-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  }
});

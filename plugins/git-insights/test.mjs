import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeCommitStreams } from './index.js';

test('git-insights detects hotspots and coupled file pairs', () => {
  const sample = [
    '---COMMIT---',
    'src/a.ts',
    'src/b.ts',
    '---COMMIT---',
    'src/a.ts',
    'src/b.ts',
    'src/c.ts',
    '---COMMIT---',
    'src/a.ts',
  ].join('\n');

  const res = analyzeCommitStreams(sample);
  assert.equal(res.commitsAnalyzed, 3);
  assert.equal(res.hotspots[0].file, 'src/a.ts');
  assert.equal(res.hotspots[0].touches, 3);
  assert.equal(res.coupledPairs[0].pair, 'src/a.ts <-> src/b.ts');
  assert.equal(res.coupledPairs[0].coChanges, 2);
});

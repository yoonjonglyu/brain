import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import plugin from './index.js';

test('markdown-vault indexes wikilinks, backlinks, tags, orphans, and broken links', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-md-vault-'));
  try {
    fs.writeFileSync(
      path.join(tmp, 'Index.md'),
      '---\ntitle: Home Index\ntags: [hub, project]\n---\nWelcome to [[Architecture]] and [[MissingNote]]. #brain\n'
    );
    fs.writeFileSync(
      path.join(tmp, 'Architecture.md'),
      '# Architecture\nLinks back to [[Index]]. #design\n'
    );
    fs.writeFileSync(
      path.join(tmp, 'Orphan.md'),
      '# Lonely Note\nNo links here.\n'
    );

    const exec = plugin.tools[0].execute;
    const summary = await exec.indexVaultAsync({ rootDir: tmp });
    assert.equal(summary.totalNotes, 3);
    assert.equal(summary.totalBrokenLinks, 1);
    assert.equal(summary.totalOrphans, 1);

    const backlinks = await exec.getBacklinksAsync({ rootDir: tmp, noteName: 'Architecture' });
    assert.equal(backlinks.found, true);
    assert.equal(backlinks.backlinks.length, 1);
    assert.equal(backlinks.backlinks[0].from, 'Index.md');

    const search = await exec.searchNotesAsync({ rootDir: tmp, tag: 'brain' });
    assert.equal(search.count, 1);
    assert.equal(search.matches[0].relPath, 'Index.md');

    const health = await exec.findBrokenAndOrphanLinksAsync({ rootDir: tmp });
    assert.equal(health.brokenLinks[0].missingTarget, 'MissingNote');
    assert.deepEqual(health.orphanNotes, ['Orphan.md']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

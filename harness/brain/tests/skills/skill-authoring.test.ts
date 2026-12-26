// tests/skills/skill-authoring.test.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { test } from 'node:test';
import PATHS from '../../src/infra/paths.js';
import skillLoader from '../../src/core/skills/skill-loader.js';
import skillTool from '../../src/agent-tools/skill/index.js';
import rsiOverlayManager from '../../src/modules/rsi/overlay-manager.js';

test('createSkillAsync guards against silent overwrite and read-only project scope', async () => {
  const slug = `test-guard-${Date.now()}`;
  try {
    const projectBlocked = await skillTool.createSkillAsync(
      slug,
      'Should not write to package project skills',
      '# Steps\n1. Test',
      ['file'],
      [slug],
      'project'
    );
    assert.strictEqual(projectBlocked.success, false);
    assert.match(String(projectBlocked.error || ''), /read-only/i);

    const first = await skillTool.createSkillAsync(
      slug,
      'Desc with "quotes" and \\backslash\nand newline',
      '# Workflow\n1. Step one',
      'file, shell' as any,
      'alpha, beta' as any,
      'local'
    );
    assert.strictEqual(first.success, true, first.error);

    const dup = await skillTool.createSkillAsync(
      slug,
      'Duplicate attempt',
      '# Overwrite blocked',
      ['file'],
      [slug],
      'local'
    );
    assert.strictEqual(dup.success, false, 'createSkillAsync must block silent overwrite by default');

    const forced = await skillTool.createSkillAsync(
      slug,
      'Intentional overwrite',
      '# Overwrite allowed',
      ['file'],
      [slug],
      'local',
      true
    );
    assert.strictEqual(forced.success, true, 'overwrite: true must allow explicit overwrite');
  } finally {
    await skillTool.removeSkillAsync(slug, 'local').catch(() => {});
  }
});

test('YAML escaping, custom metadata preservation, string tools/tags, and patchSkillAsync remain stable across edits', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-skill-yaml-'));
  const origDiscovery = skillLoader.discoveryPaths;
  try {
    const slug = 'yaml-roundtrip-skill';
    const seededDir = path.join(tempRoot, slug);
    fs.mkdirSync(seededDir, { recursive: true });
    fs.writeFileSync(
      path.join(seededDir, 'SKILL.md'),
      [
        '---',
        `name: ${slug}`,
        'description: "Initial \\"quoted\\" desc\\nSecond line"',
        'version: 1.0.0',
        'tools: [file, shell]',
        'tags: [alpha, "beta, gamma"]',
        'author: aria-harness',
        'license: MIT',
        '---',
        '',
        '# Instructions',
        'Step A: Inspect logs',
        'Step B: Verify',
        '',
      ].join('\n'),
      'utf8'
    );

    skillLoader.discoveryPaths = [tempRoot];
    skillLoader.reload();

    const loaded1 = skillLoader.getSkill(slug);
    assert.ok(loaded1);
    assert.strictEqual(loaded1.description, 'Initial "quoted" desc\nSecond line');
    assert.deepStrictEqual(loaded1.tags, ['alpha', 'beta, gamma']);
    assert.strictEqual(loaded1.extraMetadata?.author, 'aria-harness');
    assert.strictEqual(loaded1.extraMetadata?.license, 'MIT');

    // Repeated updates must NOT multiply backslashes or drop extraMetadata or ignore comma strings
    const up1 = await skillTool.updateSkillAsync(
      slug,
      '',
      'Updated "double" desc\nLine 2',
      'file, editor, memory' as any,
      'tag1, tag2' as any
    );
    assert.strictEqual(up1.success, true, up1.error);
    assert.strictEqual(up1.version, '1.0.1');

    const up2 = await skillTool.updateSkillAsync(slug, '# Instructions\nStep A: Inspect logs\nStep B: Verify v2');
    assert.strictEqual(up2.success, true, up2.error);
    assert.strictEqual(up2.version, '1.0.2');

    const reloaded = skillLoader.getSkill(slug)!;
    assert.strictEqual(reloaded.description, 'Updated "double" desc\nLine 2');
    assert.deepStrictEqual(reloaded.tools, ['file', 'editor', 'memory']);
    assert.deepStrictEqual(reloaded.tags, ['tag1', 'tag2']);
    assert.strictEqual(reloaded.extraMetadata?.author, 'aria-harness');
    assert.strictEqual(reloaded.extraMetadata?.license, 'MIT');

    // patchSkillAsync replace & append
    const patched = await skillTool.patchSkillAsync(slug, 'Step A: Inspect logs', 'Step A: Inspect telemetry', 'replace');
    assert.strictEqual(patched.success, true, patched.error);
    assert.strictEqual(patched.version, '1.0.3');

    const appended = await skillTool.patchSkillAsync(slug, '', 'Step C: Done', 'append');
    assert.strictEqual(appended.success, true, appended.error);
    assert.strictEqual(appended.version, '1.0.4');

    const afterPatch = skillLoader.getSkill(slug)!;
    assert.ok(afterPatch.instructions.includes('Step A: Inspect telemetry'));
    assert.ok(afterPatch.instructions.includes('Step C: Done'));
  } finally {
    skillLoader.discoveryPaths = origDiscovery;
    skillLoader.reload();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Project skill shadowing preserves scripts/ and references/, and reference/script/validation APIs work cleanly', async () => {
  const shadowDir = path.join(PATHS.skills.local, 'grounded-citations');
  const slug = `asset-lifecycle-${Date.now()}`;
  try {
    // 1. Orphan script write without parent skill must fail
    const orphanRes = await skillTool.writeSkillScriptAsync('nonexistent-orphan-skill', 'helper.js', 'console.log(1);');
    assert.strictEqual(orphanRes.success, false);

    // 2. Shadowing a real built-in project skill (grounded-citations) must preserve its bundled scripts & references
    const orig = skillLoader.getSkill('grounded-citations');
    assert.ok(orig, 'grounded-citations project skill must exist');
    assert.ok((orig.scripts || []).length > 0, 'grounded-citations must have bundled scripts');
    assert.ok((orig.references || []).length > 0, 'grounded-citations must have bundled references');

    const shadowedUpdate = await skillTool.updateSkillAsync(
      'grounded-citations',
      `${orig.instructions}\n\n<!-- Customized note in overlay test -->`
    );
    assert.strictEqual(shadowedUpdate.success, true, shadowedUpdate.error);
    assert.strictEqual(shadowedUpdate.shadowedFromProject, true);

    const shadowed = skillLoader.getSkill('grounded-citations')!;
    assert.strictEqual(path.resolve(shadowed.skillDir), path.resolve(shadowDir));
    for (const sName of orig.scripts || []) {
      assert.ok((shadowed.scripts || []).includes(sName), `Shadowed skill lost script '${sName}'`);
    }
    for (const rName of orig.references || []) {
      assert.ok((shadowed.references || []).includes(rName), `Shadowed skill lost reference '${rName}'`);
    }

    // 3. References, validation, deletion, and scripts/references mtime fingerprinting
    const created = await skillTool.createSkillAsync(
      slug,
      'Reference & asset lifecycle test skill',
      '# Steps\n1. Check reference',
      ['file', 'nonexistent_custom_tool'],
      [slug],
      'local'
    );
    assert.strictEqual(created.success, true);
    assert.ok(Array.isArray(created.warnings) && created.warnings.some((w: string) => w.includes('nonexistent_custom_tool')));

    const refWrite = await skillTool.writeSkillReferenceAsync(slug, 'guide.md', '# Guide\nUse `--json` flag.');
    assert.strictEqual(refWrite.success, true, refWrite.error);

    // Direct external write inside references/ should trigger ensureFresh() via asset mtime fingerprint
    const refDirectPath = path.join(PATHS.skills.local, slug, 'references', 'extra.txt');
    fs.writeFileSync(refDirectPath, 'extra ref content', 'utf8');
    skillLoader.ensureFresh();
    const afterDirect = skillLoader.getSkill(slug)!;
    assert.ok((afterDirect.references || []).includes('extra.txt'), 'ensureFresh() must detect new files inside references/');

    // Throttled ensureFresh() skips rescanning within minIntervalMs; force: true bypasses the throttle immediately
    const refThrottledPath = path.join(PATHS.skills.local, slug, 'references', 'throttled.txt');
    fs.writeFileSync(refThrottledPath, 'throttled content', 'utf8');
    skillLoader.ensureFresh({ minIntervalMs: 5000 });
    assert.ok(!(skillLoader.getSkill(slug)?.references || []).includes('throttled.txt'), 'ensureFresh(minIntervalMs) must skip rescan inside TTL window');
    skillLoader.ensureFresh({ force: true });
    assert.ok((skillLoader.getSkill(slug)?.references || []).includes('throttled.txt'), 'ensureFresh({ force: true }) must bypass throttle immediately');

    const refRead = await skillTool.readSkillReferenceAsync(slug, 'guide.md');
    assert.strictEqual(refRead.success, true);
    assert.ok(refRead.content.includes('Use `--json` flag.'));

    const valRes = await skillTool.validateSkillAsync(slug);
    assert.strictEqual(valRes.success, true);
    assert.ok(valRes.warnings.some((w: string) => w.includes('nonexistent_custom_tool')));

    const delRes = await skillTool.deleteSkillAssetAsync(slug, 'reference', 'guide.md');
    assert.strictEqual(delRes.success, true, delRes.error);
    assert.ok(!(skillLoader.getSkill(slug)?.references || []).includes('guide.md'));
  } finally {
    if (fs.existsSync(shadowDir)) {
      fs.rmSync(shadowDir, { recursive: true, force: true });
    }
    await skillTool.removeSkillAsync(slug, 'local').catch(() => {});
    skillLoader.reload();
  }
});

test('RsiOverlayManager copies sibling scripts/references when promoting a single-file skill overlay', async () => {
  const tmpWorktree = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-wt-'));
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-home-'));
  try {
    const srcSkillDir = path.join(tmpWorktree, 'skills', 'demo-skill');
    fs.mkdirSync(path.join(srcSkillDir, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(srcSkillDir, 'references'), { recursive: true });
    fs.writeFileSync(
      path.join(srcSkillDir, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: "RSI skill"\nversion: 1.0.1\ntools: [file]\ntags: [demo]\n---\n\nBody\n',
      'utf8'
    );
    fs.writeFileSync(path.join(srcSkillDir, 'scripts', 'run.py'), 'print("ok")\n', 'utf8');
    fs.writeFileSync(path.join(srcSkillDir, 'references', 'notes.md'), '# Notes\n', 'utf8');

    const res = await rsiOverlayManager.applyTier2Overlay({
      worktreePath: tmpWorktree,
      changedFiles: ['skills/demo-skill/SKILL.md'],
      userHome: tmpHome,
    });
    assert.strictEqual(res.success, true, res.message);
    assert.ok(fs.existsSync(path.join(tmpHome, 'skills', 'demo-skill', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(tmpHome, 'skills', 'demo-skill', 'scripts', 'run.py')));
    assert.ok(fs.existsSync(path.join(tmpHome, 'skills', 'demo-skill', 'references', 'notes.md')));
  } finally {
    fs.rmSync(tmpWorktree, { recursive: true, force: true });
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

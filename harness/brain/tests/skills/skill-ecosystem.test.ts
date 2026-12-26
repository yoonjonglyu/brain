// tests/skills/skill-ecosystem.test.ts
// Antigravity & Claude Code compatible standard Skill ecosystem and JIT prompt assembly integration tests

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import skillLoader from '../../src/core/skills/skill-loader.js';
import contextRouter from '../../src/core/context/context-router.js';
import promptBook from '../../src/prompts/index.js';
import budget from '../../src/core/context/budget.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Skill Ecosystem & JIT Prompt Assembly Verification...\n');

  // ── 1. SkillLoader Discovery & Parsing Verification ────────────────────────
  console.log('▶ 1. Testing SkillLoader Discovery & YAML Frontmatter Parsing...');
  {
    const skills = skillLoader.listSkills();
    console.log(`     • Discovered skills: [${skills.map((s) => s.name).join(', ')}]`);
    assert.ok(skills.length >= 5, 'Should discover at least 5 standard skills');

    const gitSkill = skillLoader.getSkill('git-workflow');
    assert.ok(gitSkill, 'git-workflow skill must exist');
    assert.strictEqual(gitSkill.name, 'git-workflow');
    assert.ok(gitSkill.tools.includes('git'), 'git-workflow should declare git tool');
    assert.ok(gitSkill.instructions.includes('Conventional Commits'), 'Should parse body markdown instructions');

    const codeEditSkill = skillLoader.getSkill('code-edit');
    assert.ok(codeEditSkill, 'code-edit skill must exist');
    assert.ok(codeEditSkill.instructions.includes('replaceInFileAsync'), 'Should contain patching workflow');

    console.log('  ✅ SkillLoader discovery and YAML parsing verified');
  }

  // ── 2. Natural-Language Query JIT Skill Matching Verification ──────────────
  console.log('\n▶ 2. Testing JIT Skill Matching from Natural Queries...');
  {
    const match1 = skillLoader.matchSkill('Create a git branch and check the commit log');
    assert.ok(match1, 'Git query must match a skill');
    assert.strictEqual(match1.name, 'git-workflow');

    const match2 = skillLoader.matchSkill('Run system diagnostics to check if port 8080 is open');
    assert.ok(match2, 'System query must match system-diagnostics');
    assert.strictEqual(match2.name, 'system-diagnostics');

    const match3 = skillLoader.matchSkill('[plan] Redesign authentication system from scratch');
    assert.ok(match3, 'Plan request must match task-planner');
    assert.strictEqual(match3.name, 'task-planner');

    console.log('  ✅ JIT skill natural query matching verified');
  }

  // ── 3. Explicit Skill Tag Routing Verification ─────────────────────────────
  console.log('\n▶ 3. Testing Explicit Skill Tag Routing [skill:name]...');
  {
    const explicit = skillLoader.matchSkill('[skill:code-review] Please review this function for security');
    assert.ok(explicit, 'Explicit skill tag should be recognized');
    assert.strictEqual(explicit.name, 'code-review');

    const routePlan = contextRouter.route('[skill:code-review] Please review this function for security', {});
    assert.strictEqual(routePlan.activeSkill?.name, 'code-review');
    console.log('  ✅ Explicit skill tag routing verified');
  }

  // ── 4. Pull-First Skill Discovery & Explicit / Hydrated Assembly ─────────
  console.log('\n▶ 4. Testing Pull-First Skill Catalog & Explicit/Hydrated Injection in PromptBook...');
  {
    // Unsolicited prompt must NOT force-push guessed SKILL.md; it gives the LLM the catalog to pull from
    const catalogOnly = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'Write a git commit message', {});
    assert.ok(!catalogOnly.user.includes('<active_skill') && !catalogOnly.system.includes('<active_skill'), 'Unsolicited prompt must not guess-push active_skill');
    assert.ok(catalogOnly.user.includes('<pull_catalog>') && catalogOnly.user.includes('<skills via='), 'Prompt must expose <pull_catalog><skills> for LLM pull decision');
    assert.ok(catalogOnly.user.includes('<s name="git-workflow"'), 'Catalog must list git-workflow for LLM pull');

    // Explicit [skill:git-workflow] or hydrated skill injects workflow instructions cleanly
    const rendered = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '[skill:git-workflow] Write a git commit message', {});
    assert.ok(rendered.user.includes('<active_skill name="git-workflow"'), 'Explicit skill prompt must include <active_skill>');
    assert.ok(rendered.user.includes('<workflow_instructions>'), 'Must include <workflow_instructions>');
    assert.ok(rendered.user.includes('Conventional Commits'), 'Must inject SKILL.md instruction body');

    // Verify inactive skills catalog excludes active skill
    assert.ok(rendered.user.includes('<pull_catalog>') && rendered.user.includes('<skills via='), 'Must include <pull_catalog><skills>');
    assert.ok(rendered.user.includes('<s name="code-edit"'), 'Catalog must list inactive skills');
    assert.ok(!rendered.user.includes('<s name="git-workflow"'), 'Catalog must NOT duplicate the active skill');

    // Verify token budget
    const tokenCount = budget.estimateTokens(rendered.system + rendered.user);
    console.log(`     • Assembled Prompt Tokens: ${tokenCount} (Soft-Budget: 3,500)`);
    assert.ok(tokenCount < 3500, 'Assembled prompt must remain within Soft-Budget');

    // Verify hydrateToolsAsync + SSOT compact response + namespace.fn partial hydration
    const { hydrateToolsAsync } = await import('../../src/agent-tools/skill/index.js');
    const hydRes = await hydrateToolsAsync(['cron', 'web']);
    assert.strictEqual(hydRes.success, true);
    assert.ok(hydRes.hydrated.includes('cron') && hydRes.hydrated.includes('web'));
    assert.strictEqual(hydRes.schemas, undefined, 'hydrateToolsAsync must NOT duplicate full schemas (SSOT is <skill_library>)');
    assert.ok(Array.isArray(hydRes.functions) && hydRes.functions.length >= 2, 'hydrateToolsAsync must return compact function name list');
    assert.ok(typeof hydRes.message === 'string' && !hydRes.message.includes('\n'), 'hydrateToolsAsync message must be a 1-line summary');

    const partialRes = await hydrateToolsAsync(['web.searchWebAsync', 'cron.scheduleCronAsync']);
    assert.strictEqual(partialRes.success, true);
    assert.deepStrictEqual(partialRes.hydrated, ['web.searchWebAsync', 'cron.scheduleCronAsync']);
    assert.deepStrictEqual(partialRes.functions, ['web.searchWebAsync', 'cron.scheduleCronAsync']);
    const missingRes = await hydrateToolsAsync(['web.nonexistentTool']);
    assert.strictEqual(missingRes.success, false, 'Unknown function must not be mounted');
    assert.deepStrictEqual(missingRes.missing, ['web.nonexistentTool']);

    console.log('  ✅ Pull-First skill catalog, explicit/hydrated SKILL.md injection & hydrateToolsAsync verified');
  }

  // ── 5. Compact Mode Catalog & Pull Index Verification ────────────────────
  console.log('\n▶ 5. Testing Compact Mode Catalog Exposure...');
  {
    const renderedCompact = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'Arbitrary user query', {
      compactMode: true,
    });

    assert.ok(!renderedCompact.user.includes('<active_skill') && !renderedCompact.system.includes('<active_skill'), 'Should not force-inject active_skill when none matched');
    assert.ok(renderedCompact.user.includes('<pull_catalog>') && renderedCompact.user.includes('<skills via='), 'Compact mode must still expose skill catalog for LLM pull');
    assert.ok(renderedCompact.user.includes('<memory via='), 'Pull mode must expose <memory> index inside <pull_catalog>');
    console.log('  ✅ Compact mode Pull-First catalog & knowledge index verified');
  }

  // ── 6. Exhaustive SKILL.md Schema & Tool Alignment Audit ───────────────────
  console.log('\n▶ 6. Validating All Registered SKILL.md Manifests & Brain Tool Alignment...');
  {
    const VALID_TOOLS = new Set(
      fs
        .readdirSync(path.join(process.cwd(), 'src', 'agent-tools'), { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(process.cwd(), 'src', 'agent-tools', d.name, 'skill.json')))
        .map((d) => d.name)
    );
    const FORBIDDEN_PATTERNS = [
      'sidecar://',
      'write_to_file',
      '<tool_name>',
      'kanban_',
      ['80910', '68428'].join(''),
    ];
    const allSkills = skillLoader.listSkills();
    assert.ok(allSkills.length >= 13, `Expected at least 13 clean skills, got ${allSkills.length}`);

    for (const s of allSkills) {
      assert.ok(s.name && s.name.trim().length > 0, 'Skill must have non-empty name');
      assert.ok(s.description && s.description.trim().length > 5, `Skill ${s.name} must have description`);
      assert.ok(!s.description.startsWith('>') && !s.description.startsWith('|'), `Skill ${s.name} description failed multi-line YAML parse`);
      assert.ok(Array.isArray(s.tags) && s.tags.length > 0, `Skill ${s.name} must have non-empty tags array`);
      assert.ok(s.instructions && s.instructions.trim().length > 20, `Skill ${s.name} must have instructions`);

      for (const t of s.tools || []) {
        assert.ok(VALID_TOOLS.has(t), `Skill ${s.name} declares unknown/foreign tool "${t}"`);
      }

      for (const pat of FORBIDDEN_PATTERNS) {
        assert.ok(!s.instructions.includes(pat), `Skill ${s.name} contains forbidden foreign/hardcoded pattern "${pat}"`);
      }
    }
    console.log(`  ✅ Verified ${allSkills.length} clean Brain Agent v2.0 skills with zero foreign tool pollution.`);
  }

  console.log('\n🎉 [Success] All Skill Ecosystem & JIT Prompt Assembly tests passed 100% cleanly!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

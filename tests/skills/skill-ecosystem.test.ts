// tests/skills/skill-ecosystem.test.ts
// Antigravity & Claude Code 호환 표준 Skill 생태계 및 프롬프트 JIT 조립 통합 테스트

import assert from 'assert';
import skillLoader from '../../src/core/skills/skill-loader.js';
import contextRouter from '../../src/core/context/context-router.js';
import promptBook from '../../src/prompts/index.js';
import budget from '../../src/core/context/budget.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Skill Ecosystem & JIT Prompt Assembly Verification...\n');

  // ── 1. SkillLoader 탐색 및 파싱 검증 ─────────────────────────────────────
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

  // ── 2. 자연어 질의 기반 JIT 스킬 매칭 검증 ──────────────────────────────
  console.log('\n▶ 2. Testing JIT Skill Matching from Natural Queries...');
  {
    const match1 = skillLoader.matchSkill('브랜치 생성하고 커밋 로그 확인해줘');
    assert.ok(match1, 'Git query must match a skill');
    assert.strictEqual(match1.name, 'git-workflow');

    const match2 = skillLoader.matchSkill('포트 8080 열려있는지 시스템 상태 진단해줘');
    assert.ok(match2, 'System query must match system-diagnostics');
    assert.strictEqual(match2.name, 'system-diagnostics');

    const match3 = skillLoader.matchSkill('[plan] 인증 시스템 전면 재설계');
    assert.ok(match3, 'Plan request must match task-planner');
    assert.strictEqual(match3.name, 'task-planner');

    console.log('  ✅ JIT skill natural query matching verified');
  }

  // ── 3. 명시적 스킬 태그 지정 검증 ─────────────────────────────────────────
  console.log('\n▶ 3. Testing Explicit Skill Tag Routing [skill:name]...');
  {
    const explicit = skillLoader.matchSkill('[skill:code-review] 이 함수 보안 검토해줘');
    assert.ok(explicit, 'Explicit skill tag should be recognized');
    assert.strictEqual(explicit.name, 'code-review');

    const routePlan = contextRouter.route('[skill:code-review] 이 함수 보안 검토해줘', {});
    assert.strictEqual(routePlan.activeSkill?.name, 'code-review');
    console.log('  ✅ Explicit skill tag routing verified');
  }

  // ── 4. 프롬프트 아키텍처 내 JIT 스킬 결합 검증 ───────────────────────────
  console.log('\n▶ 4. Testing Zero-Turn JIT Skill Assembly in PromptBook...');
  {
    const rendered = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'git 커밋 메시지 작성해줘', {});

    // 시스템 프롬프트 검증
    assert.ok(rendered.system.includes('<active_skill name="git-workflow"'), 'System prompt must include <active_skill>');
    assert.ok(rendered.system.includes('<workflow_instructions>'), 'Must include <workflow_instructions>');
    assert.ok(rendered.system.includes('Conventional Commits'), 'Must inject SKILL.md instruction body');

    // 비활성 스킬 생태계 카탈로그 검증
    assert.ok(rendered.system.includes('<available_skills_catalog>'), 'Must include <available_skills_catalog>');
    assert.ok(rendered.system.includes('<skill name="code-edit"'), 'Catalog must list inactive skills');
    assert.ok(!rendered.system.includes('<skill name="git-workflow"'), 'Catalog must NOT duplicate the active skill');

    // 토큰 버짓 검증
    const tokenCount = budget.estimateTokens(rendered.system + rendered.user);
    console.log(`     • Assembled Prompt Tokens: ${tokenCount} (Soft-Budget: 3,500)`);
    assert.ok(tokenCount < 3500, 'Assembled prompt must remain within Soft-Budget');

    console.log('  ✅ Zero-Turn JIT skill assembly and catalog injection verified');
  }

  // ── 5. 레거시 템플릿 하위 호환성 폴백 검증 ───────────────────────────────
  console.log('\n▶ 5. Testing Backward Compatibility with Legacy Templates...');
  {
    // 스킬 매칭이 없는 임의의 템플릿 요청 시 레거시 template으로 정상 폴백
    const renderedFallback = promptBook.compose('coder', 'custom-template', ['safety', 'agent'], '임의의 사용자 질의', {
      contextPlan: {
        tier: 1,
        activeSkill: null, // 스킬 없음
        includeTemplate: true,
        activeSkills: ['file'],
      } as any,
    });

    assert.ok(!renderedFallback.system.includes('<active_skill'), 'Should not contain active_skill when none matched');
    assert.ok(renderedFallback.system.includes('<available_skills_catalog>'), 'Should still provide skill catalog');
    console.log('  ✅ Legacy template fallback compatibility verified');
  }

  // ── 6. 전체 SKILL.md 스키마 및 도구 정합성 전수 검사 ──────────────────────
  console.log('\n▶ 6. Validating All Registered SKILL.md Manifests & Brain Tool Alignment...');
  {
    const VALID_TOOLS = new Set([
      'file', 'editor', 'shell', 'git', 'system',
      'web', 'memory', 'task', 'cron', 'skill', 'clarify',
    ]);
    const FORBIDDEN_PATTERNS = [
      'sidecar://',
      'write_to_file',
      '<tool_name>',
      'kanban_',
      '8091068428',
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

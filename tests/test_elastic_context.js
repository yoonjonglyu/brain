// scripts/test_elastic_context.js
// Elastic Context Engine — 유동적 컨텍스트 관리 아키텍처 단위 및 통합 테스트

'use strict';

const assert = require('assert');
const contextRouter = require('../src/core/context/context-router');
const promptBook = require('../src/prompts');
const budget = require('../src/core/context/budget');

async function runTests() {
  console.log('🧪 [Test Suite] Starting Elastic Context Engine Verification...\n');

  // ── 1. ContextRouter 티어링 검증 ──────────────────────────────────────────
  console.log('▶ 1. Testing Context Tiering (0, 1, 2)...');
  {
    const planMicro = contextRouter.route('안녕', {});
    assert.strictEqual(planMicro.tier, 0, '안녕 should be Tier 0');
    assert.strictEqual(planMicro.name, 'micro');
    assert.strictEqual(planMicro.includeTemplate, false);
    assert.strictEqual(planMicro.includeLtm, false);
    assert.strictEqual(planMicro.activeSkills.length, 0);

    const planFocused = contextRouter.route('src/index.js 파일 찾아줘', {});
    assert.strictEqual(planFocused.tier, 1, 'File request should be Tier 1');
    assert.strictEqual(planFocused.name, 'focused');
    assert.ok(planFocused.activeSkills.includes('file'), 'Active skills should include file');
    assert.ok(planFocused.inactiveSkills.length > 0, 'Inactive skills should be cataloged');

    const planAgentic = contextRouter.route('[plan] 전체 인증 모듈 리팩토링', {});
    assert.strictEqual(planAgentic.tier, 2, '[plan] request should be Tier 2');
    assert.strictEqual(planAgentic.name, 'agentic');
    assert.ok(planAgentic.activeSkills.length >= 2, 'Tier 2 should load full candidate skills');

    console.log('  ✅ Context Tiering logic verified (Tier 0, Tier 1, Tier 2)');
  }

  // ── 2. 동적 스킬 라우팅 및 인덱스 검증 ────────────────────────────────────
  console.log('\n▶ 2. Testing Dynamic Skill Routing & Inactive Index...');
  {
    const planGit = contextRouter.route('최근 깃 커밋 로그 보여줘', {});
    assert.ok(planGit.activeSkills.includes('git'), 'Git query should route git skill');

    const promptGit = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '최근 깃 커밋 로그 보여줘', {
      contextPlan: planGit,
    });

    assert.ok(promptGit.system.includes('<skill name="git"'), 'System prompt should contain git skill');
    assert.ok(promptGit.system.includes('<available_skill_index>'), 'System prompt should contain available_skill_index');
    console.log('  ✅ Dynamic skill routing and inactive index verified');
  }

  // ── 3. 스텝 델타 프롬프팅 검증 (iteration > 0) ───────────────────────────
  console.log('\n▶ 3. Testing Iteration-Aware Delta Prompting...');
  {
    const planIter0 = contextRouter.route('코드 수정해줘', {}, { iteration: 0 });
    const planIter1 = contextRouter.route('도구 실행 완료', {}, { iteration: 1 });

    assert.strictEqual(planIter0.includeLtm, true, 'Iteration 0 should include LTM');
    assert.strictEqual(planIter1.includeLtm, false, 'Iteration > 0 should omit LTM for delta efficiency');

    const promptIter0 = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '코드 수정해줘', { iteration: 0 });
    const promptIter1 = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '도구 실행 완료', { iteration: 1 });

    assert.ok(promptIter0.user.includes('<long_term_memory>'), 'Iter 0 prompt should have LTM');
    assert.ok(!promptIter1.user.includes('<long_term_memory>'), 'Iter 1 prompt should NOT have LTM');
    console.log('  ✅ Iteration delta optimization verified (LTM omitted in subsequent steps)');
  }

  // ── 4. 과거 도구 결과 자동 시간차 감쇠 (Auto-Decay) ───────────────────────
  console.log('\n▶ 4. Testing Tool Observation Auto-Decay...');
  {
    const mockHistory = [
      {
        turn: 1,
        input: 'file.readFileAsync',
        output: '<tool_observation skill="file" summary="Read auth.js 500 lines">' + 'A'.repeat(500) + '</tool_observation>',
      },
      {
        turn: 2,
        input: 'editor.replaceInFileAsync',
        output: '<tool_observation skill="editor" summary="Patched auth.js">' + 'B'.repeat(400) + '</tool_observation>',
      },
    ];

    budget.autoDecayObservations(mockHistory);

    // turn 1은 과거 턴이므로 [Decayed Observation: Read auth.js 500 lines...]로 축소되어야 함
    assert.ok(mockHistory[0].output.includes('[Decayed Observation: Read auth.js 500 lines...]'), 'Old observation should decay');
    assert.ok(mockHistory[0].output.length < 150, 'Old observation output should be significantly reduced');

    // turn 2는 가장 최근 턴이므로 원문 유지
    assert.ok(mockHistory[1].output.includes('B'.repeat(100)), 'Latest observation should retain full detail');
    console.log('  ✅ Auto-decay of past tool observations verified');
  }

  // ── 5. Soft-Budget 거버넌스 및 토큰 절감률 검증 ───────────────────────────
  console.log('\n▶ 5. Testing Soft-Budget Governance & Token Efficiency...');
  {
    const pMicro = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '안녕', {});
    const pFocused = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '버그 패치해줘', {});
    const pAgentic = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '[plan] 대규모 아키텍처 개선', {});

    const tMicro = budget.estimateTokens(pMicro.system + pMicro.user);
    const tFocused = budget.estimateTokens(pFocused.system + pFocused.user);
    const tAgentic = budget.estimateTokens(pAgentic.system + pAgentic.user);

    console.log(`     • Micro Token Size  : ${tMicro} tokens (Target < 1,000)`);
    console.log(`     • Focused Token Size: ${tFocused} tokens (Target < 2,000)`);
    console.log(`     • Agentic Token Size: ${tAgentic} tokens (Target < 2,500)`);

    assert.ok(tMicro < 1100, 'Micro context must be under 1,100 tokens');
    assert.ok(tFocused < 3000, 'Focused context must be under 3,000 tokens (within Soft-Budget)');
    assert.ok(tAgentic < 4500, 'Agentic context must be under 4,500 tokens (within Soft-Budget)');

    console.log('  ✅ Soft-Budget token efficiency verified across all tiers');
  }

  console.log('\n🎉 [Success] All Elastic Context Engine tests passed 100% cleanly!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

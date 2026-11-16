// tests/context/elastic-context.test.ts
// Elastic Context Engine — 유동적 컨텍스트 관리 아키텍처 단위 및 통합 테스트

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import contextRouter from '../../src/core/context/context-router.js';
import promptBook from '../../src/prompts/index.js';
import budget from '../../src/core/context/budget.js';
import agentTools from '../../src/agent-tools/index.js';
import artifactManager from '../../src/core/memory/artifact-manager.js';
import { ProfileMemoryManager } from '../../src/core/memory/profile-memory.js';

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

    assert.ok(tMicro < 1200, 'Micro context must be under 1,200 tokens');
    assert.ok(tFocused < 3500, 'Focused context must be under 3,500 tokens (within Soft-Budget)');
    assert.ok(tAgentic < 4800, 'Agentic context must be under 4,800 tokens (within Soft-Budget)');

    console.log('  ✅ Soft-Budget token efficiency verified across all tiers');
  }

  // ── 6. Dynamic Plugin/MCP Skill Discovery & Safe Memory/Artifact Helpers ──
  console.log('\n▶ 6. Testing Dynamic Skill Discovery, Safe XML Micro-Header & Artifact Path Hygiene...');
  {
    agentTools.register(
      'mcp_github',
      {
        name: 'mcp_github',
        description: 'Dynamic MCP test module',
        functions: [{ name: 'listIssues', description: 'List issues', riskTier: 1, parameters: { type: 'object', properties: {} } }],
      },
      { listIssues: async () => [] },
      undefined,
      'object'
    );
    try {
      const mcpPlan = contextRouter.route('Check mcp_github open issues please', {});
      assert.ok(mcpPlan.activeSkills.includes('mcp_github'), 'ContextRouter must dynamically include registered MCP/plugin tools');
    } finally {
      agentTools.unregister('mcp_github');
    }

    const tmpMemDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-prof-xml-'));
    const pm = new ProfileMemoryManager(tmpMemDir);
    try {
      pm.updateFocus('dev-test', 'Working on very long task title ' + 'A'.repeat(160), 'Some long blocker description');
      const xml = pm.buildMicroHeaderXml('dev-test', 120);
      assert.ok(xml.endsWith('</profile_context>'), 'XML must close cleanly');
      assert.ok(!xml.includes('<current_focus>') || xml.includes('</current_focus>'), 'No truncated mid-tag XML allowed');
    } finally {
      pm.close();
      fs.rmSync(tmpMemDir, { recursive: true, force: true });
    }

    const planFile = artifactManager.createPlanFile('../traversal/evil', 'Goal', [{ id: '1.1', description: 'Check step[1]' }]);
    try {
      assert.ok(planFile.startsWith(artifactManager.plansDir), 'Sanitized sessionId must never escape plansDir');
      assert.strictEqual(artifactManager.updatePlanStep('../traversal/evil', '1.1', true, 'Done'), true);
    } finally {
      artifactManager.cleanupPlan('../traversal/evil', false);
    }
    console.log('  ✅ Dynamic ContextRouter discovery, XML micro-header integrity & ArtifactManager hygiene verified');
  }

  console.log('\n🎉 [Success] All Elastic Context Engine tests passed 100% cleanly!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

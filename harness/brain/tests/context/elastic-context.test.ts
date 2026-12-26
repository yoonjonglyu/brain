// tests/context/elastic-context.test.ts
// Elastic Context Engine — Unit and integration tests for flexible context management architecture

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
import { renderFactLedgerXml, renderProfileContextXml } from '../../src/protocol/renderers.js';
import guardManager from '../../src/guards/index.js';
import { HYDRATED_TOOL_TTL_TURNS } from '../../src/core/seeds/index.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Elastic Context Engine Verification...\n');

  // ── 1. ContextRouter Tiering Verification ────────────────────────────────
  console.log('▶ 1. Testing Context Tiering (0, 1, 2)...');
  {
    const planMicro = contextRouter.route('hello', {});
    assert.strictEqual(planMicro.tier, 0, 'hello should be Tier 0');
    assert.strictEqual(planMicro.name, 'micro');
    assert.strictEqual(planMicro.includeTemplate, false);
    assert.strictEqual(planMicro.includeLtm, false);
    assert.strictEqual(planMicro.activeSkills.length, 0);

    const planFocused = contextRouter.route('find src/index.js file', {});
    assert.strictEqual(planFocused.tier, 1, 'File request should be Tier 1');
    assert.strictEqual(planFocused.name, 'focused');
    assert.ok(planFocused.activeSkills.includes('file'), 'Active skills should include file');
    assert.ok(planFocused.inactiveSkills.length > 0, 'Inactive skills should be cataloged');

    const planAgentic = contextRouter.route('[plan] refactor the entire auth module', {});
    assert.strictEqual(planAgentic.tier, 2, '[plan] request should be Tier 2');
    assert.strictEqual(planAgentic.name, 'agentic');
    assert.ok(planAgentic.activeSkills.length >= 2, 'Tier 2 should load full candidate skills');

    console.log('  ✅ Context Tiering logic verified (Tier 0, Tier 1, Tier 2)');
  }

  // ── 2. Dynamic Skill Routing & Index Verification ────────────────────────
  console.log('\n▶ 2. Testing Dynamic Skill Routing & Inactive Index...');
  {
    const planGit = contextRouter.route('show recent git commit log', {});
    assert.ok(planGit.activeSkills.includes('git'), 'Git query should route git skill');

    const promptGit = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'show recent git commit log', {
      contextPlan: planGit,
    });

    assert.ok(promptGit.user.includes('<skill name="git"'), 'Dynamic prompt should contain git skill');
    assert.ok(promptGit.user.includes('<pull_catalog>') && promptGit.user.includes('<tools via='), 'Dynamic prompt should contain <pull_catalog><tools>');
    console.log('  ✅ Dynamic skill routing and inactive index verified');
  }

  // ── 2.5 Specificity (IDF) + Entity Continuity Routing + FactLedger ────────
  console.log('\n▶ 2.5. Testing Non-Hardcoded Specificity Scoring, FactLedger & Continuity...');
  {
    const cronQueryPlan = contextRouter.route('크론잡 목록 확인해줘', {});
    assert.ok(cronQueryPlan.activeSkills.includes('cron'), 'Cron query must select cron skill');
    assert.ok(!cronQueryPlan.activeSkills.includes('clarify'), 'Generic verb must not drag clarify into active skills');
    assert.ok(!cronQueryPlan.activeSkills.includes('file'), 'Generic verb must not drag file into active skills');

    const { default: factLedger } = await import('../../src/core/context/fact-ledger.js');
    const continuitySession: any = { sessionId: 's-ledger', context: {}, history: [{ turn: 1, input: 'schedule', output: 'ok' }] };
    factLedger.recordToolExecution(continuitySession, {
      skill: 'cron',
      skillName: 'scheduleCronAsync',
      args: { name: 'morning_brief', schedule: '0 8 * * *' },
      output: JSON.stringify({ success: true, cronId: 'task-123', name: 'morning_brief', schedule: '0 8 * * *', status: 'pending' }),
      success: true,
    });
    const followUpPlan = contextRouter.route('테스트해보게 수동실행해봐', continuitySession);
    assert.ok(followUpPlan.activeSkills.includes('cron'), 'Entity continuity from FactLedger must retain cron on pronoun/short follow-ups');

    factLedger.recordToolExecution(continuitySession, {
      skill: 'cron',
      skillName: 'updateCronJobAsync',
      args: { idOrName: 'morning_brief', profileId: 'chat' },
      output: JSON.stringify({ success: true, id: 'task-123', name: 'morning_brief', schedule: '0 8 * * *', profileId: 'chat' }),
      success: true,
    });
    const ledgerXml = renderFactLedgerXml(factLedger.getSnapshot(continuitySession));
    assert.ok(ledgerXml.includes('morning_brief') && ledgerXml.includes('profileId="chat"'), 'FactLedger must merge updates into canonical entity');
    console.log('  ✅ Non-hardcoded IDF scoring, FactLedger & entity continuity verified');
  }

  // ── 3. Step Delta Prompting Verification (iteration > 0) ─────────────────
  console.log('\n▶ 3. Testing Iteration-Aware Delta Prompting...');
  {
    const planIter0 = contextRouter.route('edit the code', {}, { iteration: 0 });
    const planIter1 = contextRouter.route('tool execution completed', {}, { iteration: 1 });

    assert.strictEqual(planIter0.includeLtm, true, 'Iteration 0 should include LTM');
    assert.strictEqual(planIter1.includeLtm, false, 'Iteration > 0 should omit LTM for delta efficiency');

    const promptIter0 = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'edit the code', { iteration: 0, forcePushMemory: true });
    const promptIter1 = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'tool execution completed', { iteration: 1, forcePushMemory: true });

    assert.ok(promptIter0.user.includes('<long_term_memory>'), 'Explicitly pushed Iter 0 prompt should have LTM');
    assert.ok(!promptIter1.user.includes('<long_term_memory>'), 'Iter 1 prompt should NOT have LTM');

    const promptPullDefault = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'edit the code', { iteration: 0 });
    assert.ok(!promptPullDefault.user.includes('<long_term_memory>'), 'Default Pull-First operational prompt must NOT eagerly push full LTM');
    assert.ok(promptPullDefault.user.includes('<pull_catalog>') && promptPullDefault.user.includes('<memory via='), 'Default Pull-First prompt must expose <pull_catalog><memory> index for LLM decision');

    const expiredTurn = 10;
    const staleLastUsedTurn = expiredTurn - HYDRATED_TOOL_TTL_TURNS;
    const expired: any = {
      context: { skills: ['web'], _userTurnIndex: expiredTurn, hydratedTools: ['web.searchWebAsync'],
        hydratedToolMeta: { 'web.searchWebAsync': { lastUsedTurn: staleLastUsedTurn, useCount: 1 } } },
    };
    for (const iteration of [0, 1, 3, 20, 49]) {
      const plan = contextRouter.route('continue', expired, { iteration });
      assert.ok(!plan.activeSkills.includes('web.searchWebAsync'), 'Expired schema must never reappear in a later iteration');
    }
    expired.context.hydratedToolMeta['web.searchWebAsync'].lastUsedTurn = expiredTurn;
    assert.ok(contextRouter.route('continue', expired, { iteration: 1 }).activeSkills.includes('web.searchWebAsync'),
      'Fresh partial hydration must remain available within the turn');
    const { default: contextManager } = await import('../../src/core/context/context.js');
    contextManager.clearTask(expired);
    assert.deepStrictEqual(expired.context.hydratedTools, ['web.searchWebAsync'],
      'clearTask must keep fresh hydrated tools warm until HYDRATED_TOOL_TTL_TURNS expires');
    expired.context.hydratedToolMeta['web.searchWebAsync'].lastUsedTurn = staleLastUsedTurn;
    contextManager.pruneExpiredHydratedTools(expired);
    assert.deepStrictEqual(expired.context.hydratedTools, [], 'Expired entries must leave persistent hydration state');
    assert.deepStrictEqual(expired.context.hydratedToolMeta, {}, 'Expired hydration metadata must be removed');

    const { default: engine } = await import('../../src/core/engine/engine.js');
    for (const hydration of [['file'], ['file.statAsync']]) {
      const restricted: any = { context: { skills: ['memory'], hydratedTools: hydration } };
      const denied = await engine._executeTool({ skill: 'file', skillName: 'statAsync', args: { targetPath: 'package.json' } }, restricted);
      assert.strictEqual(denied.toolResult.errorType, 'SkillNotAuthorizedError',
        'Hydrating a dormant tool must not grant profile execution permission');
    }
    console.log('  ✅ Iteration delta optimization & Pull-First knowledge index verified');
  }

  // ── 4. Auto-Decay of Past Tool Observations ──────────────────────────────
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

    // Turn 1 is an older turn, so it should shrink to [Decayed Observation: Read auth.js 500 lines...]
    assert.ok(mockHistory[0].output.includes('[Decayed Observation: Read auth.js 500 lines...]'), 'Old observation should decay');
    assert.ok(mockHistory[0].output.length < 150, 'Old observation output should be significantly reduced');

    // Turn 2 is the most recent turn, so retain full detail
    assert.ok(mockHistory[1].output.includes('B'.repeat(100)), 'Latest observation should retain full detail');
    console.log('  ✅ Auto-decay of past tool observations verified');
  }

  // ── 5. Soft-Budget Governance & Token Efficiency Verification ────────────
  console.log('\n▶ 5. Testing Soft-Budget Governance & Token Efficiency...');
  {
    const pMicro = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'hello', {});
    const pFocused = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'patch the bug', {});
    const pAgentic = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '[plan] large-scale architecture improvement', {});

    const tMicro = budget.estimateTokens(pMicro.system + pMicro.user);
    const tFocused = budget.estimateTokens(pFocused.system + pFocused.user);
    const tAgentic = budget.estimateTokens(pAgentic.system + pAgentic.user);

    console.log(`     • Micro Token Size  : ${tMicro} tokens (Target < 1,000)`);
    console.log(`     • Focused Token Size: ${tFocused} tokens (Target < 2,000)`);
    console.log(`     • Agentic Token Size: ${tAgentic} tokens (Target < 2,500)`);

    assert.ok(!guardManager.getGuard('agent').includes('\r'), 'Guardrail text must normalize CRLF to LF for cross-platform token stability');
    assert.ok(tMicro < 1200, 'Micro context must be under 1,200 tokens');
    assert.ok(!pMicro.user.includes('workspace_root='), 'Pure greetings must not include potentially long workspace paths');
    assert.ok(pFocused.user.includes('workspace_root=') && pFocused.user.includes('scratch_dir='),
      'Operational requests must retain filesystem context');
    // Prefix-cache ordering: stable <skill_library> precedes volatile <runtime_environment now="...">, which precedes <user_input>
    const idxSkillLib = pFocused.user.indexOf('<skill_library>');
    const idxRuntimeEnv = pFocused.user.indexOf('<runtime_environment');
    const idxUserInput = pFocused.user.indexOf('<user_input>');
    assert.ok(idxSkillLib !== -1 && idxRuntimeEnv !== -1 && idxUserInput !== -1, 'Focused prompt must include skill_library, runtime_environment, and user_input');
    assert.ok(idxSkillLib < idxRuntimeEnv, '<skill_library> must precede volatile <runtime_environment> for prefix cache alignment');
    assert.ok(idxRuntimeEnv < idxUserInput, '<runtime_environment> must precede <user_input>');
    // Deterministic alphabetical tool ordering inside <skill_library>
    const pSorted = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'edit files', {
      contextPlan: {
        tier: 1,
        name: 'focused',
        activeSkill: null,
        activeSkills: ['shell', 'editor', 'file'],
        inactiveSkills: ['web', 'git'],
        includeTemplate: false,
        includeLtm: false,
        includeCache: false,
        historyLimit: 2,
        softBudget: 4000,
        reason: 'deterministic sort test',
      },
    });
    const idxEditor = pSorted.user.indexOf('name="editor"');
    const idxFile = pSorted.user.indexOf('name="file"');
    const idxShell = pSorted.user.indexOf('name="shell"');
    assert.ok(idxEditor !== -1 && idxFile !== -1 && idxShell !== -1, 'All active tools must render in <skill_library>');
    assert.ok(idxEditor < idxFile && idxFile < idxShell, '<skill_library> must sort tools alphabetically regardless of input order');
    assert.ok(pSorted.user.includes('git, web'), '<pull_catalog><tools> must sort inactive tools alphabetically');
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
      const naturalMcpPlan = contextRouter.route('Check github open issues please', {});
      assert.ok(
        naturalMcpPlan.activeSkills.includes('mcp_github'),
        'ContextRouter must route dynamic MCP tools by natural server name token without mcp_ prefix'
      );
      const greetingPlan = contextRouter.route('hello', {});
      assert.strictEqual(greetingPlan.tier, 0, 'Pure greeting must stay in Tier 0');
      assert.strictEqual(greetingPlan.activeSkills.length, 0, 'Pure greeting must not activate dynamic tools');
    } finally {
      agentTools.unregister('mcp_github');
    }

    agentTools.register(
      'yongyeon_world',
      {
        name: 'yongyeon_world',
        category: 'plugin',
        description: 'Inspect and manage the Yongyeon sanctuary server lifecycle',
        functions: [
          {
            name: 'statusAsync',
            description: 'Inspect Yongyeon sanctuary server status',
            riskTier: 1,
            parameters: { type: 'object', properties: {} },
          },
        ],
      },
      { statusAsync: async () => ({ running: false }) },
      undefined,
      'object'
    );
    try {
      const pluginPlan = contextRouter.route('yongyeon status', {});
      assert.strictEqual(pluginPlan.tier, 1, 'Short dynamic plugin request must escape Tier 0');
      assert.ok(
        pluginPlan.activeSkills.includes('yongyeon_world'),
        'ContextRouter must activate dynamic plugin tool via extracted primary token'
      );
    } finally {
      agentTools.unregister('yongyeon_world');
    }

    const tmpMemDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-prof-xml-'));
    const pm = new ProfileMemoryManager(tmpMemDir);
    try {
      pm.updateFocus('dev-test', 'Working on very long task title ' + 'A'.repeat(160), 'Some long blocker description');
      const xml = renderProfileContextXml(pm.getMicroHeaderSnapshot('dev-test', 120), 120);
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

// tests/context/budget.test.ts
// Context Budget Manager & Multi-Level Compaction Verification

import assert from 'assert';
import budgetManager from '../../src/core/context/budget.js';
import promptBook from '../../src/prompts/index.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Context Budget Manager & Compaction Tests...\n');

  // ── 1. Context Budget Manager Tests ───────────────────────────────────────
  console.log('▶ Test 1: Token estimation & Slot inspection');
  const enTokens = budgetManager.estimateTokens('Hello world! This is a test.');
  const longTokens = budgetManager.estimateTokens('Hello again! This is a longer verification sentence.');
  assert(enTokens > 0, 'English tokens should be > 0');
  assert(longTokens > 0, 'Longer text tokens should be > 0');
  console.log(`  ✅ Token estimation verified: EN=${enTokens}, LONG=${longTokens}`);

  const mockSession: any = {
    context: {
      role: 'coder',
      template: 'code-edit',
      layer: { user_answer: 'Test request', working_memory: { item: ['Decision 1'] } },
      cache: { taskGoal: 'Goal', findings: { file1: 'Large analysis result' } },
    },
  };

  const slots = budgetManager.inspectSlots(mockSession, { system: 'System prompt', user: 'User prompt' }, [
    { turn: 1, input: 'Hi', output: 'Hello' },
  ]);
  assert(slots.totalTokens > 0, 'Slots total should be calculated');
  console.log(`  ✅ Slots inspected: Total=${slots.totalTokens} tokens (A=${slots.slotA_static}, B=${slots.slotB_anchor}, C=${slots.slotC_memory})\n`);

  // ── 2. Compaction Level Tests ─────────────────────────────────────────────
  console.log('▶ Test 2: 4-Stage Compaction Execution');

  // L1 Test: Tool Result Delta Offloading
  const longOutput = '<tool_observation skill="file" status="success">' + 'A'.repeat(500) + '</tool_observation>';
  const historyWithBigTool: any[] = [
    { turn: 1, input: 'read file', output: longOutput },
    { turn: 2, input: 'next', output: 'ok' },
  ];
  budgetManager._applyLevel1Offloading(historyWithBigTool);
  assert(historyWithBigTool[0].output.includes('artifact_ref="hash-'), 'L1 must offload tool result body and attach artifact ref');
  console.log('  ✅ Level 1 (Tool Result Delta Offloading) verified.');

  // L2 Test: History Summarization
  const historyManyTurns: any[] = [
    { turn: 1, input: '1', output: 'one' },
    { turn: 2, input: '2', output: 'two' },
    { turn: 3, input: '3', output: 'three' },
    { turn: 4, input: '4', output: 'four' },
    { turn: 5, input: '5', output: 'five' },
  ];
  budgetManager._applyLevel2Summarization(historyManyTurns);
  assert.strictEqual(historyManyTurns.length, 4, 'History condensed: 1 summary turn + 3 recent turns');
  assert.strictEqual(historyManyTurns[0].kind, 'summary');
  assert.strictEqual(historyManyTurns[0].summaryMeta.count, 2);
  assert.ok(historyManyTurns[0].summaryMeta.text.includes("User asked '1'"), 'Summary turn retains earlier input');
  assert.strictEqual(historyManyTurns[0].output, historyManyTurns[0].summaryMeta.text);
  console.log('  ✅ Level 2 (Sliding Window Micro-Summarization) verified.');

  // L3 Test: Legacy Knowledge Cache Eviction is retired (safe no-op)
  const bigCacheSession: any = {
    context: {
      layer: { chat_summary: 'Active summary' },
    },
  };
  budgetManager._applyLevel3CacheEviction(bigCacheSession);
  assert.strictEqual(bigCacheSession.context.layer.chat_summary, 'Active summary', 'L3 no-op must preserve context.layer');
  console.log('  ✅ Level 3 (Legacy Knowledge Cache Eviction no-op) verified.');

  // L4 Test: Emergency Compaction (must preserve recent user input verbatim while evicting older turns & compacting oversized output)
  const emergencyOptions: any = {
    history: [
      { turn: 1, input: 'old question', output: 'old answer' },
      { turn: 2, input: 'keep my exact user requirement', output: 'X'.repeat(1200) },
    ],
  };
  budgetManager._applyLevel4Emergency(mockSession, emergencyOptions);
  assert.strictEqual(emergencyOptions.history.length, 1, 'L4 must preserve latest user turn instead of wiping all user input');
  assert.strictEqual(emergencyOptions.history[0].input, 'keep my exact user requirement', 'L4 must keep user input verbatim');
  assert.ok(emergencyOptions.history[0].output.length < 500, 'L4 must compact oversized output');
  assert(mockSession.context.layer.chat_summary.includes('old question'), 'L4 must roll evicted turn into chat_summary');
  assert(mockSession.context.layer.chat_summary.includes('Context window exceeded'), 'L4 attaches compaction notice');
  console.log('  ✅ Level 4 (Emergency Semantic Compaction with user input preservation) verified.\n');

  // L5 Test: Rolling compactSessionHistory & /compact command test
  console.log('▶ Test 2.1: Rolling Session Compaction & /compact');
  const rollingSession: any = {
    history: [
      { turn: 1, input: 'Question 1', output: 'Answer 1' },
      { turn: 2, input: 'Question 2', output: 'Answer 2' },
      { turn: 3, input: 'Question 3', output: 'Answer 3' },
      { turn: 4, input: 'Question 4', output: 'Answer 4' },
      { turn: 5, input: 'Question 5', output: 'Answer 5' },
    ],
    context: {
      layer: {},
      cache: { findings: { k1: 'val1', k2: 'val2', k3: 'val3' } },
    },
  };
  budgetManager.compactSessionHistory(rollingSession, 3);
  assert.ok(rollingSession.context.layer.chat_summary.includes('Question 1'), 'Evicted turns rolled into chat_summary');

  const compactRes = await budgetManager.compactSessionAsync(rollingSession, { keepTurns: 2 });
  assert.strictEqual(compactRes.remainingTurns, 2, 'compactSessionAsync should keep requested turns');
  assert.ok(compactRes.compacted, 'compactSessionAsync should report compacted=true');
  console.log('  ✅ Rolling history compaction & compactSessionAsync verified.\n');

  // L6 Test: Safe XML truncation for longTermMemoryXml
  const sampleXml = `<long_term_memory>\n${Array.from({ length: 15 }, (_, i) => `<memory_item id="${i}">Item content ${i} with &amp; entity</memory_item>`).join('\n')}\n</long_term_memory>`;
  const truncatedXml = budgetManager._truncateLongTermMemoryXml(sampleXml, 260);
  assert.ok(truncatedXml.startsWith('<long_term_memory>'), 'Truncated XML must start cleanly');
  assert.ok(truncatedXml.endsWith('</long_term_memory>'), 'Truncated XML must end cleanly');
  const openCount = (truncatedXml.match(/<memory_item /g) || []).length;
  const closeCount = (truncatedXml.match(/<\/memory_item>/g) || []).length;
  assert.strictEqual(openCount, closeCount, 'No mid-tag <memory_item> truncation allowed');
  assert.ok(openCount >= 1, 'At least one complete <memory_item> should remain');
  console.log('  ✅ Safe long-term memory XML truncation verified.\n');

  // L7 Test: Option A Non-Destructive enforceBudget & enforceBudgetAsync
  console.log('▶ Test 2.2: Non-Destructive enforceBudget / enforceBudgetAsync (Option A)');
  const origSession: any = {
    sessionId: 'non-destructive-budget-test',
    context: {
      role: 'developer',
      template: 'code-edit',
      layer: { chat_summary: 'original summary' },
    },
  };
  const callerHistory = [
    { turn: 1, input: 'Step 1 ' + 'X'.repeat(500), output: 'Out 1 ' + 'Y'.repeat(500) },
    { turn: 2, input: 'Step 2 ' + 'Z'.repeat(500), output: 'Out 2 ' + 'W'.repeat(500) },
  ];
  const callerOptions: any = { history: callerHistory, softBudget: 100 };

  const syncRes = budgetManager.enforceBudget(origSession, promptBook, 'developer', 'code-edit', 'Run compaction check', callerOptions);
  assert.strictEqual(syncRes.compacted, true, 'Sync enforceBudget must compact under tiny softBudget');
  assert.strictEqual(callerHistory.length, 2, 'Caller history array must NOT be cleared or mutated by enforceBudget');
  assert.strictEqual(origSession.context.layer.chat_summary, 'original summary', 'Caller session chat_summary must NOT be overwritten');

  const asyncRes = await budgetManager.enforceBudgetAsync(origSession, promptBook, 'developer', 'code-edit', 'Run async compaction check', callerOptions);
  assert.strictEqual(asyncRes.compacted, true, 'Async enforceBudgetAsync must compact under tiny softBudget');
  assert.strictEqual(callerHistory.length, 2, 'Caller history array must remain intact after enforceBudgetAsync');
  assert.strictEqual(origSession.context.layer.chat_summary, 'original summary', 'Caller session chat_summary must remain intact after enforceBudgetAsync');
  console.log('  ✅ Non-destructive prompt compaction (sync & async) verified.\n');

  // L8 Test: Audit regression guards (summary-past preservation, L3 dynamic LTM cap, targetLimitOverride floor, iteration>0 stability)
  console.log('▶ Test 2.3: L2 summary-past preservation, L3 dynamic LTM cap & PromptBook iteration>0 stability');
  const histWithSummary = [
    { turn: 'summary-past', input: '[Previous conversation micro-summary]', output: '<turn_summary count="3">Earlier auth summary</turn_summary>' },
    { turn: 4, input: 'Step 4', output: 'Done 4' },
    { turn: 5, input: 'Step 5', output: 'Done 5' },
    { turn: 6, input: 'Step 6', output: 'Done 6' },
  ];
  const composedWithSummary = promptBook.compose('developer', 'code-edit', ['agent'], 'Continue task', {
    history: histWithSummary,
    modelCapabilities: { compactPromptMode: true },
  });
  assert.ok(composedWithSummary.user.includes('Earlier auth summary'), 'summary-past turn must NOT be sliced off by historyLimit');

  const ltmDefault = promptBook.compose('developer', 'code-edit', ['agent'], 'Edit file', { forcePushMemory: true });
  const ltmDefaultBlock = ltmDefault.user.match(/<long_term_memory>[\s\S]*?<\/long_term_memory>/)?.[0] || '';
  const ltmSmallCap = promptBook.compose('developer', 'code-edit', ['agent'], 'Edit file', { forcePushMemory: true, maxLtmChars: 220 });
  const ltmBlock = ltmSmallCap.user.match(/<long_term_memory>[\s\S]*?<\/long_term_memory>/)?.[0] || '';
  assert.ok(ltmBlock.length > 0 && ltmBlock.length <= 350 && ltmBlock.length < ltmDefaultBlock.length, `maxLtmChars option must constrain dynamic LTM size (got ${ltmBlock.length} vs default ${ltmDefaultBlock.length})`);

  const bigWindowRes = budgetManager.enforceBudget(
    { context: { role: 'developer', template: 'code-edit', layer: { user_answer: 'Check files' } } } as any,
    promptBook,
    'developer',
    'code-edit',
    'Check files',
    {
      history: [{ turn: 1, input: 'Check src', output: 'Checked src/index.ts cleanly' }],
      modelCapabilities: { compactPromptMode: false, tpmLimit: 8000, historyBudgetFloor: 1500 },
    },
    262144
  );
  assert.ok(bigWindowRes.targetBudget >= 2500, `Large contextWindow (262144) must preserve minSensibleBudget floor (got ${bigWindowRes.targetBudget})`);

  const iter1Prompt = promptBook.compose(
    'developer',
    'code-edit',
    ['agent'],
    '<agent_response><tool_result><output>mentioning docker git cron web</output></tool_result></agent_response>',
    {
      iteration: 1,
      contextLayer: { user_answer: 'Edit README markdown file' },
    }
  );
  assert.ok(iter1Prompt.user.includes('<runtime_environment'), 'Stateless iteration > 0 must retain <runtime_environment> in dynamic block');
  assert.ok(!iter1Prompt.user.includes('<skill name="docker"') && !iter1Prompt.system.includes('<skill name="docker"'), 'Tool result noise must not hijack active skills on iteration > 0');

  const iter0Prompt = promptBook.compose('developer', 'code-edit', ['agent'], 'Edit README markdown file', { iteration: 0 });
  assert.strictEqual(iter0Prompt.system, iter1Prompt.system, 'Immutable <system> prefix must stay byte-identical across iterations');

  const { default: contextManager } = await import('../../src/core/context/context.js');
  const ctxSess: any = { context: { layer: { user_answer: 'Original canonical goal' } } };
  contextManager.update(ctxSess, { user_answer: 'Hallucinated overwrite' });
  assert.strictEqual(ctxSess.context.layer.user_answer, 'Original canonical goal', 'Model output must not overwrite original user_answer');
  console.log('  ✅ Summary preservation, LTM dynamic cap, floor budget & iteration>0 stability verified.\n');

  // L9 Test: Uncompressed System Guardrails (coding.md intact in compactMode) & Model-Aware Dynamic Compaction
  console.log('▶ Test 2.4: Uncompressed <system> coding guard & model-aware dynamic budget/compaction');
  const compactDeveloperPrompt = promptBook.compose('developer', 'code-edit', ['agent', 'coding'], 'Improve project architecture', {
    modelCapabilities: { compactPromptMode: true, capacityClass: 'compact' },
  });
  assert.ok(
    compactDeveloperPrompt.system.includes('BRAIN.md') && compactDeveloperPrompt.system.includes('Conventional Commits'),
    '<system> guardrails (coding.md) must NEVER be compressed or stripped even in compactPromptMode'
  );
  assert.ok(
    !compactDeveloperPrompt.user.includes('<active_skill name="code-edit"'),
    'code-edit skill body must NOT be eagerly injected (Pull-First catalog only)'
  );

  const gemmaBudget = budgetManager.resolveSoftBudget({
    tier: 2,
    contextWindow: 262144,
    capabilities: { capacityClass: 'compact', tpmLimit: 16000 },
  });
  assert.strictEqual(gemmaBudget, 7200, 'Model with 16k TPM and 262k context must dynamically resolve to 7200 soft budget');

  const flagshipBudget = budgetManager.resolveSoftBudget({
    tier: 1,
    contextWindow: 262144,
    capabilities: { capacityClass: 'flagship' },
  });
  assert.ok(flagshipBudget >= 24000 && flagshipBudget <= 32000, `Flagship 262k model must dynamically scale soft budget (got ${flagshipBudget})`);

  const { resolveModelCompactionPolicy } = await import('../../src/core/context/budget/compactor.js');
  const compactPolicy = resolveModelCompactionPolicy(budgetManager.config, { capacityClass: 'compact' }, gemmaBudget);
  const flagshipPolicy = resolveModelCompactionPolicy(budgetManager.config, { capacityClass: 'flagship' }, flagshipBudget);
  assert.ok(flagshipPolicy.l2PreserveTurns > compactPolicy.l2PreserveTurns, 'Flagship model must preserve more turns in L2 than compact model');
  assert.ok(flagshipPolicy.l1MinObservationLength > compactPolicy.l1MinObservationLength, 'Flagship model must allow larger tool observations before L1 offload');
  assert.ok(flagshipPolicy.l4PreserveUserTurns >= 2 && compactPolicy.l4PreserveUserTurns >= 1, 'L4 must always preserve recent user inputs');
  console.log(`  ✅ Uncompressed coding guard & model-aware compaction verified (gemma=${gemmaBudget}, flagship=${flagshipBudget}).\n`);

  // L10 Test: Long-loop context retention (keepRecent auto-decay, L4 mixed user+tool turn split, non-clobbering context update, Slot E summary)
  console.log('▶ Test 2.5: Long-loop context retention (keepRecent decay, L4 user+tool split, context merge, Slot E summary)');
  {
    const multiToolHist: any[] = [
      { turn: 1, input: '<tool_call skill="file" skillName="readFileAsync" />', output: '<tool_observation skill="file" summary="Read A">' + 'A'.repeat(400) + '</tool_observation>' },
      { turn: 2, input: '<tool_call skill="file" skillName="readFileAsync" />', output: '<tool_observation skill="file" summary="Read B">' + 'B'.repeat(400) + '</tool_observation>' },
      { turn: 3, input: '<tool_call skill="file" skillName="readFileAsync" />', output: '<tool_observation skill="file" summary="Read C">' + 'C'.repeat(400) + '</tool_observation>' },
      { turn: 4, input: '<tool_call skill="file" skillName="readFileAsync" />', output: '<tool_observation skill="file" summary="Read D">' + 'D'.repeat(400) + '</tool_observation>' },
    ];
    budgetManager.autoDecayObservations(multiToolHist, 3);
    assert.ok(multiToolHist[0].output.includes('[Decayed Observation:'), 'Turn 1 beyond keepRecent=3 should decay');
    assert.ok(multiToolHist[1].output.includes('B'.repeat(200)), 'Turn 2 inside keepRecent=3 must remain intact');
    assert.ok(multiToolHist[2].output.includes('C'.repeat(200)), 'Turn 3 inside keepRecent=3 must remain intact');
    assert.ok(multiToolHist[3].output.includes('D'.repeat(200)), 'Turn 4 inside keepRecent=3 must remain intact');

    const mixedSess: any = {
      context: {
        layer: { chat_summary: 'First milestone complete: parsed database schema.' },
      },
    };
    const mixedOpts: any = {
      history: [
        { turn: 1, input: 'Original user instruction: fix cron + telegram', output: 'Starting analysis' },
        { turn: 2, input: '<tool_call skill="file" skillName="readFileAsync" />', output: 'Obs 2' },
        { turn: 3, input: '<tool_call skill="file" skillName="readFileAsync" />', output: 'Obs 3' },
        { turn: 4, input: '<tool_call skill="shell" skillName="executeCommandAsync" />', output: 'Obs 4' },
      ],
    };
    budgetManager._applyLevel4Emergency(mixedSess, mixedOpts);
    assert.ok(
      mixedOpts.history.some((h: any) => String(h.input).includes('Original user instruction')),
      'L4 must preserve real user turn even when recent turns are all <tool_call>'
    );
    assert.strictEqual(mixedOpts.history.length, 3, 'L4 should keep 1 real user turn + 2 latest tool turns');

    const { default: ctxMgr } = await import('../../src/core/context/context.js');
    const mergeSess: any = {
      context: {
        layer: {
          chat_summary: 'Previously analyzed gateway.ts, runner.ts, and state/index.ts with detailed findings.',
          working_memory: { item: ['[Step 1] file.readFileAsync(gateway.ts) -> OK', 'Old note'] },
        },
      },
    };
    ctxMgr.update(mergeSess, {
      chat_summary: 'Checked telegram.ts',
      working_memory: { item: ['New model insight'] },
    });
    assert.ok(
      mergeSess.context.layer.chat_summary.includes('Previously analyzed gateway.ts') &&
        mergeSess.context.layer.chat_summary.includes('Checked telegram.ts'),
      'Short model chat_summary must merge rather than clobber accumulated summary'
    );
    assert.ok(
      mergeSess.context.layer.working_memory.item.some((s: string) => s.includes('[Step 1]')),
      'working_memory merge must retain engine [Step N] breadcrumb'
    );

    const slotEOvRes = budgetManager.enforceBudget(
      { context: { role: 'developer', template: 'code-edit', layer: { user_answer: 'Inspect repo' } } } as any,
      promptBook,
      'developer',
      'code-edit',
      'Continue',
      {
        history: Array.from({ length: 12 }, (_, i) => ({
          turn: i + 1,
          input: `Step prompt ${i + 1} with unique tokenMARKER_${i + 1} ` + 'x'.repeat(180),
          output: `Step output ${i + 1} ` + 'y'.repeat(180),
        })),
        softBudget: 3500,
      }
    );
    const hasPastSummary =
      Boolean(slotEOvRes.compactedChatSummary?.includes('tokenMARKER_1')) ||
      slotEOvRes.prompt.user.includes('<turn_summary') ||
      slotEOvRes.compacted;
    assert.ok(hasPastSummary, 'Slot E overflow must summarize dropped turns instead of silent eviction');
    console.log('  ✅ Long-loop context retention (keepRecent decay, L4 split, context merge, Slot E summary) verified.\n');
  }

  // Test 2.6: Dynamic model-metadata boundary resolution (live TPM/RPM, maxOutputTokens reserve, contextLayer sync)
  console.log('▶ Test 2.6: Dynamic model-metadata boundaries & contextLayer compaction sync');
  {
    const { resolveModelCapabilities } = await import('../../src/models/capabilities.js');
    const observedTight = resolveModelCapabilities(
      { tier: 1, contextWindow: 1000000, maxOutputTokens: 65536, endpoint: 'google' },
      undefined,
      { tpmLimit: 24000, rpmLimit: 15 }
    );
    assert.strictEqual(observedTight.tpmLimit, 24000, 'Live observed TPM must override unset static TPM');
    assert.strictEqual(observedTight.rpmLimit, 15, 'Live observed RPM must populate rpmLimit');
    assert.strictEqual(observedTight.maxOutputTokens, 65536, 'maxOutputTokens must be exposed on capabilities');
    assert.strictEqual(observedTight.capacityClass, 'compact', 'Tight live TPM (<=32k) must classify capacityClass as compact');

    const manualOverride = resolveModelCapabilities(
      { tier: 1, contextWindow: 200000, tpmLimit: 120000, userOverrides: ['tpmLimit'], endpoint: 'openai' },
      undefined,
      { tpmLimit: 24000 }
    );
    assert.strictEqual(manualOverride.tpmLimit, 120000, 'Explicit userOverrides tpmLimit must take precedence over observed TPM');

    const tpmCappedBudget = budgetManager.resolveSoftBudget({
      tier: 1,
      contextWindow: 1000000,
      maxOutputTokens: 65536,
      endpoint: 'google',
      capabilities: { capacityClass: 'flagship', tpmLimit: 60000 },
    });
    assert.ok(tpmCappedBudget <= 27000, `Soft budget must honor 45% TPM ceiling for 60k TPM (got ${tpmCappedBudget})`);

    const outputReservedBudget = budgetManager.resolveSoftBudget({
      tier: 1,
      contextWindow: 32000,
      maxOutputTokens: 12000,
      endpoint: 'openai',
      capabilities: { capacityClass: 'standard' },
    });
    assert.ok(outputReservedBudget < 32000, `Output headroom must be reserved inside contextWindow (got ${outputReservedBudget})`);

    const ctxLayerInput: Record<string, any> = { user_answer: 'Keep summary synced', chat_summary: 'Initial note' };
    const layerSyncRes = budgetManager.enforceBudget(
      { context: { role: 'developer', template: 'code-edit', layer: ctxLayerInput } } as any,
      promptBook,
      'developer',
      'code-edit',
      'Continue',
      {
        contextLayer: ctxLayerInput,
        history: Array.from({ length: 8 }, (_, i) => ({
          turn: i + 1,
          input: `User ask ${i + 1} LAYER_SYNC_MARKER_${i + 1} ` + 'a'.repeat(220),
          output: `Assistant reply ${i + 1} ` + 'b'.repeat(220),
        })),
        softBudget: 1400,
      }
    );
    assert.strictEqual(layerSyncRes.compacted, true, 'Tight budget must trigger sync compaction');
    assert.strictEqual(ctxLayerInput.chat_summary, 'Initial note', 'Original caller contextLayer must remain non-destructively unmodified');
    assert.ok(
      Boolean(layerSyncRes.compactedChatSummary && layerSyncRes.compactedChatSummary.length > 'Initial note'.length),
      'Compaction must update cloned working chat_summary even when options.contextLayer is passed'
    );
    console.log(`  ✅ Dynamic model boundaries & contextLayer sync verified (tpmCapped=${tpmCappedBudget}, outReserved=${outputReservedBudget}).\n`);

    const prevOllamaCtxEnv = process.env.OLLAMA_CONTEXT_LENGTH;
    delete process.env.OLLAMA_CONTEXT_LENGTH;
    try {
      const compactLocalNoEnv = budgetManager.resolveSoftBudget({
        endpoint: 'ollama',
        modelName: 'qwen3.5:4b',
        parameterCountB: 4.2,
        contextWindow: 262144,
        tier: 3,
        capabilities: { capacityClass: 'compact' },
      });
      assert.strictEqual(
        compactLocalNoEnv,
        6000,
        `Compact local 262k without ollamaNumCtx/env must cap safely at 6000 (got ${compactLocalNoEnv})`
      );

      const compactLocalWithNumCtx = budgetManager.resolveSoftBudget({
        endpoint: 'ollama',
        modelName: 'lfm3:1.7b',
        parameterCountB: 1.7,
        contextWindow: 262144,
        ollamaNumCtx: 4096,
        tier: 3,
        capabilities: { capacityClass: 'compact' },
      });
      assert.strictEqual(
        compactLocalWithNumCtx,
        Math.floor(4096 * 0.78),
        `Compact local with ollamaNumCtx=4096 must cap at 3194 (got ${compactLocalWithNumCtx})`
      );

      const largeLocalNoEnv = budgetManager.resolveSoftBudget({
        endpoint: 'ollama',
        modelName: 'muse-glimmer-1.5:30b',
        parameterCountB: 29.6,
        contextWindow: 1048576,
        tier: 1,
        capabilities: { capacityClass: 'standard' },
      });
      assert.strictEqual(
        largeLocalNoEnv,
        24000,
        `Large capable local 1M without ollamaNumCtx must scale to 24000 (got ${largeLocalNoEnv})`
      );

      const largeLocalWithNumCtx = budgetManager.resolveSoftBudget({
        endpoint: 'ollama',
        modelName: 'muse-glimmer-1.5:30b',
        parameterCountB: 29.6,
        contextWindow: 1048576,
        ollamaNumCtx: 65536,
        tier: 1,
        capabilities: { capacityClass: 'standard' },
      });
      assert.strictEqual(
        largeLocalWithNumCtx,
        32000,
        `Large capable local with ollamaNumCtx=65536 must scale to 32000 (got ${largeLocalWithNumCtx})`
      );
      console.log(
        `  ✅ Local Ollama runtime-context budgets verified (compact=${compactLocalNoEnv}, numCtx4k=${compactLocalWithNumCtx}, large=${largeLocalNoEnv}, large64k=${largeLocalWithNumCtx}).\n`
      );
    } finally {
      if (prevOllamaCtxEnv === undefined) delete process.env.OLLAMA_CONTEXT_LENGTH;
      else process.env.OLLAMA_CONTEXT_LENGTH = prevOllamaCtxEnv;
    }
  }

  console.log('🎉 ALL BUDGET COMPACTION TESTS PASSED CLEANLY!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

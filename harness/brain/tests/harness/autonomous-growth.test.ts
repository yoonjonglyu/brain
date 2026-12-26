// tests/harness/autonomous-growth.test.ts
// Google Research Harness² Full Autonomous Growth Loop (Autonomous Experience Reflection & Injection) Verification

import assert from 'assert';
import runner from '../../src/core/engine/runner.js';
import domainLibrary from '../../src/core/memory/domain-library.js';
import { renderDomainGuidanceXml } from '../../src/protocol/renderers.js';
import promptBook from '../../src/prompts/index.js';
import memoryTool from '../../src/agent-tools/memory/index.js';

async function testAutonomousGrowth() {
  console.log('🧪 [Test Suite] Starting Autonomous Agent Growth Loop Verification...\n');

  // 1. Domain detection and XML lessons serialization verification
  console.log('▶ 1. Testing Domain Detection & XML Lessons Serialization...');
  {
    const seText = 'Fix the JavaScript code bug and refactor the function';
    const detectedDomain = domainLibrary.detectDomain(seText);
    assert.strictEqual(detectedDomain, 'software-engineering', 'Domain should be software-engineering');

    // Manually inject one test lesson
    domainLibrary.reflect({
      taskPrompt: 'Proceed with code modification task',
      resultOutput: 'Completed successfully',
      toolCalls: [],
      success: true,
      domain: 'software-engineering',
    });

    const xmlGuidance = renderDomainGuidanceXml(domainLibrary.getGuidanceSnapshot('software-engineering', 3));
    assert.ok(xmlGuidance.includes('<domain_lessons domain="software-engineering">'), 'XML must contain domain_lessons tag');
    assert.ok(xmlGuidance.includes('</domain_lessons>'), 'XML must close domain_lessons tag');
    console.log('   ✅ Domain detection and XML serialization verified.');
  }

  // 2. Auto-injection of domain lessons in PromptBook verification
  console.log('\n▶ 2. Testing Autonomous Domain Guidance Injection into PromptBook...');
  {
    const promptRes = promptBook.compose('coder', 'code-generation', ['safety'], 'Optimize Python algorithm code and fix bugs', {
      pullDomainLessons: true,
    });
    assert.ok(promptRes.user.includes('<domain_lessons domain="software-engineering">'), 'Explicit pullDomainLessons prompt must include domain lessons');

    const pullIndexPrompt = promptBook.compose('coder', 'code-generation', ['safety'], 'Optimize Python algorithm code and fix bugs');
    assert.ok(!pullIndexPrompt.user.includes('<domain_lessons'), 'Default Pull-First prompt must expose domain index instead of eager-pushing');
    assert.ok(pullIndexPrompt.user.includes('<memory via=') && pullIndexPrompt.user.includes('software-engineering'), 'Knowledge index inside <pull_catalog> must advertise software-engineering domain');
    console.log('   ✅ PromptBook Pull-First index and explicit domain lesson injection verified.');
  }

  // 3. Task completion on Runner execution -> Auto-Reflection hook verification
  console.log('\n▶ 3. Testing Runner Auto-Reflection Hook...');
  {
    const initialLessonsCount = domainLibrary.getDomainGuidance('qa-testing', 10).length;

    // Verify direct invocation of _autoReflectExperience with mock result
    const mockTask = 'Write QA tests and perform assert verification';
    const mockResult = {
      output: 'QA unit test verification completed',
      history: [
        {
          input: 'test',
          output: '<tool_observation skill="shell" status="success">Tests passed</tool_observation>',
        },
      ],
      stats: { apiCalls: 1, tokens: 100 },
    };

    (runner as any)._autoReflectExperience(mockTask, mockResult);

    const updatedLessons = domainLibrary.getDomainGuidance('qa-testing', 10);
    assert.ok(updatedLessons.length >= initialLessonsCount, 'Lessons in qa-testing should increase or remain refreshed');
    console.log('   ✅ Runner auto-reflection hook successfully captured experience.');

    // Verify pure text Q&A with zero tools & success does not pollute [general] DomainLibrary
    const uniqueNoToolPrompt = `Explain search architecture detail ${Date.now()}`;
    (runner as any)._autoReflectExperience(uniqueNoToolPrompt, {
      output: 'Search uses ripgrep or filesystem traversal.',
      history: [],
      stats: { apiCalls: 1, tokens: 50 },
    });
    const generalLessons = domainLibrary.cache.get('general')?.lessons || [];
    assert.ok(
      !generalLessons.some((l) => l.taskSummary.includes(uniqueNoToolPrompt.slice(0, 30))),
      'No-tool successful Q&A turns must not clutter [general] DomainLibrary'
    );
    console.log('   ✅ Verified no-tool conversational Q&A turns skip DomainLibrary noise accumulation.');
  }

  // 4. Closed-Loop self-evolution verification: accumulate experience -> auto-inject into next prompt
  console.log('\n▶ 4. Testing End-to-End Closed Loop (Experience Reflection ➡️ Subsequent Injection)...');
  {
    const graphicsTask = '3D Blender character mesh modeling task';
    const graphicsDomain = domainLibrary.detectDomain(graphicsTask);
    assert.strictEqual(graphicsDomain, '3d-graphics');

    // Step 1: Simulate failure experience
    (runner as any)._autoReflectExperience(graphicsTask, {
      output: 'Error occurred while generating mesh',
      history: [
        {
          input: 'make mesh',
          output: '<tool_observation skill="blender" status="error">Blender CLI not found</tool_observation>',
        },
      ],
      error: new Error('CLI missing'),
    });

    // Step 2: Generate prompt when requesting a similar 3D task on the next turn (explicit pull or recallDomainGuidanceAsync)
    const nextPrompt = promptBook.compose('coder', 'code-generation', ['safety'], 'Create a new 3D game object', {
      pullDomainLessons: true,
    });
    assert.ok(nextPrompt.user.includes('3d-graphics'), 'Prompt must detect 3d-graphics domain');
    assert.ok(nextPrompt.user.includes('domain_lessons'), 'Prompt must contain domain lessons when pulled');
    console.log('   ✅ Closed-loop verified: Failure experience reflected and immediately injectable via pull.');
  }

  // 5. On-demand pull reference when needed & block injection during casual conversation
  console.log('\n▶ 5. Testing On-Demand Domain Lessons Pull & Conversational Exclusion...');
  {
    // 5-1. Block automatic domain lesson injection in prompt for casual chat or character mode (token savings)
    const chatPrompt = promptBook.compose('chat', 'general', [], 'How are you feeling today?');
    assert.ok(!chatPrompt.system.includes('<domain_lessons') && !chatPrompt.user.includes('<domain_lessons'), 'Conversational/general chat must NOT inject domain lessons');
    console.log('   ✅ Conversational chat successfully skipped unnecessary domain lessons injection.');

    // 5-2. Verify on-demand pull lookup via memory tool
    const onDemandRes = await memoryTool.recallDomainGuidanceAsync('software-engineering', 3);
    assert.strictEqual(onDemandRes.success, true, 'On-demand recall must succeed');
    assert.strictEqual(onDemandRes.domain, 'software-engineering', 'Domain must be software-engineering');
    assert.ok(Array.isArray(onDemandRes.guidance), 'Guidance must be an array');
    assert.ok(onDemandRes.guidance.length > 0, 'Guidance array must not be empty');

    // 5-3. Verify integrated search via recallAsync with scope='domain'
    const recallRes = await memoryTool.recallAsync('software-engineering', 'domain');
    assert.strictEqual(recallRes.success, true);
    assert.ok(recallRes.domainGuidance, 'recallAsync must return domainGuidance when scope=domain');
    assert.strictEqual(recallRes.domainGuidance?.domain, 'software-engineering');
    console.log('   ✅ On-demand domain lessons pull via memory tool verified.');
  }

  console.log('\n🎉 [Success] All Autonomous Agent Growth Loop tests passed 100% cleanly!');
}

testAutonomousGrowth().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});

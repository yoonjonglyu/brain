// tests/harness/harness-spec.test.ts
// Automated verification suite for Google Research Harness² Architecture in Brain

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import path from 'path';
import fs from 'fs';
import HarnessSpec from '../../src/core/engine/harness2-spec.js';
import domainLibraryDefault from '../../src/core/memory/domain-library.js';
import harness2Loop from '../../src/core/engine/harness2-loop.js';
import runner from '../../src/core/engine/runner.js';
import promptBook from '../../src/prompts/index.js';
import { defaultDecisionEngine } from '../../src/models/decision/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

async function runHarness2Tests() {
  console.log('🧪 [Test Suite] Starting Google Research Harness² Architecture Tests...\n');

  // Test 1: 8 Editable Components & Omitted-is-Inherited Differential Inheritance
  console.log('  🧩 1. Testing 8 Editable Components (c1..c8) & Omitted-is-Inherited...');

  const baseSpec = new HarnessSpec({
    c1_prompt: 'Base Developer Agent',
    c2_guards: ['safety'],
    c3_memory: { working_memory: ['init'] },
    c4_skills: ['file', 'shell'],
    c5_tool_guidance: 'Base guidance.',
  });

  // Delta only specifies c2 (guards) and c5 (tool guidance)
  const delta = {
    c2_guards: ['coding', 'compliance'],
    c5_tool_guidance: 'Extra invariant safety check.',
    metadata: { scope: 'refined-step-1' },
  };

  const refined = HarnessSpec.inherit(baseSpec, delta);

  // Assert inheritance
  assert.strictEqual(refined.c1_prompt, 'Base Developer Agent', 'c1 should be inherited from base');
  assert.deepStrictEqual(refined.c4_skills, ['file', 'shell'], 'c4 should be inherited from base');
  assert.deepStrictEqual(refined.c3_memory, { working_memory: ['init'] }, 'c3 should be inherited from base');

  // Assert overridden / merged components
  assert.ok(refined.c2_guards.includes('safety') && refined.c2_guards.includes('coding'), 'c2 should be union merged');
  assert.ok(refined.c5_tool_guidance.includes('Extra invariant safety check.'), 'c5 should include delta guidance');
  assert.strictEqual(refined.metadata.scope, 'refined-step-1', 'Metadata scope should be updated');

  const promptSection = refined.toSystemPromptSection();
  assert.ok(promptSection.includes('<harness2_specification'), 'Prompt section must include XML harness2 spec');

  const unsafeSpec = new HarnessSpec({
    c1_prompt: 'Dev <Agent> & Ops',
    c5_tool_guidance: 'Avoid <tool_observation status="error"> crashes',
  });
  const escapedSection = unsafeSpec.toSystemPromptSection();
  assert.ok(escapedSection.includes('&lt;Agent&gt; &amp; Ops'), 'HarnessSpec must XML-escape role text');
  assert.ok(escapedSection.includes('&lt;tool_observation'), 'HarnessSpec must XML-escape guidance text');
  console.log('    ✅ 8 Components, Omitted-is-Inherited & XML escaping verified');

  // Test 2: Domain Library & Experience Reflector
  console.log('\n  📚 2. Testing Domain Library & Experience Reflector...');
  const testDataDir = path.resolve(PROJECT_ROOT, 'data/test_domain_library');
  if (fs.existsSync(testDataDir)) fs.rmSync(testDataDir, { recursive: true, force: true });

  const DomainLibraryClass = (domainLibraryDefault as any).constructor;
  const domainLib = new DomainLibraryClass({ storageDir: testDataDir });

  // Domain detection
  assert.strictEqual(domainLib.detectDomain('Generate Blender 3D mesh'), '3d-graphics');
  assert.strictEqual(domainLib.detectDomain('Verify Jest unit tests'), 'qa-testing');
  assert.strictEqual(domainLib.detectDomain('Refactor bug fix function implementation'), 'software-engineering');

  // Experience Reflection
  const lesson = domainLib.reflect({
    taskPrompt: 'Generate a 3D character hunter mesh using Blender',
    resultOutput: 'Generated 3D mesh successfully',
    toolCalls: [{ tool: 'blender.generate3DMeshAsync', result: { success: true } }],
    success: true,
  });

  assert.ok(lesson.id, 'Lesson ID should be created');
  const guidance = domainLib.getDomainGuidance('3d-graphics');
  assert.ok(guidance.length > 0, 'Should have retrieved lessons for 3d-graphics');

  // Generative Inductive Experience Reflector & Async Domain Detection
  const detectedAsync = await domainLib.detectDomainAsync('Docker container deployment and server environment setup');
  assert.strictEqual(detectedAsync, 'devops', 'Async domain detection should resolve devops');

  const genLesson = await domainLib.reflectGenerativeAsync({
    taskPrompt: 'Web crawling and data scraping with Puppeteer',
    resultOutput: 'Data extraction completed',
    toolCalls: [{ tool: 'web.scrape', output: 'Fetched 10 items' }],
    success: true,
  });
  assert.ok(genLesson.id, 'Generative lesson ID should be created');
  assert.ok(genLesson.keyLearnings.length > 0, 'Generative lesson should contain key learnings');
  console.log(`    ✅ Experience reflected and saved (${guidance.length} lessons extracted, Generative Reflector verified)`);

  // Test 3: Task-Level Recursion: Propose - Probe - Compose (PPC)
  console.log('\n  🔄 3. Testing Task-Level Recursion (Propose - Probe - Compose)...');

  const task = 'Build a new 3D game asset generation pipeline';
  const { domain, invariantCandidate, domainCandidate } = harness2Loop.propose(baseSpec, task);

  assert.strictEqual(domain, '3d-graphics', 'Domain should be 3d-graphics');
  assert.ok(invariantCandidate.c5_tool_guidance.includes('Invariant Rules'), 'Invariant candidate must have invariant rules');
  assert.ok(domainCandidate.c4_skills.includes('blender'), 'Domain candidate for 3d-graphics must include blender skill');

  // Probe
  const probeInv = harness2Loop.probe(invariantCandidate, task);
  const probeDom = harness2Loop.probe(domainCandidate, task);
  assert.ok(probeInv.totalScore > 0, 'Invariant probe score must be > 0');
  assert.ok(probeDom.totalScore > 0, 'Domain probe score must be > 0');

  // Compose
  const composed = harness2Loop.compose(baseSpec, invariantCandidate, domainCandidate, {
    invariant: probeInv,
    domain: probeDom,
  });

  assert.ok(composed.c4_skills.includes('blender'), 'Composed harness must inherit blender skill from domain candidate');
  assert.ok(composed.c2_guards.includes('safety'), 'Composed harness must inherit safety guard from invariant candidate');
  assert.strictEqual(composed.metadata.scope, 'harness2-composed', 'Scope must be harness2-composed');
  console.log('    ✅ PPC loop: Propose -> Probe -> Compose contrastive refinement verified');

  // Test 4: Slash Commands (/harness2)
  console.log('\n  ⚡ 4. Testing Runner /harness2 slash commands...');
  const session: any = { sessionId: 'h2-session', profile: { profileId: 'developer' }, context: {} };

  const statusRes = await runner.handleSlashCommand(session, '/harness2 status');
  assert.ok(statusRes!.output.includes('Google Research Harness²'), 'Must return Harness2 status banner');

  const reflectRes = await runner.handleSlashCommand(session, '/harness2 reflect software-engineering | Run test code first to ensure safety');
  assert.ok(reflectRes!.output.includes('[Harness² Reflection]'), 'Must acknowledge reflection registration');

  const guidanceRes = await runner.handleSlashCommand(session, '/harness2 guidance software-engineering');
  assert.ok(guidanceRes!.output.includes('Harness² Guidance for [software-engineering]'), 'Must return guidance');
  console.log('    ✅ Runner /harness2 commands (status, reflect, guidance) verified');

  // Test 5: Full c1..c8 serialization, score-driven compose, System 1 probe & auto-trigger
  console.log('\n  🎯 5. Testing c3/c6/c7/c8 serialization, score-driven compose, System 1 probe & recovery injection...');
  const fullSpec = new HarnessSpec({
    c1_prompt: 'Specialist',
    c2_guards: ['safety'],
    c3_memory: { working_memory: ['remember-x'] },
    c4_skills: ['file'],
    c5_tool_guidance: 'Check params',
    c6_scripts: ['verify.mjs'],
    c7_subagents: ['reviewer'],
    c8_plugins: ['yongyeon-bridge'],
  });
  const fullXml = fullSpec.toSystemPromptSection();
  assert.ok(fullXml.includes('<memory_hints>') && fullXml.includes('remember-x'));
  assert.ok(fullXml.includes('<scripts>verify.mjs</scripts>'));
  assert.ok(fullXml.includes('<subagents>reviewer</subagents>'));
  assert.ok(fullXml.includes('<plugins>yongyeon-bridge</plugins>'));

  const emptyXml = new HarnessSpec({ c1_prompt: 'Minimal' }).toSystemPromptSection();
  assert.ok(!emptyXml.includes('<memory_hints>') && !emptyXml.includes('<scripts>'));

  // Score-driven compose selects winner properly while keeping guard union
  const invLed = harness2Loop.compose(baseSpec, invariantCandidate, domainCandidate, {
    invariant: { candidateType: 'invariant', safetyScore: 1, specificityScore: 0.9, totalScore: 0.95, evidence: 'high' },
    domain: { candidateType: 'domain', safetyScore: 0.4, specificityScore: 0.3, totalScore: 0.35, evidence: 'low' },
  });
  assert.strictEqual(invLed.metadata.winner, 'invariant');
  assert.strictEqual(invLed.metadata.strategy, 'invariant-led');
  assert.ok(invLed.c2_guards.includes('coding'), 'Safety guard union must remain intact');

  const domLed = harness2Loop.compose(baseSpec, invariantCandidate, domainCandidate, {
    invariant: { candidateType: 'invariant', safetyScore: 0.4, specificityScore: 0.2, totalScore: 0.3, evidence: 'low' },
    domain: { candidateType: 'domain', safetyScore: 0.9, specificityScore: 0.95, totalScore: 0.92, evidence: 'high' },
  });
  assert.strictEqual(domLed.metadata.winner, 'domain');
  assert.strictEqual(domLed.metadata.strategy, 'domain-led');

  // System 1 probeAsync records into defaultDecisionEngine.ledger
  const beforeDecs = defaultDecisionEngine.ledger.getMetricsSummary().totalDecisions;
  const asyncProbe = await harness2Loop.probeAsync(invariantCandidate, task);
  const afterDecs = defaultDecisionEngine.ledger.getMetricsSummary().totalDecisions;
  assert.ok(afterDecs > beforeDecs, 'probeAsync must record into System 1 CalibrationLedger');
  assert.ok(asyncProbe.totalScore > 0);

  // shouldUseRecursiveHarness opt-in & safety
  assert.strictEqual(runner.shouldUseRecursiveHarness({ sessionId: 's', profile: { profileId: 'developer' }, context: { forceHarness2: true } } as any, 'hi'), true);
  assert.strictEqual(runner.shouldUseRecursiveHarness({ sessionId: 's', profile: { profileId: 'chat', isConversational: true }, context: {} } as any, 'hello'), false);

  // Conditional failure-recovery domain lesson injection
  const cleanPrompt = promptBook.compose('developer', '', ['agent'], 'hello', {
    session: { sessionId: 't-clean', profile: { profileId: 'developer', skills: ['file'] }, context: { role: 'developer', _lastTurnFailed: false }, history: [] } as any,
  });
  const failPrompt = promptBook.compose('developer', '', ['agent'], 'Fix Docker deployment container crash', {
    session: { sessionId: 't-fail', profile: { profileId: 'developer', skills: ['file'] }, context: { role: 'developer', _lastTurnFailed: true }, history: [] } as any,
  });
  assert.ok(!cleanPrompt.user.includes('<domain_lessons'), 'Clean greeting must not inject domain lessons');
  assert.ok(
    failPrompt.user.includes('<domain_lessons') || failPrompt.user.includes('devops') || failPrompt.system.includes('domain'),
    'Failure recovery turn on known domain should attempt domain lesson injection'
  );
  console.log('    ✅ Score-driven PPC, System 1 probe ledger & failure-recovery injection verified');

  // Close open SQLite database handle before removing directory
  if (domainLib && typeof domainLib.close === 'function') domainLib.close();

  // Cleanup test directory
  if (fs.existsSync(testDataDir)) fs.rmSync(testDataDir, { recursive: true, force: true });

  console.log('\n🎉 [Success] All Google Research Harness² Architecture tests passed cleanly!\n');
}

runHarness2Tests().catch((err) => {
  console.error('❌ [Failure] Harness2 test suite failed:', err);
  process.exit(1);
});

// scripts/test_ts_execution.ts
// TypeScript native execution and comprehensive verification of Wave 1, 2, 3 migrated modules

import assert from 'assert';
import type { Session, AgentProfile, StandardSkill, ContextPlan } from 'types';
import skillLoader from '../../src/core/skills/skill-loader.js';
import skillInstaller from '../../src/core/skills/skill-installer.js';
import contextRouter from '../../src/core/context/context-router.js';
import domainLibrary from '../../src/core/memory/domain-library.js';
import HarnessSpec from '../../src/core/engine/harness2-spec.js';
import budgetManager from '../../src/core/context/budget.js';
import orchestrator from '../../src/core/skills/orchestrator.js';
import longTermMemory from '../../src/core/memory/long-term-memory.js';
import artifactManager from '../../src/core/memory/artifact-manager.js';
import assistant from '../../src/modules/tasks/assistant.js';
import projectOrchestrator from '../../src/modules/tasks/project-orchestrator.js';
import modelManager from '../../src/models/index.js';
import { renderDomainGuidanceXml, renderLtmXml } from '../../src/protocol/renderers.js';

console.log('🧪 [TypeScript Test Suite] Verifying Wave 1, 2, 3 Migrated TypeScript Modules...\n');

// 1. Verify src/types/session.ts
console.log('▶ 1. Testing Static Type Interface (AgentProfile)...');
const mockProfile: AgentProfile = {
  profileId: 'architect-ts',
  name: 'System Architect (TS Edition)',
  role: 'architect',
  guards: ['safety', 'coding'],
  defaultSkill: 'task-planner',
  standardSkills: ['task-planner', 'code-review'],
  tools: ['file', 'shell'],
};
assert.strictEqual(mockProfile.profileId, 'architect-ts');
console.log('   ✅ Static Type Interface (AgentProfile) verified cleanly.');

// 2. Verify core/harness2-spec.ts
console.log('\n▶ 2. Testing core/harness2-spec.ts...');
const baseHarness = HarnessSpec.fromProfile(mockProfile);
assert.strictEqual(baseHarness.metadata.profileId, 'architect-ts');
assert.ok(baseHarness.c2_guards.includes('safety'));

const refined = HarnessSpec.inherit(baseHarness, {
  c5_tool_guidance: 'TS strict enforcement guidance',
});
assert.ok(refined.c5_tool_guidance.includes('TS strict enforcement'));
assert.ok(refined.toSystemPromptSection().includes('<harness2_specification'));
console.log('   ✅ core/harness2-spec.ts differential inheritance verified.');

// 3. Verify core/budget.ts
console.log('\n▶ 3. Testing core/budget.ts...');
const tokenCount = budgetManager.estimateTokens('Hello TypeScript World! Welcome');
assert.ok(tokenCount > 0, 'Token count should be positive');
const slots = budgetManager.inspectSlots({}, { system: 'system prompt', user: 'user input' });
assert.ok(slots.totalTokens >= 0);

// Dynamic soft budget and flag resolution verification
assert.strictEqual(budgetManager.resolveSoftBudget({ tier: 1 }), 8000, 'Tier 1 should resolve to 8000 tokens');
assert.strictEqual(budgetManager.resolveSoftBudget({ tier: 2 }), 3500, 'Tier 2 should resolve to 3500 tokens');
assert.strictEqual(budgetManager.resolveSoftBudget({ endpoint: 'ollama' }), 3500, 'Local ollama should resolve to 3500 tokens');
assert.strictEqual(budgetManager.resolveSoftBudget({}, {}, { budget: 5000 }), 5000, 'Flag override should take precedence');
assert.strictEqual(budgetManager.resolveSoftBudget({}, { softBudget: 6000 }), 6000, 'Options softBudget should take precedence over defaults');
console.log(`   ✅ core/budget.ts token estimator & dynamic soft budget resolution verified (${tokenCount} tokens).`);

// 4. Verify core/domain-library.ts
console.log('\n▶ 4. Testing core/domain-library.ts...');
const detectedDomain = domainLibrary.detectDomain('refactor typescript modules and functions');
assert.strictEqual(detectedDomain, 'software-engineering');
const xmlGuide = renderDomainGuidanceXml(domainLibrary.getGuidanceSnapshot('software-engineering', 2));
assert.ok(typeof xmlGuide === 'string');
console.log(`   ✅ core/domain-library.ts verified (domain: ${detectedDomain}).`);

// 5. Verify core/skill-loader.ts
console.log('\n▶ 5. Testing core/skill-loader.ts...');
const allSkills = skillLoader.listSkills();
assert.ok(allSkills.length >= 7, 'SkillLoader should return all standard skills');
const matched = skillLoader.matchSkill('please review this code');
assert.ok(matched, 'Should match code-review skill');
console.log(`   ✅ core/skill-loader.ts verified (${allSkills.length} skills, matched: ${matched?.name}).`);

// 6. Verify core/skill-installer.ts
console.log('\n▶ 6. Testing core/skill-installer.ts...');
const rawUrl = skillInstaller.normalizeUrl('https://github.com/google/antigravity/blob/main/skills/test/SKILL.md');
assert.strictEqual(rawUrl, 'https://raw.githubusercontent.com/google/antigravity/main/skills/test/SKILL.md');
const validation = skillInstaller.validateSkill('---\nname: valid-test\n---\nBody');
assert.strictEqual(validation.valid, true);
console.log('   ✅ core/skill-installer.ts URL normalization and validation verified.');

// 7. Verify core/context-router.ts
console.log('\n▶ 7. Testing core/context-router.ts...');
const planTier0: ContextPlan = contextRouter.route('hello nice to meet you');
assert.strictEqual(planTier0.tier, 0);
const planTier1: ContextPlan = contextRouter.route('read and edit the file');
assert.strictEqual(planTier1.tier, 1);
assert.ok(planTier1.activeSkills.includes('file'));
const planTier2: ContextPlan = contextRouter.route('[plan] large-scale system refactoring');
assert.strictEqual(planTier2.tier, 2);
assert.strictEqual(planTier2.name, 'agentic');
console.log('   ✅ core/context-router.ts 3-tier routing verified (Tier 0, Tier 1, Tier 2).');

// 8. Verify core/orchestrator.ts
console.log('\n▶ 8. Testing core/orchestrator.ts...');
const mockSession: Session = {
  sessionId: 'test-ts-session',
  context: {},
  history: [],
};
orchestrator.bindProfile(mockSession, 'developer');
assert.strictEqual(mockSession.profile?.profileId, 'developer');
assert.strictEqual(mockSession.context.role, 'developer');
orchestrator.switchProfile(mockSession, 'chat');
assert.strictEqual(mockSession.profile?.profileId, 'chat');
console.log('   ✅ core/orchestrator.ts bind and switch verified.');

// 9. Verify core/long-term-memory.ts
console.log('\n▶ 9. Testing core/long-term-memory.ts...');
const mem = longTermMemory.loadMemory();
assert.ok(typeof mem === 'string');
const xmlMem = renderLtmXml(longTermMemory.getSnapshot(500));
assert.ok(xmlMem.includes('<long_term_memory>'));
console.log('   ✅ core/long-term-memory.ts verified.');

// 10. Verify core/artifact-manager.ts
console.log('\n▶ 10. Testing core/artifact-manager.ts...');
const planPath = artifactManager.createPlanFile('test-session', 'TS Goal', [
  { id: '1', description: 'Step One', goal: 'Initial goal' },
]);
assert.ok(planPath.includes('plan_test-session.md'));
const updatedStep = artifactManager.updatePlanStep('test-session', '1', true, 'Done');
assert.strictEqual(updatedStep, true);
artifactManager.cleanupPlan('test-session', false);
console.log('   ✅ core/artifact-manager.ts verified.');

// 11. Verify core/assistant.ts & project-orchestrator.ts
console.log('\n▶ 11. Testing core/assistant.ts & core/project-orchestrator.ts...');
const task = assistant.enqueueTask({
  title: 'TS Automated Task',
  prompt: 'Verify TS Assistant',
  profileId: 'developer',
});
assert.strictEqual(task.status, 'pending');
assert.ok(task.id.startsWith('task-'));
assistant.cancelTask(task.id, 'Test cancel');
assert.strictEqual(task.status, 'cancelled');
assistant.deleteTask(task.id);

const decomp = projectOrchestrator.decomposeProject('3D Blender game development', { autoEnqueue: false });
assert.ok(decomp.totalPhases >= 5);
console.log(`   ✅ core/assistant.ts & project-orchestrator.ts verified (${decomp.totalPhases} phases).`);

// 12. Verify protocol/parser.ts
console.log('\n▶ 12. Testing protocol/parser.ts...');
const { escapeXml, safeCDATA, unwrapCDATA, stripXmlAndCdata, parseAgentXml } = await import('../../src/protocol/parser.js');
assert.strictEqual(escapeXml('<foo & bar>'), '&lt;foo &amp; bar&gt;');
assert.strictEqual(safeCDATA('test data'), '<![CDATA[\ntest data\n]]>');
assert.strictEqual(unwrapCDATA('<![CDATA[\nunclosed response'), 'unclosed response');
assert.strictEqual(stripXmlAndCdata('<final><![CDATA[\nHello <b>world</b>'), 'Hello world');
const parsed = parseAgentXml('<agent_response><tool_call skill="file" function="readFile"><path>test.txt</path></tool_call></agent_response>');
assert.ok(parsed.tool_call);
assert.strictEqual(parsed.tool_call?.skill, 'file');
console.log('   ✅ protocol/parser.ts verified.');

// 13. Verify core/context.ts
console.log('\n▶ 13. Testing core/context.ts...');
const { default: contextManager } = await import('../../src/core/context/context.js');
const testCtxSession: any = { id: 'test-session', context: {} };
contextManager.normalize(testCtxSession);
assert.ok(testCtxSession.context.layer);
assert.ok(testCtxSession.context.cache);
testCtxSession.context.layer.working_memory = { item: ['TS memory item 1'] };
const xml = contextManager.toPromptXml(testCtxSession, 'hello');
assert.ok(xml.includes('<context_layer>'));
assert.ok(xml.includes('TS memory item 1'));
console.log('   ✅ core/context.ts verified.');

// 14. Verify prompts/index.ts
console.log('\n▶ 14. Testing prompts/index.ts...');
const { default: promptBook } = await import('../../src/prompts/index.js');
const composed = promptBook.compose('coder', 'task-planner', ['agent'], 'proceed with code refactoring');
assert.ok(composed.system.includes('<system>'));
assert.ok(composed.user.includes('<user_request>'));
assert.ok(composed.contextPlan);
console.log('   ✅ prompts/index.ts verified.');

// 15. Verify core/harness2-loop.ts
console.log('\n▶ 15. Testing core/harness2-loop.ts...');
const harness2LoopMod = await import('../../src/core/engine/harness2-loop.js');
const harness2Loop = harness2LoopMod.default || harness2LoopMod;
assert.ok(harness2Loop);
assert.strictEqual(typeof harness2Loop.runWithRefinedHarness, 'function');
console.log('   ✅ core/harness2-loop.ts verified.');

// 16. Verify core/engine.ts
console.log('\n▶ 16. Testing core/engine.ts...');
const engineMod = await import('../../src/core/engine/engine.js');
const engineInst = engineMod.default || engineMod;
assert.ok(engineInst);
assert.strictEqual(typeof engineInst.run, 'function');
assert.strictEqual(typeof engineInst._truncateForHistory, 'function');
const truncatedSample = engineInst._truncateForHistory('Hello TS Engine '.repeat(50), 100);
assert.ok(truncatedSample.includes('[truncated]'));
const parsedPlan = engineInst._parsePlan('<step id="1"><description>Test TS Plan</description><goal>TS Goal</goal></step>');
assert.strictEqual(parsedPlan.steps.length, 1);
assert.strictEqual(parsedPlan.steps[0].id, '1');
assert.strictEqual(parsedPlan.steps[0].description, 'Test TS Plan');
console.log('   ✅ core/engine.ts verified.');

// 17. Verify core/runner.ts
console.log('\n▶ 17. Testing core/runner.ts...');
const runnerMod = await import('../../src/core/engine/runner.js');
const runnerInst = runnerMod.default || runnerMod;
assert.ok(runnerInst);
assert.strictEqual(typeof runnerInst.initialize, 'function');
assert.strictEqual(typeof runnerInst.run, 'function');
assert.strictEqual(typeof runnerInst.handleSlashCommand, 'function');
const runnerSkills = runnerInst.listSkills();
assert.ok(Array.isArray(runnerSkills));
console.log('   ✅ core/runner.ts verified.');

// 18. Verify src/main.ts
console.log('\n▶ 18. Testing src/main.ts...');
const mainMod = await import('../../src/cli/main.js');
assert.ok(mainMod);
assert.strictEqual(typeof mainMod.command, 'function');
assert.strictEqual(typeof mainMod.main, 'function');
console.log('   ✅ src/main.ts verified.');

// 19. Verify Phase 1 (Protocol, Config, Log, State, Cache)
console.log('\n▶ 19. Testing Phase 1 (Protocol, Config, Log, State, Cache)...');
const protocolMod: any = await import('../../src/protocol/index.js');
const protocolValidator = protocolMod.validate || protocolMod.default?.validate;
assert.ok(protocolValidator && protocolMod.buildContextLayerXml && protocolMod.parseAgentXml);
const parsedAgent = protocolMod.parseAgentXml('<agent_response><thought>testing</thought></agent_response>');
assert.strictEqual(parsedAgent.thought, 'testing');

const configMod = await import('../../src/infra/config/index.js');
const configInst = configMod.default || configMod;
assert.ok(configInst.get('default.model'));

const loggerMod = await import('../../src/infra/log/index.js');
const loggerInst = loggerMod.default || loggerMod;
assert.ok(typeof loggerInst.info === 'function' && typeof loggerInst.recordMetrics === 'function');

const stateMod = await import('../../src/infra/state/index.js');
const stateInst = stateMod.default || stateMod;
assert.ok(typeof stateInst.initSession === 'function' && typeof stateInst.loadSession === 'function');

const cacheMod = await import('../../src/infra/cache/index.js');
const cacheInst = cacheMod.default || cacheMod;
assert.ok(typeof cacheInst.initCache === 'function' && typeof cacheInst.verifyCompleteness === 'function');
const mockCacheSession: any = { sessionId: 'test', context: {} };
const initializedCache = cacheInst.initCache(mockCacheSession);
assert.ok(Array.isArray(initializedCache.discoveredAssets));
console.log('   ✅ Phase 1 modules verified cleanly.');

// 20. Verify Phase 2 (Guards, Profiles, Harness, Models)
console.log('\n▶ 20. Testing Phase 2 (Guards, Profiles, Harness, Models)...');
const guardsMod: any = await import('../../src/guards/index.js');
const pathGuardInst = guardsMod.pathGuard || guardsMod.default?.pathGuard || (await import('../../src/guards/path-guard.js')).default;
assert.strictEqual(pathGuardInst.isPathSafe('test.txt').isSafe, true);

const orchestratorMod = await import('../../src/core/skills/orchestrator.js');
const orchestratorInst = orchestratorMod.default || orchestratorMod;
assert.ok(orchestratorInst.listProfiles && Array.isArray(orchestratorInst.listProfiles()));
assert.ok(orchestratorInst.getProfile('developer'));

const harnessMod = await import('../../src/harness/index.js');
const harnessInst = harnessMod.default || harnessMod;
assert.strictEqual(typeof harnessInst.execute, 'function');

const modelsMod = await import('../../src/models/index.js');
const modelsInst = modelsMod.default || modelsMod;
assert.ok(modelsInst.models && modelsInst.getActiveModelId());
console.log('   ✅ Phase 2 modules verified cleanly.');

// 21. Verify Phase 3 (Agent-Tools, UI, Server, Gateway, CLI-Handlers)
console.log('\n▶ 21. Testing Phase 3 (Agent-Tools, UI, Server, Gateway, CLI-Handlers)...');
const { default: agentToolsMod } = await import('../../src/agent-tools/index.js');
const skillsList = agentToolsMod.listSkills();
assert.ok(skillsList.length >= 6, 'Agent-tools should list 6+ core tools');

const uiMod = await import('../../src/cli/ui.js');
const uiInst = uiMod.default || uiMod;
assert.strictEqual(typeof uiInst.formatPrompt, 'function');

const cliHandlersMod = await import('../../src/cli/cli-handlers.js');
const cliHandlersInst = cliHandlersMod.default || cliHandlersMod;
assert.ok(cliHandlersInst.commands['/help']);

const gatewayMod = await import('../../src/gateway/index.js');
const GatewayClass = gatewayMod.HarnessGateway || gatewayMod.default || gatewayMod;
const gw = new GatewayClass();
assert.ok(gw.hasProviders);

const serverMod = await import('../../src/server/server.js');
const ServerClass = serverMod.BrainServer || serverMod.default || serverMod;
const srv = new ServerClass(9999);
assert.strictEqual(srv.port, 9999);

const indexMod = await import('../../index.js');
assert.strictEqual(typeof indexMod.main, 'function');
console.log('   ✅ Phase 3 modules verified cleanly.');

// 22. Verify core/flag-parser.ts
console.log('\n▶ 22. Testing core/flag-parser.ts...');
const FlagParserMod = await import('../../src/infra/flag-parser.js');
const FlagParser = FlagParserMod.default || FlagParserMod;
const parse1 = FlagParser.parse('/plan [image] proceed with refactoring --model gemma-4 -v');
assert.strictEqual(parse1.command, '/plan');
assert.strictEqual(parse1.flags.task, 'image');
assert.strictEqual(parse1.flags.model, 'gemma-4');
assert.strictEqual(parse1.flags.verbose, true);
assert.strictEqual(parse1.cleanInput, '/plan proceed with refactoring');

const parse2 = FlagParser.parse('/skills install https://example.com/SKILL.md -g --name custom-tool');
assert.strictEqual(parse2.flags.global, true);
assert.strictEqual(parse2.flags.name, 'custom-tool');
assert.strictEqual(parse2.args[2], 'https://example.com/SKILL.md');

const parse3 = FlagParser.parse('serve --port=4000');
assert.strictEqual(parse3.flags.port, 4000);

const parse4 = FlagParser.parse('analyze this code [skill:code-review] [tier:1] [budget:5000] [profile:reviewer]');
assert.strictEqual(parse4.flags.skill, 'code-review');
assert.strictEqual(parse4.flags.tier, 1);
assert.strictEqual(parse4.flags.budget, 5000);
assert.strictEqual(parse4.flags.profile, 'reviewer');
assert.strictEqual(parse4.cleanInput, 'analyze this code');

// Test JIT SkillLoader inline suffix tag matching
const skillMatch = skillLoader.matchSkill('please review this function [skill:code-review]');
assert.ok(skillMatch && skillMatch.name === 'code-review', 'Inline suffix skill tag should resolve to code-review');

// Test Specialized task detection anywhere in string
const taskMatch = modelManager.detectSpecializedTask('implement new algorithm [coding]');
assert.ok(taskMatch && taskMatch.task === 'coding', 'Inline coding tag should resolve to coding task');

console.log('   ✅ core/flag-parser.ts verified cleanly.');

// 23. Verify core/sandbox
console.log('\n▶ 23. Testing core/sandbox subdomain & manager...');
const { sandboxManager, EnvSanitizer, HostJailDriver, DockerSandboxDriver } = await import('../../src/core/index.js');
assert.ok(sandboxManager, 'sandboxManager must be exported from src/core');
assert.ok(EnvSanitizer, 'EnvSanitizer must be exported from src/core');
assert.ok(HostJailDriver, 'HostJailDriver must be exported from src/core');
assert.ok(DockerSandboxDriver, 'DockerSandboxDriver must be exported from src/core');
assert.strictEqual(sandboxManager.getActiveDriverName(), 'host-jail');
console.log('   ✅ core/sandbox subdomain verified cleanly.');

console.log('\n🎉 ALL MODULES (Phases 1, 2, 3 + Waves 1~5 + FlagParser + Sandbox) TYPESCRIPT MIGRATION PASSED 100% CLEANLY!');

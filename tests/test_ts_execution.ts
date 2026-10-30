// scripts/test_ts_execution.ts
// TypeScript 네이티브 실행 및 Wave 1, 2, 3 마이그레이션 모듈 종합 검증

import assert from 'assert';
import type { Session, AgentProfile, StandardSkill, ContextPlan } from '../types';
import skillLoader from '../src/core/skills/skill-loader';
import skillInstaller from '../src/core/skills/skill-installer';
import contextRouter from '../src/core/context/context-router';
import domainLibrary from '../src/core/memory/domain-library';
import HarnessSpec from '../src/core/execution/harness2-spec';
import budgetManager from '../src/core/context/budget';
import orchestrator from '../src/core/skills/orchestrator';
import longTermMemory from '../src/core/memory/long-term-memory';
import artifactManager from '../src/core/memory/artifact-manager';
import assistant from '../src/core/tasks/assistant';
import projectOrchestrator from '../src/core/tasks/project-orchestrator';
import modelManager from '../src/models';

console.log('🧪 [TypeScript Test Suite] Verifying Wave 1, 2, 3 Migrated TypeScript Modules...\n');

// 1. types/session.d.ts 검증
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

// 2. core/harness2-spec.ts 검증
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

// 3. core/budget.ts 검증
console.log('\n▶ 3. Testing core/budget.ts...');
const tokenCount = budgetManager.estimateTokens('Hello TypeScript World! 안녕하세요');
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

// 4. core/domain-library.ts 검증
console.log('\n▶ 4. Testing core/domain-library.ts...');
const detectedDomain = domainLibrary.detectDomain('refactor typescript modules and functions');
assert.strictEqual(detectedDomain, 'software-engineering');
const xmlGuide = domainLibrary.buildXmlGuidance('software-engineering', 2);
assert.ok(typeof xmlGuide === 'string');
console.log(`   ✅ core/domain-library.ts verified (domain: ${detectedDomain}).`);

// 5. core/skill-loader.ts 검증
console.log('\n▶ 5. Testing core/skill-loader.ts...');
const allSkills = skillLoader.listSkills();
assert.ok(allSkills.length >= 7, 'SkillLoader should return all standard skills');
const matched = skillLoader.matchSkill('코드 리뷰 해줘');
assert.ok(matched, 'Should match code-review skill');
console.log(`   ✅ core/skill-loader.ts verified (${allSkills.length} skills, matched: ${matched?.name}).`);

// 6. core/skill-installer.ts 검증
console.log('\n▶ 6. Testing core/skill-installer.ts...');
const rawUrl = skillInstaller.normalizeUrl('https://github.com/google/antigravity/blob/main/skills/test/SKILL.md');
assert.strictEqual(rawUrl, 'https://raw.githubusercontent.com/google/antigravity/main/skills/test/SKILL.md');
const validation = skillInstaller.validateSkill('---\nname: valid-test\n---\nBody');
assert.strictEqual(validation.valid, true);
console.log('   ✅ core/skill-installer.ts URL normalization and validation verified.');

// 7. core/context-router.ts 검증
console.log('\n▶ 7. Testing core/context-router.ts...');
const planTier0: ContextPlan = contextRouter.route('안녕 반가워');
assert.strictEqual(planTier0.tier, 0);
const planTier1: ContextPlan = contextRouter.route('파일 읽어서 수정해줘');
assert.strictEqual(planTier1.tier, 1);
assert.ok(planTier1.activeSkills.includes('file'));
const planTier2: ContextPlan = contextRouter.route('[plan] 대규모 시스템 리팩토링');
assert.strictEqual(planTier2.tier, 2);
assert.strictEqual(planTier2.name, 'agentic');
console.log('   ✅ core/context-router.ts 3-tier routing verified (Tier 0, Tier 1, Tier 2).');

// 8. core/orchestrator.ts 검증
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

// 9. core/long-term-memory.ts 검증
console.log('\n▶ 9. Testing core/long-term-memory.ts...');
const mem = longTermMemory.loadMemory();
assert.ok(typeof mem === 'string');
const xmlMem = longTermMemory.buildXmlContext(500);
assert.ok(xmlMem.includes('<long_term_memory>'));
console.log('   ✅ core/long-term-memory.ts verified.');

// 10. core/artifact-manager.ts 검증
console.log('\n▶ 10. Testing core/artifact-manager.ts...');
const planPath = artifactManager.createPlanFile('test-session', 'TS Goal', [
  { id: '1', description: 'Step One', goal: 'Initial goal' },
]);
assert.ok(planPath.includes('plan_test-session.md'));
const updatedStep = artifactManager.updatePlanStep('test-session', '1', true, 'Done');
assert.strictEqual(updatedStep, true);
artifactManager.cleanupPlan('test-session', false);
console.log('   ✅ core/artifact-manager.ts verified.');

// 11. core/assistant.ts & project-orchestrator.ts 검증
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

const decomp = projectOrchestrator.decomposeProject('3D Blender 게임 개발', { autoEnqueue: false });
assert.ok(decomp.totalPhases >= 5);
console.log(`   ✅ core/assistant.ts & project-orchestrator.ts verified (${decomp.totalPhases} phases).`);

// 12. protocol/parser.ts 검증
console.log('\n▶ 12. Testing protocol/parser.ts...');
const { escapeXml, safeCDATA, parseAgentXml } = require('../src/protocol/parser');
assert.strictEqual(escapeXml('<foo & bar>'), '&lt;foo &amp; bar&gt;');
assert.strictEqual(safeCDATA('test data'), '<![CDATA[\ntest data\n]]>');
const parsed = parseAgentXml('<agent_response><tool_call skill="file" function="readFile"><path>test.txt</path></tool_call></agent_response>');
assert.ok(parsed.tool_call);
assert.strictEqual(parsed.tool_call?.skill, 'file');
console.log('   ✅ protocol/parser.ts verified.');

// 13. core/context.ts 검증
console.log('\n▶ 13. Testing core/context.ts...');
const contextManager = require('../src/core/context/context');
const testCtxSession: any = { id: 'test-session', context: {} };
contextManager.normalize(testCtxSession);
assert.ok(testCtxSession.context.layer);
assert.ok(testCtxSession.context.cache);
testCtxSession.context.layer.working_memory = { item: ['TS memory item 1'] };
const xml = contextManager.toPromptXml(testCtxSession, 'hello');
assert.ok(xml.includes('<context_layer>'));
assert.ok(xml.includes('TS memory item 1'));
console.log('   ✅ core/context.ts verified.');

// 14. prompts/index.ts 검증
console.log('\n▶ 14. Testing prompts/index.ts...');
const promptBook = require('../src/prompts');
const composed = promptBook.compose('coder', 'task-planner', ['agent'], '코드 리팩토링 진행해줘');
assert.ok(composed.system.includes('<system>'));
assert.ok(composed.user.includes('<user_request>'));
assert.ok(composed.contextPlan);
console.log('   ✅ prompts/index.ts verified.');

// 15. core/harness2-loop.ts 검증
console.log('\n▶ 15. Testing core/harness2-loop.ts...');
const harness2LoopMod = require('../src/core/execution/harness2-loop');
const harness2Loop = harness2LoopMod.default || harness2LoopMod;
assert.ok(harness2Loop);
assert.strictEqual(typeof harness2Loop.runWithRefinedHarness, 'function');
console.log('   ✅ core/harness2-loop.ts verified.');

// 16. core/engine.ts 검증
console.log('\n▶ 16. Testing core/engine.ts...');
const engineMod = require('../src/core/execution/engine');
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

// 17. core/runner.ts 검증
console.log('\n▶ 17. Testing core/runner.ts...');
const runnerMod = require('../src/core/execution/runner');
const runnerInst = runnerMod.default || runnerMod;
assert.ok(runnerInst);
assert.strictEqual(typeof runnerInst.initialize, 'function');
assert.strictEqual(typeof runnerInst.run, 'function');
assert.strictEqual(typeof runnerInst.handleSlashCommand, 'function');
const runnerSkills = runnerInst.listSkills();
assert.ok(Array.isArray(runnerSkills));
console.log('   ✅ core/runner.ts verified.');

// 18. src/main.ts 검증
console.log('\n▶ 18. Testing src/main.ts...');
const mainMod = require('../src/cli/main');
assert.ok(mainMod);
assert.strictEqual(typeof mainMod.command, 'function');
assert.strictEqual(typeof mainMod.main, 'function');
console.log('   ✅ src/main.ts verified.');

// 19. Phase 1 (Protocol, Config, Log, State, Cache) 검증
console.log('\n▶ 19. Testing Phase 1 (Protocol, Config, Log, State, Cache)...');
const protocolMod = require('../src/protocol');
assert.ok(protocolMod.validate && protocolMod.buildContextLayerXml && protocolMod.parseAgentXml);
const parsedAgent = protocolMod.parseAgentXml('<agent_response><thought>testing</thought></agent_response>');
assert.strictEqual(parsedAgent.thought, 'testing');

const configMod = require('../src/infra/config');
const configInst = configMod.default || configMod;
assert.ok(configInst.get('default.model'));

const loggerMod = require('../src/infra/log');
const loggerInst = loggerMod.default || loggerMod;
assert.ok(loggerInst.info && loggerInst.recordMetrics);

const stateMod = require('../src/infra/state');
const stateInst = stateMod.default || stateMod;
assert.ok(stateInst.initSession && stateInst.loadSession);

const cacheMod = require('../src/infra/cache');
const cacheInst = cacheMod.default || cacheMod;
assert.ok(cacheInst.initCache && cacheInst.verifyCompleteness);
const mockCacheSession: any = { sessionId: 'test', context: {} };
const initializedCache = cacheInst.initCache(mockCacheSession);
assert.ok(Array.isArray(initializedCache.discoveredAssets));
console.log('   ✅ Phase 1 modules verified cleanly.');

// 20. Phase 2 (Guards, Profiles, Harness, Models) 검증
console.log('\n▶ 20. Testing Phase 2 (Guards, Profiles, Harness, Models)...');
const guardsMod = require('../src/guards');
const pathGuardInst = guardsMod.pathGuard || guardsMod.default?.pathGuard || require('../src/guards/path-guard');
assert.strictEqual(pathGuardInst.isPathSafe('test.txt').isSafe, true);

const orchestratorMod = require('../src/core/skills/orchestrator');
const orchestratorInst = orchestratorMod.default || orchestratorMod;
assert.ok(orchestratorInst.listProfiles && Array.isArray(orchestratorInst.listProfiles()));
assert.ok(orchestratorInst.getProfile('developer'));

const harnessMod = require('../src/harness');
const harnessInst = harnessMod.default || harnessMod;
assert.strictEqual(typeof harnessInst.execute, 'function');

const modelsMod = require('../src/models');
const modelsInst = modelsMod.default || modelsMod;
assert.ok(modelsInst.models && modelsInst.getActiveModelId());
console.log('   ✅ Phase 2 modules verified cleanly.');

// 21. Phase 3 (Agent-Tools, UI, Server, Gateway, CLI-Handlers) 검증
console.log('\n▶ 21. Testing Phase 3 (Agent-Tools, UI, Server, Gateway, CLI-Handlers)...');
const agentToolsMod = require('../src/agent-tools');
const skillsList = agentToolsMod.listSkills();
assert.ok(skillsList.length >= 6, 'Agent-tools should list 6+ core tools');
// Verify backward-compatibility bridge
const skillbookBridge = require('../src/skillbook');
assert.strictEqual(typeof skillbookBridge.listSkills, 'function');

const uiMod = require('../src/cli/ui');
const uiInst = uiMod.default || uiMod;
assert.strictEqual(typeof uiInst.formatPrompt, 'function');

const cliHandlersMod = require('../src/cli/cli-handlers');
const cliHandlersInst = cliHandlersMod.default || cliHandlersMod;
assert.ok(cliHandlersInst.commands['/help']);

const gatewayMod = require('../src/gateway/index');
const GatewayClass = gatewayMod.HarnessGateway || gatewayMod.default || gatewayMod;
const gw = new GatewayClass();
assert.ok(gw.store);

const serverMod = require('../src/server/server');
const ServerClass = serverMod.BrainServer || serverMod.default || serverMod;
const srv = new ServerClass(9999);
assert.strictEqual(srv.port, 9999);

const indexMod = require('../index');
assert.strictEqual(typeof indexMod.main, 'function');
console.log('   ✅ Phase 3 modules verified cleanly.');

// 22. core/flag-parser.ts 검증
console.log('\n▶ 22. Testing core/flag-parser.ts...');
const FlagParserMod = require('../src/core/utils/flag-parser');
const FlagParser = FlagParserMod.default || FlagParserMod;
const parse1 = FlagParser.parse('/plan [image] 리팩토링 진행 --model gemma-4 -v');
assert.strictEqual(parse1.command, '/plan');
assert.strictEqual(parse1.flags.task, 'image');
assert.strictEqual(parse1.flags.model, 'gemma-4');
assert.strictEqual(parse1.flags.verbose, true);
assert.strictEqual(parse1.cleanInput, '/plan 리팩토링 진행');

const parse2 = FlagParser.parse('/skills install https://example.com/SKILL.md -g --name custom-tool');
assert.strictEqual(parse2.flags.global, true);
assert.strictEqual(parse2.flags.name, 'custom-tool');
assert.strictEqual(parse2.args[2], 'https://example.com/SKILL.md');

const parse3 = FlagParser.parse('serve --port=4000');
assert.strictEqual(parse3.flags.port, 4000);

const parse4 = FlagParser.parse('코드 분석해줘 [skill:code-review] [tier:1] [budget:5000] [profile:reviewer]');
assert.strictEqual(parse4.flags.skill, 'code-review');
assert.strictEqual(parse4.flags.tier, 1);
assert.strictEqual(parse4.flags.budget, 5000);
assert.strictEqual(parse4.flags.profile, 'reviewer');
assert.strictEqual(parse4.cleanInput, '코드 분석해줘');

// Test JIT SkillLoader inline suffix tag matching
const skillMatch = skillLoader.matchSkill('이 함수 좀 검토해줘 [skill:code-review]');
assert.ok(skillMatch && skillMatch.name === 'code-review', 'Inline suffix skill tag should resolve to code-review');

// Test Specialized task detection anywhere in string
const taskMatch = modelManager.detectSpecializedTask('새로운 알고리즘 구현 [coding]');
assert.ok(taskMatch && taskMatch.task === 'coding', 'Inline coding tag should resolve to coding task');

console.log('   ✅ core/flag-parser.ts verified cleanly.');

// 23. core/sandbox 검증
console.log('\n▶ 23. Testing core/sandbox subdomain & manager...');
const { sandboxManager, EnvSanitizer, HostJailDriver, DockerSandboxDriver } = require('../src/core');
assert.ok(sandboxManager, 'sandboxManager must be exported from src/core');
assert.ok(EnvSanitizer, 'EnvSanitizer must be exported from src/core');
assert.ok(HostJailDriver, 'HostJailDriver must be exported from src/core');
assert.ok(DockerSandboxDriver, 'DockerSandboxDriver must be exported from src/core');
assert.strictEqual(sandboxManager.getActiveDriverName(), 'host-jail');
console.log('   ✅ core/sandbox subdomain verified cleanly.');

console.log('\n🎉 ALL MODULES (Phases 1, 2, 3 + Waves 1~5 + FlagParser + Sandbox) TYPESCRIPT MIGRATION PASSED 100% CLEANLY!');

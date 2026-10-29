// scripts/test_ts_execution.ts
// TypeScript 네이티브 실행 및 1차 마이그레이션 모듈 종합 검증

import assert from 'assert';
import type { Session, AgentProfile, StandardSkill } from '../types';
import skillLoader from '../core/skill-loader';
import domainLibrary from '../core/domain-library';
import HarnessSpec from '../core/harness2-spec';
import budgetManager from '../core/budget';

console.log('🧪 [TypeScript Test Suite] Verifying Wave 1 Migrated TypeScript Modules...\n');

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
console.log(`   ✅ core/budget.ts token estimator verified (${tokenCount} tokens).`);

// 4. core/domain-library.ts 검증
console.log('\n▶ 4. Testing core/domain-library.ts...');
const detectedDomain = domainLibrary.detectDomain('refactor typescript modules and functions');
assert.strictEqual(detectedDomain, 'software-engineering');

const xmlGuide = domainLibrary.buildXmlGuidance('software-engineering', 2);
assert.ok(typeof xmlGuide === 'string');
console.log(`   ✅ core/domain-library.ts verified (domain: ${detectedDomain}).`);

// 5. 기존 JS 코어 모듈(SkillLoader)과의 상호 운용성 검증
console.log('\n▶ 5. Testing JS-to-TS Interop...');
const skills: StandardSkill[] = skillLoader.listSkills() as StandardSkill[];
assert.ok(skills.length >= 7, 'SkillLoader should return all standard skills');
console.log(`   ✅ JS-to-TS interop verified (${skills.length} standard skills loaded).`);

console.log('\n🎉 ALL WAVE 1 TYPESCRIPT MIGRATION TESTS PASSED 100% CLEANLY!');

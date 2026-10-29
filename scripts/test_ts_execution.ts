// scripts/test_ts_execution.ts
// TypeScript 네이티브 실행 및 Wave 1 & 2 마이그레이션 모듈 종합 검증

import assert from 'assert';
import type { Session, AgentProfile, StandardSkill, ContextPlan } from '../types';
import skillLoader, { SkillLoader } from '../core/skill-loader';
import skillInstaller, { SkillInstaller } from '../core/skill-installer';
import contextRouter, { ContextRouter } from '../core/context-router';
import domainLibrary, { DomainLibrary } from '../core/domain-library';
import HarnessSpec from '../core/harness2-spec';
import budgetManager, { ContextBudgetManager } from '../core/budget';

console.log('🧪 [TypeScript Test Suite] Verifying Wave 1 & Wave 2 Migrated TypeScript Modules...\n');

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

console.log('\n🎉 ALL WAVE 1 & WAVE 2 TYPESCRIPT MIGRATION TESTS PASSED 100% CLEANLY!');

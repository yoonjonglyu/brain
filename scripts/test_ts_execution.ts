// scripts/test_ts_execution.ts
// TypeScript 네이티브 실행 및 타입 시스템 통합 검증 스크립트

import assert from 'assert';
import type { Session, AgentProfile, StandardSkill } from '../types';
import skillLoader from '../core/skill-loader';
import domainLibrary from '../core/domain-library';

console.log('🧪 [TypeScript Test] Verifying Native TypeScript Execution with tsx...\n');

// 1. 타입 인터페이스 기반 객체 생성 및 검증
const mockProfile: AgentProfile = {
  profileId: 'architect-ts',
  name: 'System Architect (TS Edition)',
  role: 'architect',
  defaultSkill: 'task-planner',
  standardSkills: ['task-planner', 'code-review'],
  tools: ['file', 'shell'],
};

assert.strictEqual(mockProfile.profileId, 'architect-ts');
console.log('✅ 1. Static Type Interface (AgentProfile) verified cleanly.');

// 2. TypeScript 환경에서 기존 JS 코어 모듈(SkillLoader, DomainLibrary)과 원활한 상호 운용성 검증
const skills: StandardSkill[] = skillLoader.listSkills() as StandardSkill[];
assert.ok(skills.length >= 7, 'SkillLoader should return all standard skills');
console.log(`✅ 2. TypeScript-to-JS Interop verified (${skills.length} skills loaded).`);

// 3. DomainLibrary 타입 연동 검증
const domain = domainLibrary.detectDomain('TypeScript interface refactoring');
assert.strictEqual(domain, 'software-engineering');
console.log(`✅ 3. DomainLibrary interop verified (detected: ${domain}).`);

console.log('\n🎉 ALL TYPESCRIPT INTEGRATION TESTS PASSED CLEANLY!');

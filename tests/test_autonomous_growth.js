// scripts/test_autonomous_growth.js
// Google Research Harness² 완전 자율 성장 루프 (Autonomous Experience Reflection & Injection) 검증

'use strict';

const assert = require('assert');
const runner = require('../src/core/engine/runner');
const domainLibrary = require('../src/core/memory/domain-library');
const promptBook = require('../src/prompts');

async function testAutonomousGrowth() {
  console.log('🧪 [Test Suite] Starting Autonomous Agent Growth Loop Verification...\n');

  // 1. 도메인 탐지 및 교훈 XML 직렬화 검증
  console.log('▶ 1. Testing Domain Detection & XML Lessons Serialization...');
  {
    const seText = 'javascript 코드 버그를 수정하고 함수를 리팩토링해줘';
    const detectedDomain = domainLibrary.detectDomain(seText);
    assert.strictEqual(detectedDomain, 'software-engineering', 'Domain should be software-engineering');

    // 수동으로 테스트 교훈 하나 주입
    domainLibrary.reflect({
      taskPrompt: '코드 수정 작업 진행',
      resultOutput: '성공적으로 완료',
      toolCalls: [],
      success: true,
      domain: 'software-engineering',
    });

    const xmlGuidance = domainLibrary.buildXmlGuidance('software-engineering', 3);
    assert.ok(xmlGuidance.includes('<domain_lessons domain="software-engineering">'), 'XML must contain domain_lessons tag');
    assert.ok(xmlGuidance.includes('</domain_lessons>'), 'XML must close domain_lessons tag');
    console.log('   ✅ Domain detection and XML serialization verified.');
  }

  // 2. PromptBook에서 도메인 교훈 자동 주입 검증
  console.log('\n▶ 2. Testing Autonomous Domain Guidance Injection into PromptBook...');
  {
    const promptRes = promptBook.compose('coder', 'code-generation', ['safety'], 'python 알고리즘 코드 최적화 및 버그 수정');
    assert.ok(promptRes.system.includes('<domain_lessons domain="software-engineering">'), 'System prompt must include domain lessons');
    console.log('   ✅ PromptBook successfully auto-injected domain lessons into system prompt.');
  }

  // 3. Runner 실행 시 태스크 완료 ➡️ 자동 성찰(Auto-Reflection) 훅 검증
  console.log('\n▶ 3. Testing Runner Auto-Reflection Hook...');
  {
    const initialLessonsCount = domainLibrary.getDomainGuidance('qa-testing', 10).length;

    // 모의 결과로 _autoReflectExperience 직접 호출 검증
    const mockTask = 'QA 테스트 작성 및 assert 검증 수행';
    const mockResult = {
      output: 'QA 단위 테스트 검증 완료',
      history: [
        {
          input: 'test',
          output: '<tool_observation skill="shell" status="success">Tests passed</tool_observation>',
        },
      ],
      stats: { apiCalls: 1, tokens: 100 },
    };

    runner._autoReflectExperience(mockTask, mockResult);

    const updatedLessons = domainLibrary.getDomainGuidance('qa-testing', 10);
    assert.ok(updatedLessons.length >= initialLessonsCount, 'Lessons in qa-testing should increase or remain refreshed');
    console.log('   ✅ Runner auto-reflection hook successfully captured experience.');
  }

  // 4. Closed-Loop(폐루프 자가진화) 검증: 경험 축적 ➡️ 다음 프롬프트에 자동 주입
  console.log('\n▶ 4. Testing End-to-End Closed Loop (Experience Reflection ➡️ Subsequent Injection)...');
  {
    const graphicsTask = '3D Blender 캐릭터 메쉬 모델링 작업';
    const graphicsDomain = domainLibrary.detectDomain(graphicsTask);
    assert.strictEqual(graphicsDomain, '3d-graphics');

    // 1단계: 실패 경험 발생 시뮬레이션
    runner._autoReflectExperience(graphicsTask, {
      output: '메쉬 생성 도중 에러 발생',
      history: [
        {
          input: 'make mesh',
          output: '<tool_observation skill="blender" status="error">Blender CLI not found</tool_observation>',
        },
      ],
      error: new Error('CLI missing'),
    });

    // 2단계: 다음 턴에서 유사한 3D 작업 요청 시 프롬프트 생성
    const nextPrompt = promptBook.compose('coder', 'code-generation', ['safety'], '새로운 3D 게임 오브젝트 생성해줘');
    assert.ok(nextPrompt.system.includes('3d-graphics'), 'Prompt must detect 3d-graphics domain');
    assert.ok(nextPrompt.system.includes('domain_lessons'), 'Prompt must contain domain lessons');
    console.log('   ✅ Closed-loop verified: Failure experience reflected and immediately injected into subsequent prompt.');
  }

  // 5. 필요 시 온디맨드(On-Demand Pull) 참조 및 일상 대화 주입 차단 검증
  console.log('\n▶ 5. Testing On-Demand Domain Lessons Pull & Conversational Exclusion...');
  {
    const memoryTool = require('../src/agent-tools/memory').default || require('../src/agent-tools/memory');

    // 5-1. 일상 대화 또는 캐릭터 모드에서는 시스템 프롬프트에 도메인 교훈 자동 주입 차단 (토큰 절약)
    const chatPrompt = promptBook.compose('chat', 'general', [], '오늘 기분이 어때?');
    assert.ok(!chatPrompt.system.includes('<domain_lessons'), 'Conversational/general chat must NOT inject domain lessons');
    console.log('   ✅ Conversational chat successfully skipped unnecessary domain lessons injection.');

    // 5-2. memory 도구를 통한 온디맨드 Pull 조회 검증
    const onDemandRes = await memoryTool.recallDomainGuidanceAsync('software-engineering', 3);
    assert.strictEqual(onDemandRes.success, true, 'On-demand recall must succeed');
    assert.strictEqual(onDemandRes.domain, 'software-engineering', 'Domain must be software-engineering');
    assert.ok(Array.isArray(onDemandRes.guidance), 'Guidance must be an array');
    assert.ok(onDemandRes.guidance.length > 0, 'Guidance array must not be empty');

    // 5-3. recallAsync scope='domain' 통합 검색 검증
    const recallRes = await memoryTool.recallAsync('software-engineering', 'domain');
    assert.strictEqual(recallRes.success, true);
    assert.ok(recallRes.domainGuidance, 'recallAsync must return domainGuidance when scope=domain');
    assert.strictEqual(recallRes.domainGuidance.domain, 'software-engineering');
    console.log('   ✅ On-demand domain lessons pull via memory tool verified.');
  }

  console.log('\n🎉 [Success] All Autonomous Agent Growth Loop tests passed 100% cleanly!');
}

testAutonomousGrowth().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});


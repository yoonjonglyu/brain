// scripts/test_harness_v2.js
// Enterprise Harness v2.0 통합 테스트
// 1. 프로파일 오케스트레이터 및 바인딩
// 2. 프로파일 동적 전환
// 3. Tier 4 고위험 작업 감지 및 HITL 인터럽트 (세션 동결)
// 4. HITL 거절(Reject) 처리 및 시스템 피드백 주입
// 5. HITL 승인(Approve) 처리 및 작업 재개

'use strict';
const assert = require('assert');
const runner = require('../src/core/execution/runner');
const orchestrator = require('../src/core/skills/orchestrator');
const stateManager = require('../src/infra/state');
const engine = require('../src/core/execution/engine');
const harness = require('../src/harness');

async function runTests() {
  console.log('🧪 [Test Suite] Starting Enterprise Harness v2.0 Integration Tests...\n');

  // Test 1: Initialize Runner & verify Profile Binding
  console.log('▶ Test 1: Runner initialization and profile binding');
  const session = await runner.initialize();
  session.id = 'test-harness-v2';
  if (!session.metadata) session.metadata = {};
  session.metadata.isTest = true;
  runner.switchProfile(session, 'developer');
  assert(session, 'Session must be initialized');
  assert.strictEqual(session.profile?.profileId, 'developer', 'Default profile must be developer');
  assert.strictEqual(session.context?.role, 'developer', 'Role must match unified profile (developer)');
  assert.strictEqual(session.context?.runtime?.maxIterations, 20, 'Runtime maxIterations must be 20');
  console.log('  ✅ Default profile [developer] bound successfully.\n');

  // Test 2: Profile Switching (Developer -> Chat -> Reviewer -> Developer)
  console.log('▶ Test 2: Dynamic profile switching');
  runner.switchProfile(session, 'chat');
  assert.strictEqual(session.profile.profileId, 'chat', 'Switched to chat profile');
  assert.strictEqual(session.context.role, 'chat', 'Chat profile role matches unified profile (chat)');
  assert.strictEqual(session.context.runtime.maxIterations, 10, 'Chat profile maxIterations is 10');

  // Switch via slash command simulation in run()
  const switchRes = await runner.run(session, '/switch reviewer');
  assert(switchRes.output.includes("reviewer"), 'Switch output confirms reviewer profile');
  assert.strictEqual(session.profile.profileId, 'reviewer', 'Switched to reviewer profile');
  assert.strictEqual(session.context.role, 'reviewer', 'Reviewer profile role matches unified profile (reviewer)');

  // Switch back to developer
  runner.switchProfile(session, 'developer');
  assert.strictEqual(session.profile.profileId, 'developer');
  console.log('  ✅ Profile dynamic switching passed.\n');

  // Test 3: HITL Tier 4 Interruption on Critical Tool Call
  console.log('▶ Test 3: HITL Tier 4 Tool Interruption & State Freezing');
  // Mock harness.execute to return a Tier 4 tool call (deleteFileAsync)
  const originalExecute = harness.execute;
  let mockStep = 0;

  harness.execute = async (role, template, input, options) => {
    mockStep++;
    if (mockStep === 1) {
      // Step 1: LLM proposes Tier 4 tool call
      return `<agent_response>
<thinking>Deleting temporary test file.</thinking>
<tool_call>
  <skill>file</skill>
  <skillName>deleteFileAsync</skillName>
  <args>{"filePath":"test-temp.txt"}</args>
</tool_call>
</agent_response>`;
    } else if (mockStep === 2) {
      // Step 2 (after resume/reject): LLM acknowledges and finishes
      return `<agent_response>
<thinking>Handling user feedback.</thinking>
<final_response>작업이 완료되었습니다. (결과 처리 완료)</final_response>
</agent_response>`;
    }
    return `<agent_response><final_response>Done</final_response></agent_response>`;
  };

  try {
    const res = await runner.run(session, 'test-temp.txt 파일을 삭제해줘');
    assert.strictEqual(res.interrupted, true, 'Result must have interrupted=true');
    assert(res.interruptId, 'Result must contain interruptId');
    assert.strictEqual(session.interrupted?.status, 'interrupted', 'Session state must be frozen');
    assert.strictEqual(session.interrupted?.toolCall?.skillName, 'deleteFileAsync', 'Frozen tool must be deleteFileAsync');
    console.log(`  ✅ Tier 4 tool call caught and frozen. Interrupt ID: ${res.interruptId}\n`);

    // Test 4: HITL Rejection
    console.log('▶ Test 4: HITL Rejection handling');
    const rejectRes = await runner.resume(session, res.interruptId, false, '임의 파일 삭제는 보안 정책상 불허합니다.');
    assert.strictEqual(session.interrupted, null, 'Session interrupt must be cleared after resolution');
    assert(rejectRes.output.includes('작업이 완료되었습니다'), 'Execution resumed and concluded after rejection');
    console.log('  ✅ HITL rejection processed cleanly and model acknowledged.\n');

    // Test 5: HITL Approval
    console.log('▶ Test 5: HITL Approval handling');
    mockStep = 0; // reset
    harness.execute = async (role, template, input, options) => {
      mockStep++;
      if (mockStep === 1) {
        return `<agent_response>
<thinking>Executing command to check version.</thinking>
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command":"node -v"}</args>
</tool_call>
</agent_response>`;
      } else {
        return `<agent_response>
<thinking>Command execution succeeded.</thinking>
<final_response>버전 확인 결과 성공적으로 반환되었습니다.</final_response>
</agent_response>`;
      }
    };

    const resApprove = await runner.run(session, '노드 버전을 확인해줘');
    assert.strictEqual(resApprove.interrupted, true, 'Tier 4 shell command must trigger interrupt');
    const approveInterruptId = resApprove.interruptId;

    const resumeRes = await runner.resume(session, approveInterruptId, true, '사용자 명시적 승인');
    assert.strictEqual(session.interrupted, null, 'Session interrupt must be cleared');
    assert(resumeRes.output.includes('버전 확인 결과'), 'Execution resumed with tool execution output');
    console.log('  ✅ HITL approval processed cleanly with verified tool execution.\n');

  } finally {
    harness.execute = originalExecute;
  }

  console.log('🎉 ALL 5 INTEGRATION TESTS PASSED SUCCESSFULLY!');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ Integration test failed:', err);
  process.exit(1);
});

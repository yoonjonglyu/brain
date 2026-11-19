// tests/harness/harness-runner.test.ts
// Enterprise Harness v2.0 Runner, Dynamic Profile Switching & HITL Guardrails Integration Test

import assert from 'assert';
import runner from '../../src/core/engine/runner.js';
import orchestrator from '../../src/core/skills/orchestrator.js';
import stateManager from '../../src/infra/state/index.js';
import engine from '../../src/core/engine/engine.js';
import harness from '../../src/harness/index.js';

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
  assert.strictEqual(session.profile?.profileId, 'chat', 'Switched to chat profile');
  assert.strictEqual(session.context?.role, 'chat', 'Chat profile role matches unified profile (chat)');
  assert.strictEqual(session.context?.runtime?.maxIterations, 10, 'Chat profile maxIterations is 10');

  // Switch via slash command simulation in run()
  const switchRes = await runner.run(session, '/switch reviewer');
  assert(switchRes.output.includes("reviewer"), 'Switch output confirms reviewer profile');
  assert.strictEqual(session.profile?.profileId, 'reviewer', 'Switched to reviewer profile');
  assert.strictEqual(session.context?.role, 'reviewer', 'Reviewer profile role matches unified profile (reviewer)');

  // Switch back to developer
  runner.switchProfile(session, 'developer');
  assert.strictEqual(session.profile?.profileId, 'developer');
  console.log('  ✅ Profile dynamic switching passed.\n');

  // Test 3: HITL Tier 4 Interruption on Critical Tool Call
  console.log('▶ Test 3: HITL Tier 4 Tool Interruption & State Freezing');
  // Mock harness.execute to return a Tier 4 tool call (deleteFileAsync)
  const originalExecute = harness.execute;
  let mockStep = 0;

  harness.execute = async (role: any, template: any, input: any, options: any) => {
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
<final_response>Task completed. (Result processed)</final_response>
</agent_response>`;
    }
    return `<agent_response><final_response>Done</final_response></agent_response>`;
  };

  try {
    const res = await runner.run(session, 'Please delete the test-temp.txt file');
    assert.strictEqual(res.interrupted, true, 'Result must have interrupted=true');
    assert(res.interruptId, 'Result must contain interruptId');
    assert.strictEqual(session.interrupted?.status, 'interrupted', 'Session state must be frozen');
    assert.strictEqual(session.interrupted?.toolCall?.skillName, 'deleteFileAsync', 'Frozen tool must be deleteFileAsync');
    console.log(`  ✅ Tier 4 tool call caught and frozen. Interrupt ID: ${res.interruptId}\n`);

    // Test 4: HITL Rejection
    console.log('▶ Test 4: HITL Rejection handling');
    const rejectRes = await runner.resume(session, res.interruptId!, false, 'Arbitrary file deletion is disallowed by security policy.');
    assert.strictEqual(session.interrupted, null, 'Session interrupt must be cleared after resolution');
    assert(rejectRes.output.includes('Task completed'), 'Execution resumed and concluded after rejection');
    console.log('  ✅ HITL rejection processed cleanly and model acknowledged.\n');

    // Test 5: HITL Approval
    console.log('▶ Test 5: HITL Approval handling');
    mockStep = 0; // reset
    harness.execute = async (role: any, template: any, input: any, options: any) => {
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
<final_response>Version check result returned successfully.</final_response>
</agent_response>`;
      }
    };

    const resApprove = await runner.run(session, 'Please check the Node version');
    assert.strictEqual(resApprove.interrupted, true, 'Tier 4 shell command must trigger interrupt');
    const approveInterruptId = resApprove.interruptId!;

    const resumeRes = await runner.resume(session, approveInterruptId, true, 'Explicit user approval');
    assert.strictEqual(session.interrupted, null, 'Session interrupt must be cleared');
    assert(resumeRes.output.includes('Version check result'), 'Execution resumed with tool execution output');
    assert.ok(
      Array.isArray(session.context.approvedGrants) && session.context.approvedGrants.includes('shell.executeCommandAsync:bin:node'),
      'Approved shell binary pattern grant must be recorded in session'
    );
    assert.ok(
      Array.isArray(session.context.ledger?.recentActions) &&
      session.context.ledger.recentActions.some((a: any) => a.tool === 'shell.executeCommandAsync'),
      'FactLedger must record resumed HITL tool execution'
    );
    console.log('  ✅ HITL approval processed cleanly with verified tool execution & FactLedger sync.\n');

    // Test 6: Smart HITL Repeat Grant Reuse, /approve Management & Unattended Cron Pre-Authorization
    console.log('▶ Test 6: Smart HITL Grant Reuse, /approve Management & Unattended Cron Pre-Authorization');
    const listGrantsRes = await runner.handleSlashCommand(session, '/approve list');
    assert.ok(listGrantsRes && listGrantsRes.output.includes('HITL Approval Grants'), '/approve list must display grants');
    assert.ok(listGrantsRes!.output.includes('shell.executeCommandAsync'), '/approve list must include recorded shell grant');

    mockStep = 0;
    const resRepeat = await runner.run(session, 'Check node version again');
    assert.ok(!resRepeat.interrupted, 'Previously approved node shell command must NOT trigger duplicate HITL interrupt');
    assert.ok(resRepeat.output.includes('Version check result'), 'Repeat pre-authorized command completed directly');

    const revokeRes = await runner.handleSlashCommand(session, '/approve revoke 1');
    assert.ok(revokeRes && revokeRes.output.includes('Revoked approval grant'), '/approve revoke 1 must remove first grant');

    const clearRes = await runner.handleSlashCommand(session, '/approve clear');
    assert.ok(clearRes && clearRes.output.includes('Cleared'), '/approve clear must clear grants');
    const unattendedCronSession: any = {
      sessionId: 'assistant-cron-test',
      profile: { profileId: 'developer' },
      history: [],
      context: { role: 'developer', template: 'code-edit', unattended: true, unattendedCron: true, skills: ['shell', 'file'] },
    };
    mockStep = 0;
    const resCron = await runner.run(unattendedCronSession, 'Check node version in cron');
    assert.ok(!resCron.interrupted, 'Unattended cron session must execute without interactive HITL freeze');
    assert.ok(resCron.output.includes('Version check result'));
    console.log('  ✅ Smart HITL repeat grant reuse, /approve list/revoke/clear & unattended cron verified.\n');

  } finally {
    try {
      const { default: approvalGrantManager } = await import('../../src/guards/approval-grants.js');
      approvalGrantManager.clearGrants();
    } catch (_) {}
    harness.execute = originalExecute;
  }

  console.log('🎉 ALL 5 INTEGRATION TESTS PASSED SUCCESSFULLY!');
}

runTests().catch((err) => {
  console.error('❌ Integration test failed:', err);
  process.exit(1);
});

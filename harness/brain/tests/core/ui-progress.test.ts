// scripts/test_ui_progress.js
// Verification: UI real-time spinner behavior and engine/runner onProgress event delivery test

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import ui from '../../src/cli/ui.js';
import runner from '../../src/core/engine/runner.js';
import modelManager from '../../src/models/index.js';

async function testUiSpinner() {
  console.log('--- 1. Testing UI Spinner ---');
  ui.startSpinner('Testing live spinner...');
  assert((ui as any)._spinnerTimer !== null, 'Spinner timer should be active');
  
  await new Promise((r) => setTimeout(r, 250));
  
  ui.updateSpinner('Updating spinner message dynamically...');
  assert.strictEqual((ui as any)._spinnerMessage, 'Updating spinner message dynamically...');
  
  await new Promise((r) => setTimeout(r, 200));

  ui.printToolCall('file', 'readFile', { path: 'test.txt' });
  assert((ui as any)._spinnerTimer === null, 'Spinner should be stopped on printToolCall');

  ui.printToolResult('file', 'readFile', true, 'File read successfully (120 bytes)');
  
  ui.stopSpinner();
  console.log('✔ UI Spinner test passed!\n');
}

async function testProgressEvents() {
  console.log('--- 2. Testing Runner onProgress callback integration ---');
  const session = await runner.initialize();

  class MockProgressProvider {
    async generateStream(prompt: any, options: any, onChunk: any) {
      const text = '<agent_response><thought>UI Progress thinking...</thought><final_response>OK</final_response></agent_response>';
      if (onChunk) onChunk(text);
      return { text, modelId: 'mock-ui', metrics: { durationMs: 10 } };
    }
    async generate() {
      return '<agent_response><thought>UI Progress thinking...</thought><final_response>OK</final_response></agent_response>';
    }
  }
  modelManager.registerModel('mock-ui', new MockProgressProvider());
  modelManager.setActiveModel('mock-ui');
  modelManager.stages = { planner: 'mock-ui', worker: 'mock-ui', verifier: 'mock-ui' };
  modelManager.specialized = { image: 'mock-ui', coding: 'mock-ui', reasoning: 'mock-ui', fast: 'mock-ui', blender: 'mock-ui' };

  const events: any[] = [];
  const onProgress = (evt: any) => {
    events.push(evt);
  };

  const result = await runner.run(session, "Hello! What is today's date?", [], onProgress);
  console.log('Execution completed. Output length:', result.output.length);
  console.log('Collected progress events:', events.map(e => e.type));

  assert(events.length > 0, 'Should have received progress events');
  console.log('✔ Progress events test passed!\n');
}

async function main() {
  try {
    await testUiSpinner();
    await testProgressEvents();
    console.log('🎉 ALL TESTS PASSED SUCCESSFULLY!');
    process.exit(0);
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exit(1);
  }
}

main();

export {};

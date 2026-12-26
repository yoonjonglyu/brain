import assert from 'node:assert/strict';
import responseDispatcher from '../../src/core/engine/response-dispatcher.js';
import type { StepContext } from '../../src/core/engine/types.js';
import { Harness, HarnessGuardrailError } from '../../src/harness/index.js';
import modelManager from '../../src/models/index.js';
import budgetManager from '../../src/core/context/budget.js';
import { serializeTurnInputToXml } from '../../src/protocol/builder.js';

async function run() {
  const result = responseDispatcher.handlePartialResponse({ iteration: 1 } as StepContext);
  assert.equal(result.action, 'continue');
  const partial = serializeTurnInputToXml(result.nextInput);
  assert.equal(partial.isHarnessPayload, true);
  assert.match(partial.xml, /<system_feedback type="partial_received">/);
  assert.match(partial.xml, /Continue execution/);

  const retry = responseDispatcher.handleErrorResponse({ error_response: {
    code: 'INVALID_ARGS', message: 'Missing path', retry_with: { skill: 'file', skillName: 'readFileAsync', args: { filePath: 'README.md' } },
  } }, { iteration: 1 } as StepContext);
  const retryXml = serializeTurnInputToXml(retry.nextInput);
  assert.equal(retryXml.isHarnessPayload, true);
  assert.match(retryXml.xml, /<system_feedback type="error_retry">/);
  assert.match(retryXml.xml, /<code>INVALID_ARGS<\/code>/);
  assert.match(retryXml.xml, /<message>Missing path<\/message>/);
  assert.match(retryXml.xml, /<skillName>readFileAsync<\/skillName>/);

  // Exercise the real guardrail producer with a malformed mock model response.
  // No provider or semantic-compaction calls are made.
  const generate = modelManager.generate;
  const enforceBudget = budgetManager.enforceBudgetAsync;
  modelManager.generate = (async () => '<agent_response><thinking>not valid agent XML</thinking></agent_response>') as typeof generate;
  budgetManager.enforceBudgetAsync = (async () => ({
    prompt: { system: '<system/>', user: '<user_request/>' },
    totalTokens: 20, targetBudget: 1000, compacted: false,
  })) as unknown as typeof enforceBudget;
  try {
    await assert.rejects(
      new Harness().execute('developer', '', 'synthetic input'),
      (error: unknown) => {
        assert.ok(error instanceof HarnessGuardrailError);
        assert.ok(error.feedback);
        const feedback = serializeTurnInputToXml(error.feedback);
        assert.equal(feedback.isHarnessPayload, true);
        assert.match(feedback.xml, /<system_feedback type="harness_interception">/);
        assert.equal(feedback.xml, error.feedbackXml);
        assert.match(feedback.xml, /not valid agent XML/);
        return true;
      },
    );
  } finally {
    modelManager.generate = generate;
    budgetManager.enforceBudgetAsync = enforceBudget;
  }
  console.log('Turn feedback producer/serializer regression passed.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });

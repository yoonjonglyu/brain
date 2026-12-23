import { definePlugin } from '@ryuislabs/brain-plugin-sdk';
export default definePlugin({
  name: 'workspace-example',
  version: '0.1.0',
  description: 'Read-only example extension, not automatically loaded.',
  tools: [{
    name: 'workspace_example',
    description: 'Echo input for a plugin integration smoke test.',
    invocationMode: 'object',
    functions: [{
      name: 'echoAsync', description: 'Echo the supplied string.', riskTier: 1, idempotent: true,
      parameters: { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] }
    }],
    execute: { async echoAsync({ input }) { return { success: true, echo: String(input) }; } }
  }]
});

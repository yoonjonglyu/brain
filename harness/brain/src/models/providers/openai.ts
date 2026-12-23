// models/providers/openai.ts
import { OpenAICompatibleProvider } from './base.js';

export class OpenAIProvider extends OpenAICompatibleProvider {
  constructor(_config: Record<string, any>) {
    super(_config, {
      providerLabel: 'OpenAIProvider',
      apiKeyConfigKey: 'keys.openai',
      apiKeyEnvVar: 'OPENAI_API_KEY',
      baseURLConfigKey: 'openai.baseURL',
      baseURLEnvVar: 'OPENAI_BASE_URL',
    });
  }
}

export default OpenAIProvider;

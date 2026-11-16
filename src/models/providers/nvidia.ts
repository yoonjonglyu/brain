// models/providers/nvidia.ts
import { OpenAICompatibleProvider } from './base.js';

export class NvidiaProvider extends OpenAICompatibleProvider {
  constructor(_config: Record<string, any>) {
    super(_config, {
      providerLabel: 'NvidiaProvider',
      apiKeyConfigKey: 'nvidiaModel.apiKey',
      apiKeyEnvVar: 'NVIDIA_API_KEY',
      baseURLConfigKey: 'nvidiaModel.baseURL',
      baseURLEnvVar: 'NVIDIA_BASE_URL',
      defaultBaseURL: 'https://integrate.api.nvidia.com/v1',
    });
  }
}

export default NvidiaProvider;

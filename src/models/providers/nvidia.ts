// models/providers/nvidia.ts
import OpenAI from 'openai';
import config from '../../infra/config';
import logger from '../../infra/log';
import type { ProviderOptions } from './google';

export class NvidiaProvider {
  public ai: OpenAI;
  public modelName: string;
  public temperature: number;

  constructor(_config: Record<string, any>) {
    this.ai = new OpenAI({
      apiKey: config.get('nvidiaModel.apiKey') || 'EMPTY',
      baseURL: config.get('nvidiaModel.baseURL') || 'https://integrate.api.nvidia.com/v1',
    });

    this.modelName = _config.modelName;
    this.temperature = _config.temperature ?? 0.7;
  }

  async generate(prompt: string, { system = '', config: customConfig = {}, signal = null }: ProviderOptions = {}): Promise<any> {
    const startTime = Date.now();
    const messages: OpenAI.ChatCompletionMessageParam[] = [];
    if (system) {
      messages.push({ role: 'system', content: system });
    }
    messages.push({ role: 'user', content: prompt });

    const response = await this.ai.chat.completions.create(
      {
        model: this.modelName,
        messages,
        temperature: this.temperature,
        ...customConfig,
      },
      { signal: signal || undefined }
    );

    const text = response.choices[0]?.message?.content || '';
    const durationMs = Date.now() - startTime;

    const usage = response.usage || ({} as any);
    const tokens = {
      prompt: usage.prompt_tokens || 0,
      completion: usage.completion_tokens || 0,
      total: usage.total_tokens || 0,
    };

    logger.recordMetrics('tokens', tokens);
    logger.recordMetrics('turn_duration', durationMs);

    return {
      text,
      modelId: this.modelName,
      metrics: {
        durationMs,
        tokens,
      },
    };
  }
}

(NvidiaProvider as any).default = NvidiaProvider;
(NvidiaProvider as any).NvidiaProvider = NvidiaProvider;
export default NvidiaProvider;
module.exports = NvidiaProvider;


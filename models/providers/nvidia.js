const OpenAI = require('openai');
const config = require('../../config');
const logger = require('../../log');

class NvidiaProvider {
  constructor(_config) {
    this.ai = new OpenAI({
      apiKey: config.get('nvidiaModel.apiKey') || 'EMPTY',
      baseURL: config.get('nvidiaModel.baseURL') || 'https://integrate.api.nvidia.com/v1',
    });

    this.modelName = _config.modelName;
    this.temperature = _config.temperature ?? 0.7;
  }

  async generate(prompt, { system = '', config: customConfig = {}, signal = null } = {}) {
    const startTime = Date.now();
    const messages = [];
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

    const usage = response.usage || {};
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
      toString() {
        return text;
      },
    };
  }

  async generateStream(prompt, { system = '', config: customConfig = {}, signal = null } = {}, onChunk = null) {
    const startTime = Date.now();
    let firstTokenTime = null;
    let fullText = '';

    const messages = [];
    if (system) {
      messages.push({ role: 'system', content: system });
    }
    messages.push({ role: 'user', content: prompt });

    const stream = await this.ai.chat.completions.create(
      {
        model: this.modelName,
        messages,
        temperature: this.temperature,
        stream: true,
        ...customConfig,
      },
      { signal: signal || undefined }
    );

    for await (const chunk of stream) {
      if (signal?.aborted) {
        throw new Error('Model streaming aborted by client or guardrail.');
      }
      if (!firstTokenTime) {
        firstTokenTime = Date.now() - startTime;
        logger.recordMetrics('ttft', firstTokenTime);
      }
      const delta = chunk.choices[0]?.delta?.content || '';
      fullText += delta;
      if (typeof onChunk === 'function') {
        onChunk(delta);
      }
    }

    const durationMs = Date.now() - startTime;
    return {
      text: fullText,
      modelId: this.modelName,
      metrics: {
        durationMs,
        timeToFirstTokenMs: firstTokenTime,
      },
      toString() {
        return fullText;
      },
    };
  }
}

module.exports = NvidiaProvider;
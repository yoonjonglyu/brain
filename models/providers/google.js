const { GoogleGenAI } = require('@google/genai');
const config = require('../../config');
const logger = require('../../log');

class GoogleProvider {
  constructor(_config) {
    this.isVertex = config.get('googleModels.useVertex', false);
    const apiKey = config.get('keys.gemini') || config.get('keys.google');

    this.ai = new GoogleGenAI(
      this.isVertex
        ? {
            vertexai: true,
            project: config.get('googleModels.project'),
            location: config.get('googleModels.location'),
          }
        : {
            vertexai: false,
            apiKey: apiKey,
          }
    );

    this.modelName = _config.modelName;
    this.temperature = _config.temperature ?? 0.7;
  }

  /**
   * 단일 추론 생성
   */
  async generate(prompt, { system = '', config: customConfig = {}, signal = null } = {}) {
    const startTime = Date.now();
    let lastError = null;
    const maxRetries = 2;

    const isGemma = (this.modelName || '').toLowerCase().includes('gemma');
    const contents = isGemma && system ? [`${system}\n\n${prompt}`] : [prompt];
    const systemInstruction = isGemma ? undefined : (system || undefined);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const response = await this.ai.models.generateContent({
          model: this.modelName,
          config: {
            systemInstruction,
            temperature: this.temperature,
            ...customConfig,
          },
          contents,
        });

        const text = response.text || '';
        const durationMs = Date.now() - startTime;

        // 토큰 통계 추출
        const usage = response.usageMetadata || {};
        const tokens = {
          prompt: usage.promptTokenCount || 0,
          completion: usage.candidatesTokenCount || 0,
          cached: usage.cachedContentTokenCount || 0,
          total: usage.totalTokenCount || 0,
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
          // 하위 호환성 (문자열 취급용 toString)
          toString() {
            return text;
          },
        };
      } catch (err) {
        lastError = err;
        const isRetryable =
          err.status === 503 ||
          err.status === 429 ||
          err.status === 500 ||
          err.message?.includes('INTERNAL') ||
          err.message?.includes('Internal error') ||
          err.message?.includes('high demand') ||
          err.message?.includes('fetch failed') ||
          err.message?.includes('RESOURCE_EXHAUSTED');

        if (isRetryable && attempt < maxRetries) {
          const delayMs = (attempt + 1) * 2000;
          logger.warn(`[GoogleProvider] Temporary API issue (${err.message}). Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries})...`);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  }

  /**
   * 실시간 스트리밍 생성
   */
  async generateStream(prompt, { system = '', config: customConfig = {}, signal = null } = {}, onChunk = null) {
    const startTime = Date.now();
    let firstTokenTime = null;
    let fullText = '';

    const isGemma = (this.modelName || '').toLowerCase().includes('gemma');
    const contents = isGemma && system ? [`${system}\n\n${prompt}`] : [prompt];
    const systemInstruction = isGemma ? undefined : (system || undefined);

    const stream = await this.ai.models.generateContentStream({
      model: this.modelName,
      config: {
        systemInstruction,
        temperature: this.temperature,
        ...customConfig,
      },
      contents,
    });

    for await (const chunk of stream) {
      if (signal?.aborted) {
        throw new Error('Model streaming aborted by client or guardrail.');
      }
      if (!firstTokenTime) {
        firstTokenTime = Date.now() - startTime;
        logger.recordMetrics('ttft', firstTokenTime);
      }
      const chunkText = chunk.text || '';
      fullText += chunkText;
      if (typeof onChunk === 'function') {
        onChunk(chunkText);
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

module.exports = GoogleProvider;

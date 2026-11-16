// models/providers/google.ts
import { GoogleGenAI } from '@google/genai';
import config from '../../infra/config';
import logger from '../../infra/log';
import { resolveModelCapabilities, type ModelCapabilities } from '../capabilities';

export interface ProviderOptions {
  system?: string;
  config?: Record<string, any>;
  signal?: any;
}

export class GoogleProvider {
  public isVertex: boolean;
  public ai: any;
  public modelName: string;
  public temperature: number;
  public capabilities: ModelCapabilities;
  private _runtimeSupportsSystemInstruction: boolean;

  constructor(_config: Record<string, any>) {
    this.isVertex = config.get('googleModels.useVertex', false);
    const apiKey = config.get('keys.gemini') || config.get('keys.google') || process.env.GEMINI_API_KEY || 'test-dummy-gemini-key';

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
    this.capabilities = resolveModelCapabilities(_config);
    this._runtimeSupportsSystemInstruction = this.capabilities.supportsSystemInstruction;
  }

  /**
   * 단일 추론 생성 (Capability 기반 타임아웃 + systemInstruction 미지원 엔드포인트 런타임 자동 폴백)
   */
  async generate(prompt: string, { system = '', config: customConfig = {}, signal = null }: ProviderOptions = {}): Promise<any> {
    const startTime = Date.now();
    let lastError: any = null;
    const maxRetries = this.capabilities.maxRetries;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const useSystemField = this._runtimeSupportsSystemInstruction;
      const contents = !useSystemField && system ? [`${system}\n\n${prompt}`] : [prompt];
      const systemInstruction = useSystemField ? (system || undefined) : undefined;

      const abortCtrl = new AbortController();
      const timeoutMs = Number(customConfig?.timeoutMs || this.capabilities.timeoutMs);
      const timer = setTimeout(() => {
        abortCtrl.abort(new Error(`Inference timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', () => abortCtrl.abort(signal.reason), { once: true });
      }

      try {
        const response = await this.ai.models.generateContent({
          model: this.modelName,
          config: {
            systemInstruction,
            temperature: this.temperature,
            ...customConfig,
            abortSignal: abortCtrl.signal,
          },
          contents,
        });
        clearTimeout(timer);

        const text = response.text || '';
        const durationMs = Date.now() - startTime;

        const usageMetadata = response.usageMetadata || {};
        const tokens = {
          prompt: usageMetadata.promptTokenCount || 0,
          completion: usageMetadata.candidatesTokenCount || 0,
          total: usageMetadata.totalTokenCount || 0,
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
      } catch (err: any) {
        clearTimeout(timer);
        lastError = err;
        const msg = String(err?.message || err);

        // Developer instruction 미지원 엔드포인트 감지 시 runtime 플래그 전환 후 즉시 병합 재시도
        if (useSystemField && /developer instruction is not enabled|system_instruction/i.test(msg)) {
          this._runtimeSupportsSystemInstruction = false;
          logger.warn(`[GoogleProvider] Model [${this.modelName}] rejected systemInstruction; falling back to inline merge.`);
          if (attempt < maxRetries) continue;
        }

        const isTemporaryError =
          msg.includes('500') ||
          msg.includes('503') ||
          msg.includes('404') ||
          msg.includes('abort') ||
          msg.includes('timed out') ||
          msg.includes('timeout') ||
          msg.includes('fetch failed') ||
          msg.includes('Unavailable') ||
          msg.includes('ResourceExhausted') ||
          msg.includes('InternalServerError') ||
          msg.includes('overloaded');

        if (isTemporaryError && attempt < maxRetries) {
          const backoffMs = (attempt + 1) * 600;
          logger.warn(`[GoogleProvider] Temporary error [${msg.substring(0, 80)}] on attempt ${attempt + 1}/${maxRetries}. Backing off ${backoffMs}ms...`);
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }

        logger.error(`[GoogleProvider] Inference error: ${err.message}`, { error: err } as any);
        throw err;
      }
    }

    throw lastError;
  }
}

(GoogleProvider as any).default = GoogleProvider;
(GoogleProvider as any).GoogleProvider = GoogleProvider;
export default GoogleProvider;
module.exports = GoogleProvider;


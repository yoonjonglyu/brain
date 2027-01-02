// config/schema.ts
import { z } from 'zod';
import { DEFAULT_SERVER_PORT } from '../defaults.js';

export const OUTBOUND_VOICE_REPLY_MODES = ['disabled', 'on-request', 'mirror-voice'] as const;
export const TTS_PROVIDERS = ['browser:local', 'os:local', 'edge-tts', 'custom', 'custom-url', 'custom-cmd', 'gemini', 'openai', 'disabled'] as const;
export const TTS_PROTOCOLS = ['generic', 'openai', 'openai-compatible'] as const;
export const STT_PROVIDERS = ['auto', 'local', 'local-cmd', 'gemini', 'google', 'openai', 'groq', 'disabled'] as const;
export const COMPANION_OPENING_STYLES = ['warm', 'concise', 'playful'] as const;

export const CompanionConfigSchema = z.object({
  enabled: z.boolean().default(false),
  incognitoDefault: z.boolean().default(false),
  recallCuesEnabled: z.boolean().default(true),
  conversationalHeartbeat: z.boolean().default(true),
  cadenceAdaptive: z.boolean().default(true),
  openingStyle: z.enum(COMPANION_OPENING_STYLES).default('warm'),
  liveBindDoll: z.boolean().default(true),
  collapseToolLogsInUi: z.boolean().default(true),
}).passthrough().default({} as any);

const AllowedIdsSchema = z.union([z.string(), z.array(z.union([z.string(), z.number()]))]).optional();

/**
 * Brain System Configuration Zod Schema
 */
export const AppConfigSchema = z.object({
  system: z.object({
    env: z.enum(['development', 'test', 'production']).default('development'),
    logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    locale: z.enum(['en', 'ko']).default('en'),
    timezone: z.string().optional(),
  }).passthrough().default({} as any),

  keys: z.object({
    openai: z.string().optional(),
    anthropic: z.string().optional(),
    gemini: z.string().optional(),
    nvidia: z.string().optional(),
    openrouter: z.string().optional(),
    groq: z.string().optional(),
    deepseek: z.string().optional(),
    xai: z.string().optional(),
    mistral: z.string().optional(),
    together: z.string().optional(),
    fireworks: z.string().optional(),
    cerebras: z.string().optional(),
    perplexity: z.string().optional(),
  }).passthrough().default({} as any),

  googleModels: z.object({
    useVertex: z.boolean().default(false),
    project: z.string().optional(),
    location: z.string().optional(),
  }).passthrough().default({} as any),

  nvidiaModel: z.object({
    apiKey: z.string().optional(),
    baseURL: z.string().optional(),
  }).passthrough().default({} as any),

  paths: z.object({
    root: z.string(),
    workspace: z.string().optional(),
    data: z.string(),
    logs: z.string(),
    sessions: z.string(),
  }).passthrough(),

  server: z.object({
    port: z.number().int().min(1024).max(65535).default(DEFAULT_SERVER_PORT),
    host: z.string().default('127.0.0.1'),
  }).passthrough().default({} as any),

  default: z.object({
    session: z.string().default('default-session'),
    profile: z.string().default('developer'),
    role: z.string().default('developer'),
    template: z.string().default('code-edit'),
    model: z.string().default('gemma-4-26b'),
  }).passthrough().default({} as any),

  harness: z.object({
    adaptiveExecution: z.boolean().default(true),
    maxIterations: z.number().int().min(1).max(50).default(20),
    circuitBreakerThreshold: z.number().int().min(1).max(10).default(3),
    timeoutMs: z.number().int().default(60000),
  }).passthrough().default({} as any),

  gateway: z.object({
    telegram: z.object({
      botToken: z.string().optional(),
      chatId: z.string().optional(),
      allowedChatIds: AllowedIdsSchema,
    }).passthrough().default({} as any),
    slack: z.object({
      botToken: z.string().optional(),
      appToken: z.string().optional(),
      channelId: z.string().optional(),
      allowedChannelIds: AllowedIdsSchema,
    }).passthrough().default({} as any),
    discord: z.object({
      botToken: z.string().optional(),
      channelId: z.string().optional(),
      allowedChannelIds: AllowedIdsSchema,
    }).passthrough().default({} as any),
  }).passthrough().default({} as any),

  media: z.object({
    sttProvider: z.enum(['auto', 'local', 'gemini', 'google', 'openai', 'groq', 'disabled']).default('auto'),
    sttLanguage: z.string().default('ko-KR'),
    sttCmd: z.string().optional(),
    videoProvider: z.enum(['auto', 'gemini', 'google', 'disabled']).default('auto'),
  }).passthrough().default({} as any),

  voice: z.object({
    enabled: z.boolean().default(false),
    language: z.string().default('ko-KR'),
    stt: z.object({
      provider: z.enum(STT_PROVIDERS).default('auto'),
      language: z.string().default('ko-KR'),
      cmd: z.string().optional(),
      timeoutSec: z.number().int().min(3).max(60).default(10),
    }).passthrough().default({} as any),
    tts: z.object({
      provider: z.enum(TTS_PROVIDERS).default('browser:local'),
      voice: z.string().default('default'),
      rate: z.number().min(-10).max(10).default(0),
      url: z.string().optional(),
      protocol: z.enum(TTS_PROTOCOLS).default('generic'),
      model: z.string().optional(),
      cmd: z.string().optional(),
      fallbackToLocal: z.boolean().default(false),
    }).passthrough().default({} as any),
    channels: z.object({
      desktop: z.object({
        speakerEnabled: z.boolean().default(true),
        allowLocalSpeak: z.boolean().default(true),
      }).passthrough().default({} as any),
      telegram: z.object({
        inboundStt: z.boolean().default(true),
        outboundVoiceReply: z.enum(OUTBOUND_VOICE_REPLY_MODES).default('disabled'),
        outboundFormat: z.enum(['ogg-opus', 'mp3']).default('ogg-opus'),
        blockLocalSpeakerFallback: z.boolean().default(true),
      }).passthrough().default({} as any),
      slack: z.object({
        inboundStt: z.boolean().default(true),
        outboundVoiceReply: z.enum(OUTBOUND_VOICE_REPLY_MODES).default('disabled'),
      }).passthrough().default({} as any),
      discord: z.object({
        inboundStt: z.boolean().default(true),
        outboundVoiceReply: z.enum(OUTBOUND_VOICE_REPLY_MODES).default('disabled'),
      }).passthrough().default({} as any),
      webCockpit: z.object({
        liveStudioEnabled: z.boolean().default(false),
        mode: z.enum(['ptt', 'vad']).default('ptt'),
        inputSampleRate: z.number().int().default(16000),
        outputSampleRate: z.number().int().default(24000),
      }).passthrough().default({} as any),
      yongyeon: z.object({
        voiceEnabled: z.boolean().default(false),
        idleMonologue: z.boolean().default(true),
        lipSyncEnabled: z.boolean().default(true),
      }).passthrough().default({} as any),
    }).passthrough().default({} as any),
    safety: z.object({
      explicitOptInOnly: z.boolean().default(true),
      allowSilentCloudFallback: z.boolean().default(false),
      killSwitchEnabled: z.boolean().default(true),
      bargeInKeywords: z.array(z.string()).default(['stop', 'cancel', '멈춰']),
    }).passthrough().default({} as any),
  }).passthrough().default({} as any),

  companion: CompanionConfigSchema,
}).passthrough();

export type AppConfigData = z.infer<typeof AppConfigSchema>;

const defaultSchema = { AppConfigSchema };
export default defaultSchema;

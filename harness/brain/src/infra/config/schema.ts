// config/schema.ts
import { z } from 'zod';
import { DEFAULT_SERVER_PORT } from '../defaults.js';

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
}).passthrough();

export type AppConfigData = z.infer<typeof AppConfigSchema>;

const defaultSchema = { AppConfigSchema };
export default defaultSchema;

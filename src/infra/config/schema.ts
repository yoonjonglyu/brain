// config/schema.ts
import { z } from 'zod';

/**
 * Brain System Configuration Zod Schema
 */
export const AppConfigSchema = z.object({
  system: z.object({
    env: z.enum(['development', 'test', 'production']).default('development'),
    logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    locale: z.enum(['en', 'ko']).default('en'),
  }).default({} as any),

  keys: z.object({
    openai: z.string().optional(),
    anthropic: z.string().optional(),
    gemini: z.string().optional(),
    nvidia: z.string().optional(),
    openrouter: z.string().optional(),
  }).default({} as any),

  googleModels: z.object({
    useVertex: z.boolean().default(false),
    project: z.string().optional(),
    location: z.string().optional(),
  }).default({} as any),

  paths: z.object({
    root: z.string(),
    data: z.string(),
    logs: z.string(),
    sessions: z.string(),
  }),

  server: z.object({
    port: z.number().int().min(1024).max(65535).default(3199),
    host: z.string().default('127.0.0.1'),
  }).default({} as any),

  default: z.object({
    session: z.string().default('default-session'),
    profile: z.string().default('developer'),
    role: z.string().default('developer'),
    template: z.string().default('code-edit'),
    model: z.string().default('gemma-4-26b'),
  }).default({} as any),

  harness: z.object({
    maxIterations: z.number().int().min(1).max(50).default(20),
    circuitBreakerThreshold: z.number().int().min(1).max(10).default(3),
    timeoutMs: z.number().int().default(60000),
  }).default({} as any),

  gateway: z.object({
    telegram: z.object({
      botToken: z.string().optional(),
      chatId: z.string().optional(),
    }).default({} as any),
  }).default({} as any),
});

export type AppConfigData = z.infer<typeof AppConfigSchema>;

const defaultSchema = { AppConfigSchema };
(defaultSchema as any).default = defaultSchema;
export default defaultSchema;
module.exports = defaultSchema;

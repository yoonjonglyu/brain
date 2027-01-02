// apps/gateway/src/index.ts
// Public entrypoint for @ryuis-brain/gateway

export { HarnessGateway, default } from './gateway-core.js';
export { main, resolveGatewayWebOptions, loadGatewaySession, type GatewayWebOptions } from './daemon.js';
export * from './doll-companion-hook.js';
export * from './doll-bot-role-adapter.js';
export * from './doll-bot-role-runtime.js';
export * from './locale.js';
export * from './media-handler.js';
export * from './progress-updater.js';
export * from './session-queue.js';
export * from './utils.js';
export * from './providers/types.js';
export { TelegramBotProvider, formatMarkdownToTelegramHtml } from './providers/telegram.js';
export { SlackBotProvider } from './providers/slack.js';
export { DiscordBotProvider } from './providers/discord.js';

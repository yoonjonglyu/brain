// src/wizards/gateway-wizard.ts
// Hermes-style Interactive Gateway Setup Wizard (brain gateway setup / brain-gateway setup)

import readline from 'readline';
import config from '../infra/config/index.js';
import type { GatewayPlatform } from '../kernel/contracts/gateway.js';

export interface GatewayWizardOptions {
  existingRl?: readline.Interface;
  initialPlatform?: GatewayPlatform;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  verifyPlatform?: (platform: GatewayPlatform) => Promise<{ ok: boolean; detail: string }>;
}

function askQuestion(rl: readline.Interface, prompt: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      resolve((answer || '').trim());
    });
  });
}

function maskSecret(val?: string): string {
  const s = String(val || '').trim();
  if (!s) return '';
  return s.length > 7 ? `${s.slice(0, 4)}...${s.slice(-3)}` : '***';
}

function readEnvVal(key: string): string {
  const status = config.getEnvStatus(false);
  const found = status.variables.find((v) => v.key === key);
  if (found && found.value) return found.value.trim();
  return (process.env[key] || '').trim();
}

/**
 * Verify platform API authentication using the configured gateway token.
 */
export async function verifyGatewayConnection(
  platform: GatewayPlatform
): Promise<{ ok: boolean; detail: string }> {
  try {
    if (platform === 'telegram') {
      const botToken = readEnvVal('TELEGRAM_BOT_TOKEN') || config.get('gateway.telegram.botToken');
      const chatId = readEnvVal('TELEGRAM_CHAT_ID') || config.get('gateway.telegram.chatId');
      if (!botToken) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN not set' };
      const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`, {
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await res.json();
      if (!data?.ok) {
        return { ok: false, detail: data?.description || `HTTP ${res.status}` };
      }
      const botName = data.result?.username ? `@${data.result.username}` : String(data.result?.id || 'bot');
      return {
        ok: true,
        detail: `Connected as ${botName}${chatId ? ` (session: telegram-${chatId})` : ''}`,
      };
    }

    if (platform === 'slack') {
      const botToken = readEnvVal('SLACK_BOT_TOKEN') || config.get('gateway.slack.botToken');
      const appToken = readEnvVal('SLACK_APP_TOKEN') || config.get('gateway.slack.appToken');
      const channelId = readEnvVal('SLACK_CHANNEL_ID') || config.get('gateway.slack.channelId');
      if (!botToken) return { ok: false, detail: 'SLACK_BOT_TOKEN not set' };
      const res = await fetch('https://slack.com/api/auth.test', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${botToken}`,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: '{}',
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await res.json();
      if (!data?.ok) {
        return { ok: false, detail: data?.error || `HTTP ${res.status}` };
      }
      const socketNote = appToken ? 'Socket Mode ON' : 'Outbound API only (no SLACK_APP_TOKEN)';
      return {
        ok: true,
        detail: `Connected to ${data.team || 'Slack'} as @${data.user || data.user_id} [${socketNote}]${channelId ? ` (session: slack-${channelId})` : ''}`,
      };
    }

    const botToken = readEnvVal('DISCORD_BOT_TOKEN') || config.get('gateway.discord.botToken');
    const channelId = readEnvVal('DISCORD_CHANNEL_ID') || config.get('gateway.discord.channelId');
    if (!botToken) return { ok: false, detail: 'DISCORD_BOT_TOKEN not set' };
    const res = await fetch('https://discord.com/api/v10/users/@me', {
      method: 'GET',
      headers: { Authorization: `Bot ${botToken}` },
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await res.json();
    if (!res.ok) {
      return { ok: false, detail: data?.message || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      detail: `Connected as @${data.username || data.id}${channelId ? ` (session: discord-${channelId})` : ''}`,
    };
  } catch (err: any) {
    return { ok: false, detail: err?.message || String(err) };
  }
}

function getPlatformVoiceMode(platform: GatewayPlatform): string {
  return String(config.get(`voice.channels.${platform}.outboundVoiceReply`, 'disabled') || 'disabled');
}

function getPlatformSummaryLine(platform: GatewayPlatform): string {
  const voiceTag = `voice: ${getPlatformVoiceMode(platform)}`;
  if (platform === 'telegram') {
    const token = readEnvVal('TELEGRAM_BOT_TOKEN');
    const chat = readEnvVal('TELEGRAM_CHAT_ID');
    if (token && chat) {
      return `✅ Configured (Token: ${maskSecret(token)}, Chat: ${chat} | session: telegram-${chat} | ${voiceTag})`;
    }
    if (token) {
      return `🟡 Token set (TELEGRAM_CHAT_ID needed | ${voiceTag})`;
    }
    return `⚪ Not configured (${voiceTag})`;
  }

  if (platform === 'slack') {
    const bot = readEnvVal('SLACK_BOT_TOKEN');
    const app = readEnvVal('SLACK_APP_TOKEN');
    const ch = readEnvVal('SLACK_CHANNEL_ID');
    if (bot) {
      const mode = app ? 'Socket Mode' : 'Outbound only';
      return `✅ Configured (${mode}, Channel: ${ch || 'any'} | session: slack-${ch || '<channelId>'} | ${voiceTag})`;
    }
    return `⚪ Not configured (${voiceTag})`;
  }

  const bot = readEnvVal('DISCORD_BOT_TOKEN');
  const ch = readEnvVal('DISCORD_CHANNEL_ID');
  if (bot) {
    return `✅ Configured (Channel: ${ch || 'any'} | session: discord-${ch || '<channelId>'} | ${voiceTag})`;
  }
  return `⚪ Not configured (${voiceTag})`;
}

async function promptWithKeep(
  rl: readline.Interface,
  label: string,
  envKey: string,
  secret: boolean
): Promise<string | null> {
  const existing = readEnvVal(envKey);
  const currentHint = existing
    ? ` [current: ${secret ? maskSecret(existing) : existing}, Enter to keep]`
    : '';
  const answer = await askQuestion(rl, `${label}${currentHint}: `);
  if (!answer) return null;
  return answer;
}

async function configurePlatform(
  rl: readline.Interface,
  platform: GatewayPlatform,
  verifyFn: (p: GatewayPlatform) => Promise<{ ok: boolean; detail: string }>
): Promise<boolean> {
  const updates: Record<string, string> = {};

  if (platform === 'telegram') {
    console.log('\n── 📱 Telegram Gateway Setup ───────────────────────────');
    console.log(
      '  1) Message @BotFather on Telegram (/newbot) to obtain your Bot Token\n  2) Check your Chat ID (e.g. @userinfobot) for whitelist & briefings'
    );
    const tok = await promptWithKeep(rl, '🔑 TELEGRAM_BOT_TOKEN', 'TELEGRAM_BOT_TOKEN', true);
    if (tok) updates.TELEGRAM_BOT_TOKEN = tok;
    const chat = await promptWithKeep(rl, '💬 TELEGRAM_CHAT_ID', 'TELEGRAM_CHAT_ID', false);
    if (chat) updates.TELEGRAM_CHAT_ID = chat;
    const allowed = await promptWithKeep(
      rl,
      '🛡️ TELEGRAM_ALLOWED_CHATS (comma-separated, optional)',
      'TELEGRAM_ALLOWED_CHATS',
      false
    );
    if (allowed) updates.TELEGRAM_ALLOWED_CHATS = allowed;
  } else if (platform === 'slack') {
    console.log('\n── 💬 Slack Gateway Setup (Socket Mode + Web API) ──────');
    console.log(
      '  1) Create App at https://api.slack.com/apps -> Bot Scopes: app_mentions:read, chat:write, channels:history, im:history\n  2) Copy Bot Token (xoxb-...) from OAuth & Permissions\n  3) Enable Socket Mode & create App Token (xapp-..., connections:write)'
    );
    const bot = await promptWithKeep(rl, '🔑 SLACK_BOT_TOKEN (xoxb-...)', 'SLACK_BOT_TOKEN', true);
    if (bot) {
      if (!bot.startsWith('xoxb-')) {
        console.log('⚠️ Note: Slack Bot Tokens usually start with xoxb-.');
      }
      updates.SLACK_BOT_TOKEN = bot;
    }
    const app = await promptWithKeep(
      rl,
      '🔌 SLACK_APP_TOKEN (xapp-..., for Socket Mode)',
      'SLACK_APP_TOKEN',
      true
    );
    if (app) {
      if (!app.startsWith('xapp-')) {
        console.log('⚠️ Note: Slack App Tokens usually start with xapp-.');
      }
      updates.SLACK_APP_TOKEN = app;
    }
    const ch = await promptWithKeep(
      rl,
      '💬 SLACK_CHANNEL_ID (default channel, e.g. C0123456)',
      'SLACK_CHANNEL_ID',
      false
    );
    if (ch) updates.SLACK_CHANNEL_ID = ch;
    const allowed = await promptWithKeep(
      rl,
      '🛡️ SLACK_ALLOWED_CHANNELS (comma-separated, optional)',
      'SLACK_ALLOWED_CHANNELS',
      false
    );
    if (allowed) updates.SLACK_ALLOWED_CHANNELS = allowed;
  } else {
    console.log('\n── 🎮 Discord Gateway Setup (Gateway WS v10 + REST) ────');
    console.log(
      '  1) Create Application at https://discord.com/developers/applications -> Bot tab\n  2) Enable MESSAGE CONTENT INTENT under Privileged Gateway Intents\n  3) Invite bot to server with Send Messages & Read Message History permissions'
    );
    const tok = await promptWithKeep(rl, '🔑 DISCORD_BOT_TOKEN', 'DISCORD_BOT_TOKEN', true);
    if (tok) updates.DISCORD_BOT_TOKEN = tok;
    const ch = await promptWithKeep(
      rl,
      '💬 DISCORD_CHANNEL_ID (default channel ID, optional)',
      'DISCORD_CHANNEL_ID',
      false
    );
    if (ch) updates.DISCORD_CHANNEL_ID = ch;
    const allowed = await promptWithKeep(
      rl,
      '🛡️ DISCORD_ALLOWED_CHANNELS (comma-separated, optional)',
      'DISCORD_ALLOWED_CHANNELS',
      false
    );
    if (allowed) updates.DISCORD_ALLOWED_CHANNELS = allowed;
  }

  const changed = Object.keys(updates).length > 0;
  if (changed) {
    config.setEnvVariablesBatch(updates);
    console.log(`✅ [${platform}] Saved ${Object.keys(updates).length} variable(s) to .env.`);
  } else {
    console.log(`⚪ [${platform}] No changes made.`);
  }

  const checkAns = await askQuestion(rl, '🔍 Test bot connection now? (Y/n): ');
  if (checkAns === '' || checkAns.toLowerCase() === 'y' || checkAns.toLowerCase() === 'yes') {
    const res = await verifyFn(platform);
    if (res.ok) {
      console.log(`  🟢 ${res.detail}`);
    } else {
      console.log(`  🔴 Verification failed: ${res.detail}`);
    }
  }

  return changed;
}

function clearPlatformConfig(platform: GatewayPlatform): void {
  const keysMap: Record<GatewayPlatform, string[]> = {
    telegram: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'TELEGRAM_ALLOWED_CHATS'],
    slack: ['SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN', 'SLACK_CHANNEL_ID', 'SLACK_ALLOWED_CHANNELS'],
    discord: ['DISCORD_BOT_TOKEN', 'DISCORD_CHANNEL_ID', 'DISCORD_ALLOWED_CHANNELS'],
  };
  for (const key of keysMap[platform]) {
    config.unsetEnvVariable(key);
  }
  console.log(`🗑️ [${platform}] Removed (${keysMap[platform].join(', ')}) from .env.`);
}

/**
 * Hermes-style interactive multi-gateway setup wizard (`brain gateway setup`)
 */
export async function runInteractiveGatewayWizard(
  options: GatewayWizardOptions = {}
): Promise<{ updatedPlatforms: GatewayPlatform[]; envPath: string }> {
  const outStream = options.output || process.stdout;
  const say = (line: string = '') => {
    outStream.write(`${line}\n`);
  };
  const rl =
    options.existingRl ||
    readline.createInterface({
      input: options.input || process.stdin,
      output: outStream,
    });
  const shouldCloseRl = !options.existingRl;
  const verifyFn = options.verifyPlatform || verifyGatewayConnection;
  const updatedPlatforms = new Set<GatewayPlatform>();

  try {
    const envPath = config.ensureEnvTemplate();

    if (options.initialPlatform) {
      const changed = await configurePlatform(rl, options.initialPlatform, verifyFn);
      if (changed) updatedPlatforms.add(options.initialPlatform);
    } else {
      let running = true;
      while (running) {
        say('\n========================================================');
        say('🧙 Brain Gateway Setup Wizard (Telegram · Slack · Discord)');
        say(`📂 .env: ${envPath}`);
        say('--------------------------------------------------------');
        say(`  [1] Telegram : ${getPlatformSummaryLine('telegram')}`);
        say(`  [2] Slack    : ${getPlatformSummaryLine('slack')}`);
        say(`  [3] Discord  : ${getPlatformSummaryLine('discord')}`);
        say('  [4] Verify connections');
        say('  [5] Reset platform config');
        say('  [6] Outbound voice reply policy (disabled / on-request / mirror-voice)');
        say('  [0] Finish & Exit');
        say('========================================================');

        const choice = (
          await askQuestion(rl, '👉 Select option [1-6, 0=exit]: ')
        ).toLowerCase();

        if (!choice || choice === '0' || choice === 's' || choice === 'q' || choice === 'exit') {
          running = false;
        } else if (choice === '1' || choice === 'telegram' || choice === 'tg') {
          if (await configurePlatform(rl, 'telegram', verifyFn)) {
            updatedPlatforms.add('telegram');
          }
        } else if (choice === '2' || choice === 'slack') {
          if (await configurePlatform(rl, 'slack', verifyFn)) {
            updatedPlatforms.add('slack');
          }
        } else if (choice === '3' || choice === 'discord' || choice === 'dc') {
          if (await configurePlatform(rl, 'discord', verifyFn)) {
            updatedPlatforms.add('discord');
          }
        } else if (choice === '4' || choice === 'verify') {
          say('\n🔍 Verifying configured gateways...');
          for (const p of ['telegram', 'slack', 'discord'] as GatewayPlatform[]) {
            const res = await verifyFn(p);
            say(`  • ${p.padEnd(9)}: ${res.ok ? `🟢 ${res.detail}` : `⚪ ${res.detail}`}`);
          }
        } else if (choice === '5' || choice === 'reset' || choice === 'clear') {
          const target = (
            await askQuestion(
              rl,
              'Platform to reset (telegram / slack / discord, Enter=cancel): '
            )
          ).toLowerCase();
          if (target === 'telegram' || target === 'slack' || target === 'discord') {
            clearPlatformConfig(target);
          }
        } else if (choice === '6' || choice === 'voice') {
          const target = (
            await askQuestion(
              rl,
              'Platform for voice reply policy (telegram / slack / discord, Enter=cancel): '
            )
          ).toLowerCase();
          if (target === 'telegram' || target === 'slack' || target === 'discord') {
            const current = getPlatformVoiceMode(target);
            const mode = (
              await askQuestion(
                rl,
                `Outbound voice mode for ${target} [current: ${current}] (disabled / on-request / mirror-voice): `
              )
            ).toLowerCase();
            if (mode === 'disabled' || mode === 'on-request' || mode === 'mirror-voice') {
              config.setPersistent(`voice.channels.${target}.outboundVoiceReply`, mode);
              updatedPlatforms.add(target);
              say(`✅ [${target}] Outbound voice reply policy saved: ${mode}`);
            } else if (mode) {
              say('⚠️ Invalid mode. Use: disabled | on-request | mirror-voice');
            }
          }
        } else {
          say('⚠️ Please choose a valid option (0-6).');
        }
      }
    }

    say('\n--------------------------------------------------------');
    say('📌 Gateway Session Isolation & Next Steps:');
    say('  • Telegram : telegram-<chatId>');
    say('  • Slack    : slack-<channelId>');
    say('  • Discord  : discord-<channelId>');
    say(
      '\n  👉 Start daemon     : brain gateway start  (or restart)\n  👉 Run foreground   : brain gateway foreground\n  👉 Check status     : brain gateway status\n'
    );

    return {
      updatedPlatforms: Array.from(updatedPlatforms),
      envPath,
    };
  } finally {
    if (shouldCloseRl) {
      rl.close();
    }
  }
}

const gatewayWizardModule = { runInteractiveGatewayWizard, verifyGatewayConnection };
export default gatewayWizardModule;

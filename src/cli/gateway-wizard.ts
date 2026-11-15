// src/cli/gateway-wizard.ts
// Hermes-style Interactive Gateway Setup Wizard (brain gateway setup / brain-gateway setup)

import readline from 'readline';
import config from '../infra/config';
import type { GatewayPlatform } from '../gateway/providers/types';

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
 * 설정된 게이트웨이 토큰으로 실제 플랫폼 API 인증 확인을 수행합니다.
 */
export async function verifyGatewayConnection(
  platform: GatewayPlatform
): Promise<{ ok: boolean; detail: string }> {
  try {
    if (platform === 'telegram') {
      const botToken = readEnvVal('TELEGRAM_BOT_TOKEN') || config.get('gateway.telegram.botToken');
      const chatId = readEnvVal('TELEGRAM_CHAT_ID') || config.get('gateway.telegram.chatId');
      if (!botToken) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN not set' };
      const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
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

function getPlatformSummaryLine(platform: GatewayPlatform, isKo: boolean): string {
  if (platform === 'telegram') {
    const token = readEnvVal('TELEGRAM_BOT_TOKEN');
    const chat = readEnvVal('TELEGRAM_CHAT_ID');
    if (token && chat) {
      return isKo
        ? `✅ 설정됨 (Token: ${maskSecret(token)}, Chat: ${chat} | 세션: telegram-${chat})`
        : `✅ Configured (Token: ${maskSecret(token)}, Chat: ${chat} | session: telegram-${chat})`;
    }
    if (token) {
      return isKo
        ? `🟡 토큰만 설정됨 (TELEGRAM_CHAT_ID 필요)`
        : `🟡 Token set (TELEGRAM_CHAT_ID needed)`;
    }
    return isKo ? '⚪ 미설정' : '⚪ Not configured';
  }

  if (platform === 'slack') {
    const bot = readEnvVal('SLACK_BOT_TOKEN');
    const app = readEnvVal('SLACK_APP_TOKEN');
    const ch = readEnvVal('SLACK_CHANNEL_ID');
    if (bot) {
      const mode = app ? 'Socket Mode' : 'Outbound only';
      return isKo
        ? `✅ 설정됨 (${mode}, Channel: ${ch || '전체 허용'} | 세션: slack-${ch || '<channelId>'})`
        : `✅ Configured (${mode}, Channel: ${ch || 'any'} | session: slack-${ch || '<channelId>'})`;
    }
    return isKo ? '⚪ 미설정' : '⚪ Not configured';
  }

  const bot = readEnvVal('DISCORD_BOT_TOKEN');
  const ch = readEnvVal('DISCORD_CHANNEL_ID');
  if (bot) {
    return isKo
      ? `✅ 설정됨 (Channel: ${ch || '전체 허용'} | 세션: discord-${ch || '<channelId>'})`
      : `✅ Configured (Channel: ${ch || 'any'} | session: discord-${ch || '<channelId>'})`;
  }
  return isKo ? '⚪ 미설정' : '⚪ Not configured';
}

async function promptWithKeep(
  rl: readline.Interface,
  label: string,
  envKey: string,
  secret: boolean,
  isKo: boolean
): Promise<string | null> {
  const existing = readEnvVal(envKey);
  const currentHint = existing
    ? isKo
      ? ` [현재: ${secret ? maskSecret(existing) : existing}, 유지하려면 Enter]`
      : ` [current: ${secret ? maskSecret(existing) : existing}, Enter to keep]`
    : '';
  const answer = await askQuestion(rl, `${label}${currentHint}: `);
  if (!answer) return null;
  return answer;
}

async function configurePlatform(
  rl: readline.Interface,
  platform: GatewayPlatform,
  isKo: boolean,
  verifyFn: (p: GatewayPlatform) => Promise<{ ok: boolean; detail: string }>
): Promise<boolean> {
  const updates: Record<string, string> = {};

  if (platform === 'telegram') {
    console.log('\n── 📱 Telegram Gateway Setup ───────────────────────────');
    console.log(
      isKo
        ? '  1) Telegram에서 @BotFather 에게 /newbot 명령으로 봇 토큰 발급\n  2) @userinfobot 등으로 내 Chat ID 확인 (화이트리스트 보안 기본 적용)'
        : '  1) Message @BotFather on Telegram (/newbot) to obtain your Bot Token\n  2) Check your Chat ID (e.g. @userinfobot) for whitelist & briefings'
    );
    const tok = await promptWithKeep(rl, '🔑 TELEGRAM_BOT_TOKEN', 'TELEGRAM_BOT_TOKEN', true, isKo);
    if (tok) updates.TELEGRAM_BOT_TOKEN = tok;
    const chat = await promptWithKeep(rl, '💬 TELEGRAM_CHAT_ID', 'TELEGRAM_CHAT_ID', false, isKo);
    if (chat) updates.TELEGRAM_CHAT_ID = chat;
    const allowed = await promptWithKeep(
      rl,
      isKo ? '🛡️ TELEGRAM_ALLOWED_CHATS (쉼표 구분, 선택)' : '🛡️ TELEGRAM_ALLOWED_CHATS (comma-separated, optional)',
      'TELEGRAM_ALLOWED_CHATS',
      false,
      isKo
    );
    if (allowed) updates.TELEGRAM_ALLOWED_CHATS = allowed;
  } else if (platform === 'slack') {
    console.log('\n── 💬 Slack Gateway Setup (Socket Mode + Web API) ──────');
    console.log(
      isKo
        ? '  1) https://api.slack.com/apps 에서 앱 생성 -> Bot Scopes: app_mentions:read, chat:write, channels:history, im:history\n  2) OAuth & Permissions 에서 Bot Token (xoxb-...) 복사\n  3) Socket Mode 활성화 후 App-Level Token (xapp-..., connections:write) 발급'
        : '  1) Create App at https://api.slack.com/apps -> Bot Scopes: app_mentions:read, chat:write, channels:history, im:history\n  2) Copy Bot Token (xoxb-...) from OAuth & Permissions\n  3) Enable Socket Mode & create App Token (xapp-..., connections:write)'
    );
    const bot = await promptWithKeep(rl, '🔑 SLACK_BOT_TOKEN (xoxb-...)', 'SLACK_BOT_TOKEN', true, isKo);
    if (bot) {
      if (!bot.startsWith('xoxb-')) {
        console.log(isKo ? '⚠️ 참고: Slack Bot Token은 보통 xoxb- 로 시작합니다.' : '⚠️ Note: Slack Bot Tokens usually start with xoxb-.');
      }
      updates.SLACK_BOT_TOKEN = bot;
    }
    const app = await promptWithKeep(
      rl,
      isKo ? '🔌 SLACK_APP_TOKEN (xapp-..., 양방향 수신용)' : '🔌 SLACK_APP_TOKEN (xapp-..., for Socket Mode)',
      'SLACK_APP_TOKEN',
      true,
      isKo
    );
    if (app) {
      if (!app.startsWith('xapp-')) {
        console.log(isKo ? '⚠️ 참고: Slack App Token은 보통 xapp- 로 시작합니다.' : '⚠️ Note: Slack App Tokens usually start with xapp-.');
      }
      updates.SLACK_APP_TOKEN = app;
    }
    const ch = await promptWithKeep(
      rl,
      isKo ? '💬 SLACK_CHANNEL_ID (기본 채널 ID, 예: C0123456)' : '💬 SLACK_CHANNEL_ID (default channel, e.g. C0123456)',
      'SLACK_CHANNEL_ID',
      false,
      isKo
    );
    if (ch) updates.SLACK_CHANNEL_ID = ch;
    const allowed = await promptWithKeep(
      rl,
      isKo ? '🛡️ SLACK_ALLOWED_CHANNELS (쉼표 구분, 선택)' : '🛡️ SLACK_ALLOWED_CHANNELS (comma-separated, optional)',
      'SLACK_ALLOWED_CHANNELS',
      false,
      isKo
    );
    if (allowed) updates.SLACK_ALLOWED_CHANNELS = allowed;
  } else {
    console.log('\n── 🎮 Discord Gateway Setup (Gateway WS v10 + REST) ────');
    console.log(
      isKo
        ? '  1) https://discord.com/developers/applications 에서 앱 생성 -> Bot 메뉴\n  2) Privileged Gateway Intents 에서 MESSAGE CONTENT INTENT 활성화\n  3) OAuth2 URL Generator (bot + Send Messages, Read Message History)로 서버 초대'
        : '  1) Create Application at https://discord.com/developers/applications -> Bot tab\n  2) Enable MESSAGE CONTENT INTENT under Privileged Gateway Intents\n  3) Invite bot to server with Send Messages & Read Message History permissions'
    );
    const tok = await promptWithKeep(rl, '🔑 DISCORD_BOT_TOKEN', 'DISCORD_BOT_TOKEN', true, isKo);
    if (tok) updates.DISCORD_BOT_TOKEN = tok;
    const ch = await promptWithKeep(
      rl,
      isKo ? '💬 DISCORD_CHANNEL_ID (기본 채널/스레드 ID, 선택)' : '💬 DISCORD_CHANNEL_ID (default channel ID, optional)',
      'DISCORD_CHANNEL_ID',
      false,
      isKo
    );
    if (ch) updates.DISCORD_CHANNEL_ID = ch;
    const allowed = await promptWithKeep(
      rl,
      isKo ? '🛡️ DISCORD_ALLOWED_CHANNELS (쉼표 구분, 선택)' : '🛡️ DISCORD_ALLOWED_CHANNELS (comma-separated, optional)',
      'DISCORD_ALLOWED_CHANNELS',
      false,
      isKo
    );
    if (allowed) updates.DISCORD_ALLOWED_CHANNELS = allowed;
  }

  const changed = Object.keys(updates).length > 0;
  if (changed) {
    config.setEnvVariablesBatch(updates);
    console.log(
      isKo
        ? `✅ [${platform}] 설정 ${Object.keys(updates).length}개 항목이 .env에 저장되었습니다.`
        : `✅ [${platform}] Saved ${Object.keys(updates).length} variable(s) to .env.`
    );
  } else {
    console.log(isKo ? `⚪ [${platform}] 변경된 항목이 없습니다.` : `⚪ [${platform}] No changes made.`);
  }

  const checkAns = await askQuestion(
    rl,
    isKo ? '🔍 지금 API 연결 테스트를 진행할까요? (Y/n): ' : '🔍 Test bot connection now? (Y/n): '
  );
  if (checkAns === '' || checkAns.toLowerCase() === 'y' || checkAns.toLowerCase() === 'yes') {
    const res = await verifyFn(platform);
    if (res.ok) {
      console.log(`  🟢 ${res.detail}`);
    } else {
      console.log(`  🔴 ${isKo ? '연결 확인 실패' : 'Verification failed'}: ${res.detail}`);
    }
  }

  return changed;
}

function clearPlatformConfig(platform: GatewayPlatform, isKo: boolean): void {
  const keysMap: Record<GatewayPlatform, string[]> = {
    telegram: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'TELEGRAM_ALLOWED_CHATS'],
    slack: ['SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN', 'SLACK_CHANNEL_ID', 'SLACK_ALLOWED_CHANNELS'],
    discord: ['DISCORD_BOT_TOKEN', 'DISCORD_CHANNEL_ID', 'DISCORD_ALLOWED_CHANNELS'],
  };
  for (const key of keysMap[platform]) {
    config.unsetEnvVariable(key);
  }
  console.log(
    isKo
      ? `🗑️ [${platform}] 게이트웨이 설정(${keysMap[platform].join(', ')})을 .env에서 제거했습니다.`
      : `🗑️ [${platform}] Removed (${keysMap[platform].join(', ')}) from .env.`
  );
}

/**
 * Hermes 스타일 대화형 멀티 게이트웨이 설정 마법사 (`brain gateway setup`)
 */
export async function runInteractiveGatewayWizard(
  options: GatewayWizardOptions = {}
): Promise<{ updatedPlatforms: GatewayPlatform[]; envPath: string }> {
  const rl =
    options.existingRl ||
    readline.createInterface({
      input: options.input || process.stdin,
      output: options.output || process.stdout,
    });
  const shouldCloseRl = !options.existingRl;
  const isKo = (process.env.BRAIN_LOCALE || process.env.LANG || '').toLowerCase().startsWith('ko');
  const verifyFn = options.verifyPlatform || verifyGatewayConnection;
  const updatedPlatforms = new Set<GatewayPlatform>();

  try {
    const envPath = config.ensureEnvTemplate();

    if (options.initialPlatform) {
      const changed = await configurePlatform(rl, options.initialPlatform, isKo, verifyFn);
      if (changed) updatedPlatforms.add(options.initialPlatform);
    } else {
      let running = true;
      while (running) {
        console.log('\n========================================================');
        console.log(
          isKo
            ? '🧙 Brain Hermes-Style 게이트웨이 설정 마법사 (Gateway Setup)'
            : '🧙 Brain Gateway Setup Wizard (Telegram · Slack · Discord)'
        );
        console.log(`📂 .env: ${envPath}`);
        console.log('--------------------------------------------------------');
        console.log(`  [1] Telegram : ${getPlatformSummaryLine('telegram', isKo)}`);
        console.log(`  [2] Slack    : ${getPlatformSummaryLine('slack', isKo)}`);
        console.log(`  [3] Discord  : ${getPlatformSummaryLine('discord', isKo)}`);
        console.log(
          isKo
            ? '  [4] 연결 상태 점검 (Verify all)\n  [5] 플랫폼 설정 초기화 (Reset)\n  [0] 완료 및 종료 (Save & Exit)'
            : '  [4] Verify connections\n  [5] Reset platform config\n  [0] Finish & Exit'
        );
        console.log('========================================================');

        const choice = (
          await askQuestion(
            rl,
            isKo ? '👉 설정할 항목을 선택하세요 [1-5, 0=종료]: ' : '👉 Select option [1-5, 0=exit]: '
          )
        ).toLowerCase();

        if (!choice || choice === '0' || choice === 's' || choice === 'q' || choice === 'exit') {
          running = false;
        } else if (choice === '1' || choice === 'telegram' || choice === 'tg') {
          if (await configurePlatform(rl, 'telegram', isKo, verifyFn)) {
            updatedPlatforms.add('telegram');
          }
        } else if (choice === '2' || choice === 'slack') {
          if (await configurePlatform(rl, 'slack', isKo, verifyFn)) {
            updatedPlatforms.add('slack');
          }
        } else if (choice === '3' || choice === 'discord' || choice === 'dc') {
          if (await configurePlatform(rl, 'discord', isKo, verifyFn)) {
            updatedPlatforms.add('discord');
          }
        } else if (choice === '4' || choice === 'verify') {
          console.log(isKo ? '\n🔍 활성 게이트웨이 연결 점검 중...' : '\n🔍 Verifying configured gateways...');
          for (const p of ['telegram', 'slack', 'discord'] as GatewayPlatform[]) {
            const res = await verifyFn(p);
            console.log(`  • ${p.padEnd(9)}: ${res.ok ? `🟢 ${res.detail}` : `⚪ ${res.detail}`}`);
          }
        } else if (choice === '5' || choice === 'reset' || choice === 'clear') {
          const target = (
            await askQuestion(
              rl,
              isKo
                ? '초기화할 플랫폼 입력 (telegram / slack / discord, 취소=Enter): '
                : 'Platform to reset (telegram / slack / discord, Enter=cancel): '
            )
          ).toLowerCase();
          if (target === 'telegram' || target === 'slack' || target === 'discord') {
            clearPlatformConfig(target, isKo);
          }
        } else {
          console.log(isKo ? '⚠️ 올바른 번호(0~5)를 입력하세요.' : '⚠️ Please choose a valid option (0-5).');
        }
      }
    }

    console.log('\n--------------------------------------------------------');
    console.log(isKo ? '📌 게이트웨이 세션 격리 규칙 & 데몬 실행 안내:' : '📌 Gateway Session Isolation & Next Steps:');
    console.log('  • Telegram : telegram-<chatId>');
    console.log('  • Slack    : slack-<channelId>');
    console.log('  • Discord  : discord-<channelId>');
    console.log(
      isKo
        ? '\n  👉 백그라운드 실행 : brain gateway start  (또는 restart)\n  👉 포그라운드 실행 : brain gateway foreground\n  👉 상태 확인       : brain gateway status\n'
        : '\n  👉 Start daemon     : brain gateway start  (or restart)\n  👉 Run foreground   : brain gateway foreground\n  👉 Check status     : brain gateway status\n'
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
module.exports = gatewayWizardModule;

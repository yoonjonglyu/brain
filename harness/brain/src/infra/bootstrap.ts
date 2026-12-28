// src/infra/bootstrap.ts
// Hermes-style automated first-run bootstrapping for global ~/.brain home.

import fs from 'fs';
import path from 'path';
import PATHS, { isTestEnvironment } from './paths.js';
import { ensureDir } from './fs-utils.js';

export function ensureBrainHomeInitialized(): void {
  if (isTestEnvironment()) return;

  const home = PATHS.userHome;
  const dataRoot = PATHS.data;
  const dirs = [
    home,
    path.join(home, 'workspace'),
    path.join(home, 'config'),
    path.join(home, 'profiles'),
    path.join(home, 'skills'),
    path.join(home, 'backups'),
    dataRoot,
    path.join(dataRoot, 'sessions'),
    path.join(dataRoot, 'tasks'),
    path.join(dataRoot, 'logs'),
    path.join(dataRoot, 'gateway'),
    path.join(dataRoot, 'domain_library'),
    path.join(dataRoot, 'dolls'),
  ];

  for (const dir of dirs) {
    ensureDir(dir);
  }

  // 1. Seed configuration files if missing
  const filesToSeed: Array<{ src: string; dest: string }> = [
    {
      src: path.join(PATHS.packageRoot, 'config', 'models.json'),
      dest: path.join(home, 'config', 'models.json'),
    },
    {
      src: path.join(PATHS.packageRoot, 'config', 'harness-policy.json'),
      dest: path.join(home, 'config', 'harness-policy.json'),
    },
  ];

  for (const item of filesToSeed) {
    if (!fs.existsSync(item.dest) && fs.existsSync(item.src)) {
      try {
        fs.copyFileSync(item.src, item.dest);
      } catch (_) {}
    }
  }

  // 2. Seed baseline profiles if ~/.brain/profiles is empty
  const userProfilesDir = path.join(home, 'profiles');
  const pkgProfilesDir = path.join(PATHS.packageRoot, 'config', 'profiles');
  if (fs.existsSync(pkgProfilesDir)) {
    try {
      const existingUserProfiles = fs.existsSync(userProfilesDir) ? fs.readdirSync(userProfilesDir) : [];
      if (existingUserProfiles.length === 0) {
        const pkgProfiles = fs.readdirSync(pkgProfilesDir);
        for (const file of pkgProfiles) {
          if (file.endsWith('.json')) {
            fs.copyFileSync(path.join(pkgProfilesDir, file), path.join(userProfilesDir, file));
          }
        }
      }
    } catch (_) {}
  }

  // 3. Seed template .env if missing
  const envPath = path.join(home, '.env');
  if (!fs.existsSync(envPath)) {
    const envTemplate = `# Brain Agent Global Environment Configuration (~/.brain/.env)
# Google GenAI / Gemini Official API Key
GEMINI_API_KEY=

# OpenAI API Key
OPENAI_API_KEY=

# OpenRouter Multi-Vendor API Key (Anthropic, DeepSeek, Meta, OpenAI)
OPENROUTER_API_KEY=

# Anthropic Official API Key (Optional)
ANTHROPIC_API_KEY=

# NVIDIA NIM API Key
NVIDIA_API_KEY=
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1

# Additional Major OpenAI-Compatible Providers (Optional)
# GROQ_API_KEY=
# DEEPSEEK_API_KEY=
# XAI_API_KEY=
# MISTRAL_API_KEY=
# TOGETHER_API_KEY=
# FIREWORKS_API_KEY=
# CEREBRAS_API_KEY=
# PERPLEXITY_API_KEY=

# Telegram 24/7 Autonomous Secretary (Optional)
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=

# Slack Gateway (Optional - Web API + Socket Mode)
SLACK_BOT_TOKEN=
SLACK_APP_TOKEN=
SLACK_CHANNEL_ID=

# Discord Gateway (Optional - REST + Gateway v10)
DISCORD_BOT_TOKEN=
DISCORD_CHANNEL_ID=

# System Settings
NODE_ENV=production
LOG_LEVEL=info
# BRAIN_LOCALE=ko               # Optional UI/prompt locale (en | ko)
# BRAIN_TIMEZONE=Asia/Seoul     # Optional IANA timezone for clocks & cron
# BRAIN_DAILY_BUDGET_USD=5      # Optional daily USD cap
# BRAIN_MONTHLY_BUDGET_USD=50   # Optional monthly USD cap
# BRAIN_BUDGET_ACTION=warn      # warn | downgrade | pause
# BRAIN_WORKSPACE=              # Optional global default workspace for Gateway/Server (defaults to ~/.brain/workspace)
# BRAIN_DATA_DIR=               # Optional custom data directory on another drive (defaults to ~/.brain/data)
# Note: To relocate the entire home directory, set OS environment variable BRAIN_HOME (e.g. E:\.brain).
`;
    try {
      fs.writeFileSync(envPath, envTemplate, 'utf8');
    } catch (_) {}
  }
}

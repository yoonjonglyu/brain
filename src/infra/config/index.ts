// config/index.ts
import fs from 'fs';
import path from 'path';
import { AppConfigSchema, AppConfigData } from './schema';
import baseConfig from './harness-config';
import PATHS, { isTestEnvironment } from '../paths';

export interface EnvVarDefinition {
  key: string;
  label: string;
  category: 'providers' | 'gateway' | 'server' | 'custom';
  description: string;
  secret: boolean;
  configPath?: string;
  defaultValue?: string;
}

export interface EnvVarStatus extends EnvVarDefinition {
  isSet: boolean;
  value: string;
}

export const ENV_DEFINITIONS: EnvVarDefinition[] = [
  {
    key: 'GEMINI_API_KEY',
    label: 'Google Gemini / Gemma 4 API Key',
    category: 'providers',
    description: 'Google AI Studio (aistudio.google.com)에서 발급받은 Gemini/Gemma API 키',
    secret: true,
    configPath: 'keys.gemini',
  },
  {
    key: 'OPENROUTER_API_KEY',
    label: 'OpenRouter API Key',
    category: 'providers',
    description: 'Claude, DeepSeek, Llama 등 멀티 모델 통합 라우팅 API 키 (openrouter.ai)',
    secret: true,
    configPath: 'keys.openrouter',
  },
  {
    key: 'OPENAI_API_KEY',
    label: 'OpenAI API Key',
    category: 'providers',
    description: 'OpenAI GPT-4o / o3 공식 API 키 (platform.openai.com)',
    secret: true,
    configPath: 'keys.openai',
  },
  {
    key: 'NVIDIA_API_KEY',
    label: 'NVIDIA NIM API Key',
    category: 'providers',
    description: 'NVIDIA NIM 고속 추론 API 키 (build.nvidia.com)',
    secret: true,
    configPath: 'nvidiaModel.apiKey',
  },
  {
    key: 'ANTHROPIC_API_KEY',
    label: 'Anthropic Claude API Key',
    category: 'providers',
    description: 'Anthropic Claude 공식 API 키 (console.anthropic.com)',
    secret: true,
    configPath: 'keys.anthropic',
  },
  {
    key: 'NVIDIA_BASE_URL',
    label: 'NVIDIA NIM Base URL',
    category: 'providers',
    description: 'NVIDIA NIM 인퍼런스 엔드포인트 URL',
    secret: false,
    defaultValue: 'https://integrate.api.nvidia.com/v1',
  },
  {
    key: 'TELEGRAM_BOT_TOKEN',
    label: 'Telegram Bot Token',
    category: 'gateway',
    description: '텔레그램 @BotFather를 통해 발급받은 24/7 자율 비서 봇 토큰',
    secret: true,
    configPath: 'gateway.telegram.botToken',
  },
  {
    key: 'TELEGRAM_CHAT_ID',
    label: 'Telegram Chat ID',
    category: 'gateway',
    description: '브리핑 및 Tier 4 HITL 승인 요청을 수신할 텔레그램 채팅방 ID',
    secret: false,
    configPath: 'gateway.telegram.chatId',
  },
  {
    key: 'SLACK_BOT_TOKEN',
    label: 'Slack Bot Token',
    category: 'gateway',
    description: 'Slack 앱 Bot User OAuth 토큰 (xoxb-..., 메시지/인터랙션 전송)',
    secret: true,
    configPath: 'gateway.slack.botToken',
  },
  {
    key: 'SLACK_APP_TOKEN',
    label: 'Slack App Token (Socket Mode)',
    category: 'gateway',
    description: 'Slack Socket Mode 수신용 App-Level 토큰 (xapp-...)',
    secret: true,
    configPath: 'gateway.slack.appToken',
  },
  {
    key: 'SLACK_CHANNEL_ID',
    label: 'Slack Default Channel ID',
    category: 'gateway',
    description: '브리핑 및 Tier 4 HITL 승인 요청을 수신할 Slack 채널 ID (예: C0123456)',
    secret: false,
    configPath: 'gateway.slack.channelId',
  },
  {
    key: 'SLACK_ALLOWED_CHANNELS',
    label: 'Slack Allowed Channel IDs',
    category: 'gateway',
    description: '허용할 Slack 채널 ID 화이트리스트 (쉼표 구분, 비우면 기본 채널 또는 전체)',
    secret: false,
    configPath: 'gateway.slack.allowedChannelIds',
  },
  {
    key: 'DISCORD_BOT_TOKEN',
    label: 'Discord Bot Token',
    category: 'gateway',
    description: 'Discord Developer Portal에서 발급받은 봇 토큰 (Gateway + REST v10)',
    secret: true,
    configPath: 'gateway.discord.botToken',
  },
  {
    key: 'DISCORD_CHANNEL_ID',
    label: 'Discord Default Channel ID',
    category: 'gateway',
    description: '브리핑 및 Tier 4 HITL 승인 요청을 수신할 Discord 채널 ID',
    secret: false,
    configPath: 'gateway.discord.channelId',
  },
  {
    key: 'DISCORD_ALLOWED_CHANNELS',
    label: 'Discord Allowed Channel IDs',
    category: 'gateway',
    description: '허용할 Discord 채널 ID 화이트리스트 (쉼표 구분)',
    secret: false,
    configPath: 'gateway.discord.allowedChannelIds',
  },
  {
    key: 'PORT',
    label: 'Web Server Port',
    category: 'server',
    description: '웹 대시보드 및 REST/WebSocket API 서버 포트',
    secret: false,
    defaultValue: '3199',
    configPath: 'server.port',
  },
  {
    key: 'BRAIN_DAILY_BUDGET_USD',
    label: 'Daily Budget Cap (USD)',
    category: 'server',
    description: '일일 API 비용 상한선 (USD, 예: 2.5)',
    secret: false,
  },
  {
    key: 'BRAIN_MONTHLY_BUDGET_USD',
    label: 'Monthly Budget Cap (USD)',
    category: 'server',
    description: '월간 API 비용 상한선 (USD, 예: 30)',
    secret: false,
  },
  {
    key: 'BRAIN_BUDGET_ACTION',
    label: 'Budget Exceeded Action',
    category: 'server',
    description: '예산 초과 시 동작 (warn | downgrade | pause)',
    secret: false,
    defaultValue: 'warn',
  },
  {
    key: 'LOG_LEVEL',
    label: 'System Log Level',
    category: 'server',
    description: '시스템 로그 출력 상세도 (debug | info | warn | error)',
    secret: false,
    defaultValue: 'info',
  },
  {
    key: 'BRAIN_REQUIRE_AUTH',
    label: 'Require Backend API Auth',
    category: 'server',
    description: '프로덕션 백엔드(/v1/agent/*) Bearer 토큰 인증 강제 여부 (true | false)',
    secret: false,
    defaultValue: 'false',
  },
  {
    key: 'BRAIN_CLOUD_SANDBOX_URL',
    label: 'Cloud Sandbox URL',
    category: 'server',
    description: '원격 격리 샌드박스(E2B, Modal, Firecracker) 실행 엔드포인트 URL',
    secret: false,
  },
  {
    key: 'BRAIN_CLOUD_SANDBOX_KEY',
    label: 'Cloud Sandbox API Key',
    category: 'server',
    description: '원격 격리 샌드박스 인증 토큰',
    secret: true,
  },
];

export class ConfigManager {
  private static instance: ConfigManager | null = null;

  public static getInstance(): ConfigManager {
    if (!ConfigManager.instance) {
      ConfigManager.instance = new ConfigManager();
    }
    return ConfigManager.instance;
  }

  public config: Record<string, any>;
  public runtimeOverrides: Record<string, any>;
  public policyWatchers: Array<(policy: any) => void>;
  public policyPath: string;

  constructor() {
    this.config = {};
    this.runtimeOverrides = {};
    this.policyWatchers = [];
    this.policyPath = PATHS.policy;
    this.init();
  }

  init(): void {
    // 1. Factory defaults & Base file
    this.config = JSON.parse(JSON.stringify(baseConfig));

    // Ensure sessions path exists in paths
    if (!this.config.paths) this.config.paths = {};
    if (!this.config.paths.sessions) {
      this.config.paths.sessions = PATHS.sessions;
    }

    // 2. Validate configuration via Zod
    this.validate();

    // 3. Setup policy file watcher (Hot-reloading)
    this._setupPolicyWatcher();
  }

  validate(): void {
    try {
      const parsed = AppConfigSchema.parse(this.config);
      this.config = { ...this.config, ...parsed };
    } catch (err: any) {
      console.warn('[ConfigManager] Configuration validation warnings:', err.errors || err.message);
    }
  }

  /**
   * 설정 값 조회 (런타임 오버라이드 -> 기본 설정 순서)
   */
  get(key?: string, defaultValue: any = undefined): any {
    if (!key) return this.getAll(false);

    // 0. Dynamic paths delegation to respect PATHS & BRAIN_DATA_DIR in real time
    if (key === 'paths.data') return PATHS.data;
    if (key === 'paths.sessions') return PATHS.sessions;
    if (key === 'paths.logs') return PATHS.logs;
    if (key === 'paths.tasks') return PATHS.tasks;
    if (key === 'paths.domainLibrary') return PATHS.domainLibrary;
    if (key === 'paths.gateway') return PATHS.gateway;
    if (key === 'paths.profileMemory') return PATHS.profileMemory;

    // 1. Check runtime overrides
    const overrideVal = this._getNestedValue(this.runtimeOverrides, key);
    if (overrideVal !== undefined) {
      return overrideVal;
    }

    // 2. Check main config
    const mainVal = this._getNestedValue(this.config, key);
    if (mainVal !== undefined) {
      return mainVal;
    }

    return defaultValue;
  }

  /**
   * 런타임 설정 오버라이드
   */
  set(key: string, value: any): void {
    const keys = key.split('.');
    let current = this.runtimeOverrides;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (!current[k] || typeof current[k] !== 'object') {
        current[k] = {};
      }
      current = current[k];
    }
    current[keys[keys.length - 1]] = value;
  }

  /**
   * 활성 .env 파일 경로 반환 (테스트 환경에서는 격리된 샌드박스 .env 사용)
   */
  getEnvFilePath(): string {
    return isTestEnvironment() ? path.join(PATHS.data, '.env') : PATHS.env;
  }

  /**
   * .env 파일이 없을 경우 기본 템플릿 생성
   */
  ensureEnvTemplate(): string {
    const envPath = this.getEnvFilePath();
    if (!fs.existsSync(envPath)) {
      const dir = path.dirname(envPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const template = `# Brain Agent Environment Configuration (${envPath})
# ── 1. AI Model Provider API Keys ─────────────────────────────────────────────
GEMINI_API_KEY=""
OPENROUTER_API_KEY=""
OPENAI_API_KEY=""
NVIDIA_API_KEY=""
ANTHROPIC_API_KEY=""
NVIDIA_BASE_URL="https://integrate.api.nvidia.com/v1"

# ── 2. 24/7 Autonomous Secretary (Telegram Gateway) ───────────────────────────
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""

# ── 3. Web Server & Agent Backend Settings ────────────────────────────────────
PORT="3199"
LOG_LEVEL="info"
BRAIN_REQUIRE_AUTH="false"
`;
      fs.writeFileSync(envPath, template, 'utf8');
    }
    return envPath;
  }

  /**
   * .env 파일 내용을 파싱하여 KEY -> VALUE 객체로 반환
   */
  parseEnvFile(): Record<string, string> {
    const envPath = this.getEnvFilePath();
    const result: Record<string, string> = {};
    if (!fs.existsSync(envPath)) return result;

    try {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        result[key] = val;
      }
    } catch (_) {}
    return result;
  }

  /**
   * .env에 환경 변수를 안전하게 기록/갱신 (테스트 환경에서는 격리된 샌드박스 .env 사용)
   */
  updateEnvFile(envKey: string, envValue: string): boolean {
    const envPath = this.getEnvFilePath();
    let content = '';
    if (fs.existsSync(envPath)) {
      content = fs.readFileSync(envPath, 'utf8');
    }

    const lines = content.split(/\r?\n/);
    let found = false;
    const newLines = lines.map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith(`${envKey}=`)) {
        found = true;
        return `${envKey}="${envValue}"`;
      }
      return line;
    });

    if (!found) {
      if (newLines.length > 0 && newLines[newLines.length - 1].trim() !== '') {
        newLines.push('');
      }
      newLines.push(`${envKey}="${envValue}"`);
    }

    const dir = path.dirname(envPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(envPath, newLines.join('\n'), 'utf8');
    process.env[envKey] = envValue;
    return true;
  }

  /**
   * 단일 .env 환경변수 설정 및 런타임/모델 핫 리로드 반영
   */
  setEnvVariable(envKey: string, envValue: string): { key: string; envPath: string; maskedValue: string } {
    const cleanKey = String(envKey || '').trim().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(cleanKey)) {
      throw new Error(`유효하지 않은 환경변수 키 형식입니다: '${envKey}' (영문 대문자, 숫자, 언더스코어만 허용)`);
    }

    const cleanVal = String(envValue ?? '').trim();
    this.updateEnvFile(cleanKey, cleanVal);

    const def = ENV_DEFINITIONS.find((d) => d.key === cleanKey);
    if (def && def.configPath) {
      this.set(def.configPath, cleanKey === 'PORT' ? Number(cleanVal) || 3199 : cleanVal);
    }

    if (cleanKey.endsWith('_API_KEY') || cleanKey === 'NVIDIA_BASE_URL') {
      this._reloadModelManager();
    }

    const isSecret = def ? def.secret : /KEY|TOKEN|SECRET|PASSWORD/i.test(cleanKey);
    const maskedValue = isSecret && cleanVal
      ? cleanVal.length > 7
        ? `${cleanVal.slice(0, 4)}***${cleanVal.slice(-2)}`
        : '***'
      : cleanVal;

    return {
      key: cleanKey,
      envPath: this.getEnvFilePath(),
      maskedValue,
    };
  }

  /**
   * 다중 .env 환경변수 일괄 업데이트 (Web UI 및 온보딩 마법사용)
   */
  setEnvVariablesBatch(variables: Record<string, string>): { updatedKeys: string[]; envPath: string } {
    const updatedKeys: string[] = [];
    let needsModelReload = false;

    for (const [rawKey, rawVal] of Object.entries(variables || {})) {
      const cleanKey = String(rawKey || '').trim().toUpperCase();
      if (!cleanKey || !/^[A-Z_][A-Z0-9_]*$/.test(cleanKey)) continue;
      if (rawVal === undefined || rawVal === null) continue;

      const cleanVal = String(rawVal).trim();
      this.updateEnvFile(cleanKey, cleanVal);
      updatedKeys.push(cleanKey);

      const def = ENV_DEFINITIONS.find((d) => d.key === cleanKey);
      if (def && def.configPath) {
        this.set(def.configPath, cleanKey === 'PORT' ? Number(cleanVal) || 3199 : cleanVal);
      }
      if (cleanKey.endsWith('_API_KEY') || cleanKey === 'NVIDIA_BASE_URL') {
        needsModelReload = true;
      }
    }

    if (needsModelReload) {
      this._reloadModelManager();
    }

    return {
      updatedKeys,
      envPath: this.getEnvFilePath(),
    };
  }

  /**
   * .env 파일 및 런타임에서 특정 환경변수 제거/초기화
   */
  unsetEnvVariable(envKey: string): boolean {
    const cleanKey = String(envKey || '').trim().toUpperCase();
    const envPath = this.getEnvFilePath();
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const lines = content.split(/\r?\n/).filter((line) => !line.trim().startsWith(`${cleanKey}=`));
      fs.writeFileSync(envPath, lines.join('\n'), 'utf8');
    }
    delete process.env[cleanKey];

    const def = ENV_DEFINITIONS.find((d) => d.key === cleanKey);
    if (def && def.configPath) {
      this.set(def.configPath, '');
    }
    if (cleanKey.endsWith('_API_KEY')) {
      this._reloadModelManager();
    }
    return true;
  }

  /**
   * 현재 .env 파일 및 런타임 환경변수 전체 상태 조회 (CLI /env 및 Web /v1/env 공용)
   */
  getEnvStatus(maskSecrets: boolean = true): {
    envPath: string;
    exists: boolean;
    hasAnyApiKey: boolean;
    needsOnboarding: boolean;
    variables: EnvVarStatus[];
  } {
    const envPath = this.getEnvFilePath();
    const exists = fs.existsSync(envPath);
    const fileVars = this.parseEnvFile();
    const seenKeys = new Set<string>();
    const variables: EnvVarStatus[] = [];

    const formatVal = (val: string, secret: boolean): string => {
      if (!val) return '';
      if (!secret || !maskSecrets) return val;
      return val.length > 7 ? `${val.slice(0, 4)}...${val.slice(-3)}` : '***';
    };

    for (const def of ENV_DEFINITIONS) {
      seenKeys.add(def.key);
      const rawVal = (fileVars[def.key] !== undefined ? fileVars[def.key] : process.env[def.key]) || '';
      const isSet = rawVal.trim().length > 0;
      variables.push({
        ...def,
        isSet,
        value: isSet ? formatVal(rawVal.trim(), def.secret) : '',
      });
    }

    // .env 파일에 정의된 사용자 커스텀 환경변수도 포함
    for (const [k, v] of Object.entries(fileVars)) {
      if (seenKeys.has(k)) continue;
      const isSecret = /KEY|TOKEN|SECRET|PASSWORD/i.test(k);
      const isSet = v.trim().length > 0;
      variables.push({
        key: k,
        label: k,
        category: 'custom',
        description: '사용자 정의 .env 환경변수',
        secret: isSecret,
        isSet,
        value: isSet ? formatVal(v.trim(), isSecret) : '',
      });
    }

    const providerKeys = ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'NVIDIA_API_KEY', 'ANTHROPIC_API_KEY'];
    const hasAnyApiKey = variables.some((v) => providerKeys.includes(v.key) && v.isSet);

    return {
      envPath,
      exists,
      hasAnyApiKey,
      needsOnboarding: !hasAnyApiKey,
      variables,
    };
  }

  private _reloadModelManager(): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../models');
      const modelManager = mod.default || mod;
      if (modelManager && typeof modelManager.init === 'function') {
        modelManager.init();
      }
    } catch (_) {}
  }

  /**
   * 지원 프로바이더별 API 키 영구 저장 및 런타임 반영
   */
  setApiKey(provider: string, apiKey: string): { provider: string; envKey: string } {
    const raw = String(provider || '').trim().toLowerCase();
    const indexMap: Record<string, string> = {
      '1': 'gemini',
      '2': 'openai',
      '3': 'openrouter',
      '4': 'anthropic',
      '5': 'nvidia',
      '6': 'telegram',
      '7': 'slack',
      '8': 'discord',
    };
    const p = indexMap[raw] || raw;

    const map: Record<string, { env: string; config: string }> = {
      gemini: { env: 'GEMINI_API_KEY', config: 'keys.gemini' },
      google: { env: 'GEMINI_API_KEY', config: 'keys.gemini' },
      openai: { env: 'OPENAI_API_KEY', config: 'keys.openai' },
      openrouter: { env: 'OPENROUTER_API_KEY', config: 'keys.openrouter' },
      anthropic: { env: 'ANTHROPIC_API_KEY', config: 'keys.anthropic' },
      nvidia: { env: 'NVIDIA_API_KEY', config: 'nvidiaModel.apiKey' },
      telegram: { env: 'TELEGRAM_BOT_TOKEN', config: 'gateway.telegram.botToken' },
      slack: { env: 'SLACK_BOT_TOKEN', config: 'gateway.slack.botToken' },
      discord: { env: 'DISCORD_BOT_TOKEN', config: 'gateway.discord.botToken' },
    };

    const target = map[p];
    if (!target) {
      throw new Error(`Unsupported provider: '${provider}'. Supported: [1: gemini, 2: openai, 3: openrouter, 4: anthropic, 5: nvidia, 6: telegram, 7: slack, 8: discord]`);
    }

    this.updateEnvFile(target.env, apiKey);
    this.set(target.config, apiKey);

    // 모델 매니저 재초기화
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../models');
      const modelManager = mod.default || mod;
      if (modelManager && typeof modelManager.init === 'function') {
        modelManager.init();
      }
    } catch (_) {}

    return { provider: p, envKey: target.env };
  }

  /**
   * API Key 등록 현황 조회
   */
  getApiKeyStatus(): Record<string, boolean> {
    return {
      gemini: !!process.env.GEMINI_API_KEY,
      claude: !!process.env.ANTHROPIC_API_KEY,
      openai: !!process.env.OPENAI_API_KEY,
      groq: !!process.env.GROQ_API_KEY,
      nvidia: !!process.env.NVIDIA_API_KEY,
      openrouter: !!process.env.OPENROUTER_API_KEY,
    };
  }

  /**
   * 전체 설정 조회 (시크릿 마스킹 및 깊은 병합 지원)
   */
  getAll(maskSecrets: boolean = true): Record<string, any> {
    const baseCopy = JSON.parse(JSON.stringify(this.config));
    const merged = this._deepMerge(baseCopy, this.runtimeOverrides);
    if (!merged.paths) merged.paths = {};
    merged.paths.root = PATHS.root;
    merged.paths.data = PATHS.data;
    merged.paths.logs = PATHS.logs;
    merged.paths.sessions = PATHS.sessions;
    if (!maskSecrets) return merged;
    return this._maskSecretValues(JSON.parse(JSON.stringify(merged)));
  }

  _deepMerge(target: Record<string, any>, source: Record<string, any>): Record<string, any> {
    if (!source || typeof source !== 'object') return target;
    for (const [key, val] of Object.entries(source)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) {
          target[key] = {};
        }
        this._deepMerge(target[key], val);
      } else if (val !== undefined) {
        target[key] = val;
      }
    }
    return target;
  }

  /**
   * 보안 정책(harness-policy.json) 변경 감시자 등록 (핫 리로딩)
   */
  watchPolicy(callback: (policy: any) => void): void {
    if (typeof callback === 'function') {
      this.policyWatchers.push(callback);
    }
  }

  _setupPolicyWatcher(): void {
    if (!fs.existsSync(this.policyPath)) return;
    try {
      const watcher = fs.watch(this.policyPath, { persistent: false }, (eventType) => {
        if (eventType === 'change') {
          try {
            const raw = fs.readFileSync(this.policyPath, 'utf8');
            const parsed = JSON.parse(raw);
            this.policyWatchers.forEach((cb) => cb(parsed));
          } catch (_) {}
        }
      });
      if (watcher && typeof watcher.unref === 'function') {
        watcher.unref();
      }
    } catch (_) {}
  }

  _getNestedValue(obj: any, pathStr: string): any {
    return pathStr.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
  }

  _maskSecretValues(obj: any): any {
    if (!obj || typeof obj !== 'object') return obj;
    for (const [key, value] of Object.entries(obj)) {
      const lowerKey = key.toLowerCase();
      if (
        typeof value === 'string' &&
        value.length > 0 &&
        (lowerKey.includes('key') || lowerKey.includes('token') || lowerKey.includes('secret') || lowerKey.includes('password'))
      ) {
        obj[key] = value.substring(0, 4) + '***' + (value.length > 8 ? value.substring(value.length - 2) : '');
      } else if (typeof value === 'object' && value !== null) {
        this._maskSecretValues(value);
      }
    }
    return obj;
  }
}

const defaultConfigManager = ConfigManager.getInstance();
(defaultConfigManager as any).default = defaultConfigManager;
(defaultConfigManager as any).ConfigManager = ConfigManager;
export default defaultConfigManager;
module.exports = defaultConfigManager;


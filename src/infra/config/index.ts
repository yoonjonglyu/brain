// config/index.ts
import fs from 'fs';
import path from 'path';
import { AppConfigSchema, AppConfigData } from './schema';
import baseConfig from './harness-config';
import PATHS, { isTestEnvironment } from '../paths';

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
   * .env 파일에 환경 변수를 안전하게 기록/갱신 (테스트 환경에서는 격리된 샌드박스 .env 사용)
   */
  updateEnvFile(envKey: string, envValue: string): boolean {
    const envPath = isTestEnvironment()
      ? path.join(PATHS.data, '.env')
      : PATHS.env;
    let content = '';
    if (fs.existsSync(envPath)) {
      content = fs.readFileSync(envPath, 'utf8');
    }

    const lines = content.split('\n');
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
    };

    const target = map[p];
    if (!target) {
      throw new Error(`Unsupported provider: '${provider}'. Supported: [1: gemini, 2: openai, 3: openrouter, 4: anthropic, 5: nvidia, 6: telegram]`);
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


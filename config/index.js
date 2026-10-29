const fs = require('fs');
const path = require('path');
const { AppConfigSchema } = require('./schema');

class ConfigManager {
  constructor() {
    this.config = {};
    this.runtimeOverrides = {};
    this.policyWatchers = [];
    this.policyPath = path.join(__dirname, 'harness-policy.json');
    this.init();
  }

  init() {
    // 1. Factory defaults & Base file
    const baseConfig = require('./harness-config');
    this.config = JSON.parse(JSON.stringify(baseConfig));

    // Ensure sessions path exists in paths
    if (!this.config.paths.sessions) {
      this.config.paths.sessions = path.join(this.config.paths.data, 'sessions');
    }

    // 2. Validate configuration via Zod
    this.validate();

    // 3. Setup policy file watcher (Hot-reloading)
    this._setupPolicyWatcher();
  }

  validate() {
    try {
      const parsed = AppConfigSchema.parse(this.config);
      this.config = { ...this.config, ...parsed };
    } catch (err) {
      console.warn('[ConfigManager] Configuration validation warnings:', err.errors || err.message);
    }
  }

  /**
   * 설정 값 조회 (런타임 오버라이드 -> 기본 설정 순서)
   * @param {string} key - 예: 'keys.openai'
   * @param {any} defaultValue - 키가 없을 경우 반환할 기본값
   */
  get(key, defaultValue = undefined) {
    if (!key) return this.getAll(false);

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
  set(key, value) {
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
   * .env 파일에 환경 변수를 안전하게 기록/갱신
   * @param {string} envKey
   * @param {string} envValue
   */
  updateEnvFile(envKey, envValue) {
    const envPath = path.join(__dirname, '../.env');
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

    fs.writeFileSync(envPath, newLines.join('\n'), 'utf8');
    process.env[envKey] = envValue;
    return true;
  }

  /**
   * 지원 프로바이더별 API 키 영구 저장 및 런타임 반영
   */
  setApiKey(provider, apiKey) {
    const raw = String(provider || '').trim().toLowerCase();
    const indexMap = {
      '1': 'gemini',
      '2': 'openai',
      '3': 'openrouter',
      '4': 'anthropic',
      '5': 'nvidia',
      '6': 'telegram',
    };
    const p = indexMap[raw] || raw;

    const map = {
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
      const modelManager = require('../models');
      modelManager.init();
    } catch (_) {}

    return { provider: p, envKey: target.env };
  }

  /**
   * 전체 설정 조회 (시크릿 마스킹 지원)
   * @param {boolean} maskSecrets - 비밀번호, 키 마스킹 여부
   */
  getAll(maskSecrets = true) {
    const merged = { ...this.config, ...this.runtimeOverrides };
    if (!maskSecrets) return merged;
    return this._maskSecretValues(JSON.parse(JSON.stringify(merged)));
  }

  /**
   * 보안 정책(harness-policy.json) 변경 감시자 등록 (핫 리로딩)
   * @param {Function} callback
   */
  watchPolicy(callback) {
    if (typeof callback === 'function') {
      this.policyWatchers.push(callback);
    }
  }

  _setupPolicyWatcher() {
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

  _getNestedValue(obj, pathStr) {
    return pathStr.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
  }

  _maskSecretValues(obj) {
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

module.exports = new ConfigManager();

// src/infra/config/env-store.ts
// Pure .env file IO, secret masking, and environment status builders

import fs from 'fs';
import path from 'path';
import { DEFAULT_SERVER_PORT } from '../defaults.js';
import { ENV_DEFINITIONS, type EnvVarStatus } from './env-definitions.js';

export function maskEnvDisplayValue(cleanVal: string, isSecret: boolean): string {
  if (!isSecret || !cleanVal) return cleanVal;
  return cleanVal.length > 7 ? `${cleanVal.slice(0, 4)}***${cleanVal.slice(-2)}` : '***';
}

export function ensureEnvTemplateAt(envPath: string): string {
  if (!fs.existsSync(envPath)) {
    const dir = path.dirname(envPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const providerLines = ENV_DEFINITIONS.filter((d) => d.category === 'providers')
      .map((d) => `${d.key}="${d.defaultValue ?? ''}"`)
      .join('\n');
    const template = `# Brain Agent Environment Configuration (${envPath})
# ── 1. AI Model Provider API Keys ─────────────────────────────────────────────
${providerLines}

# ── 2. 24/7 Autonomous Secretary (Telegram Gateway) ───────────────────────────
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""

# ── 3. Web Server & Agent Backend Settings ────────────────────────────────────
PORT="${DEFAULT_SERVER_PORT}"
LOG_LEVEL="info"
BRAIN_REQUIRE_AUTH="false"
`;
    fs.writeFileSync(envPath, template, 'utf8');
  }
  return envPath;
}

export function parseEnvFileAt(envPath: string): Record<string, string> {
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

export function updateEnvFileAt(envPath: string, envKey: string, envValue: string): boolean {
  let content = '';
  if (fs.existsSync(envPath)) {
    content = fs.readFileSync(envPath, 'utf8');
  }

  const escapedEnvVal = String(envValue ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '\\n');

  const lines = content.split(/\r?\n/);
  let found = false;
  const newLines = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith(`${envKey}=`)) {
      found = true;
      return `${envKey}="${escapedEnvVal}"`;
    }
    return line;
  });

  if (!found) {
    if (newLines.length > 0 && newLines[newLines.length - 1].trim() !== '') {
      newLines.push('');
    }
    newLines.push(`${envKey}="${escapedEnvVal}"`);
  }

  const dir = path.dirname(envPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpEnvPath = `${envPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpEnvPath, newLines.join('\n'), 'utf8');
  fs.renameSync(tmpEnvPath, envPath);
  process.env[envKey] = envValue;
  return true;
}

export function unsetEnvFileKeyAt(envPath: string, envKey: string): void {
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    const lines = content.split(/\r?\n/).filter((line) => !line.trim().startsWith(`${envKey}=`));
    fs.writeFileSync(envPath, lines.join('\n'), 'utf8');
  }
  delete process.env[envKey];
}

export function buildEnvStatusAt(
  envPath: string,
  maskSecrets: boolean = true
): {
  envPath: string;
  exists: boolean;
  hasAnyApiKey: boolean;
  needsOnboarding: boolean;
  variables: EnvVarStatus[];
} {
  const exists = fs.existsSync(envPath);
  const fileVars = parseEnvFileAt(envPath);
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

  for (const [k, v] of Object.entries(fileVars)) {
    if (seenKeys.has(k)) continue;
    const isSecret = /KEY|TOKEN|SECRET|PASSWORD/i.test(k);
    const isSet = v.trim().length > 0;
    variables.push({
      key: k,
      label: k,
      category: 'custom',
      description: 'Custom .env environment variable',
      secret: isSecret,
      isSet,
      value: isSet ? formatVal(v.trim(), isSecret) : '',
    });
  }

  const providerKeys = new Set(
    ENV_DEFINITIONS.filter((d) => d.category === 'providers' && d.secret).map((d) => d.key)
  );
  const hasAnyApiKey = variables.some((v) => providerKeys.has(v.key) && v.isSet);

  return {
    envPath,
    exists,
    hasAnyApiKey,
    needsOnboarding: !hasAnyApiKey,
    variables,
  };
}

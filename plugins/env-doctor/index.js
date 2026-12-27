import fs from 'fs';
import net from 'net';
import path from 'path';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

const PLACEHOLDER_RE = /^(?:your[_-]|change[_-]?me|replace[_-]?me|todo|xxx+|placeholder|<.*>)$/i;

export function parseEnvFileKeys(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const entries = new Map();

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).replace(/^export\s+/, '').trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!key) continue;
    // Never return raw secret values; record only metadata flags
    entries.set(key, {
      present: true,
      empty: val.length === 0,
      placeholder: val.length > 0 && PLACEHOLDER_RE.test(val),
      valueLength: val.length,
    });
  }
  return entries;
}

function probePort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (err) => {
      resolve({
        port,
        host,
        available: false,
        code: err?.code || 'IN_USE',
      });
    });
    server.once('listening', () => {
      server.close(() => {
        resolve({ port, host, available: true, code: null });
      });
    });
    server.listen(port, host);
  });
}

export default definePlugin({
  name: 'env-doctor',
  version: '0.1.0',
  description: 'Zero-dependency local environment doctor for secret-safe .env auditing, port checks, and runtime/lockfile validation.',
  tools: [
    {
      name: 'env_doctor',
      description: 'Audit local project environment configuration without exposing secret values.',
      version: '0.1.0',
      category: 'diagnostics',
      invocationMode: 'object',
      functions: [
        {
          name: 'auditEnvFilesAsync',
          description: 'Compare .env against .env.example to detect missing, extra, empty, or placeholder keys without exposing secret values.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string', description: 'Project root directory.' },
              envFile: { type: 'string', description: 'Env file name (default .env).' },
              exampleFile: { type: 'string', description: 'Template file name (default .env.example).' },
            },
            required: ['rootDir'],
          },
        },
        {
          name: 'checkPortAvailabilityAsync',
          description: 'Check whether one or more local TCP ports are available or already in use.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              ports: { type: 'array', items: { type: 'number' }, description: 'TCP ports to probe (max 20).' },
              host: { type: 'string', description: 'Host interface (default 127.0.0.1).' },
            },
            required: ['ports'],
          },
        },
        {
          name: 'inspectProjectRuntimeAsync',
          description: 'Inspect package.json engines, lockfile consistency, and pnpm-workspace.yaml health.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string', description: 'Project root directory.' },
            },
            required: ['rootDir'],
          },
        },
      ],
      execute: {
        async auditEnvFilesAsync({ rootDir, envFile = '.env', exampleFile = '.env.example' } = {}) {
          const absRoot = path.resolve(String(rootDir || process.cwd()));
          const envPath = path.join(absRoot, path.basename(String(envFile)));
          const examplePath = path.join(absRoot, path.basename(String(exampleFile)));

          const envMap = parseEnvFileKeys(envPath);
          const exampleMap = parseEnvFileKeys(examplePath);

          const missingKeys = [];
          const emptyKeys = [];
          const placeholderKeys = [];
          const extraKeys = [];

          if (exampleMap) {
            for (const key of exampleMap.keys()) {
              if (!envMap || !envMap.has(key)) {
                missingKeys.push(key);
              }
            }
          }
          if (envMap) {
            for (const [key, meta] of envMap.entries()) {
              if (meta.empty) emptyKeys.push(key);
              if (meta.placeholder) placeholderKeys.push(key);
              if (exampleMap && !exampleMap.has(key)) extraKeys.push(key);
            }
          }

          return {
            rootDir: absRoot,
            envExists: Boolean(envMap),
            exampleExists: Boolean(exampleMap),
            envKeyCount: envMap ? envMap.size : 0,
            exampleKeyCount: exampleMap ? exampleMap.size : 0,
            missingKeys,
            emptyKeys,
            placeholderKeys,
            extraKeys,
            healthy: Boolean(envMap) && missingKeys.length === 0 && placeholderKeys.length === 0,
          };
        },
        async checkPortAvailabilityAsync({ ports = [], host = '127.0.0.1' } = {}) {
          const safeHost = host === '::1' ? '::1' : '127.0.0.1';
          const validPorts = (Array.isArray(ports) ? ports : [])
            .map((p) => Number(p))
            .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
            .slice(0, 20);
          const results = await Promise.all(validPorts.map((p) => probePort(p, safeHost)));
          return { host: safeHost, results };
        },
        async inspectProjectRuntimeAsync({ rootDir } = {}) {
          const absRoot = path.resolve(String(rootDir || process.cwd()));
          const pkgPath = path.join(absRoot, 'package.json');
          let pkg = null;
          if (fs.existsSync(pkgPath)) {
            try {
              pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
            } catch {}
          }

          const lockfiles = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb'].filter((f) =>
            fs.existsSync(path.join(absRoot, f))
          );
          const warnings = [];
          if (lockfiles.length > 1) {
            warnings.push(`Multiple lockfiles detected: ${lockfiles.join(', ')}`);
          }

          const wsPath = path.join(absRoot, 'pnpm-workspace.yaml');
          if (fs.existsSync(wsPath)) {
            const wsRaw = fs.readFileSync(wsPath, 'utf8');
            if (wsRaw.includes('set this to true or false')) {
              warnings.push('pnpm-workspace.yaml contains unresolved allowBuilds placeholders.');
            }
          }

          return {
            rootDir: absRoot,
            nodeVersion: process.version,
            packageName: pkg?.name || null,
            declaredNodeEngine: pkg?.engines?.node || null,
            lockfiles,
            warnings,
            healthy: warnings.length === 0,
          };
        },
      },
    },
  ],
});

// skillbook/system/index.js
// System diagnostics and environment inspection skill

'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { execSync } = require('child_process');
const logger = require('../../log');

const WORKSPACE_ROOT = path.resolve(__dirname, '../..');

/**
 * 1. 시스템 및 런타임 환경 진단
 */
async function getDiagnosticsAsync() {
  logger.info('[SystemSkill] Gathering system diagnostics...');

  let pythonVersion = 'Not installed / not in PATH';
  try {
    const py = execSync('python --version', { windowsHide: true, encoding: 'utf8' });
    pythonVersion = py.trim();
  } catch (_) {}

  let gitVersion = 'Not installed';
  try {
    const g = execSync('git --version', { windowsHide: true, encoding: 'utf8' });
    gitVersion = g.trim();
  } catch (_) {}

  const memTotalMB = Math.round(os.totalmem() / (1024 * 1024));
  const memFreeMB = Math.round(os.freemem() / (1024 * 1024));
  const memUsedMB = memTotalMB - memFreeMB;

  return {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpus: os.cpus().length,
    nodeVersion: process.version,
    pythonVersion,
    gitVersion,
    memory: {
      totalMB: memTotalMB,
      freeMB: memFreeMB,
      usedMB: memUsedMB,
      usagePercent: Math.round((memUsedMB / memTotalMB) * 100),
    },
    uptimeSeconds: Math.round(os.uptime()),
    workingDirectory: WORKSPACE_ROOT,
  };
}

/**
 * 2. 특정 TCP 포트 사용 여부 진단
 */
async function checkPortAsync(port) {
  logger.info(`[SystemSkill] Checking port ${port}...`);

  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolve({
          port,
          inUse: true,
          status: 'OCCUPIED',
          message: `Port ${port} is currently in use by an active process.`,
        });
      } else {
        resolve({
          port,
          inUse: false,
          status: 'ERROR',
          error: err.message,
        });
      }
    });

    server.once('listening', () => {
      server.close(() => {
        resolve({
          port,
          inUse: false,
          status: 'AVAILABLE',
          message: `Port ${port} is free to bind.`,
        });
      });
    });

    server.listen(port, '127.0.0.1');
  });
}

/**
 * 3. package.json 의존성 무결성 진단
 */
async function checkDependenciesAsync() {
  logger.info('[SystemSkill] Checking package.json dependencies...');
  const pkgPath = path.join(WORKSPACE_ROOT, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { success: false, error: 'package.json not found' };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const deps = pkg.dependencies || {};
  const devDeps = pkg.devDependencies || {};
  const allDeps = { ...deps, ...devDeps };

  const missing = [];
  const installed = [];

  for (const dep of Object.keys(allDeps)) {
    const modPath = path.join(WORKSPACE_ROOT, 'node_modules', dep);
    if (fs.existsSync(modPath)) {
      installed.push({ name: dep, versionSpec: allDeps[dep] });
    } else {
      missing.push({ name: dep, versionSpec: allDeps[dep] });
    }
  }

  return {
    packageName: pkg.name,
    packageVersion: pkg.version,
    totalDependencies: Object.keys(allDeps).length,
    installedCount: installed.length,
    missingCount: missing.length,
    allSatisfied: missing.length === 0,
    missing,
  };
}

module.exports = {
  getDiagnosticsAsync,
  checkPortAsync,
  checkDependenciesAsync,
};

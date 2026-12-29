// src/server/routes/dashboard-routes.ts
// Mission Control Telemetry Overview & Server-Sent Events Stream (/v1/dashboard/overview, /v1/events/stream)

import fs from 'fs';
import http from 'http';
import path from 'path';
import url from 'url';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import brainUpdater from '../../infra/updater.js';
import stateManager from '../../infra/state/index.js';
import runner from '../../core/engine/runner.js';
import modelManager from '../../models/index.js';
import { defaultCircuitBreaker } from '../../models/circuit-breaker.js';
import { defaultDecisionEngine, defaultDryRunWorldModel } from '../../models/decision/index.js';
import assistant from '../../modules/tasks/index.js';
import costLedger from '../../core/budget/cost-ledger.js';
import GateStore from '../../gateway/gateStore.js';
import pathGuard from '../../guards/path-guard.js';
import selfBoundaryGuard from '../../guards/rsi-boundary.js';
import rsiProposalEngine from '../../modules/rsi/propose-engine.js';
import dollManager from '../../modules/dolls/index.js';
import proprioceptionMonitor, { hostResourceCollector } from '../../infra/telemetry/index.js';
import { buildExecutionReceipt } from '../../infra/execution-receipt.js';
import { globalEventBus } from '../../kernel/event-bus.js';
import { parseJsonBody, sendJson } from '../middleware/http-utils.js';

const activeSseClients = new Set<{ res: http.ServerResponse; cleanup: () => void }>();

export function closeDashboardStreams(): void {
  for (const client of Array.from(activeSseClients)) {
    try {
      client.cleanup();
    } catch (err: any) {
      logger.debug(`[DashboardRoutes] SSE client cleanup skipped: ${err?.message || err}`);
    }
    try {
      if (!client.res.writableEnded && !client.res.destroyed) {
        client.res.end();
      }
    } catch (err: any) {
      logger.debug(`[DashboardRoutes] SSE client end skipped: ${err?.message || err}`);
    }
  }
  activeSseClients.clear();
}

export function inferSessionChannel(sessionId: string): 'web' | 'telegram' | 'slack' | 'discord' | 'cron' {
  const id = String(sessionId || '');
  if (id.startsWith('telegram-')) return 'telegram';
  if (id.startsWith('slack-')) return 'slack';
  if (id.startsWith('discord-')) return 'discord';
  if (id.startsWith('assistant-')) return 'cron';
  return 'web';
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readGatewayStatusSnapshot() {
  let pid: number | null = null;
  let daemonRunning = false;
  let updatedAt: string | null = null;
  let heartbeatPlatforms: string[] = [];

  try {
    const pidFile = path.join(PATHS.gateway, 'gateway.pid');
    if (fs.existsSync(pidFile)) {
      const parsed = parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        pid = parsed;
        daemonRunning = isPidAlive(parsed);
      }
    }
  } catch (err: any) {
    logger.debug(`[DashboardRoutes] Failed reading gateway.pid: ${err?.message || err}`);
  }

  try {
    const hbFile = path.join(PATHS.gateway, 'heartbeat.json');
    if (fs.existsSync(hbFile)) {
      const hb = JSON.parse(fs.readFileSync(hbFile, 'utf8'));
      updatedAt = hb?.timestamp || hb?.updatedAt || null;
      if (Array.isArray(hb?.platforms)) {
        heartbeatPlatforms = hb.platforms.map((p: any) => String(p));
      }
      if (!daemonRunning && typeof hb?.pid === 'number') {
        pid = hb.pid;
        daemonRunning = isPidAlive(hb.pid);
      }
    }
  } catch (err: any) {
    logger.debug(`[DashboardRoutes] Failed reading heartbeat.json: ${err?.message || err}`);
  }

  let gates = { total: 0, pending: 0 };
  try {
    const store =
      typeof GateStore.getSharedInstance === 'function'
        ? GateStore.getSharedInstance(PATHS.gateway)
        : new GateStore({ dataDir: PATHS.gateway });
    gates =
      typeof store.countByStatus === 'function'
        ? store.countByStatus()
        : { total: store.list().length, pending: store.list('pending').length };
  } catch (err: any) {
    logger.debug(`[DashboardRoutes] Failed reading GateStore counts: ${err?.message || err}`);
  }

  const telegramConfigured = Boolean(config.get('gateway.telegram.botToken'));
  const telegramConnected =
    heartbeatPlatforms.includes('telegram') || (daemonRunning && telegramConfigured);

  return {
    daemonRunning,
    pid,
    telegramConnected,
    telegramConfigured,
    updatedAt,
    gates,
  };
}

export function buildDashboardOverview() {
  const nowMs = Date.now();
  const activeModel = modelManager.getActiveModelId();
  const registeredModels = Array.from(modelManager.models.entries()).map(([id, cfg]) => {
    const cooldownUntil = defaultCircuitBreaker.circuitCooldowns.get(id) || 0;
    const isCooldown = cooldownUntil > nowMs;
    const cooldownRemainingSec = isCooldown ? Math.ceil((cooldownUntil - nowMs) / 1000) : 0;
    const failureCount = defaultCircuitBreaker.failureCounts.get(id) || 0;
    return {
      id,
      provider: (cfg as any)?.provider || 'custom',
      isActive: id === activeModel,
      health: isCooldown ? ('cooldown' as const) : ('healthy' as const),
      cooldownRemainingSec,
      failureCount,
    };
  });

  const assistantStatus = assistant.getStatus();
  const crons = assistant.listCronJobs().map((c) => ({
    id: c.id,
    title: c.title,
    cron: c.cron,
    status: c.status,
    scheduledAt: c.scheduledAt,
    finishedAt: c.finishedAt,
    failureStreak: c.failureStreak || 0,
    error: c.error || null,
    deliver: c.deliver || c.metadata?.deliver || null,
    catchUpPolicy: c.catchUpPolicy || 'run_once',
    timezone: c.metadata?.timezone || null,
    stateless: c.metadata?.retainHistory !== true,
  }));

  let budgetSummary: any = {
    todayUsd: 0,
    monthUsd: 0,
    todayTokens: 0,
    monthTokens: 0,
    dailyLimitUsd: null,
    monthlyLimitUsd: null,
    action: 'warn',
    byModel: [],
  };
  try {
    budgetSummary = costLedger.getSummary();
  } catch (err: any) {
    logger.debug(`[DashboardRoutes] Failed reading budget summary: ${err?.message || err}`);
  }

  let peakFatigue: any = null;
  const sessions = stateManager
    .viewSessions()
    .slice(0, 12)
    .map((sid) => {
      try {
        const s = stateManager.loadSession(sid);
        const fatigue = (s.context?.runtime as any)?.fatigue;
        if (fatigue && typeof fatigue.score === 'number') {
          if (!peakFatigue || fatigue.score > peakFatigue.score) {
            peakFatigue = {
              sessionId: s.sessionId || sid,
              score: fatigue.score,
              level: fatigue.level || 'fresh',
              recommendation: fatigue.recommendation || 'continue',
              dominantPainSource: fatigue.dominantPainSource || null,
            };
          }
        }
        return {
          sessionId: s.sessionId || sid,
          channel: inferSessionChannel(sid),
          profileId: s.profile?.profileId || 'developer',
          turnCount: Array.isArray(s.history) ? s.history.length : 0,
          totalTokensUsed: s.metadata?.totalTokensUsed || 0,
          updatedAt: s.lastUpdated || (s as any).updatedAt || null,
          hasInterrupt: Boolean(s.interrupted?.interruptId),
          fatigueLevel: fatigue?.level || 'fresh',
          fatigueScore: typeof fatigue?.score === 'number' ? fatigue.score : 0,
        };
      } catch {
        return {
          sessionId: sid,
          channel: inferSessionChannel(sid),
          profileId: 'developer',
          turnCount: 0,
          updatedAt: null,
          hasInterrupt: false,
          fatigueLevel: 'fresh',
          fatigueScore: 0,
        };
      }
    });

  let rsiSummary = {
    pendingCount: 0,
    promotedCount: 0,
    totalCount: 0,
    tier0RulesCount: 0,
  };
  try {
    const manifest = selfBoundaryGuard.getManifest();
    const proposals = rsiProposalEngine.listProposals({ limit: 50 });
    rsiSummary = {
      pendingCount: proposals.filter((p) => p.status === 'pending_review').length,
      promotedCount: proposals.filter((p) => p.status === 'promoted').length,
      totalCount: proposals.length,
      tier0RulesCount: Array.isArray(manifest?.tier0?.immutablePaths)
        ? manifest.tier0.immutablePaths.length
        : 0,
    };
  } catch (err: any) {
    logger.debug(`[DashboardRoutes] Failed reading RSI summary: ${err?.message || err}`);
  }

  let dollSummary: any = { initialized: false, mounted: false };
  try {
    const snap = dollManager.getStatusSnapshot();
    if (snap.genome) {
      dollSummary = {
        initialized: true,
        mounted: snap.mounted,
        id: snap.genome.id,
        name: snap.genome.anchor.name,
        version: snap.genome.version,
        activity: snap.state?.activity || 'idle',
        mood: snap.state?.mood || 'calm',
        energy: snap.state?.energy ?? 0.85,
        dailyRunsUsed: snap.state?.dailyRunsUsed ?? 0,
        maxDailyAutonomousRuns: snap.genome.autonomy.maxDailyAutonomousRuns,
        channelMode: snap.genome.channel.mode,
        interactionDensity: snap.genome.channel.interactionDensity || 'expressive',
        sendStickers: snap.genome.channel.sendStickers !== false,
        stickerManifest: dollManager.getStickerManifest(snap.genome.id),
        pendingAnchors: snap.beliefs.filter((b) => b.status === 'pending_hitl').length,
      };
    }
  } catch (err: any) {
    logger.debug(`[DashboardRoutes] Failed reading Doll summary: ${err?.message || err}`);
  }

  let hostTelemetry: any = null;
  let resourcesSnapshot: any = null;
  try {
    const snap = proprioceptionMonitor.sample();
    resourcesSnapshot = hostResourceCollector.getCachedSnapshot({ workspaceRoot: pathGuard.getWorkspaceRoot() });
    hostTelemetry = {
      pressureLevel: snap.pressureLevel,
      recommendedParallelism: snap.recommendedParallelism,
      preferCompactContext: snap.preferCompactContext,
      ramUsedPct: Math.round(snap.memory.usedRatio * 100),
      cpuUsagePct: resourcesSnapshot.cpu.usagePct,
      walFiles: snap.storage.walFiles,
      walMb: Math.round((snap.storage.walTotalBytes / (1024 * 1024)) * 10) / 10,
      reasons: snap.reasons,
    };
  } catch (err: any) {
    logger.debug(`[DashboardRoutes] Failed sampling proprioception telemetry: ${err?.message || err}`);
  }

  return {
    timestamp: new Date(nowMs).toISOString(),
    runtime: {
      version: PACKAGE_VERSION,
      installMode: brainUpdater.detectInstallMode(),
      uptimeSec: Math.floor(process.uptime()),
      pid: process.pid,
      nodeVersion: process.version,
      platform: process.platform,
      workspaceRoot: pathGuard.getWorkspaceRoot(),
      skillsCount: runner.listSkills().length,
    },
    telemetry: {
      host: hostTelemetry,
      resources: resourcesSnapshot,
      fatigue: peakFatigue || { sessionId: null, score: 0, level: 'fresh', recommendation: 'continue', dominantPainSource: null },
    },
    gateway: readGatewayStatusSnapshot(),
    models: {
      active: activeModel,
      defaultModel: modelManager.defaultModelId,
      registered: registeredModels,
    },
    assistant: {
      ...assistantStatus,
      crons,
    },
    budget: budgetSummary,
    sessions,
    rsi: rsiSummary,
    doll: dollSummary,
    decision: {
      ...defaultDecisionEngine.ledger.getMetricsSummary(),
      recent: defaultDecisionEngine.ledger.listRecent(6),
    },
  };
}

export async function handleDashboardRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  _parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (pathname === '/v1/dashboard/overview' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      ...buildDashboardOverview(),
    });
    return true;
  }

  if (pathname === '/v1/dashboard/resources' && method === 'GET') {
    const fresh = _parsedUrl?.query?.fresh === '1' || _parsedUrl?.query?.fresh === 'true';
    const resources = await hostResourceCollector.collect({
      force: fresh,
      includeSlow: true,
      workspaceRoot: pathGuard.getWorkspaceRoot(),
      sampleWindowMs: fresh ? 100 : 0,
    });
    sendJson(res, 200, {
      success: true,
      resources,
    });
    return true;
  }

  if (pathname === '/v1/models/decision/metrics' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      ...defaultDecisionEngine.ledger.getMetricsSummary(),
    });
    return true;
  }

  if (pathname === '/v1/models/decision/ledger' && method === 'GET') {
    const limitParam = _parsedUrl?.query?.limit;
    const limit = Math.max(1, Math.min(50, Number(limitParam) || 15));
    sendJson(res, 200, {
      success: true,
      entries: defaultDecisionEngine.ledger.listRecent(limit),
    });
    return true;
  }

  if (pathname === '/v1/models/decision/evaluate' && method === 'POST') {
    const body = await parseJsonBody(req);
    const task = typeof body?.task === 'string' && body.task.trim() ? body.task.trim().slice(0, 64) : 'probe';
    const statement = typeof body?.statement === 'string' && body.statement.trim() ? body.statement.trim().slice(0, 240) : '';
    if (!statement) {
      sendJson(res, 400, { success: false, error: 'statement is required' });
      return true;
    }
    const state = body?.state && typeof body.state === 'object' ? body.state : {};
    const result = await defaultDecisionEngine.noul({ task, state }, statement);
    const latest = defaultDecisionEngine.ledger.listRecent(1)[0] || null;
    sendJson(res, 200, {
      success: true,
      decisionId: latest?.id || null,
      result,
      metrics: defaultDecisionEngine.ledger.getMetricsSummary(),
    });
    return true;
  }

  if (pathname === '/v1/models/decision/feedback' && method === 'POST') {
    const body = await parseJsonBody(req);
    const decisionId = typeof body?.decisionId === 'string' ? body.decisionId.trim() : '';
    if (!decisionId || typeof body?.actualPositive !== 'boolean') {
      sendJson(res, 400, {
        success: false,
        error: 'decisionId (string) and actualPositive (boolean) are required',
      });
      return true;
    }
    const recorded = defaultDecisionEngine.ledger.recordOutcome(decisionId, body.actualPositive);
    if (!recorded) {
      sendJson(res, 404, {
        success: false,
        error: `Unknown decisionId: ${decisionId}`,
      });
      return true;
    }
    sendJson(res, 200, {
      success: true,
      decisionId,
      ...defaultDecisionEngine.ledger.getMetricsSummary(),
    });
    return true;
  }

  if (pathname === '/v1/dashboard/receipts' && method === 'GET') {
    const parsedUrl = url.parse(req.url || '', true);
    const sessionId = String(parsedUrl.query.sessionId || 'default').trim() || 'default';
    const limit = Math.min(200, Math.max(1, Number(parsedUrl.query.limit) || 50));
    const activeSession = stateManager.loadSession(sessionId);
    const tokenMeter = (activeSession?.context?.runtime as any)?.lastTurnMeter || null;
    const receipt = buildExecutionReceipt({ sessionId, limit, tokenMeter });
    sendJson(res, 200, { success: true, receipt });
    return true;
  }

  if (pathname === '/v1/world-model/dry-run' && method === 'POST') {
    const body = await parseJsonBody(req);
    if (!Array.isArray(body?.actions)) {
      sendJson(res, 400, {
        success: false,
        error: 'actions must be an array',
      });
      return true;
    }
    const maxActions = Math.min(12, Math.max(1, Number(body?.maxSteps) || 12));
    const boundedActions = body.actions.slice(0, maxActions);
    const baseState = {
      workspaceRoot: pathGuard.getWorkspaceRoot(),
      filesTouched: Array.isArray(body?.baseState?.filesTouched)
        ? body.baseState.filesTouched.map((p: unknown) => String(p)).slice(0, 50)
        : [],
      estimatedTokens: Number(body?.baseState?.estimatedTokens) || 0,
    };
    const simulation = await defaultDryRunWorldModel.simulate(baseState, boundedActions, maxActions);
    sendJson(res, 200, {
      success: true,
      worldModel: defaultDryRunWorldModel.kind,
      truncated: body.actions.length > maxActions,
      ...simulation,
    });
    return true;
  }

  if (pathname === '/v1/events/stream' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const writeEvent = (event: string, data: any) => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch (err: any) {
        logger.debug(`[DashboardRoutes] SSE write skipped: ${err?.message || err}`);
      }
    };

    const sendSnapshot = () => {
      try {
        writeEvent('snapshot', buildDashboardOverview());
      } catch (err: any) {
        logger.debug(`[DashboardRoutes] SSE snapshot build failed: ${err?.message || err}`);
      }
    };

    sendSnapshot();

    const timer = setInterval(sendSnapshot, 5000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    const onTurnCompleted = (payload: any) => {
      writeEvent('turn_completed', {
        sessionId: payload?.sessionId || payload?.session?.sessionId || 'unknown',
        profileId: payload?.profileId || 'developer',
        isSuccess: Boolean(payload?.isSuccess),
        interrupted: Boolean(payload?.interrupted),
        timestamp: new Date().toISOString(),
      });
      sendSnapshot();
    };
    globalEventBus.on('turn:completed', onTurnCompleted);

    const onDollActivity = (payload: any) => {
      writeEvent('doll_activity', payload || { event: 'updated', timestamp: new Date().toISOString() });
      sendSnapshot();
    };
    globalEventBus.on('doll:activity', onDollActivity);

    const onAgentActivity = (payload: any) => {
      if (!payload) return;
      writeEvent('agent_activity', payload);
    };
    globalEventBus.on('agent:activity', onAgentActivity);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(timer);
      globalEventBus.off('turn:completed', onTurnCompleted);
      globalEventBus.off('doll:activity', onDollActivity);
      globalEventBus.off('agent:activity', onAgentActivity);
      activeSseClients.delete(clientEntry);
    };
    const clientEntry = { res, cleanup };
    activeSseClients.add(clientEntry);

    req.on('close', cleanup);
    res.on('close', cleanup);
    return true;
  }

  return false;
}

// src/server.ts
// Brain Agent Multi-Channel Gateway Server & Web Dashboard
// 지원: Web SPA Dashboard, REST API, SSE Streaming, HITL Approval Broker

import http from 'http';
import fs from 'fs';
import path from 'path';
import url from 'url';
import crypto from 'crypto';

import config from '../infra/config';
import logger from '../infra/log';
import PATHS from '../infra/paths';
import { ensureDir } from '../infra/fs-utils';
import runner from '../core/engine/runner';
import stateManager from '../infra/state';
import contextManager from '../core/context/context';
import budgetManager from '../core/context/budget';
import modelManager from '../models';
import assistant from '../modules/tasks';
import { resolveHistoryLimit } from '../core/profile/profile-utils';
import agentBackend from './agent-backend';

export class BrainServer {
  public port: number;
  public host: string;
  public staticDir: string;
  public server: http.Server | null;
  public serverToken: string;
  public authRequired: boolean;

  constructor(port?: number, host?: string) {
    this.port = port || Number(process.env.PORT) || config.get('server.port', 3199) || 3000;
    this.host = host || process.env.BRAIN_HOST || config.get('server.host', '0.0.0.0');
    this.staticDir = path.join(__dirname, 'web');
    this.server = null;
    this.authRequired = this._resolveAuthRequired();
    this.serverToken = this._resolveServerToken();
  }

  private _resolveAuthRequired(): boolean {
    if (config.get('server.authRequired') === false) return false;
    // 테스트 환경에서는 기본적으로 인증 요구를 바이패스하여 회귀 방지 (BRAIN_FORCE_AUTH 설정 시 강제 활성화)
    if (
      (process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') &&
      process.env.BRAIN_FORCE_AUTH !== 'true'
    ) {
      return false;
    }
    return true;
  }

  private _resolveServerToken(): string {
    if (process.env.BRAIN_SERVER_TOKEN) {
      return process.env.BRAIN_SERVER_TOKEN.trim();
    }
    const tokenFile = path.join(PATHS.brain, 'server.token');
    try {
      if (fs.existsSync(tokenFile)) {
        const existing = fs.readFileSync(tokenFile, 'utf8').trim();
        if (existing) return existing;
      }
    } catch (_) {}

    // 24바이트 암호학적 난수 토큰 생성 (48자리 16진수)
    const generated = crypto.randomBytes(24).toString('hex');
    try {
      ensureDir(PATHS.brain);
      fs.writeFileSync(tokenFile, generated, { encoding: 'utf8', mode: 0o600 });
    } catch (err: any) {
      logger.warn(`[BrainServer] Could not persist server token to disk: ${err.message}`);
    }
    return generated;
  }

  public verifyAuth(req: http.IncomingMessage, parsedUrl: url.UrlWithParsedQuery): boolean {
    if (!this.authRequired) return true;

    const authHeader = req.headers['authorization'];
    let bearerToken = '';
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      bearerToken = authHeader.slice(7).trim();
    }
    const headerToken = (req.headers['x-brain-token'] as string || '').trim();
    const queryToken = (parsedUrl.query?.token as string || '').trim();

    const candidate = bearerToken || headerToken || queryToken;
    if (!candidate) return false;

    try {
      const candidateBuf = Buffer.from(candidate);
      const expectedBuf = Buffer.from(this.serverToken);
      if (candidateBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(candidateBuf, expectedBuf);
    } catch {
      return false;
    }
  }

  async start(): Promise<http.Server> {
    // 하네스 런타임 초기화
    await runner.initialize();
    logger.info(`[BrainServer] Runtime initialized.`);

    // 24/7 자율 비서 태스크 워커 기동
    assistant.startWorker(runner);

    // AI 에이전트 백엔드 서브시스템 기동 (비동기 큐 워커 풀)
    await agentBackend.start();

    this.server = http.createServer((req, res) => this.handleRequest(req, res));
    agentBackend.attachWebSocket(this.server);

    this.server.listen(this.port, this.host, () => {
      const displayHost = this.host === '0.0.0.0' ? 'localhost' : this.host;
      logger.info(`🚀 [BrainServer] Web Dashboard & API Server live at: http://${displayHost}:${this.port}`);
      console.log(`\n========================================================`);
      console.log(`🌐 Brain Agent Web Dashboard: http://${displayHost}:${this.port}`);
      if (this.host === '0.0.0.0') {
        console.log(`📡 Remote Access Binding:    0.0.0.0:${this.port} (All network interfaces)`);
      }
      if (this.authRequired) {
        console.log(`🔑 Server Auth Token:        ${this.serverToken}`);
        console.log(`🔗 Remote Auth URL:          http://${displayHost}:${this.port}/?token=${this.serverToken}`);
      }
      console.log(`📡 REST API & HITL Broker:    http://${displayHost}:${this.port}/v1/`);
      console.log(`⚡ Agent Async Queue & WS:     http://${displayHost}:${this.port}/v1/agent/`);
      console.log(`🤖 24/7 Secretary Worker:     Running in background`);
      console.log(`========================================================\n`);
    });

    return this.server;
  }

  sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }

  stop(): void {
    assistant.stopWorker();
    agentBackend.stop();
    if (this.server) {
      this.server.close();
      logger.info(`[BrainServer] Server stopped.`);
    }
  }

  async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = url.parse(req.url || '', true);
    const pathname = parsedUrl.pathname || '/';
    const method = (req.method || 'GET').toUpperCase();

    // CORS Headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-brain-token');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // ── 1. API 라우트 ──────────────────────────────────────────────────────
      if (pathname.startsWith('/v1/')) {
        // GET /v1/health 는 public 모니터링 허용, 그 외 /v1/* 은 원격 토큰 인증 적용
        if (pathname !== '/v1/health' && !this.verifyAuth(req, parsedUrl)) {
          this.sendJson(res, 401, {
            error: 'Unauthorized: Valid server token required for remote API access',
            code: 'UNAUTHORIZED',
          });
          return;
        }

        await this.handleApi(req, res, pathname, method, parsedUrl);
        return;
      }

      // ── 2. 정적 Web Dashboard 라우트 ───────────────────────────────────────
      this.handleStatic(req, res, pathname);
    } catch (err: any) {
      logger.error(`[BrainServer] Request error: ${err.message}`, { error: err });
      this.sendJson(res, 500, { error: err.message });
    }
  }

  // ── API 핸들러 ───────────────────────────────────────────────────────────
  async handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    method: string,
    parsedUrl: url.UrlWithParsedQuery
  ): Promise<void> {
    // ── AI Agent Backend Modular Subsystem (/v1/agent/*) ───────────────────
    if (pathname.startsWith('/v1/agent/')) {
      const handled = await agentBackend.handleHttp(req, res, pathname, method, parsedUrl);
      if (handled) return;
    }

    // GET /v1/health
    if (pathname === '/v1/health' && method === 'GET') {
      const envStatus = config.getEnvStatus(true);
      this.sendJson(res, 200, {
        status: 'healthy',
        activeModel: modelManager.getActiveModelId(),
        models: Array.from(modelManager.models.keys()),
        profiles: runner.listProfiles().map((p: any) => p.profileId),
        agentBackend: 'ready',
        needsOnboarding: envStatus.needsOnboarding,
        hasAnyApiKey: envStatus.hasAnyApiKey,
      });
      return;
    }

    // GET /v1/models
    if (pathname === '/v1/models' && method === 'GET') {
      this.sendJson(res, 200, {
        models: Array.from(modelManager.models.keys()),
        activeModel: modelManager.getActiveModelId(),
        defaultModel: modelManager.defaultModelId,
      });
      return;
    }

    // POST /v1/models (동적 모델 등록)
    if (pathname === '/v1/models' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      try {
        const added = modelManager.addModel(body.id, body);
        this.sendJson(res, 201, { success: true, model: added });
      } catch (err: any) {
        this.sendJson(res, 400, { error: err.message });
      }
      return;
    }

    // DELETE /v1/models/:id (모델 삭제)
    const modelDeleteMatch = pathname.match(/^\/v1\/models\/([^/]+)$/);
    if (modelDeleteMatch && method === 'DELETE') {
      const targetId = modelDeleteMatch[1];
      try {
        modelManager.removeModel(targetId);
        this.sendJson(res, 200, { success: true, removed: targetId });
      } catch (err: any) {
        this.sendJson(res, 400, { error: err.message });
      }
      return;
    }

    // GET /v1/config (마스킹된 설정 조회)
    if (pathname === '/v1/config' && method === 'GET') {
      this.sendJson(res, 200, {
        success: true,
        config: config.getAll(true),
      });
      return;
    }

    // POST /v1/config/key (API 키 등록)
    if (pathname === '/v1/config/key' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      try {
        const result = config.setApiKey(body.provider, body.apiKey);
        this.sendJson(res, 200, { success: true, result });
      } catch (err: any) {
        this.sendJson(res, 400, { error: err.message });
      }
      return;
    }

    // ── .env 환경변수 설정 및 온보딩 API Routes (/v1/env) ─────────────────────
    // GET /v1/env (현재 .env 경로, 마스킹된 변수 목록, 온보딩 상태 조회)
    if (pathname === '/v1/env' && method === 'GET') {
      const envStatus = config.getEnvStatus(true);
      this.sendJson(res, 200, {
        success: true,
        ...envStatus,
        activeModel: modelManager.getActiveModelId(),
        models: Array.from(modelManager.models.keys()),
      });
      return;
    }

    // POST /v1/env (단일 또는 다중 .env 변수 저장 및 모델 핫리로드)
    if (pathname === '/v1/env' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      try {
        if (body.init === true && !body.variables && !body.key) {
          config.ensureEnvTemplate();
        } else if (body.variables && typeof body.variables === 'object') {
          config.setEnvVariablesBatch(body.variables);
        } else if (body.key) {
          config.setEnvVariable(String(body.key), String(body.value ?? ''));
        } else {
          this.sendJson(res, 400, { error: 'Provide "variables" object or "key"/"value" pair' });
          return;
        }

        if (body.defaultModel && modelManager.models.has(body.defaultModel)) {
          try {
            modelManager.setDefaultModel(body.defaultModel);
            modelManager.setActiveModel(body.defaultModel);
          } catch (_) {}
        }

        const envStatus = config.getEnvStatus(true);
        this.sendJson(res, 200, {
          success: true,
          ...envStatus,
          activeModel: modelManager.getActiveModelId(),
          models: Array.from(modelManager.models.keys()),
        });
      } catch (err: any) {
        this.sendJson(res, 400, { error: err.message });
      }
      return;
    }

    // DELETE /v1/env/:key (.env 특정 환경변수 제거)
    const envDeleteMatch = pathname.match(/^\/v1\/env\/([^/]+)$/);
    if (envDeleteMatch && method === 'DELETE') {
      const targetKey = decodeURIComponent(envDeleteMatch[1]);
      try {
        config.unsetEnvVariable(targetKey);
        const envStatus = config.getEnvStatus(true);
        this.sendJson(res, 200, {
          success: true,
          removed: targetKey.trim().toUpperCase(),
          ...envStatus,
          activeModel: modelManager.getActiveModelId(),
          models: Array.from(modelManager.models.keys()),
        });
      } catch (err: any) {
        this.sendJson(res, 400, { error: err.message });
      }
      return;
    }

    // POST /v1/models/active
    if (pathname === '/v1/models/active' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      const targetModel = body.modelId;
      if (modelManager.models.has(targetModel)) {
        modelManager.setActiveModel(targetModel);
        this.sendJson(res, 200, { success: true, activeModel: targetModel });
      } else {
        this.sendJson(res, 400, { error: `Model [${targetModel}] not registered` });
      }
      return;
    }

    // GET /v1/profiles
    if (pathname === '/v1/profiles' && method === 'GET') {
      this.sendJson(res, 200, {
        profiles: runner.listProfiles(),
        activeProfile: config.get('default.profile', 'developer'),
      });
      return;
    }

    // GET /v1/skills (7대 통합 스킬북 카탈로그)
    if (pathname === '/v1/skills' && method === 'GET') {
      this.sendJson(res, 200, {
        success: true,
        skills: runner.listSkills(),
      });
      return;
    }

    // ── Google Research Harness² API Routes ─────────────────────────────────
    // GET /v1/harness2/status
    if (pathname === '/v1/harness2/status' && method === 'GET') {
      const domainLib = require('../core/memory/domain-library');
      const spec = require('../core/engine/harness2-spec');
      this.sendJson(res, 200, {
        success: true,
        components: spec.SUPPORTED_COMPONENTS,
        domainCount: domainLib.cache?.size || 0,
        domains: Array.from(domainLib.cache?.keys() || []),
      });
      return;
    }

    // GET /v1/harness2/domains
    if (pathname === '/v1/harness2/domains' && method === 'GET') {
      const domainLib = require('../core/memory/domain-library');
      const domains = Array.from((domainLib.cache?.entries() || []) as [string, any][]).map(([name, data]) => ({
        name,
        lessonsCount: (data.lessons || []).length,
        description: data.description || '',
      }));
      this.sendJson(res, 200, { success: true, domains });
      return;
    }

    // GET /v1/harness2/guidance
    if (pathname === '/v1/harness2/guidance' && method === 'GET') {
      const domainLib = require('../core/memory/domain-library');
      const domain = (parsedUrl.query?.domain as string) || 'general';
      const guidance = domainLib.getDomainGuidance(domain, 20);
      this.sendJson(res, 200, { success: true, domain, guidance });
      return;
    }

    // POST /v1/harness2/reflect
    if (pathname === '/v1/harness2/reflect' && method === 'POST') {
      const domainLib = require('../core/memory/domain-library');
      const body = await this._parseJsonBody(req);
      const lesson = domainLib.reflect({
        taskPrompt: body.taskPrompt || body.lesson || '',
        resultOutput: body.resultOutput || 'Reflection recorded via API',
        success: body.success !== false,
        domain: body.domain || 'general',
      });
      this.sendJson(res, 201, { success: true, lesson });
      return;
    }

    // POST /v1/projects/decompose (자율 장기 프로젝트 마일스톤 분해)
    if (pathname === '/v1/projects/decompose' && method === 'POST') {
      const { projectOrchestrator } = require('../modules/tasks');
      const body = await this._parseJsonBody(req);
      if (!body.goal) {
        this.sendJson(res, 400, { error: 'Field "goal" is required' });
        return;
      }
      const plan = projectOrchestrator.decomposeProject(body.goal, {
        profileId: body.profileId || 'game-developer',
        autoEnqueue: body.autoEnqueue !== false,
      });
      this.sendJson(res, 201, { success: true, plan });
      return;
    }

    // GET /v1/gateway/status (게이트웨이 및 전체 런타임 상태)
    if (pathname === '/v1/gateway/status' && method === 'GET') {
      const GateStoreMod = require('../gateway/gateStore');
      const GateStore = GateStoreMod.GateStore || GateStoreMod.default || GateStoreMod;
      const PATHS = require('../infra/paths').default || require('../infra/paths');
      let gatesSummary = { total: 0, pending: 0 };
      try {
        const store = new GateStore({ dataDir: PATHS.gateway });
        try {
          gatesSummary = {
            total: store.list().length,
            pending: store.list('pending').length,
          };
        } finally {
          store.close();
        }
      } catch (_) {}

      this.sendJson(res, 200, {
        success: true,
        runtime: {
          uptime: process.uptime(),
          nodeVersion: process.version,
          platform: process.platform,
        },
        models: {
          active: modelManager.getActiveModelId(),
          registered: Array.from(modelManager.models.keys()),
        },
        profiles: runner.listProfiles().map((p: any) => p.profileId),
        skillsCount: runner.listSkills().length,
        assistant: assistant.getStatus(),
        gates: gatesSummary,
      });
      return;
    }

    // GET /v1/gateway/gates (배포 게이트 목록 조회)
    if (pathname === '/v1/gateway/gates' && method === 'GET') {
      const GateStoreMod = require('../gateway/gateStore');
      const GateStore = GateStoreMod.GateStore || GateStoreMod.default || GateStoreMod;
      const PATHS = require('../infra/paths').default || require('../infra/paths');
      const store = new GateStore({ dataDir: PATHS.gateway });
      try {
        const statusFilter = parsedUrl.query?.status as string | undefined;
        this.sendJson(res, 200, {
          success: true,
          gates: store.list(statusFilter),
        });
      } finally {
        store.close();
      }
      return;
    }

    // ── Assistant 24/7 Secretary API Routes ─────────────────────────────────
    // GET /v1/assistant/status
    if (pathname === '/v1/assistant/status' && method === 'GET') {
      this.sendJson(res, 200, { success: true, ...assistant.getStatus() });
      return;
    }

    // GET /v1/assistant/tasks
    if (pathname === '/v1/assistant/tasks' && method === 'GET') {
      const statusFilter = parsedUrl.query?.status as any;
      this.sendJson(res, 200, {
        success: true,
        tasks: assistant.listTasks(statusFilter ? { status: statusFilter } : {}),
      });
      return;
    }

    // POST /v1/assistant/tasks
    if (pathname === '/v1/assistant/tasks' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      if (!body.title) {
        this.sendJson(res, 400, { error: 'Task title is required' });
        return;
      }
      // 보안: REST API를 통한 임의 셸 스크립트 실행(noAgent, script) 차단
      delete body.noAgent;
      delete body.script;
      if (body.metadata && typeof body.metadata === 'object') {
        delete body.metadata.no_agent;
        delete body.metadata.script;
      }

      const task = assistant.enqueueTask({
        title: body.title,
        prompt: body.prompt || body.title,
        profileId: body.profileId || 'developer',
        priority: body.priority || 'normal',
        scheduledAt: body.scheduledAt || null,
        metadata: body.metadata || {},
      });
      this.sendJson(res, 201, { success: true, task });
      return;
    }

    // POST /v1/assistant/tasks/:id/cancel
    const taskCancelMatch = pathname.match(/^\/v1\/assistant\/tasks\/([^/]+)\/cancel$/);
    if (taskCancelMatch && method === 'POST') {
      const taskId = taskCancelMatch[1];
      const body = await this._parseJsonBody(req);
      const task = assistant.cancelTask(taskId, body.reason || 'User cancelled via API');
      if (task) {
        this.sendJson(res, 200, { success: true, task });
      } else {
        this.sendJson(res, 404, { error: `Task [${taskId}] not found` });
      }
      return;
    }

    // DELETE /v1/assistant/tasks/:id (태스크 영구 삭제)
    const taskDeleteMatch = pathname.match(/^\/v1\/assistant\/tasks\/([^/]+)$/);
    if (taskDeleteMatch && method === 'DELETE') {
      const taskId = taskDeleteMatch[1];
      const deleted = assistant.deleteTask(taskId);
      if (deleted) {
        this.sendJson(res, 200, { success: true, deleted });
      } else {
        this.sendJson(res, 404, { error: `Task [${taskId}] not found` });
      }
      return;
    }

    // POST /v1/assistant/tasks/clear (완료/취소된 태스크 일괄 정리)
    if (pathname === '/v1/assistant/tasks/clear' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      const statuses = body.statuses || ['completed', 'cancelled', 'failed'];
      const clearedCount = assistant.clearTasks(statuses);
      this.sendJson(res, 200, { success: true, clearedCount });
      return;
    }

    // GET /v1/assistant/briefings
    if (pathname === '/v1/assistant/briefings' && method === 'GET') {
      const limit = parseInt((parsedUrl.query?.limit as string) || '10', 10);
      this.sendJson(res, 200, {
        success: true,
        briefings: assistant.getBriefings(limit),
      });
      return;
    }

    // POST /v1/sessions/:id/switch
    const switchMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/switch$/);
    if (switchMatch && method === 'POST') {
      const sessionId = switchMatch[1];
      const body = await this._parseJsonBody(req);
      const session = stateManager.loadSession(sessionId);

      runner.switchProfile(session, body.profileId);
      this.sendJson(res, 200, { success: true, session });
      return;
    }

    // POST /v1/sessions/:id/reset
    const resetMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/reset$/);
    if (resetMatch && method === 'POST') {
      const sessionId = resetMatch[1];
      const session = stateManager.loadSession(sessionId);
      session.history = [];
      contextManager.reset(session);
      stateManager.saveSession(session);

      this.sendJson(res, 200, { success: true, message: 'Session reset successfully' });
      return;
    }

    // POST /v1/sessions/:id/chat
    const chatMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/chat$/);
    if (chatMatch && method === 'POST') {
      const sessionId = chatMatch[1];
      const body = await this._parseJsonBody(req);
      const message = body.message || body.input || '';

      const session = stateManager.loadSession(sessionId);
      const trimmed = message.trim();

      // 슬래시 명령어 전용 처리 (/skills, /tasks, /goal, /status, /model, /harness2 등)
      if (trimmed.startsWith('/')) {
        const cmdRes = await runner.handleSlashCommand(session, trimmed);
        if (cmdRes) {
          stateManager.saveSession(session);
          this.sendJson(res, 200, {
            success: true,
            output: cmdRes.output,
            isCommand: true,
            interrupted: false,
            stats: cmdRes.stats || { apiCalls: 0, tokens: 0 },
          });
          return;
        }
      }

      const WINDOW_SIZE = resolveHistoryLimit(session.profile);
      budgetManager.compactSessionHistory(session, WINDOW_SIZE);
      const prevHistory = (session.history || []).slice(-WINDOW_SIZE);

      const result = await runner.run(session, message, prevHistory);

      // 세션 히스토리 저장
      if (!session.history) session.history = [];
      session.history.push({ input: message, output: result.output });
      stateManager.saveSession(session);

      this.sendJson(res, 200, {
        success: true,
        output: result.output,
        interrupted: !!result.interrupted,
        interruptId: result.interruptId || null,
        interruptPayload: result.interruptPayload || null,
        stats: result.stats || {},
      });
      return;
    }

    // POST /v1/sessions/:id/approve (HITL Decision Callback)
    const approveMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/approve$/);
    if (approveMatch && method === 'POST') {
      const sessionId = approveMatch[1];
      const body = await this._parseJsonBody(req);
      const { interruptId, approved, feedback } = body;

      const session = stateManager.loadSession(sessionId);
      const result = await runner.resume(session, interruptId, approved, feedback);

      this.sendJson(res, 200, {
        success: true,
        output: result.output,
        interrupted: !!result.interrupted,
        interruptId: result.interruptId || null,
        interruptPayload: result.interruptPayload || null,
        stats: result.stats || {},
      });
      return;
    }

    // Fallback 404
    this.sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
  }

  // ── 정적 파일 서빙 ────────────────────────────────────────────────────────
  handleStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
    let filePath = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
    const safePath = path.normalize(path.join(this.staticDir, filePath));

    // Path traversal 보호
    if (!safePath.startsWith(this.staticDir)) {
      res.writeHead(403);
      res.end('Access Denied');
      return;
    }

    if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      filePath = 'index.html';
    }

    const finalPath = path.join(this.staticDir, filePath);
    if (!fs.existsSync(finalPath)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const ext = path.extname(finalPath).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json',
      '.obj': 'text/plain; charset=utf-8',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
    };

    const contentType = mimeTypes[ext] || 'text/plain';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(finalPath).pipe(res);
  }

  _parseJsonBody(req: http.IncomingMessage, maxBytes: number = 2 * 1024 * 1024): Promise<any> {
    return new Promise((resolve, reject) => {
      const contentType = req.headers['content-type'] || '';
      const method = (req.method || 'GET').toUpperCase();
      if (['POST', 'PUT', 'PATCH'].includes(method)) {
        if (!contentType.toLowerCase().includes('application/json')) {
          return reject(new Error('Invalid Content-Type: application/json required'));
        }
      }

      let data = '';
      let bytes = 0;
      req.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          req.destroy();
          return reject(new Error('Payload Too Large'));
        }
        data += chunk.toString();
      });
      req.on('end', () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch (err) {
          reject(new Error('Invalid JSON payload'));
        }
      });
      req.on('error', reject);
    });
  }
}

if (require.main === module) {
  const server = new BrainServer();
  server.start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default BrainServer;
module.exports = BrainServer;
module.exports.BrainServer = BrainServer;
module.exports.default = BrainServer;

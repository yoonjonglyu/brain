// src/server.ts
// Brain Agent Multi-Channel Gateway Server & Web Dashboard
// 지원: Web SPA Dashboard, REST API, SSE Streaming, HITL Approval Broker

import http from 'http';
import fs from 'fs';
import path from 'path';
import url from 'url';

import config from '../infra/config';
import logger from '../infra/log';
import runner from '../core/execution/runner';
import stateManager from '../infra/state';
import contextManager from '../core/context/context';
import modelManager from '../models';
import assistant from '../core/tasks/assistant';

export class BrainServer {
  public port: number;
  public staticDir: string;
  public server: http.Server | null;

  constructor(port: number = 3000) {
    this.port = port;
    this.staticDir = path.join(__dirname, 'web');
    this.server = null;
  }

  async start(): Promise<http.Server> {
    // 하네스 런타임 초기화
    await runner.initialize();
    logger.info(`[BrainServer] Runtime initialized.`);

    // 24/7 자율 비서 태스크 워커 기동
    assistant.startWorker(runner);

    this.server = http.createServer((req, res) => this.handleRequest(req, res));
    this.server.listen(this.port, () => {
      logger.info(`🚀 [BrainServer] Web Dashboard & API Server live at: http://localhost:${this.port}`);
      console.log(`\n========================================================`);
      console.log(`🌐 Brain Agent Web Dashboard: http://localhost:${this.port}`);
      console.log(`📡 REST API & HITL Broker:    http://localhost:${this.port}/v1/`);
      console.log(`🤖 24/7 Secretary Worker:     Running in background`);
      console.log(`========================================================\n`);
    });

    return this.server;
  }

  stop(): void {
    assistant.stopWorker();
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // ── 1. API 라우트 ──────────────────────────────────────────────────────
      if (pathname.startsWith('/v1/')) {
        await this.handleApi(req, res, pathname, method, parsedUrl);
        return;
      }

      // ── 2. 정적 Web Dashboard 라우트 ───────────────────────────────────────
      this.handleStatic(req, res, pathname);
    } catch (err: any) {
      logger.error(`[BrainServer] Request error: ${err.message}`, { error: err });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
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
    // GET /v1/health
    if (pathname === '/v1/health' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'healthy',
        activeModel: modelManager.getActiveModelId(),
        models: Array.from(modelManager.models.keys()),
        profiles: runner.listProfiles().map((p: any) => p.profileId),
      }));
      return;
    }

    // GET /v1/models
    if (pathname === '/v1/models' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        models: Array.from(modelManager.models.keys()),
        activeModel: modelManager.getActiveModelId(),
        defaultModel: modelManager.defaultModelId,
      }));
      return;
    }

    // POST /v1/models (동적 모델 등록)
    if (pathname === '/v1/models' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      try {
        const added = modelManager.addModel(body.id, body);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, model: added }));
      } catch (err: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // DELETE /v1/models/:id (모델 삭제)
    const modelDeleteMatch = pathname.match(/^\/v1\/models\/([^/]+)$/);
    if (modelDeleteMatch && method === 'DELETE') {
      const targetId = modelDeleteMatch[1];
      try {
        modelManager.removeModel(targetId);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, removed: targetId }));
      } catch (err: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // GET /v1/config (마스킹된 설정 조회)
    if (pathname === '/v1/config' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        config: config.getAll(true),
      }));
      return;
    }

    // POST /v1/config/key (API 키 등록)
    if (pathname === '/v1/config/key' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      try {
        const result = config.setApiKey(body.provider, body.apiKey);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, result }));
      } catch (err: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // POST /v1/models/active
    if (pathname === '/v1/models/active' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      const targetModel = body.modelId;
      if (modelManager.models.has(targetModel)) {
        modelManager.setActiveModel(targetModel);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, activeModel: targetModel }));
      } else {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Model [${targetModel}] not registered` }));
      }
      return;
    }

    // GET /v1/profiles
    if (pathname === '/v1/profiles' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        profiles: runner.listProfiles(),
        activeProfile: config.get('default.profile', 'developer'),
      }));
      return;
    }

    // GET /v1/skills (7대 통합 스킬북 카탈로그)
    if (pathname === '/v1/skills' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        skills: runner.listSkills(),
      }));
      return;
    }

    // ── Google Research Harness² API Routes ─────────────────────────────────
    // GET /v1/harness2/status
    if (pathname === '/v1/harness2/status' && method === 'GET') {
      const domainLib = require('../core/memory/domain-library');
      const spec = require('../core/execution/harness2-spec');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        components: spec.SUPPORTED_COMPONENTS,
        domainCount: domainLib.cache?.size || 0,
        domains: Array.from(domainLib.cache?.keys() || []),
      }));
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
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, domains }));
      return;
    }

    // GET /v1/harness2/guidance
    if (pathname === '/v1/harness2/guidance' && method === 'GET') {
      const domainLib = require('../core/memory/domain-library');
      const domain = (parsedUrl.query?.domain as string) || 'general';
      const guidance = domainLib.getDomainGuidance(domain, 20);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, domain, guidance }));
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
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, lesson }));
      return;
    }

    // POST /v1/projects/decompose (자율 장기 프로젝트 마일스톤 분해)
    if (pathname === '/v1/projects/decompose' && method === 'POST') {
      const projectOrchestrator = require('../core/tasks/project-orchestrator');
      const body = await this._parseJsonBody(req);
      if (!body.goal) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Field "goal" is required' }));
        return;
      }
      const plan = projectOrchestrator.decomposeProject(body.goal, {
        profileId: body.profileId || 'game-developer',
        autoEnqueue: body.autoEnqueue !== false,
      });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, plan }));
      return;
    }

    // GET /v1/gateway/status (게이트웨이 및 전체 런타임 상태)
    if (pathname === '/v1/gateway/status' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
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
      }));
      return;
    }

    // ── Assistant 24/7 Secretary API Routes ─────────────────────────────────
    // GET /v1/assistant/status
    if (pathname === '/v1/assistant/status' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...assistant.getStatus() }));
      return;
    }

    // GET /v1/assistant/tasks
    if (pathname === '/v1/assistant/tasks' && method === 'GET') {
      const statusFilter = parsedUrl.query?.status as any;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        tasks: assistant.listTasks(statusFilter ? { status: statusFilter } : {}),
      }));
      return;
    }

    // POST /v1/assistant/tasks
    if (pathname === '/v1/assistant/tasks' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      if (!body.title) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Task title is required' }));
        return;
      }
      const task = assistant.enqueueTask({
        title: body.title,
        prompt: body.prompt || body.title,
        profileId: body.profileId || 'developer',
        priority: body.priority || 'normal',
        scheduledAt: body.scheduledAt || null,
        metadata: body.metadata || {},
      });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, task }));
      return;
    }

    // POST /v1/assistant/tasks/:id/cancel
    const taskCancelMatch = pathname.match(/^\/v1\/assistant\/tasks\/([^/]+)\/cancel$/);
    if (taskCancelMatch && method === 'POST') {
      const taskId = taskCancelMatch[1];
      const body = await this._parseJsonBody(req);
      const task = assistant.cancelTask(taskId, body.reason || 'User cancelled via API');
      if (task) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, task }));
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Task [${taskId}] not found` }));
      }
      return;
    }

    // DELETE /v1/assistant/tasks/:id (태스크 영구 삭제)
    const taskDeleteMatch = pathname.match(/^\/v1\/assistant\/tasks\/([^/]+)$/);
    if (taskDeleteMatch && method === 'DELETE') {
      const taskId = taskDeleteMatch[1];
      const deleted = assistant.deleteTask(taskId);
      if (deleted) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, deleted }));
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Task [${taskId}] not found` }));
      }
      return;
    }

    // POST /v1/assistant/tasks/clear (완료/취소된 태스크 일괄 정리)
    if (pathname === '/v1/assistant/tasks/clear' && method === 'POST') {
      const body = await this._parseJsonBody(req);
      const statuses = body.statuses || ['completed', 'cancelled', 'failed'];
      const clearedCount = assistant.clearTasks(statuses);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, clearedCount }));
      return;
    }

    // GET /v1/assistant/briefings
    if (pathname === '/v1/assistant/briefings' && method === 'GET') {
      const limit = parseInt((parsedUrl.query?.limit as string) || '10', 10);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        briefings: assistant.getBriefings(limit),
      }));
      return;
    }

    // POST /v1/sessions/:id/switch
    const switchMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/switch$/);
    if (switchMatch && method === 'POST') {
      const sessionId = switchMatch[1];
      const body = await this._parseJsonBody(req);
      const session = stateManager.loadSession(sessionId);

      runner.switchProfile(session, body.profileId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, session }));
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

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, message: 'Session reset successfully' }));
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
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: true,
            output: cmdRes.output,
            isCommand: true,
            interrupted: false,
            stats: cmdRes.stats || { apiCalls: 0, tokens: 0 },
          }));
          return;
        }
      }

      const prevHistory = (session.history || []).slice(-3);

      const result = await runner.run(session, message, prevHistory);

      // 세션 히스토리 저장
      if (!session.history) session.history = [];
      session.history.push({ input: message, output: result.output });
      stateManager.saveSession(session);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        output: result.output,
        interrupted: !!result.interrupted,
        interruptId: result.interruptId || null,
        interruptPayload: result.interruptPayload || null,
        stats: result.stats || {},
      }));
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

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        output: result.output,
        interrupted: !!result.interrupted,
        interruptId: result.interruptId || null,
        interruptPayload: result.interruptPayload || null,
        stats: result.stats || {},
      }));
      return;
    }

    // Fallback 404
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Route not found: ${method} ${pathname}` }));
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
  const port = Number(process.env.PORT) || 3000;
  const server = new BrainServer(port);
  server.start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default BrainServer;
module.exports = BrainServer;

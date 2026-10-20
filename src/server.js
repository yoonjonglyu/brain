// src/server.js
// Brain Agent Multi-Channel Gateway Server & Web Dashboard
// 지원: Web SPA Dashboard, REST API, SSE Streaming, HITL Approval Broker

'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const config = require('../config');
const logger = require('../log');
const runner = require('../core/runner');
const stateManager = require('../state');
const contextManager = require('../core/context');
const modelManager = require('../models');
const assistant = require('../core/assistant');

class BrainServer {
  constructor(port = 3000) {
    this.port = port;
    this.staticDir = path.join(__dirname, 'web');
    this.server = null;
  }

  async start() {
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

  stop() {
    assistant.stopWorker();
    if (this.server) {
      this.server.close();
      logger.info(`[BrainServer] Server stopped.`);
    }
  }

  async handleRequest(req, res) {
    const parsedUrl = url.parse(req.url, true);
    const pathname = parsedUrl.pathname;
    const method = req.method.toUpperCase();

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
    } catch (err) {
      logger.error(`[BrainServer] Request error: ${err.message}`, { error: err });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  }

  // ── API 핸들러 ───────────────────────────────────────────────────────────
  async handleApi(req, res, pathname, method, parsedUrl) {
    // GET /v1/health
    if (pathname === '/v1/health' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'healthy',
        activeModel: modelManager.getActiveModelId(),
        models: Array.from(modelManager.models.keys()),
        profiles: runner.listProfiles().map((p) => p.profileId),
      }));
      return;
    }

    // GET /v1/models
    if (pathname === '/v1/models' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        models: Array.from(modelManager.models.keys()),
        activeModel: modelManager.getActiveModelId(),
      }));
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

    // ── Assistant 24/7 Secretary API Routes ─────────────────────────────────
    // GET /v1/assistant/status
    if (pathname === '/v1/assistant/status' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...assistant.getStatus() }));
      return;
    }

    // GET /v1/assistant/tasks
    if (pathname === '/v1/assistant/tasks' && method === 'GET') {
      const statusFilter = parsedUrl.query?.status;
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

    // GET /v1/assistant/briefings
    if (pathname === '/v1/assistant/briefings' && method === 'GET') {
      const limit = parseInt(parsedUrl.query?.limit || '10', 10);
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
  handleStatic(req, res, pathname) {
    if (pathname === '/game') {
      res.writeHead(301, { Location: '/game/' });
      res.end();
      return;
    }

    let filePath;
    if (pathname === '/game/') {
      filePath = 'games/vampire-survivors-3d/index.html';
    } else if (pathname.startsWith('/game/')) {
      filePath = pathname.replace(/^\/game\//, 'games/vampire-survivors-3d/');
    } else {
      filePath = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
    }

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
    const mimeTypes = {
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

  _parseJsonBody(req) {
    return new Promise((resolve, reject) => {
      let data = '';
      req.on('data', (chunk) => { data += chunk; });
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
  const port = process.env.PORT || 3000;
  const server = new BrainServer(port);
  server.start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = BrainServer;

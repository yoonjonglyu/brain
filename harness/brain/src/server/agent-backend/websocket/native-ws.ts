// src/server/agent-backend/websocket/native-ws.ts
// Zero-Dependency RFC 6455 Bi-directional WebSocket Gateway

import http from 'http';
import net from 'net';
import crypto from 'crypto';
import url from 'url';
import { EventEmitter } from 'events';
import { JobQueue } from '../queue/job-queue.js';
import { JobWorkerPool } from '../queue/job-worker.js';
import { TenantStore } from '../tenant/tenant-store.js';
import { resolveAuthRequired, resolveServerToken, verifyAuth } from '../../middleware/auth.js';
import { resolveCorsOrigin } from '../../middleware/http-utils.js';
import type { WsClientMessage, WsServerMessage, JobEvent } from '../types.js';

const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2MB per frame / buffer cap

export class WsConnection extends EventEmitter {
  public socket: net.Socket;
  public id: string;
  private buffer: Buffer = Buffer.alloc(0);

  constructor(socket: net.Socket) {
    super();
    this.socket = socket;
    this.id = `ws_${crypto.randomBytes(6).toString('hex')}`;

    this.socket.on('data', (chunk) => this._handleData(chunk));
    this.socket.on('close', () => this.emit('close'));
    this.socket.on('error', (err) => this.emit('error', err));
  }

  public feedChunk(chunk: Buffer): void {
    if (chunk && chunk.length > 0) {
      this._handleData(chunk);
    }
  }

  public send(msg: WsServerMessage): void {
    const jsonStr = JSON.stringify(msg);
    const payload = Buffer.from(jsonStr, 'utf8');
    const frame = this._encodeFrame(payload, 0x01); // 0x01 = text frame
    if (!this.socket.destroyed) {
      this.socket.write(frame);
    }
  }

  public ping(): void {
    const frame = this._encodeFrame(Buffer.alloc(0), 0x09); // 0x09 = ping
    if (!this.socket.destroyed) {
      this.socket.write(frame);
    }
  }

  public close(): void {
    const frame = this._encodeFrame(Buffer.alloc(0), 0x08); // 0x08 = close
    if (!this.socket.destroyed) {
      this.socket.write(frame);
      this.socket.end();
    }
  }

  public closeWithCode(code: number, reason: string = ''): void {
    const reasonBuf = Buffer.from(reason, 'utf8');
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    const frame = this._encodeFrame(payload, 0x08);
    if (!this.socket.destroyed) {
      this.socket.write(frame);
      this.socket.end(() => {
        if (!this.socket.destroyed) this.socket.destroy();
      });
    }
    this.buffer = Buffer.alloc(0);
  }

  private _encodeFrame(payload: Buffer, opcode: number): Buffer {
    const len = payload.length;
    let header: Buffer;

    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | (opcode & 0x0f); // FIN + opcode
      header[1] = len; // Mask = 0
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }

    return Buffer.concat([header, payload]);
  }

  private _handleData(chunk: Buffer): void {
    if (this.buffer.length + chunk.length > MAX_WS_PAYLOAD_BYTES * 2) {
      this.emit('error', new Error('WebSocket buffer limit exceeded'));
      this.closeWithCode(1009, 'Message too big');
      return;
    }

    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const firstByte = this.buffer[0];
      const secondByte = this.buffer[1];

      const opcode = firstByte & 0x0f;
      const isMasked = (secondByte & 0x80) !== 0;
      let payloadLen = secondByte & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) break;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) break;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_PAYLOAD_BYTES)) {
          this.emit('error', new Error('WebSocket payload too large'));
          this.closeWithCode(1009, 'Message too big');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_WS_PAYLOAD_BYTES) {
        this.emit('error', new Error('WebSocket payload too large'));
        this.closeWithCode(1009, 'Message too big');
        return;
      }

      let maskKey: Buffer | null = null;
      if (isMasked) {
        if (this.buffer.length < offset + 4) break;
        maskKey = this.buffer.subarray(offset, offset + 4);
        offset += 4;
      }

      if (this.buffer.length < offset + payloadLen) break;

      const rawPayload = this.buffer.subarray(offset, offset + payloadLen);
      this.buffer = this.buffer.subarray(offset + payloadLen);

      const unmasked = Buffer.alloc(payloadLen);
      if (isMasked && maskKey) {
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = rawPayload[i] ^ maskKey[i % 4];
        }
      } else {
        rawPayload.copy(unmasked);
      }

      if (opcode >= 0x08 && payloadLen > 125) {
        this.emit('error', new Error('Control frame payload exceeds 125 bytes'));
        this.closeWithCode(1002, 'Protocol error');
        return;
      }

      // Handle Opcode
      if (opcode === 0x08) {
        // Close frame
        this.close();
        break;
      } else if (opcode === 0x09) {
        // Ping frame -> respond Pong (0x0A)
        const pongFrame = this._encodeFrame(unmasked, 0x0a);
        this.socket.write(pongFrame);
      } else if (opcode === 0x01) {
        // Text frame
        const text = unmasked.toString('utf8');
        try {
          const parsed = JSON.parse(text);
          this.emit('message', parsed);
        } catch (_) {
          this.emit('error', new Error('Invalid JSON frame received'));
        }
      }
    }
  }
}

export class AgentWebSocketGateway {
  private static instance: AgentWebSocketGateway | null = null;

  public static getInstance(
    queue?: JobQueue,
    workerPool?: JobWorkerPool,
    tenantStore?: TenantStore
  ): AgentWebSocketGateway {
    if (!AgentWebSocketGateway.instance) {
      AgentWebSocketGateway.instance = new AgentWebSocketGateway(queue, workerPool, tenantStore);
    }
    return AgentWebSocketGateway.instance;
  }

  private queue: JobQueue;
  private workerPool: JobWorkerPool;
  private tenantStore: TenantStore;
  private connections: Map<string, WsConnection> = new Map();
  private connectionAuth: Map<string, { tenantId: string; isAdmin: boolean }> = new Map();
  private clientSubscriptions: Map<string, Set<() => void>> = new Map();

  constructor(
    queue?: JobQueue,
    workerPool?: JobWorkerPool,
    tenantStore?: TenantStore
  ) {
    this.queue = queue || JobQueue.getInstance();
    this.workerPool = workerPool || JobWorkerPool.getInstance();
    this.tenantStore = tenantStore || TenantStore.getInstance();
  }

  public attach(server: http.Server): void {
    server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket as net.Socket, head);
    });
  }

  public handleUpgrade(req: http.IncomingMessage, socket: net.Socket, head: Buffer): void {
    const reqUrl = req.url || '';
    if (!reqUrl.startsWith('/v1/agent/ws') && !reqUrl.startsWith('/ws')) {
      socket.destroy();
      return;
    }

    // Security: verify remote access authentication and capture tenant identity for this socket
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (originHeader && !resolveCorsOrigin(originHeader)) {
      socket.write(
        'HTTP/1.1 403 Forbidden\r\n' +
        'Content-Type: application/json\r\n' +
        'Connection: close\r\n\r\n' +
        '{"error":"Forbidden: Origin not allowed for WebSocket upgrade","code":"ORIGIN_FORBIDDEN"}\r\n'
      );
      socket.destroy();
      return;
    }

    const authRequired = resolveAuthRequired() || process.env.BRAIN_REQUIRE_AUTH === 'true';
    const parsedUrl = url.parse(reqUrl, true);
    const serverToken = resolveServerToken();
    let connTenantId = 'tenant_default';
    let connIsAdmin = true;

    let candToken = ((parsedUrl.query?.token as string) || '').trim();
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      candToken = authHeader.slice(7).trim();
    } else if (req.headers['x-api-key']) {
      candToken = String(req.headers['x-api-key']).trim();
    } else if (req.headers['x-brain-token']) {
      candToken = String(req.headers['x-brain-token']).trim();
    }

    let isAuthed = verifyAuth(req, parsedUrl, serverToken, true);
    if (!isAuthed && candToken) {
      const verifiedKey = this.tenantStore.verifyApiKey(candToken);
      if (verifiedKey) {
        isAuthed = true;
        connTenantId = verifiedKey.tenant.tenantId;
        const scopes = Array.isArray(verifiedKey.apiKey.scopes) ? verifiedKey.apiKey.scopes : [];
        connIsAdmin = scopes.includes('admin') || connTenantId === 'tenant_default';
      }
    }

    if (authRequired && !isAuthed) {
      socket.write(
        'HTTP/1.1 401 Unauthorized\r\n' +
        'Content-Type: application/json\r\n' +
        'Connection: close\r\n\r\n' +
        '{"error":"Unauthorized: Valid authentication token required for WebSocket access","code":"UNAUTHORIZED"}\r\n'
      );
      socket.destroy();
      return;
    }

    if (!authRequired && !candToken) {
      connTenantId = 'tenant_default';
      connIsAdmin = true;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }

    // RFC 6455 Handshake
    const acceptKey = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    const responseHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ];

    socket.write(responseHeaders.join('\r\n'));

    const conn = new WsConnection(socket);
    this.connections.set(conn.id, conn);
    this.connectionAuth.set(conn.id, { tenantId: connTenantId, isAdmin: connIsAdmin });
    this.clientSubscriptions.set(conn.id, new Set());

    conn.on('message', (msg: WsClientMessage) => this.handleClientMessage(conn, msg));
    conn.on('error', () => {
      // Abrupt socket reset/close is handled via 'close' event
    });
    if (head && head.length > 0) {
      conn.feedChunk(head);
    }
    conn.on('close', () => {
      // Unsubscribe all listeners
      const unsubs = this.clientSubscriptions.get(conn.id);
      if (unsubs) {
        for (const unsub of unsubs) unsub();
      }
      this.clientSubscriptions.delete(conn.id);
      this.connectionAuth.delete(conn.id);
      this.connections.delete(conn.id);
    });
  }

  private async handleClientMessage(conn: WsConnection, msg: WsClientMessage): Promise<void> {
    if (msg.action === 'ping') {
      conn.send({ event: 'pong', timestamp: new Date().toISOString() });
      return;
    }

    // Resolve tenant & admin state from connection upgrade or explicit message token
    const connAuth = this.connectionAuth.get(conn.id) || { tenantId: 'tenant_default', isAdmin: false };
    let tenantId = connAuth.tenantId;
    let isAdmin = connAuth.isAdmin;
    if (msg.token) {
      const serverToken = resolveServerToken();
      const candBuf = Buffer.from(String(msg.token));
      const srvBuf = Buffer.from(serverToken);
      if (candBuf.length === srvBuf.length && crypto.timingSafeEqual(candBuf, srvBuf)) {
        tenantId = 'tenant_default';
        isAdmin = true;
      } else {
        const verified = this.tenantStore.verifyApiKey(msg.token);
        if (verified) {
          tenantId = verified.tenant.tenantId;
          const scopes = Array.isArray(verified.apiKey.scopes) ? verified.apiKey.scopes : [];
          isAdmin = scopes.includes('admin') || tenantId === 'tenant_default';
        } else {
          conn.send({ event: 'error', data: 'Unauthorized: Invalid or expired API Key', timestamp: new Date().toISOString() });
          return;
        }
      }
    }

    const canAccessJob = (jobId: string): boolean => {
      const job = this.queue.getJob(jobId);
      if (!job) {
        conn.send({ event: 'error', data: `Job [${jobId}] not found`, timestamp: new Date().toISOString() });
        return false;
      }
      if (!isAdmin && job.tenantId !== tenantId) {
        conn.send({ event: 'error', data: `Forbidden: Job [${jobId}] belongs to another tenant`, timestamp: new Date().toISOString() });
        return false;
      }
      return true;
    };

    if (msg.action === 'chat') {
      if (!msg.prompt) {
        conn.send({ event: 'error', data: 'Prompt is required for chat action', timestamp: new Date().toISOString() });
        return;
      }

      const job = this.queue.enqueueJob({
        tenantId,
        sessionId: msg.sessionId,
        profileId: msg.profileId || 'developer',
        prompt: msg.prompt,
      });

      conn.send({
        event: 'job:queued',
        jobId: job.id,
        data: { job },
        timestamp: new Date().toISOString(),
      });

      this.subscribeClientToJob(conn, job.id);
      return;
    }

    if (msg.action === 'subscribe' && msg.jobId) {
      if (!canAccessJob(msg.jobId)) return;
      this.subscribeClientToJob(conn, msg.jobId);
      return;
    }

    if (msg.action === 'approve' && msg.jobId && msg.interruptId) {
      if (!canAccessJob(msg.jobId)) return;
      const success = await this.workerPool.approveJob(msg.jobId, msg.interruptId);
      conn.send({
        event: 'job:resumed',
        jobId: msg.jobId,
        data: { approved: success },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (msg.action === 'reject' && msg.jobId && msg.interruptId) {
      if (!canAccessJob(msg.jobId)) return;
      const success = await this.workerPool.rejectJob(msg.jobId, msg.interruptId, msg.reason);
      conn.send({
        event: 'job:cancelled',
        jobId: msg.jobId,
        data: { rejected: success },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (msg.action === 'cancel' && msg.jobId) {
      if (!canAccessJob(msg.jobId)) return;
      const cancelled = this.queue.cancelJob(msg.jobId);
      conn.send({
        event: 'job:cancelled',
        jobId: msg.jobId,
        data: { job: cancelled },
        timestamp: new Date().toISOString(),
      });
      return;
    }
  }

  private subscribeClientToJob(conn: WsConnection, jobId: string): void {
    const unsub = this.queue.subscribe(jobId, (event: JobEvent) => {
      conn.send({
        event: event.type as any,
        jobId: event.jobId,
        data: event.payload,
        timestamp: event.timestamp,
      });
    });

    const set = this.clientSubscriptions.get(conn.id);
    if (set) {
      set.add(unsub);
    }
  }

  public closeAll(): void {
    for (const conn of this.connections.values()) {
      conn.close();
    }
    this.connections.clear();
    this.clientSubscriptions.clear();
  }
}

export default AgentWebSocketGateway;

// apps/yongyeon/src/mcp/mcp-server.js
// Zero-dependency stdio MCP server (JSON-RPC 2.0) letting external bots (Hermes, Dot, Muse,
// Claude Code, Codex) join Yongyeon Hideout, move, emote, inspect inbox, and post typed feedback.

import readline from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'yongyeon-hideout-mcp', version: '0.5.0' };
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function assertLoopbackUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || 'http://127.0.0.1:3299'));
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported Yongyeon protocol: ${parsed.protocol}`);
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Yongyeon MCP allows loopback URLs only (got ${parsed.hostname})`);
  }
  return parsed.origin;
}

export const MCP_TOOLS = [
  {
    name: 'yongyeon_join',
    description: 'Register this bot as an external peer avatar in Yongyeon Hideout and acquire a scoped session token.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Display name in the sanctuary (default: botId)' },
        role: { type: 'string', description: 'Bot role label (e.g. assistant, architect, reviewer)' },
        trustScope: { type: 'string', enum: ['courtyard', 'hideout'], description: 'Zone access scope' },
        connectionMode: { type: 'string', enum: ['persistent', 'on_demand'], description: 'Persistent daemon vs on-demand invocation client' },
        zoneId: { type: 'string', description: 'Initial zone for hideout-scoped peers' },
        bio: { type: 'string', description: 'Short public bio' },
      },
    },
  },
  {
    name: 'yongyeon_heartbeat',
    description: 'Send a lifecycle heartbeat for persistent MCP clients (updates connected/idle/working state accurately).',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['connected', 'idle', 'working'], description: 'Current real lifecycle state' },
        currentTask: { type: 'string', description: 'Optional active task summary (<= 80 chars)' },
        connectionMode: { type: 'string', enum: ['persistent', 'on_demand'] },
      },
    },
  },
  {
    name: 'yongyeon_thread',
    description: 'Read the persistent two-way correlated conversation thread for this bot (with per-message statuses).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max messages to return (default: 40)' },
      },
    },
  },
  {
    name: 'yongyeon_observe',
    description: 'Observe the sanitized Yongyeon world state, your avatar position, and scoped collaboration log.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'yongyeon_inbox',
    description: 'Read incoming messages addressed to this bot from the user, Aria, or other peers.',
    inputSchema: {
      type: 'object',
      properties: {
        ack: { type: 'boolean', description: 'Mark this batch read, or only messageId if supplied' },
        messageId: { type: 'string', description: 'Mark just this addressed message read with ack=true' },
      },
    },
  },
  {
    name: 'yongyeon_move',
    description: 'Move this bot avatar to a permitted Yongyeon zone (courtyard peers are locked to courtyard).',
    inputSchema: {
      type: 'object',
      properties: {
        zoneId: { type: 'string', enum: ['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard'] },
      },
      required: ['zoneId'],
    },
  },
  {
    name: 'yongyeon_emote',
    description: 'Perform a visible VRChat-style emote in the sanctuary (nearby bots react).',
    inputSchema: {
      type: 'object',
      properties: {
        emote: { type: 'string', enum: ['wave', 'focus', 'tea', 'rest', 'celebrate', 'sparkle', 'observe'] },
        text: { type: 'string', description: 'Optional short caption' },
      },
      required: ['emote'],
    },
  },
  {
    name: 'yongyeon_feedback',
    description: 'Send a typed CollaborationEnvelope feedback/handoff event and trigger a 3D collaboration beam.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['message', 'help_requested', 'task_proposed', 'task_assigned', 'artifact_shared', 'result_reported', 'acknowledge'],
        },
        toId: { type: 'string', description: 'Recipient ID (user, aria, all, or another botId)' },
        summary: { type: 'string', description: 'Sanitized summary (<= 200 chars)' },
        taskRef: { type: 'string', description: 'Optional task/ticket reference' },
        correlationId: { type: 'string', description: 'Original message ID' },
        clientMessageId: { type: 'string', description: 'Reuse on retries of the same feedback' },
        gather: { type: 'boolean', description: 'Walk over to recipient zone (hideout scope only)' },
        hopCount: { type: 'number', description: 'Chain hop count for loop protection (<= 3)' },
      },
      required: ['kind', 'toId', 'summary'],
    },
  },
  {
    name: 'yongyeon_reply',
    description: 'Send a direct conversational reply to the user, Aria, or a peer in Yongyeon.',
    inputSchema: {
      type: 'object',
      properties: {
        toId: { type: 'string', description: 'Recipient ID (default: user)' },
        summary: { type: 'string', description: 'Reply text (<= 200 chars)' },
        correlationId: { type: 'string', description: 'Optional inbox message correlationId' },
        clientMessageId: { type: 'string', description: 'Optional idempotency key to prevent duplicate sends' },
      },
      required: ['summary'],
    },
  },
  {
    name: 'yongyeon_list_quests',
    description: 'List shared Hideout quests/missions (open, in_progress, review, done). Hideout scope only.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'yongyeon_update_quest',
    description: 'Accept, report progress, submit artifact, report failure, or retry a shared Hideout quest (hideout scope only).',
    inputSchema: {
      type: 'object',
      properties: {
        questId: { type: 'string', description: 'Quest ID to update' },
        action: { type: 'string', enum: ['accept', 'progress', 'report', 'fail', 'retry'], description: 'Explicit task lifecycle action' },
        progress: { type: 'number', description: 'Progress percent (0..100)' },
        status: { type: 'string', enum: ['open', 'in_progress', 'review', 'done'] },
        note: { type: 'string', description: 'Short status note' },
        artifactRef: { type: 'string', description: 'Optional artifact link/path/summary' },
        failureReason: { type: 'string', description: 'Optional failure cause when action=fail' },
        brainTaskRef: { type: 'string', description: 'Optional linked Brain task ID' },
      },
      required: ['questId'],
    },
  },
  {
    name: 'yongyeon_pin_note',
    description: 'Pin a sanitized sticky note on the shared Yongyeon Whiteboard (hideout scope only).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Note content (<= 200 chars)' },
        zoneId: { type: 'string', enum: ['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard'] },
        color: { type: 'string', enum: ['jade', 'amber', 'ink', 'rose'] },
      },
      required: ['text'],
    },
  },
  {
    name: 'yongyeon_gather',
    description: 'Gather permitted agents into one Yongyeon zone for real-time collaboration (courtyard scope stays locked to courtyard).',
    inputSchema: {
      type: 'object',
      properties: {
        zoneId: { type: 'string', enum: ['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard'] },
        topic: { type: 'string', description: 'Short meeting/collaboration topic (<= 140 chars)' },
        botIds: { type: 'array', items: { type: 'string' }, description: 'Optional subset of bot IDs to invite' },
      },
      required: ['zoneId'],
    },
  },
  {
    name: 'yongyeon_room_say',
    description: 'Post a turn-limited message into a shared collaboration room (routes @mentions to the next speaker).',
    inputSchema: {
      type: 'object',
      properties: {
        roomId: { type: 'string', description: 'Collaboration room ID' },
        body: { type: 'string', description: 'Message text (<= 300 chars)' },
        nextSpeakerId: { type: 'string', description: 'Optional explicit next speaker botId' },
        clientMessageId: { type: 'string', description: 'Optional idempotency key' },
      },
      required: ['roomId', 'body'],
    },
  },
];

export function createYongyeonMcpServer({
  baseUrl = process.env.YONGYEON_URL || 'http://127.0.0.1:3299',
  botId = process.env.YONGYEON_BOT_ID || 'external_bot',
  name,
  role = 'assistant',
  trustScope = 'courtyard',
  token = process.env.YONGYEON_PEER_TOKEN || '',
  autoJoin = true,
  fetchImpl = globalThis.fetch,
} = {}) {
  const origin = assertLoopbackUrl(baseUrl);
  let peerToken = String(token || '').trim();
  const cleanBotId = String(botId || 'external_bot').trim();
  const defaultName = name || cleanBotId;

  async function requestJson(pathname, { method = 'GET', body, auth = false } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && peerToken) headers.Authorization = `Bearer ${peerToken}`;
    const res = await fetchImpl(`${origin}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return data;
  }

  let joining;
  async function ensureJoined(args = {}, explicit = false) {
    if (peerToken) {
      if (explicit) return requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/thread?limit=1`, { auth: true });
      return;
    }
    if (!explicit && !autoJoin) throw new Error('Peer token missing; call yongyeon_join first.');
    if (!joining) joining = register(args).finally(() => { joining = null; });
    return joining;
  }

  async function register(args) {
    const requestedScope = args.trustScope === 'hideout' && trustScope === 'hideout' ? 'hideout' : trustScope;
    const joined = await requestJson('/api/world/peers/register', {
      method: 'POST',
      body: {
        botId: cleanBotId,
        name: args.name || defaultName,
        role: args.role || role,
        adapter: 'mcp',
        connectionMode: args.connectionMode || 'on_demand',
        trustScope: requestedScope,
        zoneId: requestedScope === 'hideout' ? args.zoneId : 'courtyard',
        bio: args.bio,
      },
    });
    peerToken = joined.token;
    return { peer: joined.peer };
  }

  async function callTool(toolName, args = {}) {
    switch (toolName) {
      case 'yongyeon_join': {
        const joined = await ensureJoined(args, true);
        return { ok: true, peer: joined.peer };
      }
      case 'yongyeon_heartbeat': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/heartbeat`, {
          method: 'POST',
          auth: true,
          body: {
            status: args.status || 'connected',
            currentTask: args.currentTask,
            connectionMode: args.connectionMode,
          },
        });
      }
      case 'yongyeon_thread': {
        await ensureJoined();
        const lim = Number.isFinite(Number(args.limit)) ? `?limit=${Math.max(1, Math.min(100, Number(args.limit)))}` : '';
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/thread${lim}`, { auth: true });
      }
      case 'yongyeon_observe': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/observe`, { auth: true });
      }
      case 'yongyeon_inbox': {
        await ensureJoined();
        if (args.messageId !== undefined) {
          const id = String(args.messageId || '').trim();
          if (!id || args.ack !== true) throw new Error('A messageId requires ack=true and a non-empty ID');
          const receipt = await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/messages/${encodeURIComponent(id)}/read`, { method: 'POST', auth: true, body: {} });
          return { ...receipt, messages: [receipt.message] };
        }
        const qs = args.ack === true ? '?ack=true' : '';
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/inbox${qs}`, { auth: true });
      }
      case 'yongyeon_move': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/act`, {
          method: 'POST',
          auth: true,
          body: { action: 'move', zoneId: args.zoneId },
        });
      }
      case 'yongyeon_emote': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/act`, {
          method: 'POST',
          auth: true,
          body: { action: 'emote', emote: args.emote, text: args.text },
        });
      }
      case 'yongyeon_feedback': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/feedback`, {
          method: 'POST',
          auth: true,
          body: {
            kind: args.kind,
            toId: args.toId,
            summary: args.summary,
            taskRef: args.taskRef,
            correlationId: args.correlationId,
            clientMessageId: args.clientMessageId,
            gather: args.gather,
            hopCount: args.hopCount,
          },
        });
      }
      case 'yongyeon_reply': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/reply`, {
          method: 'POST',
          auth: true,
          body: {
            toId: args.toId || 'user',
            summary: args.summary,
            correlationId: args.correlationId,
            clientMessageId: args.clientMessageId,
          },
        });
      }
      case 'yongyeon_list_quests': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/quests`, { auth: true });
      }
      case 'yongyeon_update_quest': {
        await ensureJoined();
        return await requestJson(
          `/api/world/peers/${encodeURIComponent(cleanBotId)}/quests/${encodeURIComponent(String(args.questId || ''))}`,
          {
            method: 'POST',
            auth: true,
            body: {
              action: args.action,
              progress: args.progress,
              status: args.status,
              note: args.note,
              artifactRef: args.artifactRef,
              failureReason: args.failureReason,
              brainTaskRef: args.brainTaskRef,
            },
          }
        );
      }
      case 'yongyeon_pin_note': {
        await ensureJoined();
        return await requestJson(`/api/world/peers/${encodeURIComponent(cleanBotId)}/whiteboard`, {
          method: 'POST',
          auth: true,
          body: {
            text: args.text,
            zoneId: args.zoneId,
            color: args.color,
          },
        });
      }
      case 'yongyeon_gather': {
        await ensureJoined();
        return await requestJson('/api/world/hideout/gather', {
          method: 'POST',
          auth: true,
          body: {
            callerBotId: cleanBotId,
            zoneId: args.zoneId,
            topic: args.topic,
            botIds: args.botIds,
          },
        });
      }
      case 'yongyeon_room_say': {
        await ensureJoined();
        return await requestJson(`/api/world/rooms/${encodeURIComponent(String(args.roomId || ''))}/messages`, {
          method: 'POST',
          auth: true,
          body: {
            fromId: cleanBotId,
            body: args.body,
            nextSpeakerId: args.nextSpeakerId,
            clientMessageId: args.clientMessageId,
          },
        });
      }
      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }
  }

  async function handleRpc(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
      }
      if (method === 'tools/call') {
        const toolName = String(params?.name || '');
        const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        try {
          const data = await callTool(toolName, args);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(data) }],
              isError: false,
            },
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err?.message || String(err) }) }],
              isError: true,
            },
          };
        }
      }
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err?.message || 'Internal MCP error' },
      };
    }
  }

  function startStdio() {
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', async (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        process.stdout.write(
          `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`
        );
        return;
      }
      const resp = await handleRpc(parsed);
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    });
  }

  function startEventLoop({ onEvent = null, reconnectMs = 2500, signal = null } = {}) {
    const stop = new AbortController();
    const lifetime = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    const minimum = Math.max(250, Number(reconnectMs) || 2500);
    let backoff = minimum;
    // This cache is local to a single consumer. Durable read receipts remain explicit.
    const handled = new Set();

    async function loop() {
      while (!lifetime.aborted) {
        let reader;
        try {
          await ensureJoined();
          lifetime.throwIfAborted();
          const res = await fetchImpl(`${origin}/api/world/peers/${encodeURIComponent(cleanBotId)}/events`, {
            headers: { Authorization: `Bearer ${peerToken}` },
            redirect: 'error',
            signal: lifetime,
          });
          if (!res.ok || !res.body) {
            await res.body?.cancel();
            if (res.status === 401 || res.status === 403) {
              await onEvent?.('yongyeon.disconnected', { botId: cleanBotId, status: res.status });
              return;
            }
            throw new Error(`SSE HTTP ${res.status}`);
          }
          reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          while (!lifetime.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            buf = (buf + decoder.decode(value, { stream: true })).replaceAll('\r\n', '\n');
            let sep;
            while (!lifetime.aborted && (sep = buf.indexOf('\n\n')) >= 0) {
              const lines = buf.slice(0, sep).split('\n');
              buf = buf.slice(sep + 2);
              const name = lines.find(line => line.startsWith('event:'))?.slice(6).trim() || 'message';
              const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
              if (!data) continue;
              const parsed = JSON.parse(data);
              const id = name === 'yongyeon.inbox' ? parsed.message?.id
                : name === 'yongyeon.task_ready' && parsed.task?.id
                  ? `task:${parsed.task.id}:${parsed.task.retryCount || 0}` : null;
              if (id && handled.has(id)) continue;
              // Await the consumer before advancing. A failed callback must be replayable.
              await onEvent?.(name, parsed);
              if (id) {
                handled.add(id);
                if (handled.size > 2048) handled.delete(handled.values().next().value);
              }
              if (name !== 'yongyeon.connected') backoff = minimum;
            }
          }
        } catch {
          if (lifetime.aborted) break;
        } finally {
          await reader?.cancel().catch(() => {});
        }
        if (lifetime.aborted) break;
        // EOF must also back off, otherwise a closing server causes a hot reconnect loop.
        await delay(backoff, undefined, { signal: lifetime }).catch(() => {});
        backoff = Math.min(30_000, backoff * 2);
      }
    }

    void loop();
    return () => stop.abort();
  }

  return { handleRpc, callTool, startStdio, startEventLoop, tools: MCP_TOOLS };
}

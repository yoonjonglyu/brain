// apps/live-control/tests/live-control-orchestrator.test.ts
// Standalone tests for ScreenStreamer, LiveSafetyGate, LiveControlOrchestrator & /v1/live/kill-switch

import assert from 'assert';
import { Readable } from 'stream';
import test from 'node:test';
import {
  LiveSessionClient,
  LiveControlOrchestrator,
  ScreenStreamer,
  LiveSafetyGate,
  LiveStreamBridge,
  handleLiveRoutes,
  triggerLiveKillSwitch,
  type LiveTransport,
} from '../src/index.js';

class MockLiveTransport implements LiveTransport {
  public sentPayloads: any[] = [];
  public closed = false;
  private _onMsg?: (raw: string) => void;
  private _onClose?: (code?: number, reason?: string) => void;

  async connect(): Promise<void> {}
  send(payload: string): void {
    this.sentPayloads.push(JSON.parse(payload));
  }
  close(code?: number, reason?: string): void {
    this.closed = true;
    this._onClose?.(code, reason);
  }
  onMessage(handler: (raw: string) => void): void {
    this._onMsg = handler;
  }
  onClose(handler: (code?: number, reason?: string) => void): void {
    this._onClose = handler;
  }
  onError(): void {}

  emitServerJson(obj: Record<string, any>): void {
    this._onMsg?.(JSON.stringify(obj));
  }
}

test('ScreenStreamer skips identical frames and streams changed frames via frame-diff', async () => {
  const sent: string[] = [];
  let frameIndex = 0;
  const frames = [
    Buffer.from('FRAME_A_'.repeat(64)),
    Buffer.from('FRAME_A_'.repeat(64)),
    Buffer.from('FRAME_B_'.repeat(64)),
  ];

  const streamer = new ScreenStreamer({
    intervalMs: 1000,
    changeThreshold: 0.01,
    captureFrame: async () => ({ buffer: frames[frameIndex++], mimeType: 'image/jpeg' }),
    onFrame: (b64) => sent.push(b64),
  });

  const t1 = await streamer.tick(false);
  const t2 = await streamer.tick(false);
  const t3 = await streamer.tick(false);

  assert.strictEqual(t1.sent, true);
  assert.strictEqual(t2.sent, false);
  assert.strictEqual(t3.sent, true);
  assert.strictEqual(streamer.framesCaptured, 3);
  assert.strictEqual(streamer.framesSent, 2);
  assert.strictEqual(streamer.framesSkipped, 1);
  assert.strictEqual(sent.length, 2);
});

test('LiveSafetyGate blocks high-risk live calls and LiveControlOrchestrator handles tool, bargeIn, and kill-switch', async () => {
  const gate = new LiveSafetyGate();
  const blockedDelete = gate.evaluateToolCall({ id: 'c1', name: 'delete_files', args: {} });
  assert.strictEqual(blockedDelete.allowed, false);
  assert.strictEqual(blockedDelete.code, 'LIVE_HIGH_RISK_TOOL_BLOCKED');

  const blockedText = gate.evaluateToolCall({ id: 'c2', name: 'desktop_type', args: { text: '100만원 송금' } });
  assert.strictEqual(blockedText.allowed, false);
  assert.strictEqual(blockedText.code, 'LIVE_SENSITIVE_TEXT_BLOCKED');

  const transport = new MockLiveTransport();
  const client = new LiveSessionClient({ transport });
  const executedCalls: string[] = [];
  let frameCounter = 0;

  const orch = new LiveControlOrchestrator(
    { frameIntervalMs: 60_000, idlePauseMs: 60_000 },
    {
      client,
      captureFrame: async () => ({ buffer: Buffer.from(`frame-${++frameCounter}-${'x'.repeat(64)}`) }),
      executeTool: async (call) => {
        executedCalls.push(call.name);
        return { ok: true, clicked: call.args };
      },
    }
  );

  await orch.start();
  assert.strictEqual(orch.state, 'active');
  assert.strictEqual(orch.sendAudioChunk('AAAA'), true);

  transport.emitServerJson({
    toolCall: {
      functionCalls: [{ id: 'live-1', name: 'desktop_click', args: { x: 420, y: 240, label: 'Run button' } }],
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(executedCalls, ['desktop_click']);
  assert.ok(orch.overlay.getAnnotations().some((a) => a.kind === 'circle' && a.x === 420));

  transport.emitServerJson({
    toolCall: {
      functionCalls: [{ id: 'live-2', name: 'shell_exec', args: { cmd: 'rm -rf' } }],
    },
  });
  await new Promise((r) => setTimeout(r, 20));

  assert.strictEqual(orch.bargeIn('잠깐 멈추고 브라우저 탭 먼저 열어줘'), true);
  assert.strictEqual(orch.getStats().bargeInCount, 1);
  assert.strictEqual(orch.getStats().toolCallsBlocked, 1);

  const ks = await triggerLiveKillSwitch('esc-double-tap');
  assert.ok(ks.liveHooksNotified >= 1);
  assert.strictEqual(orch.state, 'stopped');
  assert.strictEqual(transport.closed, true);
});

test('POST /v1/live/kill-switch stops active sessions', async () => {
  const bridge = new LiveStreamBridge();
  const transport = new MockLiveTransport();
  await bridge.createSession({
    apiKey: 'test-key',
    clientFactory: (cfg) => new LiveSessionClient({ ...cfg, transport }),
  });
  assert.strictEqual(bridge.listSessions().length, 1);

  let status = 200;
  let body = '';
  const res: any = {
    writeHead(code: number) { status = code; },
    end(chunk?: string) { if (chunk) body += chunk; },
  };
  const req: any = Readable.from([Buffer.from(JSON.stringify({ reason: 'manual-stop' }), 'utf8')]);
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json' };

  const handled = await handleLiveRoutes(req, res, '/v1/live/kill-switch', 'POST', {} as any, bridge);
  assert.strictEqual(handled, true);
  assert.strictEqual(status, 200);
  const json = JSON.parse(body);
  assert.strictEqual(json.success, true);
  assert.ok(json.liveHooksNotified >= 1);
  assert.strictEqual(bridge.listSessions().length, 0);
  assert.strictEqual(transport.closed, true);
});

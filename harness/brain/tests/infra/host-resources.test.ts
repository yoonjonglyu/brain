// tests/infra/host-resources.test.ts
// Unit and integration tests for modular Host Resource Monitor & /desktop resources command.

import assert from 'assert';
import {
  computeCpuDeltaPct,
  CpuUsageSampler,
  buildDiskVolumeFromStatfs,
  probeDisks,
  parseNvidiaSmiCsv,
  probeGpu,
  parsePosixPsOutput,
  parseWindowsProcessJson,
  HostResourceCollector,
  formatResourceBar,
  formatResourceSummaryLine,
  formatResourceReportMarkdown,
} from '../../src/infra/telemetry/index.js';
import { desktopHandler } from '../../src/commands/desktop.js';
import { statusHandler } from '../../src/commands/session.js';
import { helpHandler } from '../../src/commands/system.js';
import { commandRegistry } from '../../src/commands/registry.js';
import { proprioceptionMonitor } from '../../src/infra/telemetry/index.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Host Resource Monitor Tests...\n');

  // 1. CPU delta calculation & clamping
  {
    assert.strictEqual(computeCpuDeltaPct({ idle: 100, total: 200 }, { idle: 100, total: 200 }), null);
    assert.strictEqual(computeCpuDeltaPct({ idle: 100, total: 200 }, { idle: 150, total: 300 }), 50);
    assert.strictEqual(computeCpuDeltaPct({ idle: 100, total: 200 }, { idle: 100, total: 300 }), 100);
    assert.strictEqual(computeCpuDeltaPct({ idle: 100, total: 200 }, { idle: 250, total: 300 }), 0);

    const fakeCpu = (idle: number, user: number) => [
      { model: 'Test CPU', speed: 3000, times: { user, nice: 0, sys: 0, idle, irq: 0 } },
    ];
    const sampler = new CpuUsageSampler(fakeCpu(100, 100) as any);
    const info = sampler.sample(fakeCpu(175, 125) as any); // total +100, idle +75 -> 25% busy
    assert.strictEqual(info.usagePct, 25);
    assert.strictEqual(info.cores, 1);
    assert.strictEqual(info.model, 'Test CPU');
    console.log('  ✅ CPU delta calculation & CpuUsageSampler verified.');
  }

  // 2. Disk probe math & mocked statfs
  {
    const gib = 1024 * 1024 * 1024;
    const vol = buildDiskVolumeFromStatfs('C:\\', {
      bsize: 4096,
      blocks: Math.round((100 * gib) / 4096),
      bavail: Math.round((25 * gib) / 4096),
    });
    assert.strictEqual(vol.mount, 'C:\\');
    assert.strictEqual(vol.totalGb, 100);
    assert.strictEqual(vol.usedGb, 75);
    assert.strictEqual(vol.freeGb, 25);
    assert.strictEqual(vol.usedPct, 75);

    const mocked = await probeDisks({
      mounts: ['C:\\', 'Z:\\missing'],
      statfsImpl: async (m) => {
        if (m === 'Z:\\missing') throw new Error('ENOENT');
        return { bsize: 4096, blocks: Math.round((200 * gib) / 4096), bavail: Math.round((100 * gib) / 4096) };
      },
    });
    assert.strictEqual(mocked.length, 1);
    assert.strictEqual(mocked[0].usedPct, 50);
    console.log('  ✅ Disk statfs volume math & graceful fallback verified.');
  }

  // 3. GPU nvidia-smi CSV parser & ENOENT fallback
  {
    const gpus = parseNvidiaSmiCsv(
      '0, NVIDIA GeForce RTX 4090, 42, 6144, 24576, 58\n1, Tesla T4, [N/A], 1024, 15360, [N/A]\n'
    );
    assert.strictEqual(gpus.length, 2);
    assert.strictEqual(gpus[0].utilizationPct, 42);
    assert.strictEqual(gpus[0].memoryUsedPct, 25);
    assert.strictEqual(gpus[0].temperatureC, 58);
    assert.strictEqual(gpus[1].utilizationPct, null);
    assert.strictEqual(gpus[1].temperatureC, null);

    const missing = await probeGpu({
      execFileImpl: async () => {
        throw new Error('ENOENT');
      },
    });
    assert.strictEqual(missing.available, false);
    assert.strictEqual(missing.vendor, 'none');
    assert.strictEqual(missing.gpus.length, 0);
    console.log('  ✅ GPU nvidia-smi CSV parsing & fallback verified.');
  }

  // 4. Process probes (POSIX ps + Windows JSON array & single-object + delta CPU%)
  {
    const posix = parsePosixPsOutput(
      '101 node 12.5 204800\n102 chrome 4.2 512000\n103 python3 33.1 102400\n',
      2
    );
    assert.strictEqual(posix.available, true);
    assert.strictEqual(posix.byCpu[0].name, 'python3');
    assert.strictEqual(posix.byCpu[0].cpuPct, 33.1);
    assert.strictEqual(posix.byMemory[0].name, 'chrome');
    assert.strictEqual(posix.byMemory[0].memoryMb, 500);

    const winSingle = parseWindowsProcessJson(JSON.stringify({ Id: 77, ProcessName: 'node', WS: 104857600, CPU: 10 }));
    assert.strictEqual(winSingle.result.available, true);
    assert.strictEqual(winSingle.result.byMemory[0].memoryMb, 100);
    assert.strictEqual(winSingle.result.byCpu[0].cpuPct, null);

    const winDelta = parseWindowsProcessJson(
      JSON.stringify([
        { Id: 77, ProcessName: 'node', WS: 104857600, CPU: 12 }, // +2s over 10s on 4 cores = 5%
        { Id: 88, ProcessName: 'code', WS: 209715200, CPU: 50 },
      ]),
      { prevCpuSecByPid: winSingle.nextCpuSecByPid, elapsedSec: 10, cores: 4, limit: 5 }
    );
    assert.strictEqual(winDelta.result.byCpu[0].name, 'node');
    assert.strictEqual(winDelta.result.byCpu[0].cpuPct, 5);
    assert.strictEqual(winDelta.result.byMemory[0].name, 'code');
    console.log('  ✅ POSIX & Windows top-process parsing + delta CPU% verified.');
  }

  // 5. HostResourceCollector caching, non-blocking baseline, and formatters
  {
    let diskCalls = 0;
    let slowCalls = 0;
    const collector = new HostResourceCollector({
      fastTtlMs: 5000,
      slowTtlMs: 10000,
      diskProbeImpl: async () => {
        diskCalls++;
        return [
          {
            mount: 'C:\\',
            totalBytes: 100,
            usedBytes: 40,
            freeBytes: 60,
            totalGb: 100,
            usedGb: 40,
            freeGb: 60,
            usedPct: 40,
          },
        ];
      },
      gpuProbeImpl: async () => {
        slowCalls++;
        return {
          available: true,
          vendor: 'nvidia',
          sampledAt: new Date().toISOString(),
          gpus: [
            {
              index: 0,
              name: 'Mock GPU',
              utilizationPct: 30,
              memoryUsedMb: 2048,
              memoryTotalMb: 8192,
              memoryUsedPct: 25,
              temperatureC: 55,
            },
          ],
        };
      },
      processProbeImpl: async () => ({
        available: true,
        sampledAt: new Date().toISOString(),
        byCpu: [{ pid: 10, name: 'node', cpuPct: 12.5, memoryMb: 220 }],
        byMemory: [{ pid: 10, name: 'node', cpuPct: 12.5, memoryMb: 220 }],
      }),
    });

    const first = await collector.collect({ force: true, includeSlow: true });
    assert.strictEqual(diskCalls, 1);
    assert.strictEqual(slowCalls, 1);
    const second = await collector.collect();
    assert.strictEqual(diskCalls, 1, 'cached snapshot must avoid re-probing within TTL');
    assert.strictEqual(second.sampledAt, first.sampledAt);

    const bar = formatResourceBar(50, 10);
    assert.strictEqual(bar, '[█████░░░░░]');
    const summary = formatResourceSummaryLine(first);
    assert.ok(summary.includes('Disk C: 40%'));
    assert.ok(summary.includes('GPU 30%'));
    const report = formatResourceReportMarkdown(first);
    assert.ok(report.includes('Host System Resources'));
    assert.ok(report.includes('Mock GPU'));
    assert.ok(report.includes('Top Processes (RAM)'));
    assert.ok(report.includes('Top Processes (CPU)'));

    // High disk usage (96%) elevates pressureLevel to high & preferCompactContext=true
    const pressured = new HostResourceCollector({
      sampleProprioception: (opts) => proprioceptionMonitor.sample(opts),
      diskProbeImpl: async () => [
        { mount: 'C:\\', totalBytes: 100, usedBytes: 96, freeBytes: 4, totalGb: 100, usedGb: 96, freeGb: 4, usedPct: 96 },
      ],
      gpuProbeImpl: async () => ({ available: false, vendor: 'none', gpus: [], sampledAt: new Date().toISOString() }),
      processProbeImpl: async () => ({ available: false, byCpu: [], byMemory: [], sampledAt: new Date().toISOString() }),
    });
    const pSnap = await pressured.collect({ force: true, includeSlow: true });
    assert.ok(['high', 'critical'].includes(pSnap.pressureLevel));
    assert.ok(pSnap.recommendedParallelism <= 2);
    assert.strictEqual(pSnap.preferCompactContext, true);
    console.log('  ✅ HostResourceCollector TTL cache, pressure elevation & formatters verified.');
  }

  // 6. /desktop resources, /desktop status & /help desktop CLI output
  {
    const resCmd = await desktopHandler.execute(['resources'], { session: { sessionId: 'test-cli' } } as any);
    assert.ok(resCmd);
    assert.strictEqual(resCmd.handled, true);
    assert.ok(resCmd.output.includes('Host System Resources'));
    assert.ok(resCmd.output.includes('**CPU:**'));
    assert.ok(resCmd.output.includes('**RAM:**'));

    const statusCmd = await desktopHandler.execute(['status'], { session: { sessionId: 'test-cli' } } as any);
    assert.ok(statusCmd);
    assert.strictEqual(statusCmd.handled, true);
    assert.ok(statusCmd.output.includes('**Resources:**'));
    assert.ok(statusCmd.output.includes('/desktop resources'));
    assert.ok(statusCmd.output.includes('/desktop help'));

    const deskHelp = await desktopHandler.execute(['help'], { session: { sessionId: 'test-cli' } } as any);
    assert.ok(deskHelp);
    assert.strictEqual(deskHelp.handled, true);
    assert.ok(deskHelp.output.includes('/desktop resources'));
    assert.ok(deskHelp.output.includes('Top 5'));
    assert.ok(deskHelp.output.includes('GPU'));
    assert.ok(deskHelp.output.includes('Disk'));

    if (!commandRegistry.get('desktop')) {
      commandRegistry.register(desktopHandler);
    }
    const globalHelp = await helpHandler.execute([], { session: { sessionId: 'test-cli' } } as any);
    assert.ok(globalHelp);
    assert.ok(globalHelp.output.includes('/desktop [status|resources|'));

    const delegatedHelp = await helpHandler.execute(['desktop'], { session: { sessionId: 'test-cli' } } as any);
    assert.ok(delegatedHelp);
    assert.strictEqual(delegatedHelp.handled, true);
    assert.ok(delegatedHelp.output.includes('/desktop resources'));

    const statusOut = await statusHandler.execute([], {
      session: { sessionId: 'test-cli', profile: { profileId: 'developer' }, history: [], context: {} },
    } as any);
    assert.ok(statusOut);
    assert.ok(statusOut.output.includes('Host Telemetry:'));
    assert.ok(statusOut.output.includes('CPU'));
    assert.ok(statusOut.output.includes('RAM'));
    assert.ok(statusOut.output.includes('WAL'));
    assert.ok(statusOut.output.includes('maxParallel='));
    console.log('  ✅ /desktop resources, /desktop status, /desktop help, /help desktop & /status verified.\n');
  }
}

runTests().catch((err) => {
  console.error('❌ Host Resource Monitor test failed:', err);
  process.exit(1);
});

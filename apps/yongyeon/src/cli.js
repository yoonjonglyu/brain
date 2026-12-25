#!/usr/bin/env node
// apps/yongyeon/src/cli.js
// Headless CLI inspector & server launcher for Yongyeon (龍淵).

import { YongyeonKernel } from './kernel/world-kernel.js';
import { createYongyeonServer } from './server/http-server.js';
import { buildWorldObservationDigest, estimateApproxTokens } from './embodiment/mapper.js';
import { resolveDefaultYongyeonDbPath } from './store/sqlite-store.js';

function parseFlags(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

function renderAsciiMap(state) {
  const mark = (zoneId) => {
    const ents = state.entities.filter((e) => e.zoneId === zoneId);
    if (ents.length === 0) return '  ';
    return ents.map((e) => (e.kind === 'doll' ? '🐉' : e.kind === 'spirit' ? '✨' : '🍵')).slice(0, 2).join('');
  };
  return [
    `╔══════════════════════════════════════════════════════════════╗`,
    `║  용연(龍淵) — tick #${String(state.clock.tickSeq).padEnd(4)} | ${state.atmosphere.lighting}/${state.atmosphere.weather} | 맑기 ${(state.atmosphere.pondClarity * 100).toFixed(0)}%          ║`,
    `╠══════════════════════════════════════════════════════════════╣`,
    `║   [청룡의 둥지 ${mark('nest')}] ──────────────── [기억의 서고 ${mark('archive')}]     ║`,
    `║          \\                       /                           ║`,
    `║           └─── [용연 연못 ${mark('pond')}] ───┘                            ║`,
    `║          /           │           \\                           ║`,
    `║   [장인의 공방 ${mark('craft')}]  [객청 ${mark('courtyard')}]  [별빛 관측대 ${mark('observatory')}]     ║`,
    `╚══════════════════════════════════════════════════════════════╝`,
  ].join('\n');
}

function printInspect(kernel) {
  const vm = kernel.getViewModel();
  console.log(renderAsciiMap(vm));
  console.log('\n[엔티티]');
  for (const e of vm.entities) {
    console.log(`  • ${e.id.padEnd(20)} [${e.kind}] @ ${e.zoneId.padEnd(11)} expr=${e.state.expression || '-'} energy=${e.state.energy ?? '-'}`);
  }
  console.log('\n[오브젝트]');
  for (const o of vm.objects) {
    console.log(`  • ${o.id.padEnd(22)} @ ${o.zoneId.padEnd(11)} ${o.title} [${o.affordances.join('/')}]`);
  }
  const digest = buildWorldObservationDigest(kernel.getState());
  console.log(`\n[Observation Digest (~${estimateApproxTokens(digest)} tokens)]`);
  console.log(digest);
}

async function main() {
  const { flags, rest } = parseFlags(process.argv.slice(2));
  const cmd = (rest[0] || 'inspect').toLowerCase();
  const dbPath = flags.db ? String(flags.db) : resolveDefaultYongyeonDbPath();

  if (cmd === 'serve') {
    const port = flags.port !== undefined ? Number(flags.port) : 3299;
    const host = flags.host ? String(flags.host) : '127.0.0.1';
    const noBridge = Boolean(flags['no-bridge']);
    const srv = createYongyeonServer({
      dbPath,
      port,
      host,
      enableBrainBridge: !noBridge,
      ...(flags['brain-url'] ? { bridgeOptions: { apiUrl: String(flags['brain-url']) } } : {}),
    });
    const info = await srv.start();
    console.log(`🐉 Yongyeon Sanctuary running at http://${info.host}:${info.port}`);
    console.log(`   DB: ${dbPath}`);
    console.log(`   Bridge Mode: ${srv.bridge.getStatus().mode}`);
    const shutdown = async () => {
      await srv.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  const kernel = new YongyeonKernel({ dbPath });
  try {
    if (cmd === 'inspect') {
      printInspect(kernel);
    } else if (cmd === 'tick') {
      const res = kernel.act({ type: 'tick' });
      console.log(`Tick #${res.nextState.clock.tickSeq}:`, res.delta.effects.join('; '));
    } else if (cmd === 'act') {
      const rawJson = rest.slice(1).join(' ');
      if (!rawJson) throw new Error('Usage: yongyeon act <json-action>');
      const action = JSON.parse(rawJson);
      const res = kernel.act(action);
      if (!res.ok) {
        console.error('REJECTED:', res.violations);
        process.exitCode = 1;
      } else {
        console.log('COMMITTED:', res.delta);
      }
    } else if (cmd === 'sim') {
      const goal = rest.slice(1).join(' ') || '최적 다음 행동 탐색';
      const sim = kernel.simulate({ goal });
      console.log(`=== What-if Rollout: "${sim.goal}" (base tick #${sim.baseSeq}) ===`);
      for (const ev of sim.evaluations) {
        console.log(`  [${ev.valid ? 'OK' : 'BAD'}] ${ev.label} | score=${ev.driveUtilityScore} | risk=${ev.riskScore} | ${ev.predictedSummary}`);
      }
    } else if (cmd === 'replay') {
      const replayed = kernel.replay();
      const cur = kernel.getState();
      const match = JSON.stringify(replayed?.clock?.tickSeq) === JSON.stringify(cur.clock.tickSeq);
      console.log(`Replay tick=${replayed?.clock?.tickSeq}, Live tick=${cur.clock.tickSeq}, Match=${match}`);
      if (!match) process.exitCode = 1;
    } else {
      console.log('Usage: yongyeon <inspect|tick|act <json>|sim [goal]|replay|serve [--port 3299] [--db path]>');
    }
  } finally {
    kernel.close();
  }
}

main().catch((err) => {
  console.error('Yongyeon CLI error:', err?.message || err);
  process.exit(1);
});

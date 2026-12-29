// apps/yongyeon/src/cli/world.js
// CLI subcommands operating directly on YongyeonKernel: inspect, tick, act, sim, quests, backup, passport-issue, replay.

import fs from 'node:fs';
import { YongyeonKernel } from '../kernel/world-kernel.js';
import { buildWorldObservationDigest, estimateApproxTokens } from '../embodiment/mapper.js';
import { createPassportAuthority } from '../peers/passport.js';

export function renderAsciiMap(state) {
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

export function printInspect(kernel) {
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

export async function handleWorldCommand({ cmd, flags, rest, dbPath }) {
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
    } else if (cmd === 'quests') {
      if (flags.add) {
        const res = kernel.act({
          type: 'create_quest',
          actorId: 'user',
          title: String(flags.add),
          zoneId: flags.zone ? String(flags.zone) : 'craft',
          rewardRelic: flags.reward ? String(flags.reward) : undefined,
        });
        if (!res.ok) {
          console.error('REJECTED:', res.violations);
          process.exitCode = 1;
        } else {
          const q = res.nextState.quests[0];
          console.log(`CREATED: ${q.id} [${q.zoneId}] ${q.title}`);
        }
      } else {
        const qs = kernel.getState().quests || [];
        if (qs.length === 0) {
          console.log('No quests yet. Use --add "Title" --zone craft [--reward "Relic"].');
        } else {
          for (const q of qs) {
            console.log(`  • ${q.id.padEnd(10)} [${q.status.padEnd(11)}] ${String(q.progress).padStart(3)}% @ ${q.zoneId.padEnd(11)} ${q.title}`);
          }
        }
      }
    } else if (cmd === 'backup') {
      const st = kernel.getState();
      const backup = {
        schema: 'yongyeon.backup.v1',
        exportedAt: new Date().toISOString(),
        worldId: st.worldId,
        tickSeq: st.clock.tickSeq,
        atmosphere: st.atmosphere,
        entities: st.entities.map((e) => ({
          id: e.id,
          kind: e.kind,
          name: e.name,
          zoneId: e.zoneId,
          provenance: e.provenance || null,
        })),
        relics: st.objects.filter((o) => o.kind === 'relic'),
        quests: st.quests || [],
        whiteboard: st.whiteboard || [],
        collabLog: st.collabLog || [],
        rolloutTraces: kernel.listRolloutTraces(50),
      };
      const serialized = JSON.stringify(backup, null, 2);
      if (flags.out) {
        fs.writeFileSync(String(flags.out), serialized, 'utf8');
        console.log(`✅ Backup written to ${flags.out} (tick #${backup.tickSeq})`);
      } else {
        console.log(serialized);
      }
    } else if (cmd === 'passport-issue') {
      const authority = createPassportAuthority({ store: kernel.store });
      const issued = authority.issuePassport({
        guestName: flags.guest ? String(flags.guest) : '방문객',
        note: flags.note ? String(flags.note) : '',
        ttlMinutes: flags.ttl ? Number(flags.ttl) : 60,
      });
      console.log(JSON.stringify(issued.capsule, null, 2));
    } else if (cmd === 'replay') {
      if (flags.seq !== undefined) {
        const targetSeq = Math.max(0, Number(flags.seq) || 0);
        const replayed = kernel.replay(targetSeq);
        if (!replayed) {
          console.error(`No snapshot available for seq=${targetSeq}`);
          process.exitCode = 1;
        } else {
          console.log(renderAsciiMap(replayed));
          console.log(`Replayed tick=${replayed.clock.tickSeq} (requested=${targetSeq})`);
        }
      } else {
        const replayed = kernel.replay();
        const cur = kernel.getState();
        const match = JSON.stringify(replayed?.clock?.tickSeq) === JSON.stringify(cur.clock.tickSeq);
        console.log(`Replay tick=${replayed?.clock?.tickSeq}, Live tick=${cur.clock.tickSeq}, Match=${match}`);
        if (!match) process.exitCode = 1;
      }
    } else {
      console.log('Usage: yongyeon <inspect|tick|act <json>|sim [goal]|replay [--seq N]|quests [--add title --zone id --reward title]|backup [--out file]|passport-issue [--guest name --ttl min]|serve [--port 3299] [--db path]|mcp [--url ...]|mcp-install --client claude|cursor|codex [--bot-id id] [--dry-run]|avatar-catalog [--source osa|all] [--collection id]|avatar-setup [--source forge|osa|local] [--input path]|avatar-status|avatar-reset|mod <validate|inspect|pack> <path>>');
    }
  } finally {
    kernel.close();
  }
}

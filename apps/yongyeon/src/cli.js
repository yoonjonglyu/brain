#!/usr/bin/env node
// apps/yongyeon/src/cli.js
// Headless CLI inspector & server launcher for Yongyeon (龍淵).

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { YongyeonKernel } from './kernel/world-kernel.js';
import { createYongyeonServer } from './server/http-server.js';
import { buildWorldObservationDigest, estimateApproxTokens } from './embodiment/mapper.js';
import { resolveDefaultYongyeonDbPath } from './store/sqlite-store.js';
import { createYongyeonMcpServer } from './mcp/mcp-server.js';
import { createPassportAuthority } from './peers/passport.js';
import { inspectModPackage, packModDirectory } from './mods/package-reader.js';
import { ModStore } from './mods/store.js';
import { ModRegistry } from './mods/registry.js';
import { ModCatalogService } from './mods/catalog.js';
import { createOwnerAuth, deriveModCatalogSigningSecret } from './mods/owner-auth.js';
import { scaffoldModProject } from './mods/scaffold.js';
import {
  CURATED_CC0_SOURCES,
  DISALLOWED_LICENSE_NOTES,
  downloadAvatarBinary,
  fetchOsaCc0Collections,
  fetchOsaCollectionAvatars,
  installCc0AvatarBinary,
} from './avatars/cc0-catalog.js';

const CLI_DIR = path.dirname(fileURLToPath(import.meta.url));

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
  const avatarsDir = path.join(path.dirname(path.resolve(dbPath)), 'avatars');
  const avatarMetaPath = path.join(avatarsDir, 'avatar.meta.json');

  if (cmd === 'mod') {
    const sub = (rest[1] || 'list').toLowerCase();
    const target = rest[2];
    const offlineSubs = ['init', 'validate', 'inspect', 'pack'];
    const storeSubs = ['list', 'install', 'enable', 'disable', 'rollback', 'remove', 'catalog', 'unlock', 'refund'];
    if (!offlineSubs.includes(sub) && !storeSubs.includes(sub)) {
      console.log('Usage: yongyeon mod init <target-dir> [--id ns.slug] [--license cc0|cc-by|mit|commercial] [--author name] [--title text] [--force] [--json]');
      console.log('       yongyeon mod <validate|inspect> <dir-or-.yymod> [--json]');
      console.log('       yongyeon mod pack <source-dir> [out.yymod] [--json]');
      console.log('       yongyeon mod list [--db path] [--json]');
      console.log('       yongyeon mod install <dir-or-.yymod> [--allow-unsigned] [--dry-run] [--json]');
      console.log('       yongyeon mod <enable|disable|rollback|remove> <modId> [--purge-state] [--dry-run] [--json]');
      console.log('       yongyeon mod <catalog|unlock|refund> [sku] [--order-id id] [--json]');
      process.exitCode = 1;
      return;
    }
    try {
      if (offlineSubs.includes(sub)) {
        if (!target) {
          console.error(`Missing target path for 'yongyeon mod ${sub}'`);
          process.exitCode = 1;
          return;
        }
        if (sub === 'init') {
          const created = scaffoldModProject({
            targetDir: target,
            modId: flags.id ? String(flags.id) : null,
            titleKo: flags.title ? String(flags.title) : null,
            titleEn: flags['title-en'] ? String(flags['title-en']) : null,
            author: flags.author ? String(flags.author) : 'Creator',
            license: flags.license ? String(flags.license) : 'cc0',
            force: Boolean(flags.force),
          });
          if (flags.json) {
            console.log(JSON.stringify(created, null, 2));
          } else {
            console.log(`✨ Scaffolded mod ${created.modId} (${created.license}) -> ${created.dir}`);
            console.log(`   Next: yongyeon mod validate "${created.dir}" && yongyeon mod pack "${created.dir}"`);
          }
          return;
        }
        if (sub === 'pack') {
          const outArg = rest[3] || (flags.out ? String(flags.out) : undefined);
          const packed = packModDirectory(target, outArg);
          if (flags.json) {
            console.log(JSON.stringify(packed, null, 2));
          } else {
            console.log(`✅ Packed ${packed.manifest.id}@${packed.manifest.version} -> ${packed.outPath}`);
            console.log(`   Bytes: ${packed.bytes} | Digest: ${packed.packDigest}`);
            console.log(`   Capabilities: ${packed.manifest.capabilities.join(', ')}`);
          }
          return;
        }
        const inspected = inspectModPackage(target, {
          trustTier: flags.tier ? String(flags.tier) : 'local_unsigned',
        });
        if (flags.json) {
          console.log(JSON.stringify({
            ok: inspected.ok,
            packDigest: inspected.packDigest,
            trustTier: inspected.trustTier,
            preview: inspected.preview,
            manifest: inspected.manifest,
          }, null, 2));
        } else if (sub === 'validate') {
          console.log(`✅ Valid mod: ${inspected.manifest.id}@${inspected.manifest.version} (${inspected.packDigest.slice(0, 12)}…)`);
          console.log(`   License: ${inspected.manifest.license.content} | Files: ${inspected.manifest.files.length}`);
        } else {
          const m = inspected.manifest;
          const p = inspected.preview;
          const add = p.additions || {};
          console.log(`📦 ${m.title.ko} / ${m.title.en} (${m.id}@${m.version})`);
          console.log(`   Author: ${m.author} | License: ${p.license} | Trust: ${p.trustTier}`);
          console.log(`   Digest: ${inspected.packDigest}`);
          console.log(`   Summary: zones=${add.zones || 0}, objects=${add.objects || 0}, npcs=${add.npcs || 0}, quests=${add.quests || 0}, dialogues=${add.dialogues || 0}, avatars=${add.avatars || 0}`);
          console.log('   Capabilities:');
          for (const c of p.capabilities) {
            console.log(`     • [${c.risk}] ${c.id} — ${c.label?.ko || c.label?.en || c.id}`);
          }
          if (p.warnings?.length) {
            console.log('   Warnings:');
            for (const w of p.warnings) {
              console.log(`     • [${w.code}] ${w.ko || w.en || w.code}`);
            }
          }
        }
        return;
      }

      const modKernel = new YongyeonKernel({ dbPath });
      try {
        const modStore = new ModStore({ db: modKernel.store.db, dbPath });
        const registry = new ModRegistry({
          modStore,
          getWorldContext: () => {
            const st = modKernel.getState();
            return { worldId: st.worldId || 'default', worldSeq: st.clock?.tickSeq || 0 };
          },
        });
        const dryRun = Boolean(flags['dry-run']);
        if (sub === 'list') {
          const listed = registry.list();
          if (flags.json) {
            console.log(JSON.stringify(listed, null, 2));
          } else if (listed.mods.length === 0) {
            console.log('No mods installed yet. Try: yongyeon mod install apps/yongyeon/examples/mods/moon-garden --allow-unsigned');
          } else {
            for (const m of listed.mods) {
              console.log(`  • ${m.modId}@${m.version} [${m.enabled ? 'ENABLED' : 'INSTALLED'}] (${m.license.content}, ${m.trustTier})`);
            }
          }
        } else if (sub === 'install') {
          if (!target) throw new Error('Usage: yongyeon mod install <dir-or-.yymod> [--allow-unsigned] [--dry-run]');
          if (dryRun) {
            const prev = registry.inspect({ packPath: target, trustTier: flags.tier ? String(flags.tier) : 'local_unsigned' });
            console.log(flags.json ? JSON.stringify({ dryRun: true, ...prev }, null, 2) : `🧪 [dry-run] Would install ${prev.manifest.id}@${prev.manifest.version} (${prev.packDigest.slice(0, 12)}…)`);
          } else {
            const res = registry.install({
              packPath: target,
              allowUnsigned: Boolean(flags['allow-unsigned']),
              trustTier: flags.tier ? String(flags.tier) : 'local_unsigned',
            });
            console.log(flags.json ? JSON.stringify(res, null, 2) : `✅ Installed ${res.modId}@${res.version} (disabled by default; run 'yongyeon mod enable ${res.modId}')`);
          }
        } else if (sub === 'enable') {
          if (!target) throw new Error('Usage: yongyeon mod enable <modId>');
          if (dryRun) {
            console.log(JSON.stringify({ dryRun: true, action: 'enable', modId: target }));
          } else {
            const res = registry.enable(target);
            console.log(flags.json ? JSON.stringify(res, null, 2) : `✅ Enabled ${res.modId}@${res.version} (worldSeq=${res.worldSeq})`);
          }
        } else if (sub === 'disable') {
          if (!target) throw new Error('Usage: yongyeon mod disable <modId>');
          if (dryRun) {
            console.log(JSON.stringify({ dryRun: true, action: 'disable', modId: target }));
          } else {
            const res = registry.disable(target);
            console.log(flags.json ? JSON.stringify(res, null, 2) : `⏸️ Disabled ${res.modId}@${res.version} (state preserved)`);
          }
        } else if (sub === 'rollback') {
          if (!target) throw new Error('Usage: yongyeon mod rollback <modId>');
          if (dryRun) {
            console.log(JSON.stringify({ dryRun: true, action: 'rollback', modId: target }));
          } else {
            const res = registry.rollback(target);
            console.log(flags.json ? JSON.stringify(res, null, 2) : `↩️ Rolled back ${res.modId} -> ${res.toVersion}`);
          }
        } else if (sub === 'remove') {
          if (!target) throw new Error('Usage: yongyeon mod remove <modId> [--purge-state]');
          if (dryRun) {
            console.log(JSON.stringify({ dryRun: true, action: 'remove', modId: target, purgeState: Boolean(flags['purge-state']) }));
          } else {
            const res = registry.remove(target, { purgeState: Boolean(flags['purge-state']) });
            console.log(flags.json ? JSON.stringify(res, null, 2) : `🗑️ Removed ${res.modId} (gcBlobs=${res.gcRemovedBlobs}, purgeState=${res.purgeState})`);
          }
        } else if (sub === 'catalog') {
          const catalog = new ModCatalogService({
            db: modKernel.store.db, modRegistry: registry, modStore,
            signingSecret: deriveModCatalogSigningSecret(createOwnerAuth({ dbPath })),
          });
          const listed = catalog.listCatalog();
          if (flags.json) {
            console.log(JSON.stringify(listed, null, 2));
          } else {
            for (const item of listed.items) {
              console.log(`  • ${item.sku} -> ${item.modId}@${item.version} [${item.pricingTier.toUpperCase()} / ${item.entitlementStatus.toUpperCase()}] (${item.license})`);
            }
          }
        } else if (sub === 'unlock') {
          if (!target) throw new Error('Usage: yongyeon mod unlock <sku> [--order-id <id>]');
          const catalog = new ModCatalogService({
            db: modKernel.store.db, modRegistry: registry, modStore,
            signingSecret: deriveModCatalogSigningSecret(createOwnerAuth({ dbPath })),
          });
          const res = catalog.unlock(target, { orderId: flags['order-id'] ? String(flags['order-id']) : null });
          console.log(flags.json ? JSON.stringify(res, null, 2) : `🔓 Unlocked ${res.sku} (order=${res.orderId}, expires=${res.ticket.expiresAt})`);
        } else if (sub === 'refund') {
          if (!target) throw new Error('Usage: yongyeon mod refund <sku>');
          const catalog = new ModCatalogService({
            db: modKernel.store.db, modRegistry: registry, modStore,
            signingSecret: deriveModCatalogSigningSecret(createOwnerAuth({ dbPath })),
          });
          const res = catalog.refund(target);
          console.log(flags.json ? JSON.stringify(res, null, 2) : `↩️ Refunded ${res.sku} (statePreserved=${res.statePreserved}, disabledPin=${Boolean(res.disabledPin)})`);
        }
      } finally {
        modKernel.close();
      }
    } catch (err) {
      const code = err?.code || 'ERR_MOD_UNKNOWN';
      if (flags.json) {
        console.error(JSON.stringify({ ok: false, code, error: err?.message || String(err), details: err?.details || null }, null, 2));
      } else {
        console.error(`❌ [${code}] ${err?.message || err}`);
      }
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'avatar-catalog') {
    const source = String(flags.source || 'all').toLowerCase();
    const limit = flags.limit ? Math.max(1, Math.min(50, Number(flags.limit) || 12)) : 12;
    const payload = {
      curatedSources: CURATED_CC0_SOURCES,
      disallowedTraps: DISALLOWED_LICENSE_NOTES,
      osaCollections: [],
      avatars: [],
    };
    if (source === 'osa' || source === 'all') {
      try {
        const collections = await fetchOsaCc0Collections();
        payload.osaCollections = collections;
        if (flags.collection) {
          const targetCol = collections.find((c) => c.id === String(flags.collection));
          if (!targetCol) {
            throw new Error(`Strict-CC0 collection '${flags.collection}' not found in Open Source Avatars.`);
          }
          payload.avatars = await fetchOsaCollectionAvatars(targetCol, { limit });
        }
      } catch (err) {
        payload.osaError = err?.message || String(err);
      }
    }
    if (flags.json) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log('🐉 Yongyeon Strict-CC0 Avatar Catalog (GPLv3-safe)');
    for (const s of payload.curatedSources) {
      console.log(`  • [${s.id}] ${s.name} (${s.license}) — ${s.role}`);
      console.log(`    ${s.sourceUrl}`);
    }
    if (payload.osaCollections.length > 0) {
      console.log(`\n[Open Source Avatars — Strict CC0 Collections (${payload.osaCollections.length})]`);
      for (const c of payload.osaCollections) {
        console.log(`  • ${c.id.padEnd(26)} ${c.name} (${c.license})`);
      }
    } else if (payload.osaError) {
      console.log(`\n⚠️  OSA live registry unreachable: ${payload.osaError}`);
    }
    if (payload.avatars.length > 0) {
      console.log(`\n[Avatars in ${flags.collection} (showing ${payload.avatars.length})]`);
      for (const a of payload.avatars) {
        console.log(`  • [${a.index}] ${a.name} (${a.format.toUpperCase()}, ${a.license}) -> ${a.id}`);
      }
      console.log(`\nInstall example: yongyeon avatar-setup --source osa --collection ${flags.collection} --index 0`);
    }
    return;
  }

  if (cmd === 'avatar-status') {
    if (fs.existsSync(avatarMetaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(avatarMetaPath, 'utf8'));
        const binPath = path.join(avatarsDir, `aria.${meta.format === 'glb' ? 'glb' : 'vrm'}`);
        if (fs.existsSync(binPath)) {
          const bytes = Number(meta.sizeBytes ?? meta.size ?? fs.statSync(binPath).size);
          const mb = (bytes / (1024 * 1024)).toFixed(2);
          console.log(`✅ Custom avatar installed: ${meta.filename} (${meta.format.toUpperCase()}, ${mb} MB)`);
          if (meta.license || meta.source) {
            console.log(`   License: ${meta.license || 'unspecified'} | Source: ${meta.source || 'local'}`);
          }
          if (meta.sha256) console.log(`   SHA-256: ${meta.sha256.slice(0, 16)}…`);
          if (meta.vrmMeta?.title) console.log(`   VRM Meta: ${meta.vrmMeta.title} (spec ${meta.vrmMeta.specVersion})`);
          console.log(`   File: ${binPath}`);
          console.log(`   Updated: ${meta.uploadedAt}`);
          return;
        }
      } catch {}
    }
    console.log(`ℹ️  Using built-in procedural 3D Aria (no custom VRM/GLB in ${avatarsDir}).`);
    console.log(`   Run \`brain yongyeon avatar-setup\` (forge) or \`brain yongyeon avatar-catalog\` (CC0 VRM registry).`);
    return;
  }

  if (cmd === 'avatar-reset') {
    let removed = 0;
    for (const f of ['aria.vrm', 'aria.glb', 'avatar.meta.json']) {
      const p = path.join(avatarsDir, f);
      if (fs.existsSync(p)) {
        fs.rmSync(p, { force: true });
        removed++;
      }
    }
    console.log(removed > 0 ? `✅ Removed custom avatar (${removed} file(s)). Built-in 3D Aria restored.` : 'ℹ️  No custom avatar to remove.');
    return;
  }

  if (cmd === 'avatar-setup') {
    const source = String(flags.source || 'forge').toLowerCase();
    if (source === 'local') {
      if (!flags.input) {
        console.error('❌ Usage: yongyeon avatar-setup --source local --input <path-to-.vrm-or-.glb> [--license CC0-1.0]');
        process.exitCode = 1;
        return;
      }
      const srcPath = path.resolve(String(flags.input));
      if (!fs.existsSync(srcPath)) {
        console.error(`❌ Avatar file not found: ${srcPath}`);
        process.exitCode = 1;
        return;
      }
      const buf = fs.readFileSync(srcPath);
      const installed = installCc0AvatarBinary({
        buffer: buf,
        filename: path.basename(srcPath),
        avatarsDir,
        license: flags.license ? String(flags.license) : 'CC0-1.0',
        source: 'local',
      });
      console.log(`✅ Installed local CC0 avatar: ${installed.meta.filename} (${(installed.meta.sizeBytes / 1048576).toFixed(2)} MB, sha256=${installed.meta.sha256.slice(0, 12)}…)`);
      if (installed.meta.vrmMeta?.title) {
        console.log(`   VRM Meta: ${installed.meta.vrmMeta.title} (spec ${installed.meta.vrmMeta.specVersion})`);
      }
      console.log('✨ Done! Refresh Yongyeon (http://127.0.0.1:3299) to meet your avatar in 3D.');
      return;
    }
    if (source === 'osa') {
      const collections = await fetchOsaCc0Collections();
      if (collections.length === 0) {
        throw new Error('No strict-CC0 collections available in Open Source Avatars registry.');
      }
      const colId = flags.collection ? String(flags.collection) : collections[0].id;
      const col = collections.find((c) => c.id === colId);
      if (!col) {
        throw new Error(`Strict-CC0 collection '${colId}' not found. Run 'yongyeon avatar-catalog --source osa' first.`);
      }
      const avatars = await fetchOsaCollectionAvatars(col, { limit: 100 });
      const chosen = flags.id
        ? avatars.find((a) => a.id === String(flags.id))
        : avatars[Math.max(0, Number(flags.index || 0) || 0)];
      if (!chosen) {
        throw new Error(`Avatar not found in CC0 collection '${col.id}'.`);
      }
      console.log(`🐉 Downloading CC0 VRM '${chosen.name}' from ${col.name}...`);
      const { buffer, resolvedUrl } = await downloadAvatarBinary([chosen.modelUrl]);
      const installed = installCc0AvatarBinary({
        buffer,
        filename: `${chosen.id}.${chosen.format}`,
        avatarsDir,
        license: chosen.license,
        source: `osa:${col.id}`,
        sourceUrl: resolvedUrl,
      });
      console.log(`✅ Installed ${chosen.name} (${installed.meta.license}, ${(installed.meta.sizeBytes / 1048576).toFixed(2)} MB, sha256=${installed.meta.sha256.slice(0, 12)}…)`);
      console.log('✨ Done! Refresh Yongyeon (http://127.0.0.1:3299) to preview in 3D.');
      return;
    }
    const forgeScript = path.resolve(CLI_DIR, '..', 'scripts', 'build_aria_vrm.py');
    if (!fs.existsSync(forgeScript)) {
      throw new Error(`Aria VRM forge script not found at ${forgeScript}`);
    }
    const candidates = process.platform === 'win32'
      ? [['python'], ['py', '-3'], ['python3']]
      : [['python3'], ['python']];
    let pyCmd = null;
    for (const cand of candidates) {
      const probe = spawnSync(cand[0], [...cand.slice(1), '-c', 'from PIL import Image; print("ok")'], { encoding: 'utf8' });
      if (probe.status === 0 && (probe.stdout || '').includes('ok')) {
        pyCmd = cand;
        break;
      }
    }
    if (!pyCmd) {
      console.error('❌ Python 3 + Pillow (PIL) is required to build the Aria VRM avatar.');
      console.error('   Install Pillow with: pip install pillow');
      console.error('   Or use `yongyeon avatar-setup --source osa` / `--source local --input model.vrm`.');
      process.exitCode = 1;
      return;
    }
    const outVrm = path.join(avatarsDir, 'aria.vrm');
    const args = [...pyCmd.slice(1), forgeScript, '--output', outVrm, '--meta-out', avatarMetaPath];
    if (flags.input) args.push('--input', String(flags.input));
    console.log('🐉 Forging canonical Aria .vrm from CC0 1.0 VRoid Studio sample (Sendagaya_Shibu.vrm)...');
    const res = spawnSync(pyCmd[0], args, { stdio: 'inherit' });
    if (res.status !== 0) {
      process.exitCode = res.status || 1;
      return;
    }
    console.log('✨ Done! Refresh Yongyeon (http://127.0.0.1:3299) to meet Aria in 3D.');
    return;
  }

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

  if (cmd === 'mcp') {
    const mcp = createYongyeonMcpServer({
      baseUrl: flags.url ? String(flags.url) : process.env.YONGYEON_URL || 'http://127.0.0.1:3299',
      botId: flags['bot-id'] ? String(flags['bot-id']) : process.env.YONGYEON_BOT_ID || 'external_bot',
      name: flags.name ? String(flags.name) : undefined,
      role: flags.role ? String(flags.role) : 'assistant',
      trustScope: flags.scope === 'hideout' ? 'hideout' : 'courtyard',
      token: flags.token ? String(flags.token) : process.env.YONGYEON_PEER_TOKEN || '',
    });
    mcp.startStdio();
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
    } else if (cmd === 'mcp-install') {
      const os = await import('node:os');
      const client = String(flags.client || 'claude').toLowerCase();
      const baseUrl = String(flags.url || 'http://127.0.0.1:3299').replace(/\/+$/, '');
      const botId = String(flags['bot-id'] || `${client}_agent`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
      const name = String(flags.name || `${client.toUpperCase()} Agent`);
      const role = String(flags.role || 'builder');
      const scope = flags.scope === 'courtyard' ? 'courtyard' : 'hideout';
      const dryRun = Boolean(flags['dry-run']);

      let token = flags.token ? String(flags.token) : '';
      if (!token && !dryRun) {
        const regRes = await fetch(`${baseUrl}/api/world/peers/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ botId, name, role, adapter: 'mcp', trustScope: scope, zoneId: scope === 'hideout' ? 'craft' : 'courtyard' }),
        });
        const regJson = await regRes.json().catch(() => null);
        if (!regRes.ok || !regJson?.token) {
          throw new Error(`Peer registration failed (${regRes.status}): ${regJson?.error || 'Is Yongyeon server running?'}`);
        }
        token = regJson.token;
      }

      const cliPath = path.resolve(CLI_DIR, 'cli.js');
      const serverKey = `yongyeon-${botId}`;
      const serverEntry = {
        command: 'node',
        args: [cliPath, 'mcp', '--url', baseUrl, '--bot-id', botId, '--name', name, '--scope', scope],
        env: { YONGYEON_PEER_TOKEN: token || '<YOUR_PEER_TOKEN>' },
      };

      const home = os.homedir();
      const targetPath = flags.config
        ? path.resolve(String(flags.config))
        : client === 'claude'
          ? process.platform === 'win32'
            ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
            : process.platform === 'darwin'
              ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
              : path.join(home, '.config', 'Claude', 'claude_desktop_config.json')
          : client === 'cursor'
            ? path.join(home, '.cursor', 'mcp.json')
            : path.join(process.cwd(), '.mcp.json');

      if (dryRun) {
        console.log(`Target config: ${targetPath}`);
        console.log(JSON.stringify({ mcpServers: { [serverKey]: serverEntry } }, null, 2));
        return;
      }

      let existing = {};
      if (fs.existsSync(targetPath)) {
        const raw = fs.readFileSync(targetPath, 'utf8');
        fs.writeFileSync(`${targetPath}.bak`, raw, 'utf8');
        existing = JSON.parse(raw || '{}');
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      const nextConfig = {
        ...existing,
        mcpServers: {
          ...(existing.mcpServers || {}),
          [serverKey]: serverEntry,
        },
      };
      fs.writeFileSync(targetPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf8');
      console.log(`✅ Registered MCP peer '${botId}' (${scope}) in ${targetPath}`);
      if (fs.existsSync(`${targetPath}.bak`)) {
        console.log(`   Backup saved to ${targetPath}.bak`);
      }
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

main().catch((err) => {
  console.error('Yongyeon CLI error:', err?.message || err);
  process.exit(1);
});

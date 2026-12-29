// apps/yongyeon/src/cli/mod.js
// CLI subcommands for `yongyeon mod <init|validate|inspect|pack|list|install|enable|disable|rollback|remove|catalog|unlock|refund>`.

import { YongyeonKernel } from '../kernel/world-kernel.js';
import { inspectModPackage, packModDirectory } from '../mods/package-reader.js';
import { ModStore } from '../mods/store.js';
import { ModRegistry } from '../mods/registry.js';
import { ModCatalogService } from '../mods/catalog.js';
import { createOwnerAuth, deriveModCatalogSigningSecret } from '../mods/owner-auth.js';
import { scaffoldModProject } from '../mods/scaffold.js';

const OFFLINE_SUBS = ['init', 'validate', 'inspect', 'pack'];
const STORE_SUBS = ['list', 'install', 'enable', 'disable', 'rollback', 'remove', 'catalog', 'unlock', 'refund'];

export async function handleModCommand({ flags, rest, dbPath }) {
  const sub = (rest[1] || 'list').toLowerCase();
  const target = rest[2];
  if (!OFFLINE_SUBS.includes(sub) && !STORE_SUBS.includes(sub)) {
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
    if (OFFLINE_SUBS.includes(sub)) {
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
          db: modKernel.store.db,
          modRegistry: registry,
          modStore,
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
          db: modKernel.store.db,
          modRegistry: registry,
          modStore,
          signingSecret: deriveModCatalogSigningSecret(createOwnerAuth({ dbPath })),
        });
        const res = catalog.unlock(target, { orderId: flags['order-id'] ? String(flags['order-id']) : null });
        console.log(flags.json ? JSON.stringify(res, null, 2) : `🔓 Unlocked ${res.sku} (order=${res.orderId}, expires=${res.ticket.expiresAt})`);
      } else if (sub === 'refund') {
        if (!target) throw new Error('Usage: yongyeon mod refund <sku>');
        const catalog = new ModCatalogService({
          db: modKernel.store.db,
          modRegistry: registry,
          modStore,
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
}

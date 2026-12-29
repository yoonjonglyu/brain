// apps/yongyeon/src/cli/avatar.js
// CLI subcommands for `yongyeon avatar-catalog | avatar-status | avatar-reset | avatar-setup`.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CURATED_CC0_SOURCES,
  DISALLOWED_LICENSE_NOTES,
  downloadAvatarBinary,
  fetchOsaCc0Collections,
  fetchOsaCollectionAvatars,
  installCc0AvatarBinary,
} from '../avatars/cc0-catalog.js';

export async function handleAvatarCommand({ cmd, flags, avatarsDir, avatarMetaPath, cliDir }) {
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
    console.log('   Run `brain yongyeon avatar-setup` (forge) or `brain yongyeon avatar-catalog` (CC0 VRM registry).');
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
    const forgeScript = path.resolve(cliDir, '..', 'scripts', 'build_aria_vrm.py');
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
  }
}

// tests/skills/plugin-catalog.test.ts
// Verifies official bundled plugin catalog discovery, self-contained installation, loading, and uninstallation.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import pluginLoader, {
  OFFICIAL_PLUGIN_CATALOG,
  listOfficialPluginCatalog,
  installBundledPlugin,
  uninstallBundledPlugin,
} from '../../src/plugins/index.js';

test('Official plugin catalog lists all 10 bundled plugins and installs/loads self-contained copies cleanly', async () => {
  const tmpPluginsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-plugin-install-'));
  try {
    const catalog = listOfficialPluginCatalog(tmpPluginsDir);
    assert.strictEqual(catalog.length, 10, 'Catalog must expose all 10 official bundled plugins');
    for (const expected of OFFICIAL_PLUGIN_CATALOG) {
      const found = catalog.find((c) => c.name === expected.name);
      assert.ok(found && found.available, `Bundled plugin '${expected.name}' must be available on disk`);
    }

    // Install markdown-vault into isolated temp directory (outside repo node_modules) and load it
    const installRes = installBundledPlugin('markdown-vault', { targetRoot: tmpPluginsDir });
    assert.strictEqual(installRes.success, true);
    assert.ok(installRes.installDir);
    assert.ok(
      fs.existsSync(path.join(installRes.installDir, 'node_modules', '@ryuislabs', 'brain-plugin-sdk', 'index.js')),
      'Installed plugin must vendor @ryuislabs/brain-plugin-sdk for standalone ESM loading'
    );

    const loaded = await pluginLoader.loadFromDirectory(installRes.installDir);
    assert.ok(loaded, 'Installed bundled plugin must load cleanly via PluginLoader');
    assert.strictEqual(loaded.name, 'markdown-vault');
    assert.ok((loaded.tools || []).some((t) => t.name === 'markdown_vault'));

    await pluginLoader.unloadPlugin('markdown-vault');
    const removed = uninstallBundledPlugin('markdown-vault', tmpPluginsDir);
    assert.strictEqual(removed.removed, true);
    assert.strictEqual(fs.existsSync(installRes.installDir), false);

    // Install yongyeon-bridge into isolated temp directory and verify standalone ESM loading
    const yyInstall = installBundledPlugin('yongyeon-bridge', { targetRoot: tmpPluginsDir });
    assert.strictEqual(yyInstall.success, true);
    assert.ok(yyInstall.installDir);
    const yyLoaded = await pluginLoader.loadFromDirectory(yyInstall.installDir);
    assert.ok(yyLoaded, 'Installed yongyeon-bridge plugin must load cleanly via PluginLoader');
    assert.strictEqual(yyLoaded.name, 'yongyeon-bridge');
    assert.ok((yyLoaded.tools || []).some((t) => t.name === 'yongyeon_world'));

    await pluginLoader.unloadPlugin('yongyeon-bridge');
    const yyRemoved = uninstallBundledPlugin('yongyeon-bridge', tmpPluginsDir);
    assert.strictEqual(yyRemoved.removed, true);
    assert.strictEqual(fs.existsSync(yyInstall.installDir), false);
  } finally {
    fs.rmSync(tmpPluginsDir, { recursive: true, force: true });
  }
});

// scripts/test_vampire_game.js
// Automated verification suite for 3D Vampire Survivors and Procedural 3D Assets

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

async function runVampireGameTests() {
  console.log('🧪 [Test] Starting 3D Vampire Survivors & Asset Pipeline test suite...\n');

  const gameDir = path.resolve(__dirname, '../src/web/games/vampire-survivors-3d');
  const assetDir = path.join(gameDir, 'assets');

  // Test 1: Check 3D Asset Manifest & Files
  console.log('  🔍 1. Verifying 3D Asset Pipeline outputs...');
  const manifestPath = path.join(assetDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(manifest.models, 'Manifest must have models declared');

  const expectedModels = [
    'hero_hunter',
    'monster_bat',
    'monster_skeleton',
    'boss_dracula',
    'prop_gravestone',
    'drop_gem'
  ];

  for (const modelKey of expectedModels) {
    const jsonFile = path.join(assetDir, `${modelKey}.json`);
    const objFile = path.join(assetDir, `${modelKey}.obj`);

    assert.ok(fs.existsSync(jsonFile), `JSON 3D mesh must exist: ${modelKey}.json`);
    assert.ok(fs.existsSync(objFile), `Wavefront OBJ must exist: ${modelKey}.obj`);

    const meshData = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
    assert.ok(Array.isArray(meshData.vertices) && meshData.vertices.length > 0, `${modelKey} must have vertices`);
    assert.ok(Array.isArray(meshData.faces) && meshData.faces.length > 0, `${modelKey} must have faces`);

    console.log(`    ✅ Model [${modelKey}]: ${meshData.vertices.length} vertices, ${meshData.faces.length} faces`);
  }

  // Test 2: Check Web Game Source Files
  console.log('\n  🎮 2. Verifying Game Client Source Files...');
  const indexPath = path.join(gameDir, 'index.html');
  const cssPath = path.join(gameDir, 'style.css');
  const jsPath = path.join(gameDir, 'game.js');

  assert.ok(fs.existsSync(indexPath), 'index.html must exist');
  assert.ok(fs.existsSync(cssPath), 'style.css must exist');
  assert.ok(fs.existsSync(jsPath), 'game.js must exist');

  const htmlContent = fs.readFileSync(indexPath, 'utf8');
  assert.ok(htmlContent.includes('three.min.js'), 'HTML must include Three.js');
  assert.ok(htmlContent.includes('id="levelup-modal"'), 'HTML must have levelup-modal');
  assert.ok(htmlContent.includes('id="boss-hud"'), 'HTML must have boss-hud');
  console.log('    ✅ index.html DOM structure verified');

  const jsContent = fs.readFileSync(jsPath, 'utf8');
  assert.ok(jsContent.includes('class SoundEngine'), 'game.js must contain procedural SoundEngine');
  assert.ok(jsContent.includes('class VampireGame'), 'game.js must contain VampireGame engine');
  assert.ok(jsContent.includes('fireWhip'), 'game.js must implement Holy Whip weapon');
  assert.ok(jsContent.includes('spawnDraculaBoss'), 'game.js must implement Dracula boss wave');
  console.log('    ✅ game.js logic & procedural audio synthesizer verified');

  // Test 3: Server HTTP Route Verification for /game
  console.log('\n  🌐 3. Verifying Server /game endpoint routing...');
  const BrainServer = require('../src/server');
  const testPort = 3099;
  const serverInstance = new BrainServer(testPort);

  // Bind server mock for static check without full LLM initialization
  const dummyServer = http.createServer((req, res) => {
    serverInstance.handleStatic(req, res, req.url.split('?')[0]);
  });

  await new Promise((resolve) => dummyServer.listen(testPort, resolve));

  async function fetchRoute(routePath) {
    return new Promise((resolve, reject) => {
      http.get(`http://localhost:${testPort}${routePath}`, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        res.on('error', reject);
      });
    });
  }

  try {
    // Check /game redirect
    const gameRedirectRes = await fetchRoute('/game');
    assert.strictEqual(gameRedirectRes.status, 301, '/game must redirect with 301');
    assert.strictEqual(gameRedirectRes.headers.location, '/game/', 'Redirect location must be /game/');
    console.log('    ✅ GET /game -> 301 Redirect to /game/');

    // Check /game/
    const gameRes = await fetchRoute('/game/');
    assert.strictEqual(gameRes.status, 200, '/game/ must return 200 OK');
    assert.ok(gameRes.body.includes('BRAIN VAMPIRE SURVIVORS'), '/game/ must serve game HTML');
    console.log('    ✅ GET /game/ -> 200 OK (Served HTML)');

    // Check /game/game.js
    const jsRes = await fetchRoute('/game/game.js');
    assert.strictEqual(jsRes.status, 200, '/game/game.js must return 200 OK');
    assert.ok(jsRes.body.includes('class VampireGame'), 'Must serve game.js');
    console.log('    ✅ GET /game/game.js -> 200 OK (Served JS)');

    // Check /game/assets/manifest.json
    const manifestRes = await fetchRoute('/game/assets/manifest.json');
    assert.strictEqual(manifestRes.status, 200, '/game/assets/manifest.json must return 200 OK');
    const parsedManifest = JSON.parse(manifestRes.body);
    assert.ok(parsedManifest.models.hero_hunter, 'Manifest content served cleanly');
    console.log('    ✅ GET /game/assets/manifest.json -> 200 OK (Served 3D Manifest)');
  } finally {
    dummyServer.close();
  }

  console.log('\n🎉 [Success] All 3D Vampire Survivors tests passed cleanly!\n');
  process.exit(0);
}

runVampireGameTests().catch((err) => {
  console.error('❌ [Failure] 3D Vampire Survivors test failed:', err);
  process.exit(1);
});

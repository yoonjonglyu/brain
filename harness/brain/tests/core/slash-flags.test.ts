// tests/core/slash-flags.test.ts
// Regression tests verifying FlagParser boolean flags and ctx.flags forwarding across slash commands

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test, { after, before } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-slash-flags-'));
const prevTestRun = process.env.BRAIN_TEST_RUN;
const prevDataDir = process.env.BRAIN_DATA_DIR;

process.env.BRAIN_TEST_RUN = '1';
process.env.BRAIN_DATA_DIR = tmpDir;

const { default: FlagParser } = await import('../../src/infra/flag-parser.js');
const { default: runner } = await import('../../src/core/engine/runner.js');
await import('../../src/commands/index.js');
const { executeSlashCommand } = await import('../../src/core/engine/slash-commands.js');
const { default: stateManager } = await import('../../src/infra/state/index.js');
const { default: orchestrator } = await import('../../src/core/skills/orchestrator.js');
const { default: pathGuard } = await import('../../src/guards/path-guard.js');
const { default: dollManager } = await import('../../src/modules/dolls/index.js');
const { default: profileMemory } = await import('../../src/core/memory/profile-memory.js');
const { parseToolCall } = await import('../../src/protocol/parser.js');
const { default: outputInterceptor } = await import('../../src/guards/output-interceptor.js');
const { closeAllSqliteDatabases } = await import('../../src/infra/sqlite.js');

let session: any;

before(async () => {
  await runner.initialize();
  session = stateManager.initSession('test-slash-flags');
  orchestrator.bindProfile(session, 'developer');
});

after(() => {
  try {
    dollManager.store?.close?.();
  } catch {}
  try {
    closeAllSqliteDatabases();
  } catch {}
  if (prevTestRun === undefined) delete process.env.BRAIN_TEST_RUN;
  else process.env.BRAIN_TEST_RUN = prevTestRun;
  if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
  else process.env.BRAIN_DATA_DIR = prevDataDir;
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test('FlagParser preserves positional args after boolean slash flags (--wt, --apply)', () => {
  const parsedCouncil = FlagParser.parse('/council --profiles=architect,reviewer --rounds=2 --wt Fix bugs');
  assert.strictEqual(parsedCouncil.flags.profiles, 'architect,reviewer');
  assert.strictEqual(parsedCouncil.flags.rounds, 2);
  assert.strictEqual(parsedCouncil.flags.wt, true);
  assert.ok(parsedCouncil.args.includes('Fix'));
  assert.ok(parsedCouncil.args.includes('bugs'));

  const parsedRsi = FlagParser.parse('/rsi reconcile --apply origin/main');
  assert.strictEqual(parsedRsi.flags.apply, true);
  assert.ok(parsedRsi.args.includes('origin/main'));
});

test('/doll --help and /doll heartbeat --dry-run honor ctx.flags cleanly', async () => {
  const helpRes = await executeSlashCommand(runner, session, '/doll --help');
  assert.ok(helpRes?.output?.includes('/doll heartbeat'), `Expected Doll help output, got:\n${helpRes?.output}`);

  const initRes = await executeSlashCommand(runner, session, '/doll init Aria');
  assert.ok(initRes?.output?.includes('Aria'));

  const dryRes = await executeSlashCommand(runner, session, '/doll heartbeat --dry-run');
  assert.ok(
    dryRes?.output?.includes('Doll Heartbeat Dry-Run'),
    `Expected dry-run output, got:\n${dryRes?.output}`
  );
});

test('/memory atoms add honors --slot, --due, and --imp flags via ctx.flags', async () => {
  const addRes = await executeSlashCommand(
    runner,
    session,
    '/memory atoms add commitment Ship release --slot=rel-v2 --due=2026-12-31 --imp=5'
  );
  const out = String(addRes?.output || '');
  assert.ok(out.includes('(commitment:rel-v2)'), `Expected commitment:rel-v2, got:\n${out}`);
  assert.ok(out.includes('[due: 2026-12-31'), `Expected [due: 2026-12-31..., got:\n${out}`);

  const idMatch = out.match(/\b(atm-[a-z0-9-]+)\b/i);
  if (idMatch) {
    profileMemory.deleteAtom(idMatch[1]);
  }
});

test('/ingest honors --scope and --domain flags via ctx.flags', async () => {
  const mdFile = path.join(tmpDir, 'flag-ingest-sample.md');
  fs.writeFileSync(
    mdFile,
    '# Sample Rulebook\n- Always log trace headers on outbound HTTP calls.\n',
    'utf8'
  );

  const prevWs = pathGuard.getExplicitWorkspaceRoot?.() || pathGuard.getWorkspaceRoot();
  pathGuard.setWorkspaceRoot(tmpDir);
  try {
    const ingRes = await executeSlashCommand(
      runner,
      session,
      `/ingest "${mdFile}" --scope=test-scope --domain=test-domain`
    );
    const out = String(ingRes?.output || '');
    assert.ok(
      out.includes('Scope: test-scope') && out.includes('Domain: test-domain'),
      `Expected Scope: test-scope and Domain: test-domain, got:\n${out}`
    );
  } finally {
    pathGuard.setWorkspaceRoot(prevWs);
  }
});

test('/sandbox test preserves command flags (-e) from rawInput', async () => {
  const sbRes = await executeSlashCommand(
    runner,
    session,
    '/sandbox test node -e "console.log(\'SANDBOX_FLAG_OK\')"'
  );
  const out = String(sbRes?.output || '');
  assert.ok(out.includes('SUCCESS'), `Expected SUCCESS, got:\n${out}`);
  assert.ok(out.includes('Exit Code:   0'), `Expected Exit Code 0, got:\n${out}`);
  assert.ok(out.includes('SANDBOX_FLAG_OK'), `Expected SANDBOX_FLAG_OK, got:\n${out}`);
});

test('parseToolCall and outputInterceptor block forbidden commands in both XML-nested and JSON <args>', () => {
  const xmlNested = '<skill>shell</skill><skillName>executeCommandAsync</skillName><args><command>rm -rf /</command></args>';
  const parsedXml = parseToolCall(xmlNested);
  assert.strictEqual(parsedXml.args.command, 'rm -rf /');

  const jsonArgs = '<skill>shell</skill><skillName>executeCommandAsync</skillName><args>{"command":"rm -rf /"}</args>';
  const parsedJson = parseToolCall(jsonArgs);
  assert.strictEqual(parsedJson.args.command, 'rm -rf /');

  const xmlIntercept = outputInterceptor.intercept(`<agent_response><thought>t</thought><tool_call>${xmlNested}</tool_call></agent_response>`, 'developer');
  assert.strictEqual(xmlIntercept.isValid, false);
  assert.ok(xmlIntercept.reason?.includes('Forbidden command'), `Unexpected reason: ${xmlIntercept.reason}`);

  const jsonIntercept = outputInterceptor.intercept(`<agent_response><thought>t</thought><tool_call>${jsonArgs}</tool_call></agent_response>`, 'developer');
  assert.strictEqual(jsonIntercept.isValid, false);
  assert.ok(jsonIntercept.reason?.includes('Forbidden command'), `Unexpected reason: ${jsonIntercept.reason}`);
});

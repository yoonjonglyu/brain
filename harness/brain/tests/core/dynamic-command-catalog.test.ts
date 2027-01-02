import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../src/composition/bootstrap.js';
import { commandRegistry } from '../../src/commands/index.js';
import { executeSlashCommand } from '../../src/core/engine/slash-commands.js';
import { tokenizeStructuredArguments, serializeStructuredArguments } from '../../src/kernel/command-arguments.js';
import { renderDeckHelp, resolveDeckSubcommand } from '../../src/commands/deck.js';
import { defaultActionDeck } from '../../src/modules/action-deck/index.js';
import { canRunSlashCommand } from '../../src/guards/rbac.js';
import { CommandHandler } from '../../src/cli/cli-handlers.js';

const session = { sessionId: 'catalog-fixture', context: { locale: 'en' } } as any;
const local = { actorId: 'local-owner', ownerId: 'local-owner', role: 'owner', transport: 'cli' } as const;
const command = (input: string) => executeSlashCommand({}, session, input);

test('live registry projects help, aliases and CLI map without invoking handlers', async () => {
  let calls = 0;
  const cli = new CommandHandler();
  commandRegistry.register({
    name: 'catalog-fixture', aliases: ['catalogalias'], category: 'plugin',
    description: 'Dynamic fixture', descriptionKo: '동적 명령', usage: '<arg>',
    renderHelp: () => 'Fixture detailed help',
    execute: async () => { calls++; return { output: 'fixture', stats: { apiCalls: 0, tokens: 0 } }; },
  }, false, 'fixture-plugin');
  try {
    assert.match((await command('/help'))!.output!, /catalog-fixture/);
    assert.equal((await command('/help catalogalias'))!.output, 'Fixture detailed help');
    assert.ok(cli.commands['/catalogalias']);
    assert.equal(commandRegistry.getOwner('catalogalias'), 'fixture-plugin');
    assert.equal(commandRegistry.unregister('catalog-fixture', 'wrong-owner'), false);
    assert.equal(calls, 0);
    assert.equal((await command('/catalogalias'))!.output, 'fixture');
    assert.equal(calls, 1);
  } finally { commandRegistry.unregister('catalog-fixture', 'fixture-plugin'); }
  assert.doesNotMatch((await command('/help'))!.output!, /catalog-fixture/);
  assert.equal(cli.commands['/catalogalias'], undefined);
  assert.match(commandRegistry.generateHelpText('brain '), /brain deck/);
  assert.match((await command('/help deck'))!.output!, /\/deck register/);
  const ko = await executeSlashCommand({}, { sessionId: 'ko-fixture', context: { locale: 'ko' } } as any, '/help deck');
  assert.match(ko!.output!, /타입 기반 액션 등록/);
  assert.match(ko!.output!, /\/deck register <slug> <handlerId>/);
  const koHandlers = await executeSlashCommand({}, { sessionId: 'ko-handler-fixture', context: { locale: 'ko' } } as any, '/deck handlers');
  assert.match(koHandlers!.output!, /실행 플랫폼/);
  assert.match(koHandlers!.output!, /builtin.read.system-status/);

});

test('structured arguments round trip JSON, quotes, bracket tags, paths and spaces', () => {
  const args = ['register', 'slug', '--input', JSON.stringify({ x: '"quoted" [plan]', path: 'E:\\withc\\Documents' }), '--label', "a b's", '', '--enable=false'];
  assert.deepEqual(tokenizeStructuredArguments(serializeStructuredArguments(args)), args);
  assert.throws(() => tokenizeStructuredArguments('"unterminated'));
});

test('local deck command ingress preserves flags, JSON, revision and idempotency; malformed options never mutate', async () => {
  const slug = 'cmd-fixture';
  const before = defaultActionDeck.listActions(local, { includeRevoked: true });
  assert.ok(before.ok);
  assert.match((await command("/deck register must-not-exist builtin.read.system-status --bogus"))!.output!, /INVALID_INPUT/);
  assert.match((await command("/deck register must-not-exist builtin.read.system-status --input '{bad}'"))!.output!, /INVALID_INPUT/);
  const after = defaultActionDeck.listActions(local, { includeRevoked: true });
  assert.ok(after.ok);
  assert.equal(after.data.length, before.data.length);
  const input = { note: 'literal [plan] and "quotes"', path: 'E:\\withc\\Documents' };
  const argv = ['register', slug, 'builtin.read.system-status', '--input', JSON.stringify(input), '--label', 'Fixture label', '--enable=false'];
  assert.match((await command('/deck ' + serializeStructuredArguments(argv)))!.output!, /state=draft/);
  const action = defaultActionDeck.getAction(local, slug);
  assert.ok(action.ok);
  assert.deepEqual(action.data.input, input);
  assert.equal(action.data.display.label, 'Fixture label');
  assert.match((await command('/deck enable ' + slug))!.output!, /enabled/);
  assert.match((await command('/deck run ' + slug + ' --rev 999'))!.output!, /REVISION_CONFLICT/);
  assert.match((await command('/deck run ' + slug + ' --rev 1 --key fixture-key'))!.output!, /succeeded/);
  assert.match((await command('/deck run ' + slug + ' --rev 1 --key fixture-key'))!.output!, /deduped/);
  assert.match((await command('/deck revoke ' + slug))!.output!, /revoked/);
});

test('remote deck catalog and scoped binding cannot grant lifecycle/execution authority', async () => {
  assert.equal(resolveDeckSubcommand('open', 'remote')?.name, 'panel');
  assert.equal(resolveDeckSubcommand('revoke', 'remote')?.allowed, false);
  assert.equal(resolveDeckSubcommand('assist', 'remote')?.allowed, false);
  assert.doesNotMatch(renderDeckHelp('remote'), /\/deck (register|run|bind|assist)/);
  assert.match(renderDeckHelp('local'), /\/deck assist/);
  const other = { sessionId: 'telegram-channel', context: { _senderId: 'remote', _senderRole: 'owner' } } as any;
  assert.match((await executeSlashCommand({}, other, '/deck register forbidden builtin.read.system-status --enable'))!.output!, /PERMISSION_DENIED/);
  const a = defaultActionDeck.registerAction(local, { slug: 'scoped-a', handlerId: 'builtin.read.system-status', enableImmediately: true });
  const b = defaultActionDeck.registerAction(local, { slug: 'scoped-b', handlerId: 'builtin.read.system-status', enableImmediately: true });
  assert.ok(a.ok && b.ok);
  const binding = defaultActionDeck.bindActor(local, { actorId: 'scope-test', transport: 'telegram', channelId: 'chan', allowedRole: 'admin', actionId: 'scoped-a' });
  assert.ok(binding.ok);
  assert.equal(binding.data.actionId, a.data.id);
  const actor = { actorId: 'scope-test', transport: 'telegram', channelId: 'chan', role: 'admin' } as const;
  const list = defaultActionDeck.listActions(actor);
  assert.ok(list.ok);
  assert.deepEqual(list.data.map(item => item.id), [a.data.id]);
  assert.equal((await defaultActionDeck.invoke(actor, { actionId: b.data.id })).ok, false);
  assert.equal(defaultActionDeck.bindActor(actor, { actorId: 'other', transport: 'telegram', allowedRole: 'admin' }).ok, false);
  assert.equal(canRunSlashCommand('operator', '/preset 1'), false);
  assert.equal(canRunSlashCommand('operator', '/desktop@BrainBot status'), false);
});

test('approved invocations reject runtime input drift and changed handler versions before executing', async () => {
  let calls = 0;
  const handler = (version: string) => ({
    descriptor: { id: 'builtin.read.version-fixture', version, category: 'builtin.read' as const, executionKind: 'direct' as const,
      description: 'Fixture', riskTier: 1 as const, defaultTimeoutMs: 1000 },
    async execute() { calls++; return { summary: 'fixture' }; },
  });
  defaultActionDeck.registerHandler(handler('1'));
  const registered = defaultActionDeck.registerAction(local, { slug: 'version-fixture', handlerId: 'builtin.read.version-fixture', input: { value: 'approved' }, approvalMode: 'always_confirm', enableImmediately: true });
  assert.ok(registered.ok);
  const drift = await defaultActionDeck.invoke(local, { actionId: 'version-fixture', input: { value: 'different' } });
  assert.equal(drift.ok, false);
  const pending = await defaultActionDeck.invoke(local, { actionId: 'version-fixture' });
  assert.ok(pending.ok && pending.data.status === 'awaiting_approval');
  defaultActionDeck.registerHandler(handler('2'));
  assert.equal((await defaultActionDeck.approveInvocation(local, pending.data.invocationId)).ok, false);
  assert.equal((await defaultActionDeck.invoke(local, { actionId: 'version-fixture' })).ok, false);
  assert.equal(calls, 0);
});

test('beginner-friendly /deck add creates zero-JSON shortcuts, avoids collisions, rejects shells, and supports update --enable', async () => {
  const { createBuiltinControlHandlers } = await import('../../src/modules/action-deck/builtin-handlers.js');
  for (const h of createBuiltinControlHandlers({
    launchApp: async (target) => ({ success: true, target, pid: 1001, verified: true, message: `Launched ${target}` }),
  })) {
    defaultActionDeck.registerHandler(h);
  }
  const runLocal = (raw: string) => command(`/deck ${raw}`);

  const appRes = await runLocal('add app chrome');
  assert.ok(appRes && /app-chrome/.test(appRes.output));
  assert.match(appRes.output, /state=enabled/);

  // Auto-prepends https:// and resolves duplicate slug collision automatically
  const urlRes1 = await runLocal('add url chatgpt.com --label "ChatGPT"');
  assert.ok(urlRes1 && /url-chatgpt-com/.test(urlRes1.output));
  const urlRes2 = await runLocal('add url https://chatgpt.com --label "ChatGPT 2"');
  assert.ok(urlRes2 && /url-chatgpt-com-2/.test(urlRes2.output));

  // Blocked shell fails closed even through beginner shortcut
  const badShell = await runLocal('add app powershell.exe');
  assert.ok(badShell && /INVALID_INPUT/.test(badShell.output));

  // Update with --enable modifies and re-enables in one command
  const upd = await runLocal('update app-chrome --label "Chrome Browser" --input \'{"target":"chrome"}\' --enable');
  assert.ok(upd && /rev 2/.test(upd.output));
  assert.match(upd.output, /state=enabled/);
});

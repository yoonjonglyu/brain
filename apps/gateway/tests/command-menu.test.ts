import test from 'node:test';
import assert from 'node:assert/strict';
import { commandRegistry } from 'ryuis-brain/runtime';
import { getDiscordSlashCommands, getTelegramBotCommands, watchCommandMenu } from '../src/providers/command-menu.js';
import { DEFAULT_DISCORD_SLASH_COMMANDS, DiscordBotProvider } from '../src/providers/discord.js';
import { TelegramBotProvider } from '../src/providers/telegram.js';

test('menu projections opt in canonical names; transports narrow visibility and invalid entries are skipped', () => {
  const sources = [
    { name: 'private', description: 'Not a menu' },
    { name: 'ordinary', aliases: ['alias'], description: 'Generic descriptions', menu: {} },
    { name: 'telegram_only', description: 'Telegram only', menu: { transports: ['telegram' as const] } },
    { name: 'discord-only', description: 'Discord only', menu: { transports: ['discord' as const], args: { description: 'Required text', required: true } } },
    { name: 'nobody', description: 'Neither', menu: { transports: [] } },
    { name: 'hangul_한글', description: 'Unicode letters', menu: {} },
    { name: 'UpperCase', description: 'Invalid', menu: {} },
    { name: 'too long', description: 'Invalid', menu: {} },
    { name: 'trailing_newline\n', description: 'Invalid', menu: {} },
    { name: 'x'.repeat(33), description: 'Invalid', menu: {} },
    { name: 'empty_description', description: '\n\t', menu: {} },
    { name: 'ordinary', description: 'Duplicate', menu: {} },
    { name: 'option', description: 'Command', menu: { args: { description: 'Optional topic' } } },
  ];
  const telegram = getTelegramBotCommands(sources);
  assert.deepEqual(telegram.map(command => command.command), ['ordinary', 'telegram_only', 'option']);
  assert.equal(telegram[0].description, 'Generic descriptions');
  const koSources = [
    { name: 'doll', description: 'English desc', descriptionKo: 'Doll 정체성·자율성·상태 관리', menu: { description: 'English menu' } },
    { name: 'fallback_en', description: 'Fallback English', menu: { description: 'English only' } },
  ];
  assert.equal(getTelegramBotCommands(koSources, 'ko')[0].description, 'Doll 정체성·자율성·상태 관리');
  assert.equal(getTelegramBotCommands(koSources, 'ko')[1].description, 'English only');
  assert.equal(getTelegramBotCommands(koSources, 'en')[0].description, 'English menu');
  assert.equal(getDiscordSlashCommands(koSources, 'ko')[0].description, 'Doll 정체성·자율성·상태 관리');
  const discord = getDiscordSlashCommands(sources);
  assert.deepEqual(discord.map(command => command.name), ['ordinary', 'discord-only', 'hangul_한글', 'option']);
  assert.deepEqual(discord[1].options, [{ type: 3, name: 'args', description: 'Required text', required: true }]);
  assert.deepEqual(discord[3].options, [{ type: 3, name: 'args', description: 'Optional topic', required: false }]);
  assert.equal(discord[0].options, undefined);
  assert.equal(discord[0].description, 'Generic descriptions');
});

test('menu projections enforce limits after ignoring malformed/duplicate entries', () => {
  const longDescription = 'hi\nthere\0 ' + '🚀'.repeat(300);
  const sources = [
    { name: 'limited', description: 'Unused', menu: { description: longDescription, args: { description: longDescription } } },
    { name: 'broken_args', description: 'Still fine for Telegram', menu: { args: { description: '  ' } } },
    ...Array.from({ length: 110 }, (_, n) => ({ name: 'cmd_' + n, description: 'command ' + n, menu: {} })),
  ];
  const telegram = getTelegramBotCommands(sources);
  const discord = getDiscordSlashCommands(sources);
  assert.equal(telegram.length, 100);
  assert.equal(discord.length, 100);
  assert.equal(telegram.at(-1)?.command, 'cmd_97');
  assert.equal(discord.at(-1)?.name, 'cmd_98');
  const descs = [telegram[0].description, discord[0].description, discord[0].options![0].description];
  for (const [index, description] of descs.entries()) {
    assert.ok(description.startsWith('hi there 🚀'));
    assert.ok(description.length <= (index === 0 ? 256 : 100));
    assert.equal(/[\uD800-\uDBFF]$/.test(description), false, 'no partial surrogate at the truncation boundary');
  }
});

test('built-in menu retains registered commands, including Action Deck on both messengers', () => {
  const telegramNames = new Set(getTelegramBotCommands().map(item => item.command));
  const discordNames = new Set(getDiscordSlashCommands().map(item => item.name));
  for (const name of ['help', 'deck', 'doll', 'status', 'profile', 'model', 'plan', 'tasks', 'cron', 'desktop', 'memory', 'skills', 'plugin', 'approve', 'budget', 'doctor', 'compact', 'clear']) {
    assert.ok(telegramNames.has(name), 'Telegram missing ' + name);
    assert.ok(discordNames.has(name), 'Discord missing ' + name);
  }
  for (const name of ['update', 'backup', 'rsi']) {
    assert.ok(telegramNames.has(name), 'Telegram missing ' + name);
  }
  assert.ok(DEFAULT_DISCORD_SLASH_COMMANDS.some(command => command.name === 'deck'));
});

test('provider sync serializes a fresh runtime registry snapshot on each call (mocked fetch only)', async () => {
  const telegram = new TelegramBotProvider({ botToken: 'mock-token', chatId: 'mock-chat' });
  const discord = new DiscordBotProvider({ botToken: 'mock-token', applicationId: 'app', guildId: 'guild', apiBaseUrl: 'http://localhost:1/api/v10' });
  const calls: Array<{ url: string; method?: string; body: any }> = [];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const name = 'menu_test_dynamic';
  assert.equal(commandRegistry.has(name), false);
  try {
    await telegram.syncBotCommands();
    await discord.syncSlashCommands();
    commandRegistry.register({
      name,
      aliases: ['menu_test_alias'],
      description: 'Dynamic runtime command',
      category: 'system',
      menu: { description: 'Native menu entry', args: { description: 'Input', required: true } },
      async execute() {},
    });
    await telegram.syncBotCommands();
    await discord.syncSlashCommands();
    assert.equal(calls[0].body.commands.some((item: any) => item.command === name), false);
    assert.equal(calls[1].body.some((item: any) => item.name === name), false);
    assert.equal(calls[2].method, 'POST');
    assert.ok(calls[2].url.endsWith('/setMyCommands'));
    assert.deepEqual(calls[2].body.commands.find((item: any) => item.command === name), { command: name, description: 'Native menu entry' });
    assert.equal(calls[3].method, 'PUT');
    assert.ok(calls[3].url.endsWith('/applications/app/guilds/guild/commands'));
    assert.deepEqual(calls[3].body.find((item: any) => item.name === name), { name, description: 'Native menu entry', options: [{ type: 3, name: 'args', description: 'Input', required: true }] });
    assert.equal(calls[2].body.commands.some((item: any) => item.command === 'menu_test_alias'), false);
    assert.equal(calls[3].body.some((item: any) => item.name === 'menu_test_alias'), false);

    commandRegistry.unregister(name);
    await telegram.syncBotCommands();
    await discord.syncSlashCommands();
    assert.equal(calls[4].body.commands.some((item: any) => item.command === name), false);
    assert.equal(calls[5].body.some((item: any) => item.name === name), false);
  } finally {
    commandRegistry.unregister(name);
    globalThis.fetch = oldFetch;
  }
});

test('registry watcher publishes initial and changed snapshots serially, ignores hidden changes, and stops on dispose', async () => {
  const calls: string[][] = [];
  let release: (() => void) | undefined;
  let first = true;
  let initial: (() => void) | undefined;
  const initialSeen = new Promise<void>(resolve => { initial = resolve; });
  let next: (() => void) | undefined;
  const nextSeen = new Promise<void>(resolve => { next = resolve; });
  const stop = watchCommandMenu(getTelegramBotCommands, async menu => {
    calls.push(menu.map(item => item.command));
    if (first) {
      first = false;
      initial?.();
      await new Promise<void>(resolve => { release = resolve; });
    } else next?.();
  }, undefined, 5);
  // Keep test process alive while the watch timer is unref'ed.
  const keepAlive = setInterval(() => {}, 100);
  try {
    await initialSeen;
    commandRegistry.register({ name: 'watch_fixture', category: 'plugin', description: 'Watch test', menu: {}, async execute() {} });
    commandRegistry.register({ name: 'watch_hidden', category: 'plugin', description: 'Hidden', async execute() {} });
    assert.equal(calls.length, 1);
    release?.();
    await nextSeen;
    assert.equal(calls.length, 2);
    assert.ok(calls[1].includes('watch_fixture'));
    assert.ok(!calls[1].includes('watch_hidden'));
    stop();
    commandRegistry.unregister('watch_fixture');
    commandRegistry.unregister('watch_hidden');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(calls.length, 2);
  } finally {
    stop();
    clearInterval(keepAlive);
    commandRegistry.unregister('watch_fixture');
    commandRegistry.unregister('watch_hidden');
  }
});

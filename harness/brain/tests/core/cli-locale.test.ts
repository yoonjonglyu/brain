import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withLocale } from '../../src/infra/i18n/index.js';
import { cliMessage } from '../../src/commands/locale-messages.js';
import commandRegistry from '../../src/commands/index.js';
const helpHandler = commandRegistry.get('help')!;
const modelHandler = commandRegistry.get('model')!;
const mcpHandler = commandRegistry.get('mcp')!;

const ctx = { rawInput: '/model help', session: { context: {} } } as any;
test('CLI localized templates preserve exact runtime values and isolate async locales', async () => {
  const original = 'literal {0} /model [Active]';
  const [ko, en] = await Promise.all([
    withLocale('ko', async () => { await Promise.resolve(); return cliMessage('결과: {0}')`Result: ${original}`; }),
    withLocale('en', async () => { await Promise.resolve(); return cliMessage('결과: {0}')`Result: ${original}`; }),
  ]);
  assert.equal(ko, '결과: ' + original);
  assert.equal(en, 'Result: ' + original);
});
test('CLI help/model help/MCP catalog localize without altering command and preset IDs', async () => {
  const outputs = await Promise.all((['en', 'ko'] as const).map(locale => withLocale(locale, async () => {
    const help = await helpHandler.execute([], ctx);
    const model = await modelHandler.execute(['help'], ctx);
    const mcp = await mcpHandler.execute(['catalog'], ctx);
    assert.ok(help && model && mcp);
    return [help.output, model.output, mcp.output];
  })));
  assert.match(outputs[0][0], /Brain Agent CLI Commands & Guide/);
  assert.match(outputs[1][0], /Brain 에이전트 CLI 명령 및 안내/);
  for (const [help, model, mcp] of outputs) {
    assert.match(help, /\/locale \[response\] en\|ko\|auto/);
    assert.match(model, /\/model sync \[vendor\]/);
    assert.match(mcp, /context7/);
  }
  assert.match(outputs[0][1], /Vendor Sync Guide/);
  assert.match(outputs[1][1], /공급자 동기화 안내/);
  assert.match(outputs[0][2], /Official & Popular MCP Server Catalog/);
  assert.match(outputs[1][2], /공식 및 인기 MCP 서버 카탈로그/);
});

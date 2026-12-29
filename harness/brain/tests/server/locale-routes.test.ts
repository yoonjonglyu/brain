import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import '../../src/composition/bootstrap.js';
import { handleSessionRoutes } from '../../src/server/routes/session-routes.js';
import stateManager from '../../src/infra/state/index.js';
import promptBook from '../../src/prompts/index.js';
import config from '../../src/infra/config/index.js';
import { getScopedLocale } from '../../src/infra/i18n/index.js';
import { resolveSessionLocale } from '../../src/infra/i18n/session-locale.js';

async function command(id: string, message: string, locale?: string) {
  const req: any = Readable.from([Buffer.from(JSON.stringify({ message, locale }))]);
  req.headers = { 'content-type': 'application/json' };
  let status = 0, output = '';
  const res: any = {
    writeHead(code: number) { status = code; },
    end(chunk: string) { output += chunk || ''; },
  };
  assert.ok(await handleSessionRoutes(req, res, `/v1/sessions/${id}/chat`, 'POST', {} as any));
  assert.equal(status, 200);
  return JSON.parse(output);
}

test('Web presentation locale is scoped to each request; session locale is explicit and persistent', async () => {
  const a = 'locale-regression-a', b = 'locale-regression-b';
  try {
    config.set('system.locale', 'en');
    await command(a, '/locale ko');
    await command(b, '/locale en');
    const [en, ko] = await Promise.all([command(a, '/locale', 'en'), command(b, '/locale', 'ko')]);
    assert.match(en.output, /Interface: ko/);
    assert.match(ko.output, /인터페이스: en/);
    assert.equal(stateManager.loadSession(a).context.locale, 'ko');
    assert.equal(stateManager.loadSession(b).context.locale, 'en');
    assert.match((await command(a, '/locale')).output, /인터페이스: ko/);
    assert.match((await command(b, '/locale')).output, /Interface: en/);
    assert.equal(getScopedLocale(), undefined);
    await command(a, '/locale auto');
    assert.equal(stateManager.loadSession(a).context.locale, undefined);
    assert.equal(resolveSessionLocale(stateManager.loadSession(a)), 'en');
    await command(a, '/locale response ko');
    const session = stateManager.loadSession(a);
    assert.equal(session.context.responseLocale, 'ko');
    const userPrompt = promptBook.compose('developer', 'code-edit', ['agent'], 'hello', {session}).user;
    assert.match(userPrompt, /<response_language>Preferred conversational response language: Korean/);
    await command(a, '/locale response auto');
    const autoComposed = promptBook.compose('developer', 'code-edit', ['agent'], 'hello', { session: stateManager.loadSession(a) });
    assert.doesNotMatch(autoComposed.user, /<response_language>/);
    assert.match(autoComposed.system, /Reply in the user(?:&apos;|')s language unless (?:&lt;|<)response_language(?:&gt;|>) is set\./);
    const personaComposed = promptBook.compose('character-bori', 'general-chat', ['agent'], 'hello', { session: stateManager.loadSession(a) });
    assert.doesNotMatch(personaComposed.system, /Reply in the user(?:&apos;|')s language unless (?:&lt;|<)response_language(?:&gt;|>) is set\./);
  } finally {
    stateManager.deleteSession(a);
    stateManager.deleteSession(b);
    config.unsetRuntime('system.locale');
  }
});

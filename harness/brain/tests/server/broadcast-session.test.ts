import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { handleSessionRoutes } from '../../src/server/routes/session-routes.js';
import stateManager from '../../src/infra/state/index.js';
import runner from '../../src/core/engine/runner.js';

async function post(id: string, route: string, body: any) {
  const req: any = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json' };
  let status = 0, output = '';
  const res: any = { writeHead(code: number) { status = code; }, end(chunk: string) { output += chunk || ''; } };
  assert.ok(await handleSessionRoutes(req, res, `/v1/sessions/${id}/${route}`, 'POST', {} as any));
  return { status, json: JSON.parse(output) };
}

test('broadcast route forces isolated no-tool persona and rejects developer/HITL or command bypass', async () => {
  const id = 'aria-live-studio-r987654';
  const oldRun = runner.run;
  let calls = 0;
  try {
    const old = stateManager.loadSession(id);
    assert.equal(old.profile?.profileId, 'developer');
    (runner as any).run = async (session: any) => {
      calls++;
      assert.equal(session.profile.profileId, 'character-aria-broadcast');
      assert.deepEqual(session.profile.tools, []);
      assert.deepEqual(session.context.skills, []);
      assert.deepEqual(session.context.hydratedTools, []);
      return { output: 'fixture response' };
    };
    for (const route of ['chat', 'chat/stream', 'switch', 'approve']) {
      assert.equal((await post(id, route, { profile: 'developer', message: 'hello' })).status, 403);
    }
    assert.equal((await post('generic-session', 'broadcast', { message: 'hello' })).status, 403);
    assert.equal((await post(id, 'broadcast', { message: '/profile developer' })).status, 403);
    assert.equal(calls, 0);
    const response = await post(id, 'broadcast', { message: 'hello', profile: 'developer' });
    assert.equal(response.status, 200);
    assert.equal(response.json.output, 'fixture response');
    assert.equal(calls, 1);
  } finally {
    (runner as any).run = oldRun;
    stateManager.deleteSession(id);
  }
});

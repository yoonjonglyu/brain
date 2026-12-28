// apps/yongyeon/tests/company-p1.test.mjs
// Phase 5 P1 tests: Aside Skill save/distill/re-run with permission & pre-audit enforcement,
// plus harness/brain cron -> Routine Card read-only projection and HTTP E2E.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteWorldStore } from '../src/store/sqlite-store.js';
import { createCompanyService } from '../src/company/company-service.js';
import { projectBrainRoutineCards } from '../src/bridge/brain-bridge.js';
import { createYongyeonServer } from '../src/server/http-server.js';

test('Aside Skill saves goal, tool restrictions, and output format, and enforces permissions on re-run', () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });

    const saved = company.saveSkill({
      name: 'Morning Release Digest',
      goal: 'Summarize merged commits and open blockers without leaking token sk-1234567890abcdef1234567890',
      allowedTools: ['read_file', 'git_log'],
      blockedTools: ['shell_exec'],
      outputFormat: 'markdown-checklist',
      defaultBotId: 'bot_skill',
      taskKind: 'tool_call',
    });

    assert.equal(saved.ok, true);
    assert.equal(saved.skill.name, 'Morning Release Digest');
    assert.deepEqual(saved.skill.allowedTools, ['read_file', 'git_log']);
    assert.deepEqual(saved.skill.blockedTools, ['shell_exec']);
    assert.equal(saved.skill.outputFormat, 'markdown-checklist');
    assert.equal(saved.skill.runCount, 0);
    assert.ok(!saved.skill.goal.includes('sk-1234567890abcdef1234567890'));

    // Default bot tier is guard -> re-running a tool_call Skill enters needs_approval
    const guardedRun = company.runSkill(saved.skill.id);
    assert.equal(guardedRun.ok, true);
    assert.equal(guardedRun.needsApproval, true);
    assert.equal(guardedRun.task.status, 'needs_approval');
    assert.equal(guardedRun.task.context.skillId, saved.skill.id);
    assert.deepEqual(guardedRun.task.context.allowedTools, ['read_file', 'git_log']);
    assert.equal(guardedRun.task.context.outputFormat, 'markdown-checklist');
    assert.equal(guardedRun.skill.runCount, 1);

    // read_only blocks tool_call Skill re-run and does not increment runCount
    company.setBotPermission('bot_skill', 'read_only');
    const deniedRun = company.runSkill(saved.skill.id);
    assert.equal(deniedRun.ok, false);
    assert.equal(deniedRun.code, 'PERMISSION_DENIED');
    assert.equal(company.getSkill(saved.skill.id).runCount, 1);

    // full_access queues directly and increments runCount
    company.setBotPermission('bot_skill', 'full_access');
    const fullRun = company.runSkill(saved.skill.id, { context: { branch: 'main' } });
    assert.equal(fullRun.ok, true);
    assert.equal(fullRun.needsApproval, false);
    assert.equal(fullRun.task.status, 'queued');
    assert.equal(fullRun.task.context.branch, 'main');
    assert.equal(fullRun.skill.runCount, 2);
  } finally {
    store.close();
  }
});

test('saveSkillFromTask distills only succeeded tasks into reusable Aside Skills', () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });
    company.setBotPermission('bot_distill', 'full_access');

    const enq = company.enqueueTask({
      botId: 'bot_distill',
      title: 'Audit weekly backlog',
      kind: 'read',
      context: { allowedTools: ['read_issues'], outputFormat: 'json' },
    });
    assert.equal(enq.ok, true);

    // Queued task cannot be distilled yet
    const tooEarly = company.saveSkillFromTask(enq.task.id);
    assert.equal(tooEarly.ok, false);
    assert.equal(tooEarly.code, 'TASK_NOT_SUCCEEDED');

    // Start & complete task -> distill succeeds
    company.transitionTask(enq.task.id, { action: 'start' });
    company.transitionTask(enq.task.id, { action: 'complete', resultSummary: 'Grouped 12 items by priority' });

    const distilled = company.saveSkillFromTask(enq.task.id, { name: 'Weekly Backlog Audit' });
    assert.equal(distilled.ok, true);
    assert.equal(distilled.skill.sourceTaskId, enq.task.id);
    assert.equal(distilled.skill.defaultBotId, 'bot_distill');
    assert.equal(distilled.skill.taskKind, 'read');
    assert.deepEqual(distilled.skill.allowedTools, ['read_issues']);
    assert.equal(distilled.skill.outputFormat, 'json');
    assert.match(distilled.skill.goal, /Grouped 12 items by priority/);
  } finally {
    store.close();
  }
});

test('projectBrainRoutineCards projects harness/brain crons honestly and returns empty when offline', () => {
  assert.deepEqual(projectBrainRoutineCards({ overview: null, bridgeStatus: { mode: 'standalone' } }), []);

  const cards = projectBrainRoutineCards({
    bridgeStatus: { mode: 'brain-api' },
    overview: {
      assistant: {
        crons: [
          { id: 'cron_daily', title: 'Daily Digest', cron: '0 9 * * *', status: 'active', failureStreak: 0 },
          { id: 'cron_sync', title: 'Sync Metrics', cron: '*/30 * * * *', status: 'active', failureStreak: 2, error: 'timeout' },
          { id: 'cron_idle', title: 'Paused Job', cron: '0 0 * * 0', status: 'paused', failureStreak: 0 },
        ],
      },
    },
  });

  assert.equal(cards.length, 3);
  assert.equal(cards[0].status, 'active');
  assert.equal(cards[0].provenance, 'brain-session');
  assert.equal(cards[0].readOnly, true);
  assert.equal(cards[1].status, 'failing');
  assert.equal(cards[1].failureStreak, 2);
  assert.equal(cards[2].status, 'paused');
});

test('HTTP API exposes P1 Skill & Routine endpoints and includes routineCards in /api/world/office', async () => {
  const srv = createYongyeonServer({
    port: 0,
    dbPath: ':memory:',
    enableBrainBridge: false,
    ambientIntervalMs: 0,
  });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    // Inject a mock Brain overview with crons to verify honest Routine Card projection
    srv.bridge.setLastOverview({
      assistant: {
        crons: [
          { id: 'cron_brief', title: 'Morning Standup Brief', cron: '0 8 * * 1-5', status: 'active', failureStreak: 0 },
        ],
      },
    });

    // 1. Set bot permission to full_access
    await fetch(`${base}/api/world/company/bots/bot_p1/permission`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'full_access' }),
    });

    // 2. Save a Skill via POST
    const saveResp = await fetch(`${base}/api/world/company/skills`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'PR Triage',
        goal: 'Review open PRs and classify risk',
        allowedTools: ['git_diff', 'read_file'],
        outputFormat: 'brief',
        defaultBotId: 'bot_p1',
        taskKind: 'read',
      }),
    });
    assert.equal(saveResp.status, 201);
    const saveJson = await saveResp.json();
    assert.equal(saveJson.ok, true);
    const skillId = saveJson.skill.id;

    // 3. Re-run Skill via POST
    const runResp = await fetch(`${base}/api/world/company/skills/${encodeURIComponent(skillId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'bot_p1' }),
    });
    assert.equal(runResp.status, 201);
    const runJson = await runResp.json();
    assert.equal(runJson.ok, true);
    assert.equal(runJson.skill.runCount, 1);
    assert.equal(runJson.task.context.skillId, skillId);

    // 4. Fetch Brain Routine cards via GET /api/world/company/routines
    const rutResp = await fetch(`${base}/api/world/company/routines`);
    assert.equal(rutResp.status, 200);
    const rutJson = await rutResp.json();
    assert.equal(rutJson.ok, true);
    assert.equal(rutJson.routineCards.length, 1);
    assert.equal(rutJson.routineCards[0].title, 'Morning Standup Brief');
    assert.equal(rutJson.routineCards[0].readOnly, true);

    // 5. Verify /api/world/office includes both routineCards and company.skills
    const officeResp = await fetch(`${base}/api/world/office`);
    assert.equal(officeResp.status, 200);
    const officeJson = await officeResp.json();
    assert.equal(officeJson.office.routineCards.length, 1);
    assert.equal(officeJson.office.company.skills.length, 1);

    // 6. Company query endpoints return JSON and honor filters.
    for (const route of ['company?limit=1', 'company/audit?limit=1', 'company/skills?limit=1', 'company/handovers?activeOnly=true&limit=1']) {
      const listResp = await fetch(base + '/api/world/' + route);
      assert.equal(listResp.status, 200, route);
      assert.equal((await listResp.json()).ok, true, route);
    }

    // 7. Preserve the required JSON content type for mutations.
    const untypedDel = await fetch(base + '/api/world/company/skills/' + encodeURIComponent(skillId), { method: 'DELETE' });
    assert.equal(untypedDel.status, 415);
    const delResp = await fetch(`${base}/api/world/company/skills/${encodeURIComponent(skillId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(delResp.status, 200);
    const delJson = await delResp.json();
    assert.equal(delJson.ok, true);
  } finally {
    await srv.close();
  }
});

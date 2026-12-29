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

test('Phase 1A core status, doctor, receipt, identity, budget, approval, sandbox, workspace, and config commands localize cleanly', async () => {
  const statusHandler = commandRegistry.get('status')!;
  const doctorHandler = commandRegistry.get('doctor')!;
  const receiptHandler = commandRegistry.get('receipt')!;
  const identityHandler = commandRegistry.get('identity')!;
  const budgetHandler = commandRegistry.get('budget')!;
  const approveHandler = commandRegistry.get('approve')!;
  const sandboxHandler = commandRegistry.get('sandbox')!;
  const workspaceHandler = commandRegistry.get('workspace')!;
  const configHandler = commandRegistry.get('config')!;

  const sessionCtx = (rawInput: string) => ({ rawInput, session: { sessionId: 'locale-test', context: {}, history: [] } }) as any;

  const [en, ko] = await Promise.all((['en', 'ko'] as const).map((locale) => withLocale(locale, async () => {
    const status = await statusHandler.execute([], sessionCtx('/status'));
    const doctor = await doctorHandler.execute([], sessionCtx('/doctor'));
    const receipt = await receiptHandler.execute([], sessionCtx('/receipt'));
    const identity = await identityHandler.execute(['list'], sessionCtx('/identity list'));
    const budget = await budgetHandler.execute([], sessionCtx('/budget'));
    const approve = await approveHandler.execute(['mode'], sessionCtx('/approve mode'));
    const sandbox = await sandboxHandler.execute(['status'], sessionCtx('/sandbox status'));
    const workspace = await workspaceHandler.execute([], sessionCtx('/workspace'));
    const cfg = await configHandler.execute(['list'], sessionCtx('/config list'));
    assert.ok(status && doctor && receipt && identity && budget && approve && sandbox && workspace && cfg);
    return {
      status: status.output,
      doctor: doctor.output,
      receipt: receipt.output,
      identity: identity.output,
      budget: budget.output,
      approve: approve.output,
      sandbox: sandbox.output,
      workspace: workspace.output,
      cfg: cfg.output,
    };
  })));

  assert.match(en.status, /Session & Agent Runtime Status/);
  assert.match(ko.status, /세션 및 에이전트 런타임 상태/);
  assert.match(en.doctor, /Brain Diagnostics & Doctor Report/);
  assert.match(ko.doctor, /Brain 진단 및 Doctor 리포트/);
  assert.match(en.doctor, /Loaded Tools:/);
  assert.match(ko.doctor, /로드된 도구:/);
  assert.match(en.receipt, /Execution Receipt/);
  assert.match(ko.receipt, /실행 영수증/);
  assert.match(en.identity, /Agent Identities|No Agent Identities issued yet/);
  assert.match(ko.identity, /에이전트 신원/);
  assert.match(en.budget, /API Cost Ledger & Budget Guardrails/);
  assert.match(ko.budget, /API 비용 원장 및 예산 가드레일/);
  assert.match(en.approve, /HITL Approval Policy Mode/);
  assert.match(ko.approve, /HITL 승인 정책 모드/);
  assert.match(en.sandbox, /Brain Sandbox Isolation Framework/);
  assert.match(ko.sandbox, /Brain 샌드박스 격리 프레임워크/);
  assert.match(en.workspace, /\[Workspace Root\]/);
  assert.match(ko.workspace, /\[작업 공간 루트\]/);
  assert.match(en.cfg, /Brain System & User Configuration/);
  assert.match(ko.cfg, /Brain 시스템 및 사용자 설정/);

  // Command tokens remain preserved verbatim in Korean mode
  assert.match(ko.approve, /\/approve mode <manual\|auto\|turbo>/);
  assert.match(ko.sandbox, /\/sandbox driver <host-jail\|docker\|cloud>/);
  assert.match(ko.workspace, /\/workspace reset/);
});

test('Phase 1B remaining CLI commands localize cleanly with EN/KO parity and preserved tokens', async () => {
  const backupHandler = commandRegistry.get('backup')!;
  const updateHandler = commandRegistry.get('update')!;
  const logsHandler = commandRegistry.get('logs')!;
  const desktopHandler = commandRegistry.get('desktop')!;
  const rsiHandler = commandRegistry.get('rsi')!;
  const pluginHandler = commandRegistry.get('plugin')!;
  const skillsHandler = commandRegistry.get('skills')!;
  const councilHandler = commandRegistry.get('council')!;
  const memoryHandler = commandRegistry.get('memory')!;
  const dollHandler = commandRegistry.get('doll')!;
  const tasksHandler = commandRegistry.get('tasks')!;
  const cronHandler = commandRegistry.get('cron')!;

  const sessionCtx = (rawInput: string) => ({ rawInput, session: { sessionId: 'locale-test-1b', context: {}, history: [] } }) as any;

  const [en, ko] = await Promise.all((['en', 'ko'] as const).map((locale) => withLocale(locale, async () => {
    const backup = await backupHandler.execute(['help'], sessionCtx('/backup help'));
    const update = await updateHandler.execute(['help'], sessionCtx('/update help'));
    const logs = await logsHandler.execute([], sessionCtx('/logs'));
    const desktop = await desktopHandler.execute(['help'], sessionCtx('/desktop help'));
    const rsi = await rsiHandler.execute(['help'], sessionCtx('/rsi help'));
    const plugin = await pluginHandler.execute(['catalog'], sessionCtx('/plugin catalog'));
    const skills = await skillsHandler.execute([], sessionCtx('/skills'));
    const council = await councilHandler.execute([], sessionCtx('/council'));
    const memory = await memoryHandler.execute([], sessionCtx('/memory'));
    const doll = await dollHandler.execute(['help'], sessionCtx('/doll help'));
    const tasks = await tasksHandler.execute([], sessionCtx('/tasks'));
    const cron = await cronHandler.execute([], sessionCtx('/cron'));
    assert.ok(backup && update && logs && desktop && rsi && plugin && skills && council && memory && doll && tasks && cron);
    return {
      backup: backup.output,
      update: update.output,
      logs: logs.output,
      desktop: desktop.output,
      rsi: rsi.output,
      plugin: plugin.output,
      skills: skills.output,
      council: council.output,
      memory: memory.output,
      doll: doll.output,
      tasks: tasks.output,
      cron: cron.output,
    };
  })));

  assert.match(en.backup, /Brain Backup & Storage Commands/);
  assert.match(ko.backup, /Brain 백업 및 저장소 명령/);
  assert.match(en.update, /Brain Update & Sync Guide/);
  assert.match(ko.update, /Brain 업데이트 및 동기화 가이드/);
  assert.match(en.logs, /Brain Data Directory & Log Status/);
  assert.match(ko.logs, /Brain 데이터 디렉터리 및 로그 현황/);
  assert.match(en.desktop, /Remote Desktop Cockpit/);
  assert.match(ko.desktop, /원격 데스크톱 콕핏/);
  assert.match(en.rsi, /Brain RSI Command Guide/);
  assert.match(ko.rsi, /Brain RSI 명령 가이드/);
  assert.match(en.plugin, /Official Brain Plugin Catalog/);
  assert.match(ko.plugin, /공식 Brain 플러그인 카탈로그/);
  assert.match(en.skills, /Brain Skill Ecosystem/);
  assert.match(ko.skills, /Brain 스킬 생태계/);
  assert.match(en.council, /Multi-Profile Council Orchestrator/);
  assert.match(ko.council, /멀티 프로파일 카운슬 오케스트레이터/);
  assert.match(en.memory, /Brain Long-Term Memory/);
  assert.match(ko.memory, /Brain 장기 기억/);
  assert.match(en.doll, /Doll Autonomous Identity Commands/);
  assert.match(ko.doll, /Doll 자율 정체성 명령/);
  assert.match(en.tasks, /24\/7 Assistant Task Queue/);
  assert.match(ko.tasks, /24\/7 자율 비서 작업 큐/);
  assert.match(en.cron, /24\/7 Scheduled Cronjobs/);
  assert.match(ko.cron, /24\/7 예약 크론잡/);

  // Command tokens preserved verbatim in Korean mode
  assert.match(ko.backup, /\/backup verify <path>/);
  assert.match(ko.update, /\/update apply/);
  assert.match(ko.desktop, /\/desktop resources/);
  assert.match(ko.plugin, /\/plugin install all/);
  assert.match(ko.doll, /\/doll init/);
});

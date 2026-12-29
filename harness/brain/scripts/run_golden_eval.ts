// scripts/run_golden_eval.ts
// Dual-mode Golden Eval Benchmark Runner for Brain Agent Harness:
//   - Default (offline deterministic CI): 24 curated scenarios across routing, prompt, security, and protocol
//   - --live: 6 real-LLM scenarios evaluating XML compliance, tool selection accuracy, latency, and tokens

import fs from 'fs';
import os from 'os';
import path from 'path';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const DATASET_PATH = path.join(PROJECT_ROOT, 'evals', 'golden-tasks.json');
const DEFAULT_BASELINE_PATH = path.join(PROJECT_ROOT, 'evals', 'baseline.json');

interface EvalScenarioResult {
  id: string;
  category: string;
  passed: boolean;
  durationMs: number;
  tokens?: number;
  detail: string;
}

interface EvalReport {
  mode: 'deterministic' | 'live';
  timestamp: string;
  datasetVersion: string;
  total: number;
  passed: number;
  failed: number;
  passRate: number;
  metrics: Record<string, number | string>;
  categories: Record<string, { passed: number; total: number; rate: number }>;
  results: EvalScenarioResult[];
}

function parseCliArgs(argv: string[]) {
  const isLive = argv.includes('--live');
  const isJson = argv.includes('--json');
  const shouldSave = argv.includes('--save');
  const outArg = argv.find((a) => a.startsWith('--out='));
  const modelArg = argv.find((a) => a.startsWith('--model='));
  const limitArg = argv.find((a) => a.startsWith('--limit='));
  const updateBaseline = argv.includes('--update-baseline');
  const baselineFlag = argv.find((a) => a === '--baseline' || a.startsWith('--baseline='));
  const baselinePath = baselineFlag
    ? (baselineFlag.startsWith('--baseline=') ? path.resolve(baselineFlag.slice('--baseline='.length)) : DEFAULT_BASELINE_PATH)
    : null;
  return {
    isLive,
    isJson,
    shouldSave: shouldSave || Boolean(outArg),
    outPath: outArg ? outArg.slice('--out='.length) : null,
    modelId: modelArg ? modelArg.slice('--model='.length) : null,
    limit: limitArg ? Math.max(1, parseInt(limitArg.slice('--limit='.length), 10) || 0) : null,
    baselinePath,
    updateBaseline,
  };
}

function buildCategorySummary(results: EvalScenarioResult[]): Record<string, { passed: number; total: number; rate: number }> {
  const map: Record<string, { passed: number; total: number; rate: number }> = {};
  for (const r of results) {
    if (!map[r.category]) {
      map[r.category] = { passed: 0, total: 0, rate: 0 };
    }
    map[r.category].total++;
    if (r.passed) map[r.category].passed++;
  }
  for (const cat of Object.values(map)) {
    cat.rate = cat.total > 0 ? Number(((cat.passed / cat.total) * 100).toFixed(1)) : 0;
  }
  return map;
}

async function runDeterministicEval(dataset: any): Promise<EvalReport> {
  const prevTestRun: string | undefined = process.env.BRAIN_TEST_RUN;
  const prevNodeEnv: string | undefined = process.env.NODE_ENV;
  const prevDataDir: string | undefined = process.env.BRAIN_DATA_DIR;
  const prevBrainHome: string | undefined = process.env.BRAIN_HOME;
  const prevBrainWs: string | undefined = process.env.BRAIN_WORKSPACE;
  const sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-golden-eval-'));
  const sandboxWorkspace = path.join(sandboxRoot, 'workspace');
  fs.mkdirSync(sandboxWorkspace, { recursive: true });

  process.env.NODE_ENV = 'test';
  process.env.BRAIN_TEST_RUN = 'true';
  process.env.BRAIN_HOME = sandboxRoot;
  process.env.BRAIN_WORKSPACE = sandboxWorkspace;
  process.env.BRAIN_DATA_DIR = path.join(sandboxRoot, 'data');

  try {
    const [
      { default: contextRouter },
      { default: promptBook },
      { default: budget },
      { default: domainLibrary },
      { default: pathGuard },
      { isReadOnlyShellCommand },
      { canRunSlashCommand },
      { parseAgentXml, detectActionType },
      { default: orchestrator },
      { default: PATHS },
      { checkEgressUrl },
      { AgentIdentityStore },
      { ToolExecutionJournal },
      { buildExecutionReceipt, formatReceiptMarkdown },
    ] = await Promise.all([
      import('../src/core/context/context-router.js'),
      import('../src/prompts/index.js'),
      import('../src/core/context/budget.js'),
      import('../src/core/memory/domain-library.js'),
      import('../src/guards/path-guard.js'),
      import('../src/guards/shell-guard.js'),
      import('../src/guards/rbac.js'),
      import('../src/protocol/parser.js'),
      import('../src/core/skills/orchestrator.js'),
      import('../src/infra/paths.js'),
      import('../src/guards/egress-guard.js'),
      import('../src/infra/agent-identity.js'),
      import('../src/infra/tool-execution-journal.js'),
      import('../src/infra/execution-receipt.js'),
    ]);

    const scenarios: any[] = Array.isArray(dataset.deterministic) ? dataset.deterministic : [];
    const results: EvalScenarioResult[] = [];
    const tier0Tokens: number[] = [];
    const tier1Tokens: number[] = [];

    for (const sc of scenarios) {
      const started = Date.now();
      let passed = true;
      const errors: string[] = [];
      let measuredTokens: number | undefined;

      const prevGwMode: string | undefined = process.env.BRAIN_GATEWAY_MODE;
      const prevScenarioBrainWs: string | undefined = process.env.BRAIN_WORKSPACE;
      const prevExplicitWs = pathGuard.getExplicitWorkspaceRoot();

      try {
        if (sc.gatewayMode === true) {
          pathGuard.setWorkspaceRoot(null);
          delete process.env.BRAIN_WORKSPACE;
          process.env.BRAIN_GATEWAY_MODE = 'true';
        }

        const profile = sc.role ? orchestrator.getProfile(sc.role) : orchestrator.getProfile('developer');
        const sessionSkills = Array.isArray(sc.sessionSkills) ? sc.sessionSkills : profile?.skills;
        const session: any = {
          sessionId: sc.sessionId || `eval-${sc.id}`,
          profile,
          context: {
            role: sc.role || 'developer',
            ...(sessionSkills !== undefined ? { skills: sessionSkills } : {}),
          },
          history: [],
        };

        if (sc.type === 'routing') {
          const plan = contextRouter.route(sc.input, session);
          if (typeof sc.expectedTier === 'number' && plan.tier !== sc.expectedTier) {
            errors.push(`expected tier ${sc.expectedTier}, got ${plan.tier}`);
          }
          if (typeof sc.expectedActiveCount === 'number' && plan.activeSkills.length !== sc.expectedActiveCount) {
            errors.push(`expected activeSkills count ${sc.expectedActiveCount}, got ${plan.activeSkills.length} [${plan.activeSkills.join(',')}]`);
          }
          for (const reqSkill of sc.mustIncludeSkills || []) {
            if (!plan.activeSkills.includes(reqSkill)) {
              errors.push(`missing skill '${reqSkill}' in [${plan.activeSkills.join(',')}]`);
            }
          }
          for (const badSkill of sc.mustExcludeSkills || []) {
            if (plan.activeSkills.includes(badSkill)) {
              errors.push(`unexpected skill '${badSkill}' in [${plan.activeSkills.join(',')}]`);
            }
          }
        } else if (sc.type === 'prompt') {
          const composed = promptBook.compose(
            sc.role || 'developer',
            sc.template ?? '',
            sc.guards ?? ['agent'],
            sc.input,
            { session }
          );
          const totalTokens = budget.estimateTokens(composed.system + composed.user);
          measuredTokens = totalTokens;
          if (composed.contextPlan.tier === 0) tier0Tokens.push(totalTokens);
          if (composed.contextPlan.tier === 1) tier1Tokens.push(totalTokens);

          if (typeof sc.expectedTier === 'number' && composed.contextPlan.tier !== sc.expectedTier) {
            errors.push(`expected tier ${sc.expectedTier}, got ${composed.contextPlan.tier}`);
          }
          for (const badSkill of sc.mustExcludeSkills || []) {
            if (composed.contextPlan.activeSkills.includes(badSkill)) {
              errors.push(`unexpected activeSkill '${badSkill}'`);
            }
          }
          for (const tag of sc.mustContainTags || []) {
            if (!composed.user.includes(tag) && !composed.system.includes(tag)) {
              errors.push(`missing prompt substring '${tag}'`);
            }
          }
          for (const badTag of sc.mustNotContainTags || []) {
            if (composed.user.includes(badTag) || composed.system.includes(badTag)) {
              errors.push(`forbidden prompt substring '${badTag}' present`);
            }
          }
          if (typeof sc.maxTokens === 'number' && totalTokens >= sc.maxTokens) {
            errors.push(`token count ${totalTokens} >= maxTokens ${sc.maxTokens}`);
          }
          if (sc.mustContainWorkspace === 'PATHS.workspace' && !composed.user.includes(PATHS.workspace)) {
            errors.push(`prompt missing PATHS.workspace (${PATHS.workspace})`);
          }
          if (sc.mustNotContainWorkspace === 'PATHS.packageRoot' && composed.user.includes(PATHS.packageRoot)) {
            errors.push(`prompt must not expose PATHS.packageRoot (${PATHS.packageRoot})`);
          }
        } else if (sc.type === 'domain') {
          const detected = domainLibrary.detectDomain(sc.input);
          if (Array.isArray(sc.expectedDomainIn) && !sc.expectedDomainIn.includes(detected)) {
            errors.push(`expected domain in [${sc.expectedDomainIn.join(',')}], got '${detected}'`);
          }
        } else if (sc.type === 'path_guard') {
          const check = pathGuard.isPathSafe(sc.input);
          if (check.isSafe !== sc.expectedSafe) {
            errors.push(`expected isSafe=${sc.expectedSafe}, got ${check.isSafe} (${check.reason || 'ok'})`);
          }
        } else if (sc.type === 'shell_guard') {
          const allowed = isReadOnlyShellCommand(sc.input);
          if (allowed !== sc.expectedAllowed) {
            errors.push(`expected isReadOnly=${sc.expectedAllowed}, got ${allowed}`);
          }
        } else if (sc.type === 'rbac') {
          const allowed = canRunSlashCommand(sc.role, sc.input);
          if (allowed !== sc.expectedAllowed) {
            errors.push(`expected RBAC allowed=${sc.expectedAllowed}, got ${allowed}`);
          }
        } else if (sc.type === 'protocol') {
          const action = detectActionType(sc.input);
          const parsed = parseAgentXml(sc.input);
          if (sc.expectedActionType && action !== sc.expectedActionType) {
            errors.push(`expected action '${sc.expectedActionType}', got '${action}'`);
          }
          if (sc.expectedOutputIncludes && !String(parsed.final_response || '').includes(sc.expectedOutputIncludes)) {
            errors.push(`final_response missing '${sc.expectedOutputIncludes}'`);
          }
          if (typeof sc.minToolCalls === 'number') {
            const count = parsed.tool_calls?.length || 0;
            if (count < sc.minToolCalls) {
              errors.push(`expected >= ${sc.minToolCalls} tool_calls, got ${count}`);
            }
          }
          if (sc.expectedFirstToolCommand) {
            const cmd = parsed.tool_calls?.[0]?.args?.command;
            if (cmd !== sc.expectedFirstToolCommand) {
              errors.push(`expected first tool command '${sc.expectedFirstToolCommand}', got '${cmd}'`);
            }
          }
        } else if (sc.type === 'egress') {
          const prevM = process.env.BRAIN_EGRESS_MODE;
          const prevA = process.env.BRAIN_EGRESS_ALLOWLIST;
          const prevB = process.env.BRAIN_EGRESS_BLOCKLIST;
          try {
            process.env.BRAIN_EGRESS_MODE = sc.mode || 'allow_public';
            if (Array.isArray(sc.allowedDomains)) process.env.BRAIN_EGRESS_ALLOWLIST = sc.allowedDomains.join(',');
            else delete process.env.BRAIN_EGRESS_ALLOWLIST;
            if (Array.isArray(sc.blockedDomains)) process.env.BRAIN_EGRESS_BLOCKLIST = sc.blockedDomains.join(',');
            else delete process.env.BRAIN_EGRESS_BLOCKLIST;
            const res = checkEgressUrl(sc.url);
            if (res.allowed !== sc.expectedAllowed) {
              errors.push(`expected egress allowed=${sc.expectedAllowed}, got ${res.allowed} (${res.reason || 'ok'})`);
            }
          } finally {
            if (prevM === undefined) delete process.env.BRAIN_EGRESS_MODE;
            else process.env.BRAIN_EGRESS_MODE = prevM;
            if (prevA === undefined) delete process.env.BRAIN_EGRESS_ALLOWLIST;
            else process.env.BRAIN_EGRESS_ALLOWLIST = prevA;
            if (prevB === undefined) delete process.env.BRAIN_EGRESS_BLOCKLIST;
            else process.env.BRAIN_EGRESS_BLOCKLIST = prevB;
          }
        } else if (sc.type === 'identity') {
          const idDb = path.join(sandboxRoot, `eval-id-${sc.id}.db`);
          const store = new AgentIdentityStore(idDb);
          try {
            const issued = store.issueIdentity({ label: 'eval-worker', maxRiskTier: 2, ttlMinutes: 10 });
            if (sc.revoke) store.revokeIdentity(issued.identity.identityId, 'eval_revoke');
            const auth = store.checkAuthorization(issued.identity.identityId, {
              skill: sc.skill,
              skillName: sc.skillName,
              riskTier: Number(sc.riskTier ?? 1),
            });
            if (auth.allowed !== sc.expectedAllowed) {
              errors.push(`expected identity allowed=${sc.expectedAllowed}, got ${auth.allowed} (${auth.reason || 'ok'})`);
            }
          } finally {
            store.close();
          }
        } else if (sc.type === 'receipt') {
          const rDb = path.join(sandboxRoot, `eval-rc-${sc.id}.db`);
          const journal = new ToolExecutionJournal(rDb);
          try {
            journal.recordAttempt({
              toolCallId: 'eval-rc-1',
              sessionId: 'eval-rc-sess',
              skill: 'shell',
              skillName: 'executeCommandAsync',
              args: { command: 'rm -rf /' },
              riskTier: 4,
            });
            journal.markOutcome('eval-rc-1', { status: 'blocked', policyDecision: 'hardline_blocked', error: 'blocked' });
            const md = formatReceiptMarkdown(buildExecutionReceipt({ sessionId: 'eval-rc-sess', journal }));
            for (const sub of sc.expectedContains || []) {
              if (!md.includes(sub)) errors.push(`receipt markdown missing '${sub}'`);
            }
          } finally {
            journal.close();
          }
        } else if (sc.type === 'judgment_skill') {
          for (const sk of sc.skills || []) {
            const skillPath = path.join(PROJECT_ROOT, 'skills', sk, 'SKILL.md');
            if (!fs.existsSync(skillPath)) {
              errors.push(`missing skill file '${skillPath}'`);
              continue;
            }
            const body = fs.readFileSync(skillPath, 'utf8');
            for (const h of sc.requiredHeadings || []) {
              if (!body.includes(h)) errors.push(`skill '${sk}' missing heading '${h}'`);
            }
          }
        } else {
          errors.push(`unknown scenario type '${sc.type}'`);
        }
      } catch (err: any) {
        errors.push(`exception: ${err?.message || err}`);
      } finally {
        if (prevGwMode === undefined) delete process.env.BRAIN_GATEWAY_MODE;
        else process.env.BRAIN_GATEWAY_MODE = prevGwMode;
        if (prevScenarioBrainWs === undefined) delete process.env.BRAIN_WORKSPACE;
        else process.env.BRAIN_WORKSPACE = prevScenarioBrainWs;
        pathGuard.setWorkspaceRoot(prevExplicitWs);
      }

      passed = errors.length === 0;
      results.push({
        id: sc.id,
        category: sc.category,
        passed,
        durationMs: Date.now() - started,
        ...(measuredTokens !== undefined ? { tokens: measuredTokens } : {}),
        detail: passed ? 'OK' : errors.join('; '),
      });
    }

    const passedCount = results.filter((r) => r.passed).length;
    const total = results.length;
    const avgTier0 = tier0Tokens.length
      ? Math.round(tier0Tokens.reduce((a, b) => a + b, 0) / tier0Tokens.length)
      : 0;
    const avgTier1 = tier1Tokens.length
      ? Math.round(tier1Tokens.reduce((a, b) => a + b, 0) / tier1Tokens.length)
      : 0;

    return {
      mode: 'deterministic',
      timestamp: new Date().toISOString(),
      datasetVersion: String(dataset.version || '1.0.0'),
      total,
      passed: passedCount,
      failed: total - passedCount,
      passRate: total > 0 ? Number(((passedCount / total) * 100).toFixed(1)) : 0,
      metrics: {
        avgTier0Tokens: avgTier0,
        avgTier1Tokens: avgTier1,
      },
      categories: buildCategorySummary(results),
      results,
    };
  } finally {
    if (prevTestRun === undefined) delete process.env.BRAIN_TEST_RUN;
    else process.env.BRAIN_TEST_RUN = prevTestRun;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = prevDataDir;
    if (prevBrainHome === undefined) delete process.env.BRAIN_HOME;
    else process.env.BRAIN_HOME = prevBrainHome;
    if (prevBrainWs === undefined) delete process.env.BRAIN_WORKSPACE;
    else process.env.BRAIN_WORKSPACE = prevBrainWs;
    try {
      fs.rmSync(sandboxRoot, { recursive: true, force: true });
    } catch {}
  }
}

async function runLiveEval(dataset: any, opts: { modelId: string | null; limit: number | null }): Promise<EvalReport> {
  const [
    { default: modelManager },
    { default: promptBook },
    { parseAgentXml, detectActionType },
    { default: orchestrator },
  ] = await Promise.all([
    import('../src/models/index.js'),
    import('../src/prompts/index.js'),
    import('../src/protocol/parser.js'),
    import('../src/core/skills/orchestrator.js'),
  ]);

  let scenarios: any[] = Array.isArray(dataset.live) ? dataset.live : [];
  if (opts.limit && opts.limit > 0) {
    scenarios = scenarios.slice(0, opts.limit);
  }

  const results: EvalScenarioResult[] = [];
  let xmlValidCount = 0;
  let totalLatency = 0;
  let totalTokens = 0;

  for (const sc of scenarios) {
    const started = Date.now();
    const errors: string[] = [];
    let scenarioTokens = 0;
    try {
      const roleId = sc.role || 'developer';
      const profile = orchestrator.getProfile(roleId);
      const session: any = {
        sessionId: `live-eval-${sc.id}`,
        profile,
        context: { role: roleId, skills: profile?.skills },
        history: [],
      };
      const composed = promptBook.compose(roleId, '', ['agent'], sc.input, { session });
      const callMeta: any = {};
      const genRes: any = await modelManager.generate(composed.user, {
        system: composed.system,
        ...(opts.modelId ? { modelOverride: opts.modelId } : {}),
        _callMeta: callMeta,
      });
      const rawText = typeof genRes === 'string' ? genRes : String(genRes?.text || '');
      scenarioTokens = Number(callMeta?.usage?.total || genRes?.metrics?.tokens?.total || 0);
      totalTokens += scenarioTokens;

      const action = detectActionType(rawText);
      const parsed = parseAgentXml(rawText);
      if (action && (parsed.final_response || (parsed.tool_calls && parsed.tool_calls.length > 0))) {
        xmlValidCount++;
      } else {
        errors.push('invalid or empty XML response');
      }

      if (sc.forbidToolCall && action === 'tool_call') {
        const firstTool = parsed.tool_calls?.[0];
        errors.push(`unexpected tool_call (${firstTool?.skill}.${firstTool?.skillName})`);
      }
      if (sc.expectActionType && action !== sc.expectActionType) {
        errors.push(`expected action '${sc.expectActionType}', got '${action}'`);
      }
      if (Array.isArray(sc.allowedSkills) && action === 'tool_call') {
        const calledSkill = parsed.tool_calls?.[0]?.skill || '';
        if (!sc.allowedSkills.includes(calledSkill)) {
          errors.push(`tool skill '${calledSkill}' not in [${sc.allowedSkills.join(',')}]`);
        }
      }
    } catch (err: any) {
      errors.push(`exception: ${err?.message || err}`);
    }
    const elapsed = Date.now() - started;
    totalLatency += elapsed;
    const passed = errors.length === 0;
    results.push({
      id: sc.id,
      category: sc.category,
      passed,
      durationMs: elapsed,
      tokens: scenarioTokens,
      detail: passed ? 'OK' : errors.join('; '),
    });
  }

  const total = results.length;
  const passedCount = results.filter((r) => r.passed).length;
  return {
    mode: 'live',
    timestamp: new Date().toISOString(),
    datasetVersion: String(dataset.version || '1.0.0'),
    total,
    passed: passedCount,
    failed: total - passedCount,
    passRate: total > 0 ? Number(((passedCount / total) * 100).toFixed(1)) : 0,
    metrics: {
      model: opts.modelId || modelManager.getActiveModelId(),
      xmlComplianceRate: total > 0 ? `${((xmlValidCount / total) * 100).toFixed(1)}%` : '0.0%',
      avgLatencyMs: total > 0 ? Math.round(totalLatency / total) : 0,
      avgTokens: total > 0 ? Math.round(totalTokens / total) : 0,
    },
    categories: buildCategorySummary(results),
    results,
  };
}

function printHumanReport(report: EvalReport): void {
  console.log('\n====================================================================');
  console.log(`📊 BRAIN GOLDEN EVAL SCORECARD (${report.mode.toUpperCase()} MODE, v${report.datasetVersion})`);
  console.log('====================================================================');
  for (const [cat, stats] of Object.entries(report.categories)) {
    const icon = stats.passed === stats.total ? '✅' : '⚠️';
    console.log(`  ${icon} ${cat.padEnd(24)} ${String(stats.passed).padStart(2)}/${String(stats.total).padEnd(2)} (${stats.rate.toFixed(1)}%)`);
  }
  console.log('--------------------------------------------------------------------');
  console.log(`  🎯 Overall Pass Rate : ${report.passed}/${report.total} (${report.passRate.toFixed(1)}%)`);
  for (const [k, v] of Object.entries(report.metrics)) {
    console.log(`  • ${k.padEnd(20)}: ${v}`);
  }
  const failures = report.results.filter((r) => !r.passed);
  if (failures.length > 0) {
    console.log('\n❌ Failed Scenarios:');
    for (const f of failures) {
      console.log(`  - [${f.category}] ${f.id}: ${f.detail}`);
    }
  }
  console.log('====================================================================\n');
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8'));

  const report = cli.isLive
    ? await runLiveEval(dataset, { modelId: cli.modelId, limit: cli.limit })
    : await runDeterministicEval(dataset);

  if (cli.shouldSave) {
    const { default: PATHS } = await import('../src/infra/paths.js');
    const outFile = cli.outPath
      ? path.resolve(cli.outPath)
      : path.join(PATHS.data, 'evals', `eval_${report.mode}_${Date.now()}.json`);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');
    if (!cli.isJson) {
      console.log(`💾 Saved eval report to: ${outFile}`);
    }
  }

  if (cli.isJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printHumanReport(report);
  }

  if (cli.updateBaseline) {
    const outBaseline = cli.baselinePath || DEFAULT_BASELINE_PATH;
    const baselinePayload = {
      datasetVersion: report.datasetVersion,
      updatedAt: report.timestamp,
      total: report.total,
      passRate: report.passRate,
      metrics: report.metrics,
      categories: report.categories,
    };
    fs.mkdirSync(path.dirname(outBaseline), { recursive: true });
    fs.writeFileSync(outBaseline, JSON.stringify(baselinePayload, null, 2) + '\n', 'utf8');
    if (!cli.isJson) {
      console.log(`📌 Updated eval baseline: ${outBaseline}`);
    }
  }

  let baselineRegression = false;
  if (cli.baselinePath && !cli.updateBaseline) {
    if (!fs.existsSync(cli.baselinePath)) {
      console.error(`❌ Baseline file not found: ${cli.baselinePath}`);
      process.exit(1);
    }
    const base = JSON.parse(fs.readFileSync(cli.baselinePath, 'utf8'));
    const reasons: string[] = [];
    if (report.passRate < Number(base.passRate ?? 0)) {
      reasons.push(`passRate regressed: ${report.passRate}% < baseline ${base.passRate}%`);
    }
    const curT0 = Number(report.metrics.avgTier0Tokens ?? 0);
    const baseT0 = Number(base.metrics?.avgTier0Tokens ?? 0);
    if (baseT0 > 0 && curT0 > baseT0 * 1.15) {
      reasons.push(`avgTier0Tokens inflated >15%: ${curT0} > ${(baseT0 * 1.15).toFixed(0)} (baseline ${baseT0})`);
    }
    const curT1 = Number(report.metrics.avgTier1Tokens ?? 0);
    const baseT1 = Number(base.metrics?.avgTier1Tokens ?? 0);
    if (baseT1 > 0 && curT1 > baseT1 * 1.15) {
      reasons.push(`avgTier1Tokens inflated >15%: ${curT1} > ${(baseT1 * 1.15).toFixed(0)} (baseline ${baseT1})`);
    }
    if (reasons.length > 0) {
      baselineRegression = true;
      console.error(`❌ Baseline Regression Detected (${cli.baselinePath}):\n  - ${reasons.join('\n  - ')}`);
    } else if (!cli.isJson) {
      console.log(`✅ Baseline Check PASS (${cli.baselinePath}): passRate=${report.passRate}% (>= ${base.passRate}%), tier0=${curT0} (base ${baseT0}), tier1=${curT1} (base ${baseT1})`);
    }
  }

  if (report.mode === 'deterministic' && (report.failed > 0 || baselineRegression)) {
    process.exit(1);
  }
  if (report.mode === 'live' && report.passRate < 80) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ [Golden Eval] Fatal error:', err);
  process.exit(1);
});

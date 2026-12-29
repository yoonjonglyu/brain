// tests/skills/tool-contracts.test.ts
// Verifies 3-way contract parity across skill.json <-> builtins.ts <-> index.ts,
// skills.run() positional vs object invocation modes, PluginLoader tools registration,
// and McpClientManager schema & execution wiring.

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import agentTools, { builtInToolModules, kernelToolRegistry } from '../../src/agent-tools/index.js';
import pluginLoader from '../../src/plugins/index.js';
import { McpClientManager } from '../../src/plugins/mcp/mcp-client.js';
import { agentChronicle } from '../../src/modules/chronicle/agent-chronicle.js';

function extractImplementedParamCounts(indexPath: string, visited = new Set<string>()): Record<string, string[]> {
  const absPath = path.resolve(indexPath);
  if (visited.has(absPath) || !fs.existsSync(absPath)) return {};
  visited.add(absPath);

  const srcText = fs.readFileSync(absPath, 'utf8');
  const sf = ts.createSourceFile(absPath, srcText, ts.ScriptTarget.Latest, true);
  const fns: Record<string, string[]> = {};
  const importedFrom: Record<string, { file: string; origName: string }> = {};

  const recordParams = (name: string, params: ts.NodeArray<ts.ParameterDeclaration>) => {
    fns[name] = params.map((p) => p.name.getText(sf));
  };

  const resolveRelTs = (spec: string): string | null => {
    if (!spec.startsWith('.')) return null;
    const base = path.resolve(path.dirname(absPath), spec.replace(/\.(js|mjs|cjs)$/, ''));
    for (const cand of [base + '.ts', path.join(base, 'index.ts')]) {
      if (fs.existsSync(cand)) return cand;
    }
    return null;
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
      const target = resolveRelTs(node.moduleSpecifier.text);
      if (target) {
        for (const el of node.importClause.namedBindings.elements) {
          importedFrom[el.name.text] = { file: target, origName: el.propertyName?.text || el.name.text };
        }
      }
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const target = resolveRelTs(node.moduleSpecifier.text);
        if (target) {
          const sub = extractImplementedParamCounts(target, visited);
          if (!node.exportClause) {
            Object.assign(fns, sub);
          } else if (ts.isNamedExports(node.exportClause)) {
            for (const el of node.exportClause.elements) {
              const origName = el.propertyName?.text || el.name.text;
              if (sub[origName]) fns[el.name.text] = sub[origName];
            }
          }
        }
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          const localName = el.propertyName?.text || el.name.text;
          const ref = importedFrom[localName];
          if (ref) {
            const sub = extractImplementedParamCounts(ref.file, new Set(visited));
            if (sub[ref.origName]) fns[el.name.text] = sub[ref.origName];
          }
        }
      }
      return;
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
        recordParams(node.name.text, node.parameters);
      }
    } else if (
      ts.isVariableStatement(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const decl of node.declarationList.declarations) {
        if (decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
          recordParams(decl.name.getText(sf), decl.initializer.parameters);
        } else if (decl.initializer && ts.isObjectLiteralExpression(decl.initializer)) {
          for (const prop of decl.initializer.properties) {
            if (ts.isMethodDeclaration(prop) || ts.isPropertyAssignment(prop)) {
              const propName = prop.name?.getText(sf);
              if (!propName) continue;
              if (ts.isMethodDeclaration(prop)) {
                recordParams(propName, prop.parameters);
              } else if (
                ts.isPropertyAssignment(prop) &&
                (ts.isArrowFunction(prop.initializer) || ts.isFunctionExpression(prop.initializer))
              ) {
                recordParams(propName, prop.initializer.parameters);
              }
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return fns;
}

async function run() {
  console.log('🧪 [Tool Contracts Test Suite] Auditing all 13 built-in tools, plugins & MCP...');

  // Internal helper parameters intentionally omitted from public LLM schemas
  const ALLOWED_INTERNAL_TAIL_PARAMS = new Set(['redirectCount', 'legacyLimit']);

  // 1. Static 3-way contract parity across all built-in modules
  assert.strictEqual(builtInToolModules.length, 13, 'Expected 13 built-in agent tool modules');
  for (const mod of builtInToolModules) {
    const dir = path.join(process.cwd(), 'src', 'agent-tools', mod.name);
    const implParams = extractImplementedParamCounts(path.join(dir, 'index.ts'));
    const allSchemaPropKeys = new Set<string>();

    for (const fn of mod.manifest.functions || []) {
      assert.strictEqual(
        typeof (agentTools as any)[mod.name]?.execute?.[fn.name],
        'function',
        `${mod.name}.${fn.name} must be executable`
      );
      const schemaProps = Object.keys(fn.parameters?.properties || {});
      for (const k of schemaProps) allSchemaPropKeys.add(k);

      const impl = implParams[fn.name];
      assert(impl, `Function signature not found in AST for ${mod.name}.${fn.name}`);

      const publicImplParams = impl.filter((p) => !ALLOWED_INTERNAL_TAIL_PARAMS.has(p));
      assert.strictEqual(
        schemaProps.length,
        publicImplParams.length,
        `${mod.name}.${fn.name} schema param count (${schemaProps.length}: ${JSON.stringify(schemaProps)}) !== impl param count (${publicImplParams.length}: ${JSON.stringify(publicImplParams)})`
      );
    }

    // Verify argAliases target real schema keys
    const aliases = mod.argAliases || {};
    const fnNames = new Set((mod.manifest.functions || []).map((f) => f.name));
    for (const [key, entry] of Object.entries(aliases)) {
      if (fnNames.has(key) && entry && !Array.isArray(entry)) {
        const fnMeta = (mod.manifest.functions || []).find((f) => f.name === key)!;
        const fnProps = new Set(Object.keys(fnMeta.parameters?.properties || {}));
        for (const fnKey of Object.keys(entry)) {
          assert(fnProps.has(fnKey), `${mod.name}.${key} argAlias key '${fnKey}' does not exist in schema properties`);
        }
      } else if (Array.isArray(entry)) {
        assert(
          allSchemaPropKeys.has(key),
          `${mod.name} top-level argAlias key '${key}' does not exist in any schema function property`
        );
      }
    }
  }
  console.log('  ✅ 1. All 13 built-in tools pass 3-way schema/AST/alias parity check');

  // 2. memory.recallChronicleAsync positional parity (no significance/limit shift)
  const origRecallChronicle = agentChronicle.recallChronicle.bind(agentChronicle);
  const origGetChronicle = agentChronicle.getChronicle.bind(agentChronicle);
  const recordedCalls: Array<{ query: string; opts: any }> = [];
  (agentChronicle as any).recallChronicle = (q: string, opts: any) => {
    recordedCalls.push({ query: q, opts });
    return [];
  };
  (agentChronicle as any).getChronicle = () => ({ agentId: 'test-agent' });
  try {
    await agentTools.run('memory', 'recallChronicleAsync', {
      query: 'release',
      significance: 'milestone',
      limit: 7,
    });
    assert.deepStrictEqual(recordedCalls[0], {
      query: 'release',
      opts: { significance: 'milestone', roleUsed: undefined, limit: 7 },
    });

    await agentTools.run('memory', 'recallChronicleAsync', {
      significance: 'milestone',
      limit: 3,
    });
    assert.deepStrictEqual(recordedCalls[1], {
      query: '',
      opts: { significance: 'milestone', roleUsed: undefined, limit: 3 },
    });
  } finally {
    (agentChronicle as any).recallChronicle = origRecallChronicle;
    (agentChronicle as any).getChronicle = origGetChronicle;
  }
  console.log('  ✅ 2. memory.recallChronicleAsync positional mapping verified (no argument shifting)');

  // 3. Previously mismatched functions & aliases work cleanly via skills.run
  const clarifyMod = (agentTools as any).clarify;
  const origClarifyExec = clarifyMod.execute;
  let capturedClarifyArgs: any[] = [];
  clarifyMod.execute = {
    ...origClarifyExec,
    askQuestionAsync: async (...a: any[]) => {
      capturedClarifyArgs = a;
      return { ok: true };
    },
  };
  try {
    await agentTools.run('clarify', 'askQuestionAsync', {
      q: 'Select modules',
      choices: ['A', 'B'],
      is_multi_select: true,
      timeout: 5000,
    });
    assert.deepStrictEqual(capturedClarifyArgs, ['Select modules', ['A', 'B'], true, 5000]);
  } finally {
    clarifyMod.execute = origClarifyExec;
  }

  const cronMod = (agentTools as any).cron;
  const origCronExec = cronMod.execute;
  let capturedPauseArgs: any[] = [];
  cronMod.execute = {
    ...origCronExec,
    pauseCronJobAsync: async (...a: any[]) => {
      capturedPauseArgs = a;
      return { success: true };
    },
  };
  try {
    await agentTools.run('cron', 'pauseCronJobAsync', {
      jobId: 'job-99',
      reason: 'maintenance',
    });
    assert.deepStrictEqual(capturedPauseArgs, ['job-99', 'maintenance']);
  } finally {
    cronMod.execute = origCronExec;
  }

  const taskMod = (agentTools as any).task;
  const origTaskExec = taskMod.execute;
  let capturedClearStatuses: any = null;
  taskMod.execute = {
    ...origTaskExec,
    clearTasksAsync: async (statuses: any) => {
      capturedClearStatuses = statuses;
      return { success: true };
    },
  };
  try {
    await agentTools.run('task', 'clearTasksAsync', {
      statuses: ['completed', 'failed'],
    });
    assert.deepStrictEqual(capturedClearStatuses, ['completed', 'failed']);
  } finally {
    taskMod.execute = origTaskExec;
  }
  console.log('  ✅ 3. clarify/cron/task fixed schemas and aliases verified');

  // 4. PluginLoader registers plugin.tools into agentTools + kernelToolRegistry and cleans up on unload
  const samplePlugin = {
    name: 'contract-test-plugin',
    version: '1.0.0',
    tools: [
      {
        name: 'plugin_calc',
        description: 'Sample plugin tool',
        invocationMode: 'object' as const,
        argAliases: {
          addAsync: { left: ['a'], right: ['b'] },
        },
        functions: [
          {
            name: 'addAsync',
            description: 'Add two numbers',
            riskTier: 1,
            parameters: {
              type: 'object',
              properties: {
                left: { type: 'number' },
                right: { type: 'number' },
              },
              required: ['left', 'right'],
            },
          },
        ],
        execute: {
          async addAsync(params: { left: number; right: number }) {
            return params.left + params.right;
          },
        },
      },
    ],
  };

  await pluginLoader.registerPlugin(samplePlugin);
  try {
    assert(kernelToolRegistry.has('plugin_calc'), 'Plugin tool must register into kernelToolRegistry');
    const sum = await agentTools.run('plugin_calc', 'addAsync', { a: 10, b: 32 });
    assert.strictEqual(sum, 42, 'Object-mode plugin tool must receive alias-normalized dictionary');
  } finally {
    await pluginLoader.unloadPlugin('contract-test-plugin');
  }
  assert.strictEqual(kernelToolRegistry.has('plugin_calc'), false, 'Plugin tool must unregister on unload');
  console.log('  ✅ 4. PluginLoader tools registration, object invocation & unload cleanup verified');

  // 5. McpClientManager preserves JSON Schema & executes in object mode (multiple args preserved)
  const mcp = new McpClientManager(path.join(process.cwd(), '.tmp-mcp-test.json'));
  const mcpCalls: any[] = [];
  const fakeTransport = {
    async request(method: string, params: any) {
      if (method === 'initialize') return { protocolVersion: '2024-11-05' };
      if (method === 'tools/list') {
        return {
          tools: [
            {
              name: 'searchRepo',
              description: 'Search repo files',
              inputSchema: {
                type: 'object',
                properties: {
                  repo: { type: 'string', description: 'Repository name' },
                  query: { type: 'string', description: 'Search term' },
                },
                required: ['repo', 'query'],
              },
            },
          ],
        };
      }
      if (method === 'tools/call') {
        mcpCalls.push(params);
        return { content: [{ type: 'text', text: `FOUND:${params.arguments.repo}:${params.arguments.query}` }] };
      }
      return {};
    },
    async notify() {},
    async close() {},
  };

  await mcp.connectServer('demo', { command: 'node', args: [] }, fakeTransport as any);
  try {
    const meta = agentTools.getFunctionMetadata('mcp_demo', 'searchRepo');
    assert.strictEqual(meta?.parameters?.type, 'object');
    assert.deepStrictEqual(meta?.parameters?.required, ['repo', 'query']);
    assert(meta?.parameters?.properties?.repo && meta?.parameters?.properties?.query);

    const out = await agentTools.run('mcp_demo', 'searchRepo', { repo: 'brain', query: 'Step3' });
    assert.strictEqual(out, 'FOUND:brain:Step3');
    assert.deepStrictEqual(mcpCalls[0].arguments, { repo: 'brain', query: 'Step3' });
  } finally {
    await mcp.disconnectServer('demo');
  }
  assert.strictEqual(kernelToolRegistry.has('mcp_demo'), false, 'MCP module must unregister on disconnect');
  console.log('  ✅ 5. McpClientManager JSON Schema preservation & object invocation verified');

  console.log('\n🎉 [Success] All Step 3 agent-tools, plugin & MCP contracts verified cleanly!');
}

run().catch((err) => {
  console.error('❌ Tool contracts test failed:', err);
  process.exit(1);
});

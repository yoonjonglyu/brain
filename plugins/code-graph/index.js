import path from 'node:path';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';
import { CodeGraph } from './src/graph.js';

export { CodeGraph } from './src/graph.js';
export { parseSourceFile } from './src/parser.js';

const graphCache = new Map();
const SENSITIVE_DIR_RE = /(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker|\.git|\.brain|windows|system32)(?:[\\/]|$)/i;
const POSIX_SYSTEM_ROOT_RE = /^\/(?:etc|proc|sys|dev|boot|root)(?:\/|$)/i;

function assertSafeRootDir(rootDir) {
  const dir = path.resolve(String(rootDir || process.cwd()));
  const norm = dir.replace(/\\/g, '/');
  if (SENSITIVE_DIR_RE.test(norm) || POSIX_SYSTEM_ROOT_RE.test(norm)) {
    throw new Error(`Security Violation: Refusing to index sensitive/system directory '${dir}'.`);
  }
  return dir;
}

function getOrBuildGraph({ rootDir, maxFiles, excludeDirs, forceRefresh = false } = {}) {
  const dir = assertSafeRootDir(rootDir);
  const existing = graphCache.get(dir);
  if (existing && !forceRefresh) return existing;

  const graph = new CodeGraph(dir);
  graph.build({
    maxFiles,
    excludeDirs: Array.isArray(excludeDirs) ? excludeDirs : [],
  });
  graphCache.set(dir, graph);
  return graph;
}

export default definePlugin({
  name: 'code-graph',
  version: '0.1.0',
  description: 'Static CodeGraph analyzer for symbol search, dependency traversal, blast-radius impact analysis, call graphs, cycles, and DOT export.',
  tools: [
    {
      name: 'code_graph',
      description: 'Inspect repository architecture and dependencies using a zero-dependency static CodeGraph.',
      version: '0.1.0',
      category: 'coding',
      invocationMode: 'object',
      functions: [
        {
          name: 'indexRepositoryAsync',
          description: 'Build or refresh the CodeGraph for a repository directory and return summary statistics.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string', description: 'Repository root directory path.' },
              maxFiles: { type: 'number', description: 'Maximum number of source files to index (default 2000).' },
              excludeDirs: { type: 'array', items: { type: 'string' }, description: 'Extra directory names to skip.' },
            },
            required: ['rootDir'],
          },
        },
        {
          name: 'searchSymbolsAsync',
          description: 'Search indexed files and symbols by substring and optional kind.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              query: { type: 'string' },
              kind: { type: 'string', enum: ['file', 'function', 'class', 'interface', 'type', 'const', 'method'] },
              limit: { type: 'number' },
            },
            required: ['rootDir', 'query'],
          },
        },
        {
          name: 'getDependenciesAsync',
          description: 'Traverse incoming and/or outgoing dependency edges for a file or symbol.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              target: { type: 'string' },
              direction: { type: 'string', enum: ['incoming', 'outgoing', 'both'] },
              depth: { type: 'number' },
            },
            required: ['rootDir', 'target'],
          },
        },
        {
          name: 'analyzeImpactAsync',
          description: 'Estimate blast radius (direct and transitive dependents) before editing a file or symbol.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              target: { type: 'string' },
              maxDepth: { type: 'number' },
            },
            required: ['rootDir', 'target'],
          },
        },
        {
          name: 'getCallGraphAsync',
          description: 'Trace callers and callees around a specific symbol.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              symbol: { type: 'string' },
              depth: { type: 'number' },
            },
            required: ['rootDir', 'symbol'],
          },
        },
        {
          name: 'getArchitectureSummaryAsync',
          description: 'Return directory clusters, fan-in/fan-out hubs, circular imports, and orphan files.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              topN: { type: 'number' },
            },
            required: ['rootDir'],
          },
        },
        {
          name: 'exportDotAsync',
          description: 'Export the full graph or a focused subgraph as Graphviz DOT.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              focus: { type: 'string' },
              depth: { type: 'number' },
            },
            required: ['rootDir'],
          },
        },
      ],
      execute: {
        async indexRepositoryAsync({ rootDir, maxFiles, excludeDirs }) {
          const graph = getOrBuildGraph({ rootDir, maxFiles, excludeDirs, forceRefresh: true });
          return {
            success: true,
            stats: graph.stats,
            savedTo: null,
            summary: graph.getArchitectureSummary({ topN: 5 }),
          };
        },
        async searchSymbolsAsync({ rootDir, query, kind, limit }) {
          const graph = getOrBuildGraph({ rootDir });
          const results = graph.searchSymbols({ query, kind, limit });
          return { success: true, count: results.length, results };
        },
        async getDependenciesAsync({ rootDir, target, direction, depth }) {
          const graph = getOrBuildGraph({ rootDir });
          return { success: true, ...graph.getDependencies({ target, direction, depth }) };
        },
        async analyzeImpactAsync({ rootDir, target, maxDepth }) {
          const graph = getOrBuildGraph({ rootDir });
          return { success: true, ...graph.analyzeImpact({ target, maxDepth }) };
        },
        async getCallGraphAsync({ rootDir, symbol, depth }) {
          const graph = getOrBuildGraph({ rootDir });
          return { success: true, ...graph.getCallGraph({ symbol, depth }) };
        },
        async getArchitectureSummaryAsync({ rootDir, topN }) {
          const graph = getOrBuildGraph({ rootDir });
          return { success: true, ...graph.getArchitectureSummary({ topN }) };
        },
        async exportDotAsync({ rootDir, focus, depth }) {
          const graph = getOrBuildGraph({ rootDir });
          return { success: true, dot: graph.exportDot({ focus, depth }) };
        },
      },
    },
  ],
});

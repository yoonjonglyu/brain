# @ryuislabs/brain-plugin-code-graph

Zero-dependency, read-only CodeGraph plugin for Brain built on `@ryuislabs/brain-plugin-sdk`.

It statically indexes source files (`js`, `mjs`, `cjs`, `jsx`, `ts`, `mts`, `cts`, `tsx`, `py`, `go`, `rs`) into a directed graph of **files**, **symbols**, **imports**, **definitions**, **inheritance**, and **call-site references**—without native modules or an external database.

## Tools (`code_graph`)

All tools are idempotent and use `invocationMode: "object"`.

| Function | Purpose |
| --- | --- |
| `indexRepositoryAsync({ rootDir, maxFiles, excludeDirs, cachePath })` | Build or refresh the graph (optionally save JSON cache) and return stats & top hubs. |
| `searchSymbolsAsync({ rootDir, query, kind, limit })` | Search indexed files and symbols by substring and optional kind. |
| `getDependenciesAsync({ rootDir, target, direction, depth })` | Traverse `incoming`, `outgoing`, or `both` dependency edges around a file or symbol. |
| `analyzeImpactAsync({ rootDir, target, maxDepth })` | Compute blast radius (direct & transitive dependents) before modifying a file or symbol. |
| `getCallGraphAsync({ rootDir, symbol, depth })` | Trace callers and callees for a given symbol. |
| `getArchitectureSummaryAsync({ rootDir, topN })` | Summarize directory clusters, circular dependencies, high fan-in/fan-out hubs, and orphan files. |
| `exportDotAsync({ rootDir, focus, depth })` | Export the full graph or a focused subgraph as Graphviz DOT. |

## Test

```bash
node --test plugins/code-graph/test.mjs
# or from repo root:
pnpm run test:plugins
```

Note: Workspace plugins are not automatically activated by the harness. Load trusted plugins explicitly.

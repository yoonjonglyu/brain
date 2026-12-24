# Brain plugins

Each extension has its own package name, version, tests and release lifecycle. The harness does not automatically activate workspace plugins. Only install or load trusted plugins explicitly.

- [sdk](sdk/README.md): small independent public-facing plugin helpers/contracts.
- [example](example/README.md): private smoke fixture and example (not published).
- [code-graph](code-graph/README.md): zero-dependency read-only static CodeGraph plugin (symbol search, dependency traversal, blast-radius impact analysis, call graphs, cycle detection, and Graphviz DOT export).

Keep the harness's existing plugin loader and permission validation authoritative. Build and publish only the intended plugin package; the workspace root is private.

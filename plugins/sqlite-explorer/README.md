# `@ryuislabs/brain-plugin-sqlite-explorer`

Read-only SQLite explorer for Brain using Node 22 built-in `node:sqlite` (with `better-sqlite3` fallback).

## Tools (`sqlite_explorer`)
- `inspectSchemaAsync({ dbPath })`: Inspect tables, row counts, indexes, and DB/WAL file size ratio.
- `queryReadOnlyAsync({ dbPath, sql, limit? })`: Run validated read-only `SELECT` / `WITH` / `EXPLAIN` queries.

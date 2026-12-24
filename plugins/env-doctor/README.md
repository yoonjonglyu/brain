# `@ryuislabs/brain-plugin-env-doctor`

Zero-dependency local environment doctor for Brain (never exposes raw secret values).

## Tools (`env_doctor`)
- `auditEnvFilesAsync({ rootDir, envFile?, exampleFile? })`: Compare `.env` against `.env.example` for missing, empty, or placeholder keys.
- `checkPortAvailabilityAsync({ ports, host? })`: Probe local TCP port availability.
- `inspectProjectRuntimeAsync({ rootDir })`: Inspect Node engine declaration, lockfile consistency, and `pnpm-workspace.yaml` placeholders.

## Test
```bash
node --test test.mjs
```

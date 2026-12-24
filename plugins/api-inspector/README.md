# `@ryuislabs/brain-plugin-api-inspector`

Zero-dependency REST/JSON API smoke tester, latency profiler, and JSON schema inferencer for Brain.

## Tools (`api_inspector`)
- `probeEndpointAsync({ url, method?, headers?, body?, timeoutMs? })`: Probe an HTTP endpoint and infer JSON response schema.
- `inferSchemaFromJsonAsync({ json })`: Infer a compact structural schema from any JSON payload.

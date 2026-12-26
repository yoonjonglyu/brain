# @ryuislabs/brain-plugin-yongyeon-bridge

Optional Brain agent tool plugin connecting `harness/brain` to the standalone `apps/yongyeon` sanctuary (`http://127.0.0.1:3299`).

## Tools (`yongyeon_world`)
- `statusAsync`: Reports whether Yongyeon is online, its loopback URL, managed PID, current tick, and zone list.
- `startAsync`: Starts the local Yongyeon 3D sanctuary server in the background (idempotent if already online), writes its managed PID to `<BRAIN_HOME>/data/yongyeon/yongyeon.pid`, waits for HTTP readiness, and optionally opens the loopback URL in the browser.
- `stopAsync`: Cleanly stops the managed Yongyeon background process and removes the PID file.
- `observeAsync`: Reads `<world_observation>` digest (`<= 200 tokens`) and optional full world view model. Gracefully returns `{ success: true, online: false }` when Yongyeon is stopped.
- `actAsync`: Commits a deterministic action (`move`, `interact`, `speak`, `spawn_spirit`, `despawn_spirit`, `tick`) to Yongyeon as Aria only.
- `simulateRolloutAsync`: Runs a zero-side-effect k-step What-if rollout over `WorldBranch` to compare candidate plans before acting.

Configure the operator-owned endpoint with `YONGYEON_URL` (default: `http://127.0.0.1:3299`). Only a loopback HTTP origin is accepted; tool arguments cannot override it and redirects are not followed. The bridge acts as Aria only (no user approval decisions), and its simulation calls do not save rollout traces.

# @ryuislabs/brain-plugin-yongyeon-bridge

Optional Brain agent tool plugin connecting `harness/brain` to the standalone `apps/yongyeon` sanctuary (`http://127.0.0.1:3299`).

## Tools (`yongyeon_world`)
- `observeAsync`: Reads `<world_observation>` digest (`<= 200 tokens`) and optional full world view model. Gracefully returns `{ success: true, online: false }` when Yongyeon is stopped.
- `actAsync`: Commits a deterministic action (`move`, `interact`, `speak`, `spawn_spirit`, `despawn_spirit`, `tick`) to Yongyeon.
- `simulateRolloutAsync`: Runs a zero-side-effect k-step What-if rollout over `WorldBranch` to compare candidate plans before acting.

Configure the operator-owned endpoint with `YONGYEON_URL` (default: `http://127.0.0.1:3299`). Only a loopback HTTP origin is accepted; tool arguments cannot override it and redirects are not followed. The bridge acts as Aria only (no user approval decisions), and its simulation calls do not save rollout traces. The local HTTP server remains a trusted-local-user surface, not a remotely exposed API.

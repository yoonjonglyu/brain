# @ryuislabs/brain-plugin-yongyeon-bridge

Optional Brain agent tool plugin connecting `harness/brain` to the standalone `apps/yongyeon` sanctuary (`http://127.0.0.1:3299`).

## Tools (`yongyeon_world`)
- `observeAsync`: Reads `<world_observation>` digest (`<= 200 tokens`) and optional full world view model. Gracefully returns `{ success: true, online: false }` when Yongyeon is stopped.
- `actAsync`: Commits a deterministic action (`move`, `interact`, `speak`, `spawn_spirit`, `despawn_spirit`, `tick`) to Yongyeon.
- `simulateRolloutAsync`: Runs a zero-side-effect k-step What-if rollout over `WorldBranch` to compare candidate plans before acting.

Configure endpoint with `YONGYEON_URL` (default: `http://127.0.0.1:3299`).

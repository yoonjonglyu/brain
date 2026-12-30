# Brain workspace

Brain remains a single runtime harness. The workspace separates independently shipped products and plugins, not individual runtime subsystems.

| Directory | Responsibility |
| --- | --- |
| `harness/brain` | Existing runtime, CLI, gateway, web UI, bundled skills, tests and canonical docs. npm package: `ryuis-brain`. |
| `plugins/sdk` | Minimal standalone plugin contract, independent version, no harness dependency. |
| `plugins/example` | Private example plugin; never published. |
| `plugins/code-graph` | Zero-dependency static CodeGraph plugin (`code_graph` tool for symbols, dependencies, impact, call graph, cycles, DOT). |
| `plugins/yongyeon-bridge` | Optional bridge plugin (`yongyeon_world` tool: `observeAsync`, `actAsync`, `simulateRolloutAsync`) connecting Brain agents to `apps/yongyeon`. |
| `apps/yongyeon` | **Yongyeon (龍淵)** — Headless World Model, living sanctuary for `Aria`, What-if rollout engine, CLI & playable web UI (`127.0.0.1:3299`). |
| `apps/` | Separately deployed applications built on the Brain harness. |
| `tooling/` | Workspace-only tooling. |
| `docs/` | Cross-workspace documentation. |

## Development

Use Node 22.12+ and pnpm at the repository root. Run `pnpm install --frozen-lockfile`, `pnpm run typecheck`, `pnpm run test:all`, `pnpm run test:plugins`, and `pnpm run build`. The root package is private and delegates existing commands to the harness workspace. The harness's package manifest is authoritative for its release version; keep the root display version synchronized when tagging harness releases. Plugins maintain their own versions.

## Install, update and uninstall

- Registry consumers still use `npm install -g ryuis-brain`; the published tarball retains its original CLI and resource paths.
- Source consumers should use the repository's install scripts. The default persistent clone is `~/.brain-source/brain`, or set `BRAIN_SOURCE_DIR`. Existing checkouts are not overwritten. Install/build at the workspace root and link the `ryuis-brain` workspace, not the private root.
- Git updates run at the repository root, resolve the harness package again after pulling, and sync user-home assets from the new package. Legacy source links have compatibility entry points at the original bin and gateway runner paths.
- Legacy global Git-URL installs migrate to a persistent checkout instead of installing the private workspace root from a Git URL.
- User data, config and credentials stay in existing locations. Normal uninstall preserves them. Explicit purge does not remove source checkouts or sibling plugin packages. Do not put a source checkout inside the configured Brain home.
- A pre-migration RSI proposal must be re-proposed against the new paths. RSI remains restricted to the harness and cannot modify sibling plugins or workspace metadata.

## Build and runtime package boundary

Gateway, Unified API, Cockpit and Yongyeon retain independent source workspace manifests. Production artifacts under `harness/brain/dist/bundled-apps/` are internal files of the single published `ryuis-brain` package, not independently installed packages. Do not copy their source `package.json` into the bundle: a nested package scope prevents Node from resolving the enclosing package's own `ryuis-brain/runtime` export. No manual self-link or junction should be required.

The post-build step rejects missing app entrypoints and nested manifests and checks resolution to the same compiled runtime. Run `pnpm run build` and `pnpm run test:smoke`: these verify relocated package resolution without workspace links, real Gateway/API/Cockpit imports, Yongyeon CLI inspection and ten official plugin installations. Live Control remains a separate workspace app (not a staged npm companion). Official plugins retain their own manifests and receive a local SDK copy at installation.

## Release

Harness releases use the existing tags and npm workflow. Check `npm pack --workspace=ryuis-brain --dry-run` before release. Plugin packages can be tested and packed independently (e.g. `npm pack --workspace=@ryuislabs/brain-plugin-sdk --dry-run`); no plugin is published automatically by a harness tag. The manual Plugin release workflow defaults to packing only; explicit publish selection is required. The example is private. Docker builds from the workspace root and runs the harness binary.

See [harness documentation](../harness/brain/docs/) for runtime architecture and operational guidance.

## Gateway services

Source services register the stable root launcher `scripts/run_gateway.js foreground`. Registry installs use the equivalent package launcher. Re-register existing task/NSSM/systemd services that point to a legacy compiled entry point, preserving the configured Brain home. Inspect with `brain gateway plan` before registration. See [gateway operations](../harness/brain/docs/GATEWAY_OPERATIONS.md) and [한국어](../harness/brain/docs/GATEWAY_OPERATIONS.ko.md).

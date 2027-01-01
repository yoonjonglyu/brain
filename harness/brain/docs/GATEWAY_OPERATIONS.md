# Gateway and service operations

[한국어](GATEWAY_OPERATIONS.ko.md) | [Gateway architecture](GATEWAY.md)

Brain has one gateway runtime. The daemon, Windows Interactive Logon Task, NSSM and systemd are different ways to supervise the same foreground entry point. Do not run multiple instances against the same data directory or messenger credentials. The default Windows IPC pipe is shared on the machine.

## Runtime and paths

- npm installs still expose `brain` and `brain-gateway` from the standalone `ryuis-brain` package.
- In source checkouts, the harness is under `harness/brain`. The root `scripts/run_gateway.js` is a compatibility launcher. New source service registrations point to this stable launcher, not a compiled `dist/src/gateway.js` file. The launcher resolves the current harness entry point after each restart.
- Runtime data stays under `BRAIN_HOME` (default `~/.brain`), with `BRAIN_DATA_DIR` optionally relocating data. `BRAIN_WORKSPACE` selects the assistant's working directory, not the source checkout. Credentials remain in the user's existing configuration.
- Gateway PID, heartbeat and logs are under `<data>/gateway/`. Systemd logs also go to the journal; interactive task and systemd foreground file logging use UTF-8.

## Commands

| Command | Purpose |
| --- | --- |
| `brain gateway setup` | Configure and verify messaging provider credentials. |
| `brain gateway plan [--service]` | Inspect proposed launcher, environment paths and service configuration without starting, registering or writing anything. |
| `brain gateway foreground` | Run directly, supervised by the terminal or a container. |
| `brain gateway start` | Start registered task/service, or start an independent daemon. |
| `brain gateway status` | Check supervisor state, PID, IPC and recent logs. |
| `brain gateway restart` | Restart the same mode; readiness requires a responding gateway. |
| `brain gateway stop` | Stop without removing startup registration. |
| `brain gateway startup [--service]` | Register (or refresh) the appropriate OS startup mode, and start it. |
| `brain gateway shutdown` | Remove OS startup registration and stop its gateway; preserve user data. |

From the workspace root, corresponding `pnpm run gateway:plan`, `gateway:start`, `gateway:stop`, `gateway:restart`, `gateway:status`, `gateway:startup`, `gateway:shutdown` and `gateway:setup` scripts dispatch to the same runner.

## Windows

`brain gateway startup` installs an Interactive Logon Task. It runs in the logged-in desktop session with GUI Computer Use available and starts at logon. Use `brain gateway startup --service` only for a headless NSSM Windows service (administrator privileges, Session 0, no interactive desktop). The npm package includes the existing NSSM executable. Switching modes requires `brain gateway shutdown` first; the launcher refuses dual startup registrations. Re-registering a mode refreshes its executable and working directories.

## Linux

Run `sudo brain gateway startup` from the account that owns the Brain home. It generates `/etc/systemd/system/brain-harness-gateway.service` for that account, not the sudo user's root home; pass explicit storage environment overrides when using custom paths (sudo may clear them). Check `brain gateway status` and `journalctl -u brain-harness-gateway`. Register/remove systemd with the required privileges. The packaged static `scripts/brain-gateway.service` is an example, not the generated unit; it assumes a system-wide installation at `/usr/local/bin/brain` and a pre-created brain account.

## Upgrade across the monorepo migration

1. Stop the old gateway before installing/building the new source layout, particularly on Windows where native libraries may be locked.
2. Update the source checkout or global npm installation as usual. Do not copy/move the user home into the workspace.
3. If previously registered as an Interactive Task, run `brain gateway startup` again. If previously registered with NSSM, run `brain gateway startup --service` from an elevated terminal. For systemd, run `sudo brain gateway startup`.
4. Check `brain gateway status`, including IPC readiness and the correct process, before resuming work. Legacy services pointing at old compiled files are not silently restarted; refresh the registration first.

`brain update apply --restart-gateway` requests a restart of a currently running gateway without elevating in the background. If the gateway is stopped, the restart step is skipped; start it explicitly after updating. If registration is obsolete or privileges are lacking, inspect the restart step independently of the package update result. Re-register from the correct terminal and verify IPC readiness.

### Bundled runtime resolution

Gateway, Unified API, Cockpit and Yongyeon share the published `ryuis-brain` package scope. Source workspace manifests are retained, but the staged companions omit them, so Gateway and API can resolve the enclosing `ryuis-brain/runtime` export.

For `ERR_MODULE_NOT_FOUND` referencing `ryuis-brain` from a bundled app, rebuild a corrected source checkout using `pnpm run build` and `pnpm run test:smoke`, or install a corrected registry release. Do not use a manual junction as a permanent fix. Start or restart the existing gateway mode and check `brain gateway status` for IPC readiness. Rebuilding artifacts alone does not restart a running process.

## Uninstall and Docker

`brain uninstall --dry-run` previews stopping, unregistering and preserving data. `brain uninstall` stops the managed gateway and unregisters its startup mode before suggesting `npm uninstall -g ryuis-brain`; if service cleanup fails, it returns an error without purging data. Only explicit `--purge-data` removes the Brain home. Source checkouts and other plugins are never automatically removed. A separate `BRAIN_DATA_DIR` is not silently deleted.

Docker Compose runs the web server and gateway as separate containers from the same built harness image and shares the named Brain home volume. It uses the foreground runner, not host service registration. From the repository root use `docker compose up -d --build` and `docker compose logs brain-gateway`. Use `docker compose down` to stop the stack while retaining the named volume; do not run the host gateway with the same bot credentials concurrently.

## Troubleshooting

- A live PID without IPC is **not** a healthy gateway. Inspect the logs rather than force-killing an arbitrary PID.
- Service registered but the old path is reported: re-run startup for the chosen supervisor.
- Startup registration cannot be removed or is pending deletion: resolve the OS supervisor first, then retry; do not purge the home while the service may still run.
- No IPC or messenger connection: verify the configured home/data paths, then run the setup wizard to test the provider.

### v2.0.10 update notes

- Existing package name and CLI entrypoints are unchanged. Retain `BRAIN_HOME` and `BRAIN_DATA_DIR`, and stop the gateway before upgrading.
- Existing marked custom profiles are preserved; built-in seed profiles and bundled skills are refreshed.
- HTTP API and Web Cockpit are independently disabled by default; explicitly enable the corresponding `BRAIN_GATEWAY_API` / `BRAIN_GATEWAY_COCKPIT` setting if needed.
- If Windows npm 8 invokes a native SQLite rebuild despite the supplied prebuild, upgrade npm or use `npm install -g --ignore-scripts ryuis-brain@2.1.0` for the compiled npm distribution and verify with `brain doctor` before restarting the gateway.

### Windows desktop bridge verification

The hermetic suite verifies the bridge JSON-RPC readiness handshake, startup timeout, restart, and worker teardown using an isolated synthetic process. CI does not verify physical desktop interaction or the PowerShell/Win32 bridge in an interactive Windows session. For a manual read-only bridge smoke test, set `BRAIN_TEST_LIVE_DESKTOP=1` in a verified interactive Windows session and run `pnpm exec tsx scripts/run_all_tests.ts --filter=desktop-computer-use` from `harness/brain`. The live check reads screen geometry only; it is never enabled by default in CI.

## Command menus and Action Deck (unreleased development branch)

/help reflects registered commands; Telegram and Discord menus resync on registry changes. Slack retains the configured slash entrypoint. /deck exposes bound action buttons; registration and approval stay local. See [command registry](COMMAND_REGISTRY.md) and [Action Deck architecture](ACTION_DECK_ARCHITECTURE.md).

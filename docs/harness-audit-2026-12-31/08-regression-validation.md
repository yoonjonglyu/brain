# Post-remediation regression validation · 2026-12-31

## Scope

Baseline checked: `23cdd89` (local main, 56 commits ahead of origin). All 49 audit remediation items had implementation commits, but the remediation log explicitly stated that full test execution had not yet been completed. This follow-up validates the current checkout and fixes regressions found during that run. No production deployment or Gateway restart is required or performed.

## Baseline failures

| Test / gate | Observed result | Root cause and fix |
|---|---|---|
| Hermetic harness (111 suites) | 107 pass / 4 fail | Four suites below. |
| Architecture Fitness | models→core edges 1 > 0 | Request-local model selection state lived in adaptive engine and was imported by model layer. Move the AsyncLocalStorage context to infra, retain public re-export and test concurrent/nested scopes. |
| Kernel | stale alias unregister assertion failed | Registry overwrite correctly removed old aliases after B04; legacy test expected stale alias to still resolve. Preserve the security behavior and test both removal and explicit new alias registration. |
| Cron Hardening | runner exception did not dispatch failure notification | Public task proxy auto-persisted status changes before `saveTaskIfRunning`, defeating the generation fence. Use atomic manual claim with dependency and interruption checks and detached DB rows for execution; only persist status through the running-generation gate, refresh the proxy after successful save. Test delivery, late cancellation/deletion, and future manual claims. |
| Project Orchestrator | ReferenceError: projectGoal is not defined | E05 progress lookup accepted an ID or goal but returned undefined shorthand. Resolve the display goal from matching task metadata; test both lookup forms and missing project. |
| Core typecheck | Three errors | Project goal above; oversized tool batch used an invalid ActionDispatchResult/TurnInput shape (use typed harness interception, no execution, failure signal); normalize nullable retry signal before abortable sleep. |
| API (9 suites) | 7 pass / 2 fail | Direct route added disconnect listener to bare response fixture. Use EventEmitter response mocks; real route listens for request abortion and premature response close rather than normal request-body close, clears listeners in finally, avoids writing/cache on disconnected direct inference. Test normal completion and disconnect. |
| Gateway build | stop handler return type mismatched cleanup result | Accept structured cleanup result in stop-handler contract; preserve nonzero exit on failure. |
| Yongyeon + bridge | 136/136 pass | Baseline already passed. |

## Verification scope

- Use `pnpm run test:all --concurrency=3` for isolated suite execution.
- Run `pnpm run typecheck`, `pnpm run build`, `pnpm run test:apps`, `pnpm run test:plugins`, `pnpm run test:yongyeon`, and `pnpm run test:smoke`.
- Dist is rebuilt from current source before app/package validation. No live provider evaluation, live messenger delivery, service restart or npm publish.

## Final verification
- **Harness**: 111/111 hermetic suites passed after fixes (732.99s wall time with other local work running). Zero failures.
- **Typecheck**: passed.
- **Production build**: passed; all four companion apps and ten official plugins staged.
- **API**: 9/9 suites passed, including direct normal completion and disconnect.
- **Gateway**: 7/7 suites passed.
- **Cockpit**: both standalone asset/proxy/i18n and doll embodiment scripts passed. A previously unreachable A07 same-origin regression test referenced an undefined `PUBLIC_DIR`; corrected it to the existing `COCKPIT_PUBLIC_DIR` constant. The combined `test:apps` run stopped at that fixture typo; Cockpit and Live Control were then independently rerun successfully using the same commands.
- **Live Control**: 10/10 tests passed.
- **Plugin workspace**: all 13 tested packages passed (20 subtests).
- **Yongyeon + bridge**: 136/136 tests passed again.
- **Production relocation smoke**: passed; four app runtime self-references resolved without workspace links, ten official plugin install/import checks passed, clean-home doctor and bundled Yongyeon inspect passed.

All verified on the local workspace. No live inference evaluation, production service restart, package publication or push. Physical messenger delivery and real-device workflows remain outside this hermetic validation scope.

# Changelog

All notable changes to **Brain** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Changed
- **Yongyeon Co-Op Sanctuary Games (`lantern_relay`, `jade_gomoku`, `jade_fishing`), Mod `avatar.preset` Equip/Switch & 3D Atmosphere Presets (`apps/yongyeon/src/games/coop-games.js`, `src/mods/commands.js`, `src/renderers/web-play/{coop-game-hud,mod-play-hud,stage-3d,app}.js`, `src/server/http-server.js`, `tests/{coop-games,mods-creator}.test.mjs`)**: Added three playable User × Agent co-op games inside the Sanctuary — **Lantern Resonance Relay** (3-round elemental pond beacon rhythm game with partner agent assists & 3D colored water ripple pulses), **Jade Gomoku** (9×9 five-in-a-row vs. Aria/Architect/Builder/Researcher with distinct AI personalities + ally move hints), and **Jade Pond Co-Op Fishing** (tension-balanced reeling, partner Spirit Net assist, and 6-species collectible log) — backed by persistent SQLite stats & Jade Point rewards (`/api/world/coop*`, SSE `coop_game`); wired end-to-end declarative `avatar.preset` wear/switch (`POST /api/mods/runtime/avatar`, `/api/mods/assets/:sha256` VRM/GLB loading, safe disable fallback & Mod HUD buttons); and added a 1-click 3D Sanctuary atmosphere preset cycler (`day` / `dusk` / `night` / `rain`) with `stage3d.setAtmospherePreset()`.
- **Yongyeon 3D Sanctuary Water Ripples, Mod Stepping-Stone Bridges & Walk-Mode `[E]` Mod Interaction (`apps/yongyeon/src/renderers/web-play/{stage-3d,app}.js`)**: Added interactive jade ink-wash water ripples on pond clicks and mod target interactions, automatic stepping-stone bridges connecting the pond shore to active mod zone platforms with grounded `getWalkGroundHeight` & expanded `maxRadius` (`24.5`), floating/bobbing animations for mod lantern orbs & NPCs, pointer hover cursors on mod hit meshes, and first-person Walk Mode `[E]` proximity prompts for active mod NPCs and objects.
- **Yongyeon Creator SDK Scaffolder & Custom GLB Prop Pipeline (`apps/yongyeon/src/mods/scaffold.js`, `src/mods/commands.js`, `src/renderers/web-play/stage-3d.js`, `src/cli.js`, `docs/MOD_CREATOR_GUIDE.md`, `tests/mods-creator.test.mjs`)**: Added `yongyeon mod init` (`scaffold.js`) with 4 selectable free/open/commercial license presets (`cc0`, `cc-by`, `mit`, `commercial`) and pre-computed SHA-256 `files[]`, wired `meshRef` resolution to content-addressed `/api/mods/assets/:sha256` URLs in `ModGameplayRuntime` and asynchronous `GLTFLoader` custom `.glb` prop rendering with procedural fallback in `stage-3d.js`, added `apps/yongyeon/docs/MOD_CREATOR_GUIDE.md`, and added `tests/mods-creator.test.mjs`.
- **Yongyeon Declarative Mod Platform P0–P3 (`apps/yongyeon/src/mods/`, `examples/mods/{moon-garden,jade-academy}/`, `src/store/sqlite-store.js`, `src/server/http-server.js`, `src/cli.js`, `src/renderers/web-play/{mods-panel,mod-play-hud,stage-3d,canvas-stage}.js`, `tests/mods*.test.mjs`, `docs/YONGYEON_MOD_PLATFORM_RFC.md` v0.3)**: Locked the platform-neutral, open-creator-licensing Mod Platform RFC v0.3 and implemented P0 + P1 + P2 + P3: zero-dependency pure JS `.yymod` ZIP reader/writer (`node:zlib` Store/Deflate, dual-header checks, CRC-32, Unix symlink / ZIP-slip / case-collision / ZIP-bomb guards), declarative v1 manifest/asset/capability validator (`errors.js`, `capabilities.js`, `manifest.js`, `resolver.js`, `package-reader.js`), Quest FSM reachability & dependency cycle verification, cross-platform forbidden-key guards, official CC0 `ryuislabs.moon-garden` sample mod and official commercial mock fixture `ryuislabs.jade-academy`, SQLite 5-table persistence (`mod_installs`, `world_mod_pins`, `mod_state`, `mod_events`, `mod_entitlements`), content-addressed `0o600` SHA-256 blob store with orphan GC (`store.js`), atomic lifecycle registry (`registry.js` with `expectedSeq` conflict guards, non-destructive disable, version rollback), platform-neutral `owner.token` (`0o600`) Bearer/Header auth (`owner-auth.js`), isolated magic-byte asset streaming (`/api/mods/assets/:sha256` with `CSP: default-src 'none'` & `nosniff`, `assets.js`), P2 deterministic gameplay runtime (`commands.js`, `/api/mods/runtime/{visit,interact,dialogue}`, SSE `mod_runtime`), 3D Shrine & 2D Office mod zone/lantern/NPC/placeholder overlays (`stage-3d.js`, `canvas-stage.js`), in-world Mod Quest & Dialogue HUD (`mod-play-hud.js`), P3 local mock catalog & entitlement engine (`catalog.js`, `/api/mods/catalog*`, SKU-to-digest HMAC-SHA256 expiring download tickets, idempotent unlock/refund ledger, offline-grace non-DRM local runtime guarantee, non-destructive refund preserving `mod_state`), `yongyeon mod <validate|inspect|pack|list|install|enable|disable|rollback|remove|catalog|unlock|refund>` CLI commands, Web UI **`🧩 모드`** tab (`mods-panel.js`), and unit/integration test suites (`tests/mods.test.mjs`, `tests/mods-p1.test.mjs`, `tests/mods-p2.test.mjs`, `tests/mods-p3.test.mjs`).
- **Centralized Runtime Dependency Manifest & Diagnostics (`config/runtime-deps.json`, `src/infra/runtime-deps.ts`, `doctor.ts`, `updater.ts`, `install.ps1`, `install.sh`)**: Extracted all core (`Node.js >= 22.12.0`, `Git >= 2.30.0`) and optional (`Python 3 >= 3.9.0`, `Pillow >= 10.0.0`, `edge-tts >= 6.1.0`, `uv >= 0.4.0`, local STT `.venv`) runtime versions, probes, and install hints into a single declarative manifest (`harness/brain/config/runtime-deps.json`); fixed `brain doctor`'s `Node.js` check to enforce minor versions (`>= 22.12.0`), added batched Python package & optional CLI diagnostics to `brain doctor` and post-update verification to `brain update apply`, unified `host-jail-driver.ts`/`editor` Python resolution with Windows `py -3` fallback, and wired `install.ps1`/`install.sh` to read `core.node.minVersion` dynamically from the manifest.
- **Web Cockpit, `/v1/health` & `brain doctor` Telemetry Polish**: Surfaced Proprioception (`pressureLevel`, RAM %, SQLite WAL MB, `recommendedParallelism`) and active-session Nociception fatigue badges in `/v1/dashboard/overview`, `/v1/health`, Mission Control pulse strip, and `brain doctor` storage diagnostics.
- **Official Website Micro-UX (`apps/website`)**: Added a 160% SVG zoom toggle with touch horizontal scrolling to `BiomimeticAtlasSection`, keyboard arrow navigation to `YongyeonDollShowcase`, and timer-safe `aria-live` copy feedback to `SetupConfigurator`.
- **Yongyeon Metaverse World, In-Game Graphics/Avatar Settings, 8 Dragon-Touched AI-Archetype Chibi & CC0 VRM Presets, In-World 3D Broadcast Booth, Per-Agent VRM/GLB Slots, VRChat/VTuber Polish, OBS Overlay, Spatial Whiteboard, Co-Work Game Loop, SQLite Persistence, Offline 3D Vendor Loader, 2D Company Office, i18n, Bilingual Voice & External Peer Collaboration (`apps/yongyeon`)**: Promoted the 3D Shrine / 2D Company Office world (`sanctuary`) to the default landing view, moved engine debug controls (`1틱 진행`, `정령 소환`) into the Make/Lab tab, deduplicated 2D right-rail hideout controls, and replaced raw HUD tick counters with localized atmosphere status; added an **In-Game Graphics & Avatar Settings Panel** (`⚙️`, `#game-settings-panel`) with 4 quality presets (`Low`/`Balanced`/`High`/`Ultra` DPR caps), real-time shadow & particle toggles, live `FPS · draws` HUD (`#fps-hud-pill`), VRChat-style 3D avatar display policy (`All Full VRM` / `Aria VRM · Crew Chibi` / `All 3D Chibi` preserving original VRM assets), and a 1-click 8-archetype Crew Wardrobe; added a zero-download **8-Archetype Dragon-Touched 3D Chibi Agent Pack** (`agent-avatars.js` + Aria Celestial Dragon Cloud Sash & dual orb rings in `aria-avatar.js`) plus a **CC0 VRM Preset Forge** (`scripts/build_agent_vrms.py`, `npm run avatar:agents`, `POST /api/world/agents/:botId/avatar/preset`); added an **In-World 3D Broadcast Booth** (`🎙️` / Radial `Live`, `#inworld-booth-hud` with `● ON AIR`, Aria close-up framing, live Jade counter, direct PTT voice chat with lip-sync, quick cheers, and `↗ OBS (/live?obs=1)` link) and **Per-Agent 3D VRM/GLB Custom Avatar Slots** (`GET /api/world/agents/avatars`, `POST/DELETE /api/world/agents/:botId/avatar`, `GET /api/assets/avatar/agent/:botId` with GLB v2 security validation, SSE `agent_avatar` sync, crew-rail `📦 VRM` / `↺ 기본` controls, and live 3D mesh swapping/animation in `stage-3d.js`); added a VRChat-style Radial Action Wheel (`R` key / `🎡`, 8 emote/motion/mirror/photo/live slices), an in-world Mirror Mode (`🪞`) for face-to-face expression & GNM face-mirroring checks, and an interactive Photo Booth bar (`P` / `📷`) with 5 live canvas filters (`Clean`/`Ink`/`Dreamy`/`Film`/`Neon`, plus unlockable `Aurora`), quick poses, and filtered PNG snapshots; added a Co-Work Pomodoro focus timer (`⏱️`, `5m`/`25m`/`50m` with focus aura & Aria posture), persistent Jade Points (`💎`), titles, 6 unlockable rewards/effects, and a VTuber stream cheer particle layer (`#reaction-layer`); added an OBS VTuber Broadcast Overlay mode (`📺 OBS 오버레이`, `?obs=1` URL query + 1-click copy + lower-third ticker in `live.html`/`live-app.js`), an in-world Spatial Whiteboard (`📋`) surfacing live team/collab tasks and pinned sticky notes, and per-agent custom avatar icons/colors synced between the crew rail and 2D Company Office (`canvas-stage.js`); backed metaverse progress, whiteboard sticky notes, and custom agent avatars with SQLite persistence (`GET/POST /api/world/metaverse` + live OBS ticker sync) and added an offline 3D vendor bundler (`scripts/vendor-3d.mjs`, `npm run vendor:3d`) with automatic `/vendor/*` importmap rewriting in `http-server.js`; redesigned the 2D canvas stage (`canvas-stage.js`) into a Gather-style 2D Company Collaboration Office floorplan across all 6 rooms with corridors, live status/provenance badges (`LIVE`/`BRAIN`/`PEER`/`LOCAL`), floating task/speech bubbles, animated collaboration beams, clickable 1:1 bot chat (`onBotClick`), and a unified non-overlapping telemetry/collab ribbon; added a 2D-only Company Office toolbar (`🤝 에이전트 연결` with one-click MCP JSON copy, `📨 작업 할당`, `📣 스탠드업`), loopback-only non-blocking webhook push delivery (`peer-gateway.js`, `sqlite-store.js`), and peer inbox routing on `/api/world/hideout/collab`; added zero-dependency KO/EN i18n (`i18n.js`) with a topbar language toggle, bilingual KO/EN voice support across STT (`ko-KR`/`en-US`), browser TTS local voice matching, Windows SAPI culture selection, Edge Neural English voices (`en-US-AriaNeural`/`en-US-JennyNeural`), and Gemini TTS acting prompts, a dismissible Quick Start onboarding checklist card in the Companion Feed, live TTS voice availability badges in Aria Live Studio (`live-app.js`), a one-click `yongyeon mcp-install` CLI for Claude/Cursor/Codex with automatic `.bak` backup (`cli.js`), and refined UI/dialogue/shrine (`신사`) copy; polished 2D/3D HUD overlays, dark-mode inputs, Live tab layout, 3D `follow` camera tracking, and initial `live-stage.js` FOV alignment, and synced `apps/yongyeon/README.md`.

### Security
- **HITL Tiers, Default `'once'` Scope & Approval Hardening**: Promoted `editor.executeSnippetAsync`, `editor.runScratchScriptAsync`, `skill.runSkillScriptAsync`, `task.enqueueTaskAsync`, and `cron.{scheduleCronAsync,updateCronJobAsync,triggerCronJobAsync}` to Tier 4; propagated `requireHitl: true` on webhook-triggered tasks (`webhook-routes.ts`, `task-executor.ts`); defaulted `ApprovalGrantManager` and Web UI HITL approvals to `'once'`; restricted `bin:<exe>` wildcard grants to `git`; removed `deleteFileAsync:dir:` grants; blocked `unattended`/`unattendedCron` from auto-approving `critical` shell or delete actions; promoted non-idempotent Tier 3 tools in `'manual'` mode; and enforced `canExecuteTier(activeRole, riskTier)` on turn-scoped RBAC roles.
- **PathGuard, Traversal & RSI Boundary**: Protected credential/control-plane files (`.npmrc`, `.pypirc`, `.netrc`, `_netrc`, `.git-credentials`, `server.token`, `mcp.json`, `approval_grants.json`, `desktop-policy.json`, `harness-policy.json`, `rsi-boundary.json`, `yongyeon.db*`, `.docker`, `.config/gh`, `.config/gcloud`, `PATHS.brain/plugins/**`); blocked UNC and NTFS ADS paths; failed closed on `realpathSync` errors when targets exist; passed resolved real paths to write guards and `rsi-boundary.ts`; and skipped symlinks with `isPathSafe` checks in `grepSearchAsync`, `findFilesAsync`, and `inspectDirectoryOverview`.
- **Shell Classifier, Secret Scrubber, SSRF & Transport Hardening**: Split unquoted single `&` (preserving fd redirections), matched all PowerShell `-e`..`-encodedcommand` abbreviations, removed `get-itemproperty` from read-only allowlists, classified `find -exec/-delete` and `npm`/`pnpm`/`cargo`/`go` exec/run/test as `mutating`, marked unrecognized shell wrappers `critical`, validated `sendTaskInputAsync`, and sanitized `git` env; added Layer-1 `src/infra/secret-scrubber.ts` wired into `ToolPipeline.runAfter`, logs, and clipboard; upgraded `ssrf-guard.ts` with 128-bit IPv6 checks (NAT64, 6to4, discard) and `createSsrfSafeLookup()`; hardened MCP (`envSanitizer`, Windows metacharacter checks, SSRF, `redirect: 'error'`, higher tool risk tiers, blocked internal env template expansion), plugin loader (default Tier 3, no built-in overwrite), desktop bridge (`PATHS.data` `0o700`/`0o600` + SHA-256 check), gateway RBAC (`/rsi`, `/cron`, `/task`, `/self`, fail-closed Discord/Slack allowlists), server token masking, HTTP security headers, and WS Origin/control-frame checks.
- **Plugins, Yongyeon, Infra & Dependencies**: Hardened all 10 workspace plugins (`code-graph`, `data-table`, `sqlite-explorer`, `markdown-vault`, `api-inspector`, `rss-briefing`, `clipboard-tools`, `env-doctor`, `gnm-perception` sidecar, `yongyeon-bridge`); hardened Yongyeon (`trustScope` cap, reserved bot IDs + `409 Conflict`, single-use Ed25519 passports, `0o700`/`0o600` DB perms, sanitized rollout traces, TTS `--text=`/`redirect: 'error'`/env `{out}`, `allow_pickle=False`, GLB v2 external-URI rejection, security headers); bound `docker-compose.yml` to `127.0.0.1:3199:3199` with `no-new-privileges` and `cap_drop: ALL`; added Vercel security headers; enforced `--frozen-lockfile` in `release.yml`; updated `zod` (`4.6.7`), `fast-xml-parser` (`5.12.2`), and `pnpm-workspace.yaml` overrides (`ws@^8.23.0`, `protobufjs@^7.6.6`) — `pnpm audit` reports **0 known vulnerabilities**.

## [2.1.0] - 2026-12-27

### Reliability and provider independence
- **Typed feedback wire contract:** partial responses and guardrail interceptions now emit canonical discriminants; duplicate-loop warnings, retry details, and actual breach reasons survive serialization. Added producer-to-wire regression coverage without provider calls and aligned existing tests with the typed model.
- **Provider policy:** automatic model fallbacks stay within the requested endpoint unless explicitly opted into cross-provider transfer. Auto stage choices follow an explicitly configured default model's endpoint. Ineligible models are never force-dispatched.
- **Embeddings:** explicit local/Ollama/OpenAI/Gemini selection is respected. Ambiguous cloud keys require a selection; failures do not switch provider. Embedding spaces are separated by provider/model (and Ollama endpoint), with old vectors retained for explicit reindex.
- **Media:** STT selects one configured local or cloud provider and fails closed. Image generation rejects unsupported chat-only endpoints; video analysis and realtime Live remain optional Gemini adapters until other capability implementations are available.
- **Aria Live Studio:** added the isolated text-only broadcast profile and endpoint; fenced concurrent/reset turns, unloads inactive studio iframe, and suspends idle speech when hidden. Voice is opt-in and local browser by default; explicit TTS selection and rate/pitch-aware cache never silently switch providers. See [provider policy](docs/CONFIG.md#per-feature-provider-policy).

### Added
- **Test Runner Sharding, Parallel CI Matrix & Sensory Reflex Integration Suite (`scripts/run_all_tests.ts`, `.github/workflows/ci.yml`, `tests/harness/sensory-reflex.test.ts`)**:
  - Registered all 12 test categories (`data`, `gateway`, `infra`, `live-control` added to `KNOWN_CATEGORIES` and `package.json` scripts), added round-robin `--shard=k/n` sharding, opt-in per-suite isolated `--concurrency=N` parallel execution, and slowest-suite timing summaries.
  - Split GitHub Actions CI into a 3-shard parallel matrix (`ubuntu-latest` + `windows-2022`) running alongside a dedicated `workspace-and-eval` job, with non-runtime `paths-ignore` filters for docs and `apps/website/**`.
  - Added deterministic integration coverage in `tests/harness/sensory-reflex.test.ts` verifying `runWithConcurrencyLimit` ordering/caps, multi-turn `SessionFatigueMonitor` `toState`/`fromState` persistence and `turn_completed` recovery, and `ProprioceptionMonitor` latency-to-pressure reflex wiring.
- **Official Website SEO/GEO & Bilingual Documentation Polish (`apps/website/`, `README.md`, `README.ko.md`, `docs/CORE_RULES.md`)**:
  - Added `robots.txt`, `llms.txt`, Open Graph/Twitter metadata, JSON-LD `SoftwareApplication` structured data, `<noscript>` crawler fallback, and dynamic route titles on the official website, and refined EN/KO product and documentation copy.
- **Nociception / Fatigue Monitor & Proprioception Telemetry (`src/core/engine/fatigue-monitor.ts`, `src/infra/telemetry/index.ts`, `src/infra/sqlite.ts`)**:
  - Implemented Zone B **Nociception / Fatigue Monitor** (`SessionFatigueMonitor`, `reduceFatigueState`, `evaluateFatigueSnapshot`, `fromState`/`toState`) to deterministically accumulate multi-turn session tool failures, error-category repeats, high-level compaction pressure, XML retries, security breaches, and duplicate-call churn into immutable `FatigueSnapshot` DTOs (`fresh` → `elevated` → `fatigued` → `critical`), wired end-to-end across `ResponseDispatcher` (`fatigueSignals`) → `AgentLoop` (multi-turn persistence, `turn_completed` recovery, live `fatigued`/`critical` status alerts) → `/status` with unit tests in `tests/core/fatigue-monitor.test.ts`.
  - Implemented Zone B **Proprioception / Host Telemetry** (`ProprioceptionMonitor`, `classifyHostPressure`, `measureWalFootprint`, `getTrackedSqliteDatabasePaths`) to sample host CPU/memory pressure, targeted SQLite WAL footprints across tracked and canonical DB files (without recursive directory crawling), and per-model EWMA latency/error rates (both success and failure paths) into `ProprioceptionSnapshot` DTOs, wired into `ResponseDispatcher` (`runWithConcurrencyLimit` bounded parallel tool execution), `Harness` (`preferCompactContext` reflex under high host pressure), and `/status` with unit tests in `tests/infra/telemetry.test.ts`.
  - Hardened `PathGuard` symlink resolution to fail closed on `ELOOP`, `EACCES`, and `EPERM` errors instead of silently falling through.
  - Promoted both subsystems from Planned Slots to Implemented in `docs/CORE_ARCHITECTURE.md` (v1.2.0), `docs/CORE_ARCHITECTURE_ATLAS.md`, and `docs/assets/biomimetic-body-map.svg`.
- **Core Engineering Rules & Architecture Suite (`docs/CORE_RULES.md`, `docs/CORE_ARCHITECTURE.md` v1.1.0, `docs/CORE_ARCHITECTURE_ATLAS.md`, `docs/assets/biomimetic-{body,brain}-map.svg`)**:
  - Codified the 6 Core Engineering Rules & development philosophy signed by Isa (Yoonjong Ryu / `@yoonjonglyu`, RyuisLabs) in `docs/CORE_RULES.md` (Precision & Certainty Over Speed, Asymmetric Two-Zone Complexity, Membrane-First Boundary Integrity, Verified Causality, Honest Planned Slots, and Local Sovereignty & Austere Engineering) with a 6-point commit/design gate and index links in `docs/README.md`.
  - Authored and audited the biomimetic 1:1 human body & brain-region ↔ Brain Harness mapping specification against the post-refactor codebase (adding **Motor Cortex**, **Insula/mPFC**, and **Composition Root**, separating ACC from Motor Cortex and Basal Ganglia, correcting `token-estimator.ts` path and `modules/council/` partial status, and indexing all newly split Zone B helpers and `runtime-hooks.ts`), while reserving unimplemented subsystems (Proprioception, Nociception/Fatigue, Glymphatic/Sleep Consolidation, Remote Swarm Bridge, DMN, Theory of Mind) as explicit planned slots.
  - Split visual diagrams and role-alignment audit tables into `docs/CORE_ARCHITECTURE_ATLAS.md` with custom full-body anatomical SVG (`docs/assets/biomimetic-body-map.svg`), sagittal neuroanatomy SVG (`docs/assets/biomimetic-brain-map.svg`), and Mermaid signal-flow, Two-Zone module map, and Kernel IoC Zero-SCC DAG graphs.
  - Specified physiological-to-architectural boundary membranes/junctions (LLM Wire Boundary, Zero-Trust Guard Boundary, Tool Dispatch/Middleware, Channel/Plugin Ingress, RSI/Sandbox, Kernel IoC) and codified the **Two-Zone Complexity Boundary** (Zone A Complex Integration vs. Zone B Atomic Functional Simplicity + KISS/SOLID matrix, 5 forbidden boundary crossings, and 5-point surgical review gate).
- **Blender-Crafted Yongyeon 3D Assets, VRM Optimizer & Motions (`apps/yongyeon`)**:
  - Built and integrated **17 lightweight East Asian ink-wash GLB models** (`/models/*.glb`, **~542 KB total**) with instant procedural fallbacks: `pavilion.glb`, `iljumun.glb`, `pine.glb`, `tea_set.glb`, `armillary.glb`, `aria_dragon_kit.glb`, tintable `hideout_bot.glb`, `mirror_stone.glb`, `lotus.glb`, `bell_tower.glb` (with swinging `BellBody` pivot), `lantern.glb`, `stone_lantern.glb`, `obsidian_crag.glb`, `craft_bench.glb`, `scroll_rack.glb`, `spirit_wisp.glb`, and `relic_jade.glb`, served with `model/gltf-binary` and `Cache-Control: public, max-age=3600`.
  - Added lossless-extension VRM/GLB texture optimizer `apps/yongyeon/scripts/optimize_vrm.py` (preserving 100% of VRM 0.x/1.0 extensions, skinning, blendshapes, and SpringBones while shrinking embedded textures — e.g. `aria.vrm` `19.1 MB → 6.4 MB`, `-66.5%`).
  - Added 4 Blender-authored VRM 1.0 motion clips (`idle_pond_sit`, `emote_warm_wave`, `emote_whiteboard_sketch`, `emote_keyboard_craft`; **10 clips total** in `motions/manifest.json`).
  - Added 1600×900 Blender-rendered Yongyeon 3D sanctuary hero image (`apps/website/public/yongyeon-sanctuary-3d.png`).
- **Agent-Executable Yongyeon Lifecycle (`plugins/yongyeon-bridge` v0.2.0)**:
  - Added `yongyeon_world.statusAsync()`, `startAsync({ openBrowser })`, and `stopAsync()` with loopback origin validation, managed PID tracking (`<BRAIN_HOME>/data/yongyeon/yongyeon.pid`), readiness polling, and end-to-end lifecycle test coverage.
- **Generic Dynamic Plugin & MCP Auto-Routing (`src/core/context/`, `src/plugins/loader.ts`)**:
  - Added `extractDynamicToolTokens()` in `skill-scorer.ts` to derive IDF-weighted routing tokens from dynamic plugin/MCP module names, function names, and descriptions without hardcoding per-plugin lists.
  - Extended `ContextRouter._hasToolHint()` to recognize registered dynamic skill names and primary tokens so short plugin/MCP queries escape Tier 0 micro mode (greetings remain Tier 0 with 0 tools).
  - Forwarded optional `keywords`, `intentPatterns`, and `relatedSkills` metadata on plugin tool registration in `plugins/loader.ts`.
- **Unified Cached-Token Telemetry (`src/models/providers/`)**:
  - Mapped Google Gemini `usageMetadata.cachedContentTokenCount` (`google.ts`) and OpenAI-compatible `usage.prompt_tokens_details.cached_tokens` / `usage.cached_tokens` (`base.ts`) into `ProviderTokens.cached` for both `generate()` and `generateStream()`.
- **Per-Server MCP Handshake Timeout Option (`src/plugins/mcp/`)**:
  - Added optional `initTimeoutMs?: number` to `McpServerConfig` and exported `resolveMcpInitTimeoutMs()`.

### Changed
- **Internal Typed Object Model & LLM Wire-Boundary XML Separation (Architectural Invariant #6)** (`src/types/session.ts`, `src/protocol/builder.ts`, `src/prompts/`, `src/core/engine/`, `src/core/context/`, `src/harness/`, `src/modules/chronicle/`):
  - Codified **Invariant #6** across `BRAIN.md`, `docs/HARNESS.md`, `docs/ELASTIC_CONTEXT.md`, and `skills/xml-native-agent-loop/SKILL.md`: internal subsystems exchange pure typed objects/DTOs only, while XML serialization/deserialization occurs strictly at the LLM I/O boundary (`PromptBook.compose()` + `protocol/builder.ts` / `protocol/parser.ts`).
  - Added structured `HistoryToolMeta`, `HistorySummaryMeta`, `TurnFeedbackPayload`, `TurnInput`, and `ChronicleSnapshot` types; refactored `ResponseDispatcher`, `BrainEngine`, `AgentLoop`, `Harness`, `ContextBudgetManager`, `BudgetCompactor`, `EngineRunner`, and `AgentChronicle` to store and pass structured objects instead of inline XML strings (retaining legacy XML string fallbacks only for previously persisted sessions).
  - Moved `cacheManager.buildXmlContext(session)` and `serializeTurnInputToXml(userInput)` serialization into `PromptBook.compose()`, eliminating mid-engine XML string construction and regex re-parsing.
  - Extended `TurnFeedbackPayload` with structured `step_execution` and `verification_request` payloads for `PlanCoordinator`, removing all remaining XML string construction and `cacheManager.buildXmlContext()` calls from `src/core/engine/`.
  - Decoupled `src/core/engine/` from optional `modules/desktop/*` and `modules/rsi/*` via downward-inverted `src/core/engine/runtime-hooks.ts` wired in `src/composition/bootstrap.ts` (zero direct `core/* → modules/*` imports).
  - Centralized all memory/context/skill LLM XML serialization into pure Layer-1 wire-boundary codecs in `src/protocol/renderers.ts` (`renderFactLedgerXml`, `renderLtmXml`, `renderDomainGuidanceXml`, `renderSkillCatalogXml`, `renderProfileContextXml`, `renderCrossChannelLinesXml`, `renderHarnessSpecXml`), adding pure DTO snapshot methods (`getSnapshot`, `getGuidanceSnapshot`, `getCatalogSnapshot`, `getMicroHeaderSnapshot`, `getContinuityEventDtos`) across `fact-ledger.ts`, `long-term-memory.ts`, `domain-library.ts`, `skill-loader.ts`, `profile-memory.ts`, and `unified-timeline.ts` and wiring `PromptBook.compose()` to render exclusively through `protocol/renderers.ts` (0 `escapeXml` across `src/core/`).
  - Locked **Invariant #6** and **Two-Zone boundary** static + runtime checks into `tests/core/invariants.test.ts` (blocking `core/* → modules/*` imports, `escapeXml` inside `src/core/`, mid-engine XML builders in `src/core/engine/`, and reverse coupling from `src/protocol/` or `src/guards/`).
- **Zone A / Zone B Giant-File Responsibility Split (`src/core/engine/`, `src/core/memory/`, `src/models/`)**:
  - Split `src/core/engine/response-dispatcher.ts` by extracting pure Zone B helpers into `src/core/engine/tool-dispatch-helpers.ts` (tool classification, vision-frame extraction, pull-hydration LRU eviction, working-memory/cache sync) and `src/core/engine/tool-guardrail-evaluator.ts` (duplicate-loop, polling circuit breaker, and consecutive-failure streak evaluation), re-exporting `extractAndStripVisionImages` for full backward compatibility.
  - Split `src/core/memory/profile-memory.ts` by extracting SQLite DDL/row mapping/record merge helpers into `src/core/memory/profile-memory-schema.ts` and pure micro-header snapshot assembly, lexical/RRF ranking, and record search into `src/core/memory/profile-memory-snapshot.ts`.
  - Split `src/models/index.ts` by extracting pure model settings normalization, patching, endpoint merging, fallback hop ranking, timeout budgeting, and health/endpoint projections into `src/models/model-registry-helpers.ts`.
  - Removed all 6 `@deprecated` XML compatibility wrappers from `src/core/` (`buildXmlContext`, `buildXmlGuidance`, `buildMicroHeaderXml`, `formatContinuityLines`, `buildCatalogXml`), switched `preturn-router.ts` to emit pure `CrossChannelEventDto[]`, and migrated all 7 test callers to DTO snapshots + Layer-1 `src/protocol/renderers.ts`.
  - Completed the remaining Zone B / outer-interface responsibility splits with 100% export compatibility: `src/prompts/xml-formatters.ts` (from `prompts/index.ts`), `src/core/context/budget/compactor-helpers.ts` (from `compactor.ts`), `src/infra/state/session-schema.ts` (from `infra/state/index.ts`), `src/gateway/session-queue.ts` (from `gateway.ts`), `src/commands/model-helpers.ts` (from `commands/model.ts`), and `src/commands/setup-wizard.ts` (from `commands/system.ts`).
- **Profile Language Removal & Explicit Response Language Policy**:
  - Removed `traits.language` from all 15 built-in profile JSONs, `AgentProfile['traits']`, `ProfileOrchestrator`, `character-forge.ts`, `/profile show`, `proactive-synthesizer.ts`, and the Web Cockpit `prof-input-lang` selector.
  - Kept `<response_language>` explicit-only (`/locale response en|ko|auto`), and added a compact input-language matching constraint (`Reply in the user's language unless <response_language> is set.`) for non-persona operational profiles while preserving the `< 1,200` Micro token budget.
- **Unified `<pull_catalog>`, Semantic `<user_request>` Grouping & Strict `<system>` Immutability (`src/prompts/index.ts`, `src/core/skills/skill-loader.ts`, `src/agent-tools/skill/`)**:
  - Consolidated `<available_skills_catalog>`, `<available_skill_index>`, `<available_knowledge>`, and `<agent_chronicle>` into a single `<pull_catalog>` block (`<tools via="...">`, `<skills via="...">`, `<memory via="..." chronicle="N" />`) and hid `<pull_catalog>` in `unattendedDoll` sandboxes.
  - Absorbed legacy `make-plan`/`review` `<template>` blocks into `<active_skill>` and grouped flat `<user_request>` siblings into semantic containers (`<directives>`, `<memory_context>`, `<session_state>`), omitting empty groups automatically.
  - Moved runtime-mutable character scene (`dynamicScene`) out of `<system><role><scenario>` into `<memory_context><current_scene>` so `<system>` remains 100% byte-stable across turns and scene updates.
- **Guardrail Slimming, Role/Doll Separation & Tier 0/Loop Token Optimization (`config/guards/`, `config/profiles/`, `src/protocol/builder.ts`, `src/prompts/index.ts`, `src/core/context/`, `src/core/memory/profile-memory.ts`, `src/agent-tools/voice/skill.json`)**:
  - Slimmed `agent.md` (`3,184 B → 1,502 B`) and `coding.md` (`4,515 B → 1,445 B`) while preserving XML protocol rules and core coding invariants.
  - Stripped dead `traits`, redundant `context`, tone fluff, and copy-pasted `Voice I/O` constraints from non-character profiles (`developer`, `architect`, `reviewer`, `game-developer`, `chat`), delegating personality/voice to mounted `<doll_identity>` and moving the voice-only rule into `voice/skill.json`.
  - Separated unidirectional harness feedback wrappers in `builder.ts` (`<tool_feedback>` / `<system_feedback>` instead of reusing `<agent_response>`), removed mid-loop `<context_layer>` duplication, slimmed `<tool_result>` (`id` attribute, dropped `<tokens_used>`/`<execution_ms>`/redundant `<summary>`, `5,000`-char default cap).
  - Tightened Tier 0 routing (`historyLimit` `4 → 2/3`, compact `<pull_catalog>`, minimal `<runtime_environment>`), added `<skill_library>` compact types & `iteration > 0` `params`-density downgrade, distance-based `<conversation_history>` decay (`<= 2` turns mid-loop), `<temporal>` `local_time` dedup, `<verified_state>` last-action loop dedup, and structured bullet L2 compaction summaries (`maxOutputTokens: 300`).
- **Prompt Prefix-Cache Alignment & Skill Loader Throttle (`src/prompts/index.ts`, `src/core/skills/skill-loader.ts`)**:
  - Sorted `<skill_library>` and `<pull_catalog><tools>` alphabetically and moved volatile `<runtime_environment now="...">` immediately before `<user_input>` inside `<user_request>` so minute-level timestamps no longer invalidate cached tool/skill/memory/history prefixes.
  - Added a `1.5s` default runtime throttle to `skillLoader.ensureFresh()` (`0ms` in test environments, bypassable via `{ force: true }`).
- **MCP Cold-Start Handshake Timeout (`src/plugins/mcp/mcp-client.ts`)**:
  - Raised default MCP `initialize` handshake timeout to `60,000ms` for stdio (covering cold `npx`/`uvx` downloads) and `30,000ms` for HTTP while keeping per-tool `timeoutMs` at `20,000ms`.
- **Documentation, Golden Eval & Live Links (`BRAIN.md`, `docs/HARNESS.md`, `docs/ELASTIC_CONTEXT.md`, `docs/SKILLBOOK.md`, `docs/DOLLS_ARCHITECTURE.md`, `docs/README.ko.md`, `evals/golden-tasks.json`, `docs/MCP.md`, `docs/I18N.md`, `skills/brain-self-guide/SKILL.md`)**:
  - Updated XML protocol, `<pull_catalog>`, stateless mid-loop retention, prompt-caching alignment, MCP handshake timeout & dynamic auto-routing docs, `golden-tasks.json`, I18N/profile language docs, `brain-self-guide`, and live website/design-system links (`https://archive.ryuislabs.com/brain/`, `https://docs.ryuislabs.com/`).

### Fixed
- **Stateless Mid-Loop Context Retention & Empty `<context_layer>` Guard (`src/prompts/index.ts`, `src/protocol/builder.ts`)**:
  - Retained `<profile_context>` (limiting `touchRecall` to `iteration === 0`), `<domain_lessons>` (resolved against `routingInput || userInput`), and `<harness_guidance>` across stateless `iteration > 0` tool loops so mid-loop iterations retain user and domain grounding.
  - Guarded `buildContextLayerXml()` to emit `<context_layer>` only when structured state (`chat_summary`, non-empty `working_memory`, or pending `active_plan`) exists.
- **Model Routing & Fallback Timeout Resilience (`src/models/`)**:
  - Added read-only `commitProbe: false` option to `FallbackRouter.buildCandidateChain()` and applied it in `getFallbackChainPreview()` / `resolveHealthyModelId()` so preview checks no longer steal `HALF_OPEN` recovery probes from real dispatch.
  - Wired top-level `options.timeoutMs` into `executeWithRetry()` with a hard `AbortSignal` race so stalled provider SDK calls respect fallback hop timeout budgets promptly.
  - Added `gemini-4-carbon` to `config/models.json` alongside deprecated `gemini-4-argon`.
- **Test Isolation (`tests/gateway/audio-transcription.test.ts`)**:
  - Cleared and restored host `BRAIN_STT_CMD` in the Gemini audio mock test so local STT settings in `~/.brain/.env` do not hijack hermetic assertions.

---

## [2.0.11] - 2026-12-26

### Added
- **Official Product Website & Documentation Hub (`apps/website`)**:
  - Built Vite 6 + React 19 + TypeScript official website and bilingual (KO/EN) docs hub using **`asharyu-design-react@1.0.0`** and **`asharyu-design-token@2.1.2`** (Yin-Yang light/dark themes, Wu Xing semantic tokens, interactive `RuntimeDiagram`, `SetupConfigurator`, 8-section `DocsPage` with sticky sidebar, and FAQ `Accordion`).
  - Added `.github/workflows/deploy-website.yml` (GitHub Pages deployment at `https://yoonjonglyu.github.io/brain/`) and `apps/website/vercel.json`.
- **Upgraded Bilingual Onboarding Wizard & Installer UX (`harness/brain/src/cli/env-wizard.ts`, `install.ps1`, `install.sh`)**:
  - Unified `brain init` / bare `brain setup` / `brain setup wizard` / `brain env wizard` into a bilingual 5-step wizard supporting multi-provider fallback loops, local Ollama detection, HITL approval mode presets (`manual`/`auto`/`turbo`), live gateway verification, local `sherpa-onnx` STT auto-detection, and tailored next-steps cheat sheets.
  - Added `tests/core/env-wizard.test.ts` hermetic coverage.
  - Hardened `install.ps1` with `brain.cmd` fallback for `AllSigned`/`Restricted` execution policies, `npm link --ignore-scripts` fallback, and optional first-run `brain init` launch.
- **Usability-First Getting Started Guides (`docs/GETTING_STARTED.md`, `docs/GETTING_STARTED.ko.md`)**:
  - Added concise EN/KO onboarding, everyday interfaces, local open-source STT (`sherpa-onnx` + `SenseVoiceSmall int8 2024-07-17` + `Silero VAD`), extension, and troubleshooting guides; aligned root/workspace READMEs and fixed UTF-8 mojibake in `apps/README.md`.
- **Harness² Live Score-Driven PPC Loop (`harness/brain/src/core/engine/`)**:
  - Extended `Harness2Spec.toSystemPromptSection()` to serialize non-empty `c3_memory.working_memory` (`<memory_hints>`), `c6_scripts`, `c7_subagents`, and `c8_plugins` with XML escaping.
  - Wired System 1 `defaultDecisionEngine.score()` inside `Harness2Loop.probeAsync()` (blending `0.65 * base + 0.35 * sys1Score` when `conf >= 0.7`) and score-driven `compose()` (`metadata.winner`: `'invariant' | 'domain' | 'balanced'`) while preserving the `c2_guards` safety union.
  - Added `runner.shouldUseRecursiveHarness()` auto-trigger on failure recovery / complex learned domains and conditional failure-recovery domain lesson injection in `prompts/index.ts` (0 extra Tier-0 tokens on normal turns).
- **RSI Autonomous Failure-Cluster Diagnosis Queue & Monorepo Worktree Resolution (`harness/brain/src/modules/rsi/`)**:
  - Added `rsi_diagnoses` table and CRUD (`recordDiagnosisHit`, `getDiagnosis`, `listDiagnoses`, `dismissDiagnosis`, `markDiagnosisProposed`) in `RsiProposalStore`.
  - Added `diagnosis-observer.ts` (`buildFailureSignature`, `startRsiDiagnosisObserver`, `stopRsiDiagnosisObserver`) listening to `globalEventBus` `turn:completed` events (threshold 3; ignores success/interrupted/safety-refusal/conversational; strictly queues for review without auto-editing code), wired in `runner.initialize()` outside tests.
  - Added `GET /v1/rsi/diagnoses`, `POST /v1/rsi/diagnoses/:id/dismiss`, `openDiagnoses` in `/v1/rsi/status`, `/rsi diagnoses [open|all|<status>]`, and `self.listDiagnosesAsync()`.
  - Upgraded `linkNodeModulesJunction`/`unlinkNodeModulesJunction` for pnpm monorepo `harness/brain/node_modules` layouts and added `resolvePackageBin()` for hoisted/local `tsx` and `tsc` verification commands.
- **Yongyeon (龍淵) 3D Sanctuary & World Model (`apps/yongyeon`)**:
  - Deterministic headless 6-zone world kernel (`pond`, `nest`, `archive`, `craft`, `observatory`, `courtyard`) with `node:sqlite` WAL event sourcing, invariant checks, replay, and zero-side-effect `WorldBranch` What-if rollout sandbox with prediction-error tracking.
  - Three.js r187 first-person East Asian ink-wash sanctuary inside misty black obsidian cliffs with mirror-like subsurface-glowing jade-green water (GLSL Fresnel shader), stone stepping path & height sampler (`getWalkGroundHeight`), curling ink-wash mist, gnarled pine trees, drifting golden parchment lanterns, curved Giwa pavilions, rotating armillary, swinging cron bell, `일주문` public courtyard gate, and automatic 2D ink-wash canvas fallback (`canvas-stage.js`).
  - Built-in cute chibi-anime 3D Aria avatar (`apps/yongyeon/src/renderers/web-play/aria-avatar.js`): ~3.8-head rounded silhouette modeled after `aria-2d.png` with 3-band toon shading & ink outlines, bigger sparkling `512×512` dynamic anime face (blinking, player eye-tracking, lip-sync, 7 DOLL expressions), 7-strand fluffy silver-to-mint bangs + bouncy ahoge + side bun/navy bow/jade cloud hairpin, fluted clearcoat crystal-jade dragon horns with inner glow core & gold collars, gold-trimmed navy cropped blazer, bell-flared pleated skirt with white lace trim, white knee socks & rounded ankle boots, `512×512` scaled S-curve dragon tail with scalloped translucent fin ribbon, hovering spirit orb (`여의주`), `orb_cradle` idle motion, and full-body choreographed emotes.
  - VRChat-grade **VRM 0.x/1.0 + GLB external avatar engine, CC0 Aria forge pipeline & 1-click UI switching** (`apps/yongyeon/src/renderers/web-play/vrm-avatar.js`, `apps/yongyeon/scripts/build_aria_vrm.py`): `@pixiv/three-vrm@3.7.0` + `GLTFLoader` (optional DRACO/Meshopt decoders), MToon cel-shading, `VRMSpringBone` physics, `LookAt`, blinking, lip-sync, 7 DOLL expressions, `isVrm0`-aware 54-bone Living Idle Choreography (`relaxed_sway` / `orb_cradle` / `hands_front` / `sanctuary_gaze` + 30-bone graduated finger curl + conversational gestures), sculpted bone-mounted Azure Dragon accessories, persistent avatar API (`GET/POST/DELETE /api/world/avatar`, `POST /api/world/avatar/setup` with instant preset cache, `GET /api/assets/avatar/current`, `glTF` magic-header validation, 60 MB limit), 1-click UI buttons (`🐉 아리아 VRM 적용` / `✨ 기본 3D 복원` / drag-and-drop `#avatar-dropzone`), and CLI (`brain yongyeon avatar-setup|avatar-status|avatar-reset`, staging `build_aria_vrm.py` into `dist/bundled-apps/yongyeon/scripts/`).
  - **VRM 1.0 Motion Clip Player & Offline `GNM Body` Retargeter (`apps/yongyeon/src/renderers/web-play/motion-player.js`, `apps/yongyeon/scripts/retarget_gnm_motion.py`, `motions/*.vrma.json`)**: Pure-ESM crossfading motion player with exact `R_y(π)` VRM 1.0↔0.x basis conversion, idle playlist rotation, one-shot emote transitions (`wave` / `tea` / `celebrate` / `sparkle`), additive breathing & speech gesture layering, `prefers-reduced-motion` pause support, 6 curated default clips + `manifest.json`, `#motion-clip-select` UI preview, and offline Python 3.9+/3.12 `google/GNM` 64-joint retargeting CLI staged into `dist/bundled-apps/yongyeon/scripts/`.
  - **World Model × System 1 Decision Model Core (Phase 1–3, `docs/WORLD_MODEL_DECISION_PLAN.md`)**:
    - Bidirectional sanctuary contract `POST /v1/dolls/interact` (`doll_sanctuary_events` idempotency table, per-event cooldowns, daily bounded delta caps, secret redaction, non-autonomous budget isolation, and `craft_relic`/`rollout_feedback` journal logging) paired with `BrainBridgeClient.reportSanctuaryInteraction()` and `inferSanctuaryAction()`.
    - Vendor-neutral System 1 layer under `harness/brain/src/models/decision/` (`DecisionModelAdapter`, `HeuristicDecisionAdapter`, `JevDecisionAdapter`, `SmallLlmDecisionAdapter`, `CompositeDecisionEngine` with turn call cap, `CalibrationLedger` Brier/ECE metrics, and `DryRunWorldModel` reusing `shell-guard.ts` hardline boundaries).
    - Exposed shared `defaultDecisionEngine`, `GET /v1/models/decision/metrics`, `POST /v1/world-model/dry-run` (bounded to 12 actions, preserving `shell-guard.ts` hardlines), and `decision` telemetry inside `GET /v1/dashboard/overview` (`buildDashboardOverview()`).
    - Added `POST /v1/models/decision/feedback` for real-time Brier/ECE calibration updates and added the Mission Control **System 1 Decision & Dry-Run Safety** card (`#ov-decision-card`) with EN/KO i18n parity in the Brain Web Cockpit.
    - Added `CalibrationLedger.listRecent()`, `GET /v1/models/decision/ledger`, `POST /v1/models/decision/evaluate`, `decision.recent` inside `/v1/dashboard/overview`, and 1-click 👍/👎 calibration feedback controls inside `#ov-decision-card`.
    - Opt-in zero-coupling hooks: conservative `decisionEngine` ping suppression in `DollHeartbeatEngine`, `evaluateAdaptiveDecisionAsync()` preserving `explicitModel`, and Yongyeon `simulateRollout()` calibrated `rubricScores` / `confidence` / `gateDecision` (`execute` | `escalate` | `hitl`) with optional `decisionScorer`.
  - **Yongyeon v0.5 Living Interaction Upgrade (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Structured `<aria_act ... />` embodied choreography parser (`src/embodiment/choreography.js`) with whitelist validation, hidden-tag sanitization, SSE `choreography` broadcast, and fallback inference.
    - Autonomous ambient life planner (`src/embodiment/ambient-life.js`), live Brain `/v1/events/stream` SSE subscription, and compact `recent:` sanctuary memory line inside `<world_observation>` (`<= 200 tokens`).
    - Proximity greeting (`< 3.4m`, 45s cooldown), mood-driven pond luminescence tinting, opt-in procedural Web Audio sanctuary soundscape (`soundscape.js`, OFF by default via `#btn-sound-toggle`), and rollout `confidence` / `gateDecision` badges in the Make tab.
  - **Yongyeon Agent Company / Hideout Phase 1 (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added `agent_bot` entities with honest provenance (`brain-profile` | `brain-session` | `world-local`), idempotent `CollaborationEnvelope` log (`collabLog`), `huddle` standup gathering, and VRChat-style synchronized zone emote echoes (`src/kernel/rules.js`, `src/kernel/seed.js`, `src/embodiment/hideout-crew.js`).
    - Added Hideout REST API (`GET /api/world/hideout`, `POST /api/world/hideout/{seed,huddle,collab,chat}`) with SSE `collab` beams and zero-token ambient bot collaboration.
    - Added stylized 3D bot avatars, quadratic Bezier collaboration beams (`triggerCollabBeam`), `[E]` targeted bot proximity chat, `walkToEntity()`, and the right-rail `#hideout-card` team panel.
  - **Yongyeon Performance, SSE & 2D Parity (`apps/yongyeon`)**:
    - Optimized `SqliteWorldStore` with `PRAGMA synchronous=NORMAL`, `busy_timeout=5000`, `temp_store=MEMORY`, composite indexes (`idx_world_events_type`, `idx_rollout_traces_base`), cached prepared statements, static-zone write skipping, and `world_snapshots` retention cap (`seq=0` + latest 50).
    - Fixed live Brain SSE event name matching (`agent_activity`, `doll_activity`, `turn_completed`, `snapshot` caching), added 25s SSE keepalive heartbeats, and added `Cache-Control: public, max-age=3600` for `/motions/`.
    - Fixed 3D entity despawn disposal leaks (`disposeObjectTree` + `nameplateTextures` cleanup), paused 3D/2D rendering when `document.hidden`, added 2D `agent_bot` + `triggerCollabBeam` parity + logical background fill fix, and added lazy `.obs-details` fetches and `applyWorld()` DOM dedupe.
  - **Yongyeon External Bot Peer Gateway & Stdio MCP Server (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added `src/peers/peer-gateway.js` (SHA-256 hashed scoped tokens with `timingSafeEqual`, `courtyard`/`hideout` trust boundaries, self-only anti-impersonation, `maxHops=3`, per-minute rate limiting, and per-bot inbox).
    - Added Peer HTTP routes (`GET /api/world/peers`, `POST /api/world/peers/register`, `DELETE /api/world/peers/:botId`, and Bearer-authenticated `observe|inbox|act|feedback|reply`) and honest inbox routing in `POST /api/world/hideout/chat` for live external peers (`provenance: 'external-peer'`).
    - Added zero-dependency stdio MCP server (`src/mcp/mcp-server.js`, `cli.js mcp`) exposing 7 tools (`yongyeon_join`, `yongyeon_observe`, `yongyeon_inbox`, `yongyeon_move`, `yongyeon_emote`, `yongyeon_feedback`, `yongyeon_reply`) for Hermes, Dot, Muse, Claude Code, and Codex.
  - **Yongyeon Hideout Phase 2 (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added pure `src/embodiment/office-projection.js` (`buildOfficeProjection`, `normalizeOfficeTaskStatus`, `stale > 45s` detection, zero fake offline tasks), `GET /api/world/office`, and `POST /api/world/dry-run` (forwarding to Brain `/v1/world-model/dry-run` with honest `local-fallback`).
    - Added interactive `#zone-drawer` slide-over (`🔍 공간 열기`, Escape-closeable) for all 6 zones: `pond` (System 1 metrics & drives), `nest` (rest & tea), `archive` (searchable beliefs/journal), `craft` (relics & live tasks), `observatory` (crons & Dry-Run safety preview), and `courtyard` (external peer register/revoke + 1-click MCP JSON copy).
  - **Yongyeon VRChat & Soul Polish (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Upgraded VRM lip-sync to smooth 5-vowel cadence (`aa`/`ih`/`ou`/`ee`/`oh`) with `setSpeechLevel(level)`.
    - Added `tea_round` kernel action, `POST /api/world/hideout/tea-round`, and `🍵 차 나누기` (`#btn-hideout-tea`) button gathering all bots around the jade pond (`energy +8`, `teaServings++`).
    - Added Photo Mode (`📷` `#btn-photo-mode` + `captureScreenshot()` PNG export), keyboard shortcuts (`1-5` cameras, `H` huddle, `M` sound, `P` photo mode, `Escape` close), and single-draw-call 40-mote 3D pond fireflies (`prefers-reduced-motion` compliant).
  - **Yongyeon Hideout Shared Quest Board & MCP Quest Tools (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added deterministic `create_quest`, `claim_quest`, `update_quest`, and `complete_quest` transitions (reward relic minting + `result_reported` `CollaborationEnvelope`), HTTP routes (`GET/POST /api/world/quests`, `POST /api/world/quests/:id/{claim,update,complete}`, `hideout`-scoped peer quest routes), and interactive Quest Board UI inside the `craft` Zone Drawer.
    - Expanded stdio MCP server from 7 to **9 tools** by adding `yongyeon_list_quests` and `yongyeon_update_quest`.
  - **Yongyeon Persistent Peer Registry & Ed25519 Courtyard Passports (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added `registered_peers` SQLite table (storing hashed tokens only, surviving server restarts) and `visitor_passports` prepared CRUD in `sqlite-store.js`.
    - Added pure `node:crypto` Ed25519 passport authority (`src/peers/passport.js`) and routes (`GET /api/world/passports`, `POST /api/world/passports/{issue,verify}`, `DELETE /api/world/passports/:id`) admitting verified guests strictly to `courtyard`, plus UI controls inside the `courtyard` Zone Drawer.
  - **Yongyeon Jade Orb Hunt Mini-Game & Atmosphere Controls (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added `start_orb_hunt`, `collect_orb` (5-zone quest awarding `energy +10` + `'여의주 빛의 결정'` relic), and `set_atmosphere` (`weather` + `lightingOverride`) transitions, HTTP routes (`/api/world/minigame/orb-hunt/{start,collect}`, `/api/world/atmosphere`), 3D/2D collectible orbs, `[E]` orb pickup, weather soundscape scaling (`setWeather`), `#btn-orb-hunt`, and weather pills in the `pond` Zone Drawer.
  - **Yongyeon World Model Time-Machine, Analytics SVG & Portable Backup (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added read-only `GET /api/world/replay?seq=N`, `GET /api/world/rollouts/analytics`, and secret-free `GET /api/world/backup` (`yongyeon.backup.v1`, excluding Ed25519 private keys and peer token hashes).
    - Added `#timemachine-card` in Tab 3 with inline SVG prediction-error sparkline, replay slider (`0..tickSeq`), and 1-click JSON backup export.
  - **Yongyeon Shared Whiteboard, Custom Bot Recruitment & 10th MCP Tool (`apps/yongyeon`, zero `harness/brain/src/` changes)**:
    - Added `pin_note` / `unpin_note` transitions (secret-masked, max 20 notes), `/api/world/whiteboard*` + `POST/DELETE /api/world/hideout/bots*` routes, UI controls in `archive` & `observatory` Zone Drawers, and expanded stdio MCP server from 9 to **10 tools** (`yongyeon_pin_note`).
  - **Yongyeon Power CLI (`apps/yongyeon/src/cli.js`)**:
    - Added `quests [--add]`, `backup [--out]`, `passport-issue [--guest --ttl --note]`, and `replay [--seq N]` headless subcommands.
  - Claude Duet × VRChat 3-tab companion UI (`동행 피드` / `3D 용연 · 작업` / `만들기 · 예측`): moonlit paper (`월백 청자`) light & `밤빛 수묵` dark themes, sanctuary brief, 5 executable routines, inline amber HITL approval gates, floating 3D spatial nameplates, VRChat-style emotes (`#emote-bar` + animations), `[E]` proximity interactions, in-world quick chat, `walkToAria()`/`walkToZone()` gliding, Brain DOLL soul card (4 drives, budget, open intention), and instance roster.
  - Mobile responsive overhaul: `100dvh` + `viewport-fit=cover` safe-area layout, `touch-action: none`, multi-touch drag-to-look, pointer-capture analog touch thumbstick (`#mobile-walk-pad`), horizontally scrollable HUD bars, and 16px mobile inputs.
  - Deep read-only `dolls.db` mirror (`dolls`, `doll_state` with `0..1 -> 0..100%` energy normalization, `doll_beliefs`, `doll_intentions.intention_json`, `doll_journal`) with deduplicated intention/journal feed cards, setup mirror (`heartbeat.json`, `models.json`, zero secrets), `GET /api/world/doll`, `POST /api/world/emote`, and `POST /api/world/doll/heartbeat`.
- **Integrated `ryuis-brain` Distribution (Option A)**:
  - Registered `yongyeon-bridge` (`@ryuislabs/brain-plugin-yongyeon-bridge`, tool `yongyeon_world`) as the **10th official bundled plugin** (`OFFICIAL_PLUGIN_CATALOG`, `/plugin install yongyeon-bridge`) with standalone SDK fallback loading and `index.d.ts`.
  - Updated `scripts/post_build.js` to stage `apps/yongyeon` into `dist/bundled-apps/yongyeon/` (17 runtime files, zero extra npm deps) and added the lightweight `brain yongyeon` CLI launcher (`scripts/run_yongyeon.js`, `bin/brain.js`).

### Changed
- **6-Layer Modular Monolith Refactoring (Phases 0–7, keeping `v2.0.10`)**:
  - **Ratcheted Architecture Fitness Guard (`tests/core/architecture-fitness.test.ts`)**: Reduced max circular SCC size from **91 files → 9 files** (-90.1%), eliminated all upward layer edges (`kernelUp: 14→0`, `infraUp: 31→0`, `guardsUp: 5→0`, `modelsToCore: 6→0`, `promptsToModules: 1→0`), and eliminated all `globalThis[Symbol.for(...)]` backchannels (`3→0`).
  - **Layer-0 Contracts & Layer-5 Composition Root**: Purified `src/kernel/contracts/{command,middleware,lifecycle,gateway,runner}.ts`, `src/kernel/constants.ts`, and `src/kernel/container.ts`; introduced `src/composition/{container,brain-runtime,bootstrap}.ts` (`bootstrapBrainComposition()`, `defaultBrainRuntime.shutdown()` unified in `server.ts` and `gateway.ts`).
  - **Self-Contained SessionRuntime & TurnPipeline**: Added `src/core/session/{turn-scope,session-runtime}.ts` (`WeakMap` ephemeral state, structurally fixing HITL `desktopActive` Kill-Switch preservation) and `src/core/engine/turn-pipeline.ts` (`TurnPipeline`).
  - **Downward-Inverted Registries**: Introduced `src/prompts/contributors.ts` (`PromptContributorRegistry`), `src/models/{pricing,runtime-hooks}.ts`, `src/infra/flag-parser.ts`, and `src/agent-tools/self/introspection-hooks.ts`.
  - **Audit P2 Fixes & Modular Splits**: Persisted `HALF_OPEN` recovery probe timestamps in `ModelHealthStore`/`FallbackRouter` (P2-1), added `windowsHide: true` on `base-driver.ts`/`docker-driver.ts`/`script-runner.ts` (P2-3), added `.unref?.()` on `TaskWorker`/`JobWorker` timers, split `windows-bridge-script.ts` (executor 1,071L → 271L), `profile-memory-{types,scoring}.ts`, and `system-{models,extensions}-routes.ts` (-351L), and replaced silent empty `catch {}` blocks with contextual `logger.debug` in `gateway.ts`, `dashboard-routes.ts`, and `windows-bridge-executor.ts`.
  - **Docs Overhaul**: Updated `docs/ARCHITECTURE_REFACTOR_PLAN.md`, `docs/HARNESS_AUDIT_2026.md`, `docs/system_architecture.md`, `docs/system_architecture.ko.md`, `docs/HARNESS.md`, and `docs/COMPONENTS.md`.
  - **Final Verification**: `tsc --noEmit` EXIT 0, `run_golden_eval.ts` 24/24 (`avgTier0Tokens: 1421`), `run_all_tests.ts` 101/101 (`100/101` + timing-sensitive `semantic-matcher.test.ts` rerun `context 4/4`), `npm run build` PASS, `verify_dist_smoke.js` 4/4 PASS.
- **Pure Zero-SCC DAG, Remaining God-File Splits & Comprehensive Full-System E2E Suite (Waves A–B, keeping `v2.0.10`)**:
  - Eliminated ALL 5 remaining local SCCs across **358 TS source files** (`sccCount = 0`, `maxSccSize = 0` locked in `tests/core/architecture-fitness.test.ts`) via `src/core/context/budget/types.ts`, `plugins/loader.ts -> commands/registry.js`, `agent-tools/skill/index.ts -> getSelfIntrospectionHooks()`, `ProactiveAssistantBridge` in `modules/tasks/types.ts`, and Layer-0 `src/kernel/bootstrap.ts`.
  - Split `src/server/web/modals.js` (1,795L → `modals.js` 754L + `modals-memory.js` 622L + `modals-profiles.js` 425L) and extracted `src/models/endpoint-helpers.ts` from `models/index.ts`.
  - Added 6-scenario isolated full-system E2E suite (`tests/e2e/full-system-e2e.test.ts`) covering CLI/backup/self-config revert, multi-session & 11 slash commands, live `BrainServer` auth/routes/SSE, task queue/worker & doll interact, plugin lifecycle & guardrails, and `BrainRuntime`/`RunnerFacade` invariants.
- Updated `scripts/verify_dist_smoke.js` (4th smoke check running `bin/brain.js yongyeon inspect` in clean production mode) and `tests/skills/plugin-catalog.test.ts` (10 bundled plugins + isolated install/load of `yongyeon-bridge`).
- Added `repository.directory: "harness/brain"` in `harness/brain/package.json` and switched README emblem `<img>` paths to npm-safe raw GitHub URLs alongside root workspace branding.

### Fixed
- **Harness Audit Wave 1 & Wave 2 Hardening (`docs/HARNESS_AUDIT_2026.md`)**:
  - Wrapped Windows `.cmd`/shim MCP stdio spawns (`npx`, `npm`, `pnpm`, `yarn`, `uvx`) via `cmd.exe /d /c` (`resolveWindowsSpawnCommand`), registered `stdin.on('error')`, and guarded `stdin.write` against `EPIPE` in `src/plugins/mcp/mcp-transport.ts`.
  - Guarded Telegram `callback_query` error fallback `answerCallbackQuery` against unhandled rejection and added timeout + empty-EOF rejection handling to `sendIpcCommand` in `src/gateway/index.ts`.
  - Updated `scripts/run_gateway.js` `resolveGatewayEntry()` to compare the newest `src/**/*.ts` mtime (outside `server/web`) against `dist/src/gateway.js`.
  - Added `doNotRetry: true` and `remediation` to `HUMAN_TAKEOVER_DETECTED` responses in `desktop-driver.ts`; enforced UTF-8 (no BOM) + `InvariantCulture` and `stdin.on('error')` inside `windows-bridge-executor.ts`.
  - Added `AbortSignal.timeout` to all 5 previously unbounded `fetch()` calls (`channel-bridge.ts`, `harnessClient.ts`, `gateway-wizard.ts`).
  - Changed `BrainServer` default host from `0.0.0.0` to `127.0.0.1`, removed plaintext `?token=` from the startup URL banner, added `stopAsync()`, and cleared/unref'd all 3 `gateway.ts` daemon intervals during shutdown.
  - Isolated `BRAIN_HOME` and `BRAIN_WORKSPACE` inside `scripts/run_golden_eval.ts` deterministic sandboxes, registered `self.listDiagnosesAsync` in `src/agent-tools/self/skill.json`, and paused the `cockpit-views.js` 1-second countdown timer when `document.hidden` is true.
- **Hermetic Test Runner Workspace Isolation (`scripts/run_all_tests.ts`)**: Overrode `BRAIN_WORKSPACE` to `PROJECT_ROOT` and cleared `WORKSPACE_ROOT`, `BRAIN_GATEWAY_MODE`, and `BRAIN_SERVER_MODE` inside the child test environment so path-guard tests no longer leak to the host global workspace (`test:skills` 14/14, `test:protocol` 3/3, `test:e2e` 1/1).
- Yongyeon release reliability: explicitly linked the workspace SDK, refreshed the lockfile, and added the app/bridge contract suite to CI.
- Yongyeon local trust boundary: loopback-only HTTP, local Host/Origin checks and mutation content types, operator-configured bridge URLs, Aria-only agent actions, standalone mode without Brain API/mirror access, non-mutating dry-run fallback.
- Yongyeon rollout consistency: per-candidate saved traces, revision/action/reuse validation, single SQLite transaction and post-commit broadcast, plus recovery regressions. Added the Virtual Office read-only design proposal.

- Structural reliability hardening (`tests/core/structural-reliability.test.ts`): preserved `HALF_OPEN` CircuitBreaker penalty & exponential quarantine (`30m -> 6h -> 24h`), filtered unverified `FallbackRouter` candidates, persisted `ModelHealthStore` snapshots, filtered non-chat models via `NON_CHAT_MODEL_RE`, blocked leaked pseudo-tool-call JSON in `OutputInterceptor`, unwrapped PowerShell read-only commands while keeping `rm`/download critical even in `turbo`, and stopped Telegram `editMessageText` retries on dead `MESSAGE_ID_INVALID`.
- Resolved all remaining broken monorepo Markdown links across `CONTRIBUTING.md`, `CONTRIBUTING.ko.md`, `CHANGELOG.md`, and `docs/AGENT_BACKEND.md`.

### Fixed
- **Web Cockpit Classic-Script Build Bug (`tsconfig.build.json`, `scripts/post_build.js`, `tests/server/web-ui-parity.test.ts`)**:
  - Excluded `src/server/web/**/*.js` from `tsc` compilation so browser classic `<script>` assets are no longer emitted with `export {};` (`SyntaxError: Unexpected token 'export'`), cleaned `dist/src/server/web` before copying `.js` files verbatim, and added `vm.Script` + no-top-level-`export` regression guards across all 11 Web UI scripts.
- **Voice STT Reliability (`src/gateway/media-handler.ts`, `src/agent-tools/voice/index.ts`, `tests/gateway/audio-transcription.test.ts`)**:
  - Updated Gemini audio fallback chain from retired `gemini-2.5-flash` to `gemini-3.5-flash-lite` -> `gemini-3.8-flash` (automatic retry on HTTP 404) and enforced UTF-8 (`PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`) for local `BRAIN_STT_CMD` subprocess calls on Windows.

---

## [2.0.10] - 2026-12-25

### Current implementation
- **i18n**: English/Korean request-scoped interface locale, session preference via `/locale`, browser persistence and server default, separate explicit `/locale response` preference, localized presentation across selected CLI/Web/gateway surfaces. See [i18n coverage](docs/I18N.md).
- **Adaptive BASIC execution**: `harness.adaptiveExecution` (default true) selects configured planner/verifier or vision model for the next existing reasoning step on complex-entry, fresh visual evidence, uncertain outcome, high-risk result or repeated no-progress signals; at most four quality decisions per execution segment. Return to baseline after evidence is consumed; availability fallback remains separate. Explicit inline/API/queued-job/manual session model pins, PLAN and unattended Doll behavior are preserved. Original goal stays bound across tool observations. See [Models](docs/MODELS.md) and [Configuration](docs/CONFIG.md).
- **Observation-bound Computer Use**: transient inspection IDs and exact `expectedName`, session ownership, foreground identity and geometry checks, stale/empty/failed capture invalidation, explicit physical versus normalized coordinates, Windows UIA InvokePattern with guarded coordinate fallback only when unsupported, and pixel/window outcome observation distinct from dispatch. Web Cockpit binds pointer input to the displayed frame; uncertain or duplicate input requires re-inspection, never blind retry. See [Gateway](docs/GATEWAY.md).
- **Voice and profiles**: five operational profiles include optional `voice` and `voice-control`; local one-shot STT/TTS/status/kill-switch Phase 1 plus multi-channel voice-note STT and RBAC-checked remote stop. Phase 2 adds opt-in Web Cockpit Live Studio browser microphone, camera/screen and playback, with Gemini Live transport. Native global PTT, double-Esc hook, non-browser audio capture and OS overlay remain prototypes/planned. Three new original and four Taego character defaults remain isolated text-only personas. See [Roles](docs/ROLES.md) and [Voice architecture](docs/LIVE_VOICE_CONTROL_ARCHITECTURE.md).
- **Plugin ecosystem**: nine official bundled plugins, explicit catalog/install/uninstall and REST endpoints; SDK and example excluded from the nine. See [Plugins](https://github.com/yoonjonglyu/brain/blob/main/plugins/README.md).
- **MCP Client Ecosystem (`src/plugins/mcp/{catalog,mcp-client,mcp-transport,mcp-types}.ts`, `src/commands/mcp.ts`)**: Added curated 12-preset official/popular MCP catalog (`/mcp catalog`, `/mcp install <preset>`), runtime `${ENV_VAR}` / `${ENV_VAR:-default}` secret-safe interpolation, `allowTools`/`denyTools` glob filtering, Streamable HTTP `Mcp-Session-Id` session continuity, `AbortSignal` kill-switch propagation (`notifications/cancelled`), Resources & Prompts bridge tools (`mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt`), live `notifications/tools/list_changed` refresh, stderr ring-buffer diagnostics, and `/mcp tools|ping|enable|disable|env` operational subcommands. HTTP SSE response correlation rejects unrelated request IDs without waiting for a persistent stream to close; see [MCP operations](docs/MCP.md).
- **Verification snapshot**: local hermetic run discovered 94 suites, with 93 passing initially; the self-knowledge skill version metadata failure was corrected and its isolated suite rerun passed (94/94 across verification runs). Strict typecheck, production build, dist CLI smoke, Golden Eval 24/24 and 12 plugin tests across 11 packages passed. Independent npm consumer test verified the compiled CLI, native SQLite, all nine bundled plugin installs/removals and preservation of custom profiles through asset sync. No external live provider/MCP calls, real browser media, or deployed gateway restart were part of these checks. The full CI run on the exact release commit is the final tag gate.

- **Gateway exposure**: external HTTP API and Web Cockpit are independently opt-in and disabled by default. Use `BRAIN_GATEWAY_API=true` and/or `BRAIN_GATEWAY_COCKPIT=true` or corresponding gateway settings; messenger-only installs remain supported.
- **Media boundaries**: agent-initiated local file transcription/video analysis is workspace-guarded and requires critical authorization for provider disclosure. Stop cancels pending WebSocket setup and active Live sessions; the browser releases microphone/camera/screen and playback on close or disconnect, including delayed permission results. Media ingestion waits for provider setup readiness.
- **Packaging**: ship all nine official plugin runtime sources and their SDK inside the npm artifact; source-only catalog discovery no longer prevents installs from distributed packages.

### Doll v2
- Persist intentions, checkpoints and retry state across processes and restarts; bound goal steps and suppress unchanged completed goals.
- Add coalesced task-event wakeups, DB heartbeat leases, and side-effect-free dry runs.
- Enforce drive/user tool intersection and bounded model admission; suppress failed-run pings.
- Record deduplicated user feedback provenance, verify artifacts, and adapt optional identity projection to routed model capacity while preserving locked principles.
- Add CLI and bilingual Web Cockpit intention inspection/cancellation plus regression coverage.
- Preserve durable checkpoints on provider failure; expose the latest attempt summary separately. Add opt-in isolated actual-model goal-continuity evaluation.
- Add browser opt-in expression motion and local-only foreground reply speech without changing existing Aria stickers.
- **Multi-Channel Parity & Doll Embodiment (`src/gateway/doll-companion-hook.ts`, `src/gateway/providers/{discord,slack,telegram,types}.ts`, `src/gateway/media-handler.ts`, `src/gateway/progress-updater.ts`, `src/gateway.ts`, `src/modules/dolls/{types,index,channel-bridge}.ts`, `src/commands/doll.ts`)**:
  - **Doll Channel Parity & Policies**: Added Discord Rich Embed + PNG thumbnail + Gateway Presence (op 3) + emoji reactions and Slack Block Kit Doll cards + emoji reactions alongside existing Telegram WebP stickers; added per-platform density/sticker/Quiet Hours overrides (`/doll density <telegram|slack|discord> <quiet|milestone|expressive> [stickers:on|off] [quiet:HH-HH]`) and proactive Heartbeat target routing (`/doll channel target <telegram|slack|discord|all|platform:id>`).
  - **Remote Kill-Switch, Voice/Video Parsing & Live Streaming Bridge**: Attached inline `🛑 중단` (`kill_switch:<sessionId>`) buttons to active progress messages across Telegram, Slack, and Discord wired to RBAC-checked `triggerKillSwitchAsync()`, with end-to-end `AbortSignal` propagation across engine/plan/tool/child loops and gateway queue; added Telegram `voice`/`audio`/`video`/`video_note`, Discord, and Slack media extraction with multi-tier audio STT (`BRAIN_STT_CMD`/`BRAIN_WHISPER_CMD` → Gemini multimodal `inlineData` → OpenAI Whisper → Groq Whisper), Gemini multimodal video analysis (`analyzeVideoAttachmentsAsync`), and built-in `voice.transcribeAudioFileAsync` / `voice.analyzeVideoFileAsync` tools; added modular Web Cockpit Live Streaming (`src/modules/live-control/live-bridge.ts`, `src/server/routes/live-routes.ts`, `src/server/web/live-stream.js`) supporting bidirectional 16kHz PCM mic + 1fps camera/screen JPEG frames and 24kHz PCM audio playback via Gemini Live; added independent opt-in `BRAIN_GATEWAY_API` (`gateway.web.enableApi`) and `BRAIN_GATEWAY_COCKPIT` (`gateway.web.enableCockpit`) toggles in `src/gateway.ts` & `BrainServer` (default: both `false`, messenger bots only).
  - **Discord Native Slash Commands & Unified Streaming**: Added `DiscordBotProvider.syncSlashCommands()` (auto-synced on `READY`) and Type 2 `APPLICATION_COMMAND` deferred interaction handling; upgraded `splitMessageChunks()` to close/re-open Markdown code fences across chunks and unified string-safe `deleteMessage`/typing/thread handling across all 3 platforms.

### Fixed
- **Computer Use Mid-Action Verification & Drift Hardening (`src/modules/desktop/desktop-driver.ts`, `src/modules/desktop/windows-bridge-executor.ts`, `src/modules/desktop/computer-use-guard.ts`, `src/agent-tools/system/index.ts`)**:
  - Enabled lightweight before/after active-window & frame-diff verification by default on mutating desktop actions (`mouseClickAsync`, `clickElementAsync`, `mouseDragAsync`, `typeKeysAsync`, `sendHotkeyAsync`), surfacing `driftWarning` and attaching a 640px after-frame automatically when no change occurs or the foreground process switches unexpectedly.
  - Added pre-click `STALE_SOM_CACHE` (automatic invalidation on mutation + 20s TTL) and `WINDOW_DRIFT_DETECTED` (active HWND mismatch) guards in `clickElement`, plus `doNotRetry: true` remediation on hard blocks (`SENSITIVE_APP_BLOCKED`, `DESKTOP_LOCKED`, `KILL_SWITCH_ENGAGED`).
  - Aligned normalized `0..1000` click coordinates with `lastCaptureBounds` for targeted window captures (`windowQuery`/`hwnd`) and checked sensitivity against the requested target window rather than an unrelated foreground window.
  - Added `PrintWindow(PW_RENDERFULLCONTENT)` fallback on `CopyFromScreen` failure for targeted window captures and `OpenInputDesktop` check to report `DESKTOP_LOCKED` clearly.
  - Exempted webmail subject keywords (`결제`, `payment`) in browser webmail titles (`Gmail`, `Outlook Mail`, `Naver Mail`) to prevent false-positive sensitive window blocks while preserving checkout/payment/password protection.
- **Self-Diagnostics Log Window (`src/agent-tools/self/index.ts`)**: Filtered timestamped lines in `gateway.log` and `gateway-error.log` by `lookbackHours` so stale historical errors no longer keep `inspectSelfAsync` permanently `degraded`.
- **Session Continuity, Hydration Retention & SQLite WAL Hygiene (`src/core/skills/orchestrator.ts`, `src/core/context/context.ts`, `src/core/seeds/runtime-constants.ts`, `src/infra/state/index.ts`, `src/infra/sqlite.ts`)**:
  - Added `[SYSTEM HANDOFF]` recent-turn summaries on non-persona profile switches (`chat` ↔ `developer`) while preserving strict isolation for character persona profiles, and retained compatible `hydratedTools` across operational profile switches.
  - Increased `HYDRATED_TOOL_TTL_TURNS` from `2` to `5` and updated `clearTask()` to prune only expired hydrated tools instead of wiping active schemas every turn.
  - Capped inactive `profileHistories` (trimming >60 turns to 40) and added periodic `PRAGMA wal_checkpoint(TRUNCATE)` in `StateManager` (every 25 writes) as well as 5-minute `TRUNCATE` checkpoints in `src/gateway.ts` and `src/server/server.ts`.
- **Routing Recovery, Compaction Cooldown & Workspace Config (`src/models/fallback-router.ts`, `src/models/circuit-breaker.ts`, `src/core/memory/profile-memory.ts`, `pnpm-workspace.yaml`)**:
  - Added periodic recovery probes (`halfOpenProbeIntervalMs`, default 10m) for transient-overload `HALF_OPEN` primary models so models recover back to `CLOSED` instead of starving permanently while keeping healthy `CLOSED` models preferred right after cooldown.
  - Added an in-flight lock, 5-minute cooldown, and post-await episode merge in `ProfileMemory.autoCompactAsync` to prevent redundant concurrent LLM compaction bursts.
  - Replaced invalid pnpm v10 `allowBuilds` placeholders in `pnpm-workspace.yaml` with explicit boolean flags.
- Lifecycle: refuse legacy direct-build service paths, protect data when unregistering fails, and preserve existing npm entry points.
- Ordered mixed tool batches containing mutations or unknown effects so a subsequent read observes prior writes; independent read-only batches remain parallel.
- Removed repository-wide test cleanup of generic subagent worktrees/branches and unrelated scratch directories. Tests now tear down only their own unique sandbox/fixture.
- Removed filesystem path attributes from pure conversational Tier 0 prompts while retaining them for tool-enabled/continuation requests, preventing long checkout paths from inflating micro context.
- Corrected RSI numeric shorthand (`/rsi 1`, including `--full`) without recursively passing an optional command context to a required-context handler.
- Separated tool-schema hydration from profile authorization. Expired hydration state is pruned after five unused user turns and stays expired across subsequent iterations; task completion prunes expired entries; explicit /clear or /init resets all hydration metadata.
- Persisted HITL execution claims before side effects and compare-and-clear the stored approval phase. A partially executed approval is never automatically retried; verify the external outcome and explicitly clear the recovery marker before continuing.
- Aligned partial hydration examples with the actual tool names (`web.searchWebAsync`, `cron.scheduleCronAsync`) and added regressions for unknown tools, permission boundaries, TTL and HITL recovery.

### Added
- **Default Official Plugin Suite (8 New Zero-Dependency Plugins + One-Command Installer)**:
  - Added 8 workspace plugins under `plugins/`: `markdown-vault`, `rss-briefing`, `env-doctor`, `sqlite-explorer`, `git-insights`, `api-inspector`, `clipboard-tools`, and `data-table` (9 official plugins total including `code-graph`).
  - Added `src/plugins/catalog.ts` (`OFFICIAL_PLUGIN_CATALOG`, `listOfficialPluginCatalog`, `installBundledPlugin`, `uninstallBundledPlugin`) with self-contained SDK vendoring, `/plugin catalog`, `/plugin install <name|all>`, `/plugin uninstall <name>`, REST endpoints (`GET /v1/plugins/catalog`, `POST /v1/plugins/install`), and unit tests (`tests/skills/plugin-catalog.test.ts`).
- **Voice Control Phase 1 & Live Control Phase 2 Prototype (`src/agent-tools/voice/`, `skills/voice-control/SKILL.md`, `src/models/live-session-client.ts`, `src/modules/live-control/`, `docs/LIVE_VOICE_CONTROL_ARCHITECTURE.md`)**:
  - Added built-in `voice` agent tool (`speakAsync`, `listenOnceAsync`, `triggerKillSwitchAsync`, `getVoiceStatusAsync`), `voice-control` standard skill, intent seeds, and `BrainRunner.abortSession()` Barge-in / emergency kill-switch cancellation.
  - Added Phase 2 `live-control` prototype module (`LiveSessionClient` Gemini Live WebSocket adapter, `frame-diff`-backed `ScreenStreamer`, `LiveSafetyGate`, `OverlayBridge`, `LiveControlOrchestrator`) with architecture documentation and unit tests (`tests/skills/voice-and-live-control.test.ts`).
- **Workspace Plugin `@ryuislabs/brain-plugin-code-graph` (`plugins/code-graph`)**: Zero-dependency static CodeGraph analyzer providing `code_graph` tools (`indexRepositoryAsync`, `searchSymbolsAsync`, `getDependenciesAsync`, `analyzeImpactAsync`, `getCallGraphAsync`, `getArchitectureSummaryAsync`, `exportDotAsync`) for JS/TS/Python/Go/Rust repositories.
- Source workspace: retain the complete Brain harness under `harness/brain` and add independently releasable plugins.
- Gateway: shared launcher across daemon, Windows task/NSSM, systemd and Docker; read-only service plan, verified IPC readiness and duplicate protection.
- Document current source layout and bilingual gateway operations.
- **Structural Reliability Hardening**:
  - **Model Health & Trust-Tier Separation (`src/models/model-health.ts`, `src/models/vendor-sync.ts`, `src/models/routing-profiles.ts`, `src/models/index.ts`, `src/commands/model.ts`)**:
    - Separated static catalog declarations (`config/models.json`) from persistent dynamic runtime state (`data/model-health.json`): `runtimeStatus` (`unverified | verified | account_unavailable | incompatible | non_chat`), `toolCompliance`, and breaker snapshots.
    - New `vendor-sync` models default to `unverified` (excluded from auto-routing and dynamic fallbacks until verified), with optional lightweight auto-probing (`--probe`, `--probe-limit N`, `--no-probe`) on `/model sync` (defaulting to top 3 newly added models) and automatic promotion upon first real success.
    - Expanded `NON_CHAT_MODEL_RE` as a secondary pre-probe filter (`detector`, `gliner`, `pii`, `calibration`, `nemoguard`, `starcoder`, `cosmos-reason`, `decision`, etc.).
    - Fixed missing-pricing sort (`Infinity` instead of `$0`) so unpriced catalog entries never beat verified builtin/custom models.
    - Added `/model health [reset [id]]` and runtime status/circuit badges in `/model list`.
  - **4-State CircuitBreaker FSM, Fallback Invariants & Turn Timeout Budget (`src/models/circuit-breaker.ts`, `src/models/fallback-router.ts`, `src/models/index.ts`)**:
    - Upgraded `CircuitBreaker` to explicit `CLOSED | OPEN | HALF_OPEN | QUARANTINED` FSM preserving failure/overload/quarantine streaks during `HALF_OPEN` (strict penalty invariant: `CLOSED healthy < CLOSED degraded < HALF_OPEN >= 1000 < OPEN/QUARANTINED >= 10000`).
    - Added exponential permanent-failure quarantine (`30m -> 6h -> 24h`) and persistent `account_unavailable` detection for explicit account/lifecycle 404/410 errors, plus session `active_model` self-healing.
    - Added shared turn deadline budget (`harness.turnTimeoutMs`, default `90s`) and per-fallback-hop cap (`25s`) to prevent chained timeout stalls.
  - **Protocol Compliance Escalation & Raw Tool-Call Leak Guard (`src/harness/index.ts`, `src/core/engine/agent-loop.ts`, `src/guards/output-interceptor.ts`)**:
    - Tracks per-model `SCHEMA_BREACH` streaks (`incompatible` after 5 consecutive breaches) and excludes a breaching model after 2 failures within a turn so retries escalate to the next verified fallback model.
    - Blocks raw pseudo-tool-call JSON leaked inside `<final_response>` (e.g. bare `writeFileAsync { "filePath": ... }`) and adds targeted XML hints for common Zod violations.
  - **Composable Shell Classifier & Turbo Critical Confirmation (`src/guards/command-classifier.ts`, `src/guards/approval-grants.ts`, `src/guards/shell-guard.ts`, `src/commands/session.ts`, `src/gateway.ts`)**:
    - Unified quote-aware shell wrapper unwrapping (`powershell -Command`, `pwsh -c`, `cmd /c`) and Fail-Closed stage composition across `approval-grants.ts` and `shell-guard.ts`, enabling session grant reuse for read-only PowerShell inspection (e.g. `Get-ChildItem`).
    - Strengthened `turbo` mode so destructive deletions (`rm`, `del`, `Remove-Item`, `file.deleteFileAsync`), downloads (`curl`, `wget`, `Invoke-WebRequest`/`iwr`, `Invoke-RestMethod`/`irm`, `Start-BitsTransfer`), and `-EncodedCommand` still require explicit HITL confirmation (Hardline Blocklist remains unconditionally blocked).
    - Surfaced active `approvalMode` and persistent grant count in `/status` and gateway startup logs.
  - **Path Contract, Scratch Diagnostics & Gateway/Bridge Observability (`src/prompts/index.ts`, `src/core/engine/response-dispatcher.ts`, `src/agent-tools/editor/index.ts`, `scripts/run_gateway.js`, `src/gateway/providers/telegram.ts`, `src/modules/desktop/windows-bridge-executor.ts`)**:
    - Exposed authoritative `home_dir` and `scratch_dir` in `<runtime_environment>` and added active-home `ENOENT` hints, scratch filename-only hints, Python `SyntaxError` escaping hints, and polling-breaker cancellation guidance.
    - Added ISO-8601 timestamps to `gateway-error.log`, bounded `deadEditMessageIds` suppression and `5s` timeout on Telegram `editMessageText`, and `IsWindow`/rectangle validation + error wrapping on Windows desktop `Capture`.
  - Added regression test suite `tests/core/structural-reliability.test.ts`.

### Planned (v2.1.0 Roadmap)
- **Voice-Driven Control & Skydive-style Live Operation**: STT/TTS voice loop deepening for hands-free Computer Use and interactive task control.
- **Computer Use Deepening**: Stronger desktop perception, multi-step UI automation reliability, and remote cockpit ergonomics.
- **DOLL System Enhancements**: Deeper autonomous identity workflows, companion feedback, and persona continuity.

---

## [2.0.9] - 2026-12-22

### Added
- **Runtime Hygiene: Build Stamp, Stale Gateway Detection, `/update plan`, `doctor --fix` Scratch Reaper & IPv4-First Telegram (`src/infra/build-stamp.ts`, `src/infra/scratch-reaper.ts`, `src/gateway.ts`, `src/commands/update.ts`, `src/commands/doctor.ts`, `src/gateway/providers/telegram.ts`, `tests/core/runtime-hygiene.test.ts`)**:
  - Added `src/infra/build-stamp.ts` recording `buildStamp` (`version`, `commit`, `installMode`, `distMtimeMs`) into `heartbeat.json` and checking PID liveness strictly by numeric PID signal (no argv substring matching).
  - Added read-only `/update plan` (`brain update plan` / `--plan`) showing install mode, current build stamp, running gateway PID/staleness, and exact restart command; `brain doctor` now warns when a running gateway serves a stale build.
  - Added `src/infra/scratch-reaper.ts` (24h idle TTL reaper with 24h clock-skew guard, `.lock`/`.keep` protection, and symlink safety) and `brain doctor --fix` (prunes idle scratch items, removes dead `gateway.pid`, ensures required directories).
  - Hardened `TelegramBotProvider` with `ipv4first` DNS ordering, `keepAlive`/`family: 4` polling agent options, and jittered exponential backoff on transient HTTP/network failures.
  - Added `tests/core/runtime-hygiene.test.ts` including a prompt-surface snapshot gate for core tool manifests and `<runtime_environment>` attributes.
- **Single `.tar.gz` Backup, Verify, Migration Restore, Scoped Reset & Safe Uninstall (`src/infra/backup/`, `src/commands/backup.ts`, `src/cli/data-cli.ts`, `src/server/routes/system-routes.ts`, `tests/core/backup-and-uninstall.test.ts`)**:
  - Added modular `src/infra/backup/` subsystem using OS-builtin `tar` (zero extra npm dependencies) and `better-sqlite3` online `srcDb.backup()` snapshots with `PRAGMA integrity_check` verification:
    - `scope-catalog.ts`: SSOT `BACKUP_SCOPE_CATALOG` (`config`, `skills`, `dolls`, `memory`, `tasks`, `history`, `workspace`) and `isForbiddenBackupPath()` strictly excluding `.env*`, `*.token`, `*.pid`, `*-wal`, `*-shm`, `*.key`, `*.pem`, `..`, and absolute paths.
    - `archive-service.ts`: Single `.tar.gz` archive creation (`tar -czf`), entry listing, Zip-Slip extraction guard, archive enumeration, and SHA-256 + SQLite integrity verification.
    - `restore-service.ts`: CLI-only safe restore & cross-PC migration with `verifyBackupArchive()`, `dryRun`, automatic `pre-restore-*.tar.gz` safety backup, WAL/SHM cleanup before atomic rename, and JSON-escaped home path remapping.
    - `uninstall-service.ts`: Scoped `resetBrainScope()` (`dryRun`, optional backup before reset) and `uninstallBrain()` (stops gateway, removes Windows `BrainHarnessGatewayInteractive` scheduled task if registered, preserves `~/.brain` by default unless `purgeData: true`).
  - Wired `/backup [create|list|verify|storage|clean]` slash command (explicitly blocking `restore`/`reset`/`uninstall` to local CLI), `brain backup|backups|data|uninstall` CLI commands (interactive `DELETE` confirmation unless `--yes`), and safe REST endpoints (`GET /v1/system/storage`, `GET /v1/system/backups`, `POST /v1/system/backup`, `POST /v1/system/backup/verify` — no REST `restore`/`uninstall`).
  - Added hermetic verification suite `tests/core/backup-and-uninstall.test.ts` (7/7 checks passing).
- **Harness Self-Awareness, Persistent Safe Settings Control & Live Self-Knowledge (`src/infra/config/settings-store.ts`, `src/infra/config/self-registry.ts`, `src/agent-tools/self/inspect-scopes.ts`, `skills/brain-self-guide/`, `tests/core/self-config-control.test.ts`)**:
  - Fixed `self.inspectSelfAsync` missing `'models'` scope drift (`skill.json` ↔ `VALID_INSPECT_SCOPES`) and added live read-only scopes: `models`, `config` (masked + source tracking), `security`, `capabilities`, `doll`, and `storage`.
  - Added modular `src/infra/config/settings-store.ts` (`~/.brain/config/settings.json` persistent overlay + capped change history) and `SelfConfigRegistry` (`self-registry.ts`) with Zod validation, secret/Tier-0 hard blocking, dynamic per-key `riskTier` resolution (`approval.mode=manual` Tier 2 vs `auto`/`turbo` Tier 4, `budget.*`/`sandbox.driver` Tier 3), audit logging (`audit.db`), and 1-step rollback (`revertSettingAsync`).
  - Integrated `/config set` to persist by default (`--temp` for runtime-only) plus `/config schema|history|revert`; added REST endpoints (`GET /v1/system/self/snapshot`, `GET /v1/system/config/schema`, `GET /v1/system/config/history`, `POST /v1/system/config/apply`, `POST /v1/system/config/revert`); wired dynamic `riskTier` & unattended-session blocking into `ResponseDispatcher` reusing `approvalGrantManager` (`manual`/`auto`/`turbo`).
  - Added `describeCapabilitiesAsync`, `readHarnessDocAsync` (allowlisted `PATHS.packageRoot` docs reader blocking path traversal), `getSettingAsync`, `applySettingAsync`, and `revertSettingAsync` to `self`; enriched `<runtime_environment>` in `PromptBook` with live `version`, `protocol`, `profile`, `active_model`, `approval_mode`, `sandbox`, `doll`.
  - Enabled `self` + `brain-self-guide` across all 5 operational profiles (`developer`, `architect`, `chat`, `reviewer`, `game-developer`), refreshed `skills/system-diagnostics/SKILL.md` & `skills/xml-native-agent-loop/SKILL.md`, and added `skills/brain-self-guide/SKILL.md` + `tests/core/self-config-control.test.ts`.

### Changed & Fixed
- **Provider-Agnostic Onboarding & Default Model Resolution, Table-Driven Config Migrations & `/skills list-modified` (`src/infra/config/migrations.ts`, `src/infra/config/settings-store.ts`, `config/models.json`, `src/models/index.ts`, `src/models/presets.ts`, `src/cli/env-wizard.ts`, `src/commands/doctor.ts`, `src/core/skills/skill-diff.ts`, `src/commands/skill.ts`, `tests/core/generic-onboarding-and-migrations.test.ts`)**:
  - Added table-driven idempotent `schemaVersion` migration engine (`migrations.ts`) for `settings.json` and `models.json`, auto-adding the native `anthropic` endpoint (`anthropic/claude-sonnet-5.5`) and `providerDefaults` table without clobbering user custom models or settings.
  - Replaced hardcoded Google-only defaults in `config/models.json` (`default`/`stages`/`specialized`: `"auto"`) with provider-agnostic auto-resolution (`resolveConfiguredProvider()`, `getProviderDefaults()`, `applyProviderDefaults()`), supporting `openrouter`, `openai`, `anthropic`, `google`, `nvidia`, and zero-key `ollama`.
  - Rebalanced `DEFAULT_MODEL_PRESETS` / `DEFAULT_PIPELINE_PRESETS`, updated `brain init` (`env-wizard.ts`) so Step 1 puts OpenRouter/OpenAI/Anthropic/Google/NVIDIA/Ollama on equal footing and Step 2 auto-matches the selected/detected provider, and added Anthropic API status to `brain doctor`.
  - Added normalized SHA-256 bundled skill diffing (`skill-diff.ts`) and `/skills list-modified` (`modified`/`diff`).
- **Custom Drive / Storage Path Selection & `BRAIN_DATA_DIR` Decoupling (`src/infra/paths.ts`, `src/models/index.ts`, `src/infra/bootstrap.ts`, `src/infra/config/index.ts`, `scripts/run_gateway.js`, `src/cli/env-wizard.ts`, `src/commands/system.ts`, `install.ps1`, `install.sh`, `tests/core/custom-paths.test.ts`)**:
  - Decoupled `BRAIN_DATA_DIR` from `isTestEnvironment()` so setting `BRAIN_DATA_DIR` in production cleanly relocates `data/` (`SQLite`, sessions, logs, gateway, screenshots) to another drive without triggering test mode or disabling user config/bootstrap.
  - Updated `ModelManager.persist()` to check `isTestEnvironment()`, `bootstrap.ts` to initialize `PATHS.data` subdirectories, `config` `ENV_DEFINITIONS` to expose `BRAIN_DATA_DIR`, and `scripts/run_gateway.js` to read/forward `BRAIN_DATA_DIR` from `.env`/env across Windows Scheduled Task, systemd, and NSSM launchers.
  - Added selectable path configuration to `install.ps1` (`-BrainHome`, `-BrainDataDir`, `-BrainWorkspace`, `-NonInteractive` + interactive prompt), `install.sh` (`--brain-home`, `--brain-data-dir`, `--brain-workspace`, `--non-interactive` + interactive prompt + rc persistence), `brain init` (`Step 4/5: Storage & Drive Paths`), and `/setup 9`.
  - Added `tests/core/custom-paths.test.ts` verifying production `BRAIN_HOME`/`BRAIN_DATA_DIR` decoupling and test isolation.
- **Installers, Updater, Bootstrap & Package Manifest Refresh (`install.sh`, `install.ps1`, `package.json`, `src/infra/updater.ts`, `src/infra/bootstrap.ts`, `scripts/verify_dist_smoke.js`)**:
  - Removed stale hardcoded `v2.0.5` banner from `install.sh` & `install.ps1` (reads local `package.json` version dynamically), enforced Node.js `>= 22.12.0` (matching `engines`), switched remote install to `ryuis-brain@latest` with `BRAIN_INSTALL_FROM=git` / automatic Git fallback, checked `$LASTEXITCODE` on Windows, and updated Quick Start commands (`gateway setup/startup`, `backup create`, `update check`, `uninstall`).
  - Added `"docs"`, `"CHANGELOG.md"`, `"README.ko.md"`, and `"assets/dolls"` to `package.json` `"files"` and enforced them in `scripts/verify_dist_smoke.js` so npm global installs ship complete self-knowledge docs and Aria sticker assets.
  - Updated `bootstrap.ts` to seed `backups/` & `data/dolls/` and modern `.env` template hints (`ANTHROPIC_API_KEY`, `BRAIN_LOCALE`, `BRAIN_TIMEZONE`, `BRAIN_DAILY_BUDGET_USD`, `BRAIN_MONTHLY_BUDGET_USD`, `BRAIN_BUDGET_ACTION`).
  - Updated `BrainUpdater` to preserve/report `settings.json`, ensure `backups/` & `data/dolls/`, reload `configManager.reloadSettings()` on hot-reload, and surface actionable Windows native-addon lock hints (`brain gateway stop`) on `EPERM`/`EBUSY`/`ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR`.
- **RSI Tier 0 Hardening, Backup Catalog & Docs Test-Count Parity (`config/rsi-boundary.json`, `src/guards/rsi-boundary.ts`, `src/infra/backup/scope-catalog.ts`, `README.md`, `README.ko.md`, `BRAIN.md`)**:
  - Added `src/infra/config/self-registry.ts`, `src/infra/config/settings-store.ts`, and `src/infra/backup/**` to Tier 0 `immutablePaths` (both manifest and `FALLBACK_MANIFEST`).
  - Added sanitized `data/config-history.json` to `config` backup scope (keeping secret-bearing `webhooks.db` and `approval_grants.json` intentionally excluded).
  - Updated test suite count badges/docs from `64` to `75`.

---

## [2.0.8] - 2026-12-14 (Aria SD Companion UX, Multimodal AI Service API, Vendor Catalog Sync, RSI Diagnostics & Runtime Hardening)

### Added
- **Transparent Aria SD Sticker Pack & Work-Time Companion UX (`assets/dolls/stickers/`, `src/server/web/stickers/`, `src/modules/dolls/`, `src/gateway/doll-companion-hook.ts`, `src/gateway/providers/telegram.ts`, `src/server/web/`)**:
  - Generated 7-state `512×512` transparent RGBA PNG and `libwebp` (`yuva420p`) Aria SD expression stickers (`idle`, `working`, `observing`, `awaiting`, `sweating`, `success`, `resting`) with parameterized `scripts/prepare_stickers.ps1`, declarative `manifest.json`, and `StickerPackManager` fallback resolution (including packaged `dist/src/server/web/stickers`).
  - Added pure zero-token progress mapper `resolveDollExpression()` (`expression-mapper.ts`) and anti-spam density policy `shouldDispatchSticker()` (`interaction-policy.ts`) with casual 0-tool turn suppression, cross-turn cooldown (`90s`), same-turn spacing (`25s`), duplicate consecutive state prevention, and critical HITL/takeover bypass.
  - Added `TelegramBotProvider.sendSticker()` multipart WebP upload, non-blocking `createGatewayDollCompanionHook()` (`src/gateway.ts`) with varied context-aware progress status labels, `AgentActivityPayload` SSE streaming (`agent_activity` via `BrainRunner` & `/v1/events/stream`), `/doll density <quiet|milestone|expressive> [stickers:on|off]`, REST routes (`GET /v1/dolls/stickers`, `GET /v1/dolls/stickers/file/:dollId/:filename`, `POST /v1/dolls/interaction`), live Web Cockpit `#companion-strip` SD reaction updates, `#view-dolls` transparent sticker gallery + density selector, `.webp` static MIME support, recursive `stickers/` build sync, and `tests/harness/doll-work-interaction.test.ts`.
- **RSI Runtime Log & Architecture Visibility (`src/agent-tools/self/index.ts`, `src/agent-tools/self/skill.json`)**:
  - Extended `inspectSelfAsync()` (`collectGatewayDiagnostics`) to scan `gateway-error.log` and recent `data/logs/YYYY-MM-DD/app_*.ndjson` for upstream `503` bursts, runtime tool failures, and budget warnings (`MODEL_503_STORM`, `RUNTIME_TOOL_ERRORS`).
  - Added read-only `architecture` diagnostic scope reporting `PACKAGE_VERSION`, `packageRoot` (`src/` modules, `modules/`, `agent-tools/`), active `workspaceRoot`, and cached `update-check.json` metadata cleanly across isolated Gateway sessions.

### Changed & Fixed
- **Gateway Progress Streamer, CircuitBreaker 503 Backoff & Repo Hygiene (`src/gateway/progress-updater.ts`, `src/models/circuit-breaker.ts`, `scripts/prepare_stickers.ps1`, `tests/core/path-security.test.ts`)**:
  - Added `lastSentBody` deduplication and in-flight `startPromise` synchronization on `GatewayProgressStreamer.finish()` to eliminate Telegram `Bad Request: message is not modified` and `message to edit not found` warnings.
  - Added exponential overload backoff (`30s -> 60s -> 120s`, capped at `180s`) in `CircuitBreaker.recordOverload()` to reduce repeated `503` probe latency bursts across `gemma-4` / upstream demand spikes.
  - Sanitized hardcoded local user path literals in `scripts/prepare_stickers.ps1` and `tests/core/path-security.test.ts`, and removed duplicate `/doll density` dispatch branch in `src/commands/doll.ts`.
- **Telegram Runtime Loop, Desktop Bridge, Routing, Doll & Reflection Systemic Fixes (`src/gateway.ts`, `src/core/engine/`, `src/modules/desktop/`, `src/models/`, `src/core/context/`, `src/modules/dolls/`, `src/core/memory/domain-library.ts`)**:
  - **HITL Concurrency & Persistence**: Persisted cleared superseded `session.interrupted` immediately in `BrainEngine.run()`, and serialized gateway `setHitlHandler` lookup/resumption onto `enqueueSessionTask()` so stale SQLite snapshots cannot trigger late approvals or overwrite newer conversation turns.
  - **Windows Desktop Bridge & Guardrails**: Fixed PowerShell `Get-UiTreeElements` array double-wrapping (`Normalize-UiList`) that caused `System.Object[] -> System.Int32` errors in `inspectDesktopAsync`; added Win32 `AttachThreadInput` foreground focus activation with honest `isActive` reporting; added transient GDI `"handle is invalid"` retry in `Capture()`/`captureScreenAsync`; serialized desktop GUI tool batches with immediate short-circuit on guardrail blocks in `ResponseDispatcher`; and scoped `ComputerUseGuard` cursor-jump takeover checks to pointer actions unless an active cooldown is engaged.
  - **Model Routing & Compact Budget**: Eliminated duplicate candidate TPM checks in `FallbackRouter`, added dynamic latency/overload health penalties to `CircuitBreaker.getHealthPenalty()`, raised `AgentLoop` stuck-loop escalation threshold to `>= 2` consecutive failures with health-ranked candidate selection, logged pre-dispatch primary reroutes in `ModelManager`, and stopped L4 `BudgetCompactor` duplicate turn merges into `chat_summary`.
  - **DOLL Tool SSOT & Profile Alignment**: Fixed `curiosity-drive` & `DollStore` tool typo (`web.searchAsync` → `web.searchWebAsync`) with live `SkillRegistry` normalization on genome load, added missing read-only file permissions to drives, derived Doll session `context.skills`/`profile.skills` dynamically from drive allowlists inside isolated workspaces, and logged explicit `shareDecisionReason` on heartbeat ticks.
  - **DomainLibrary Reflection Hygiene**: Added `<tool_observation>` stripping, XML/HTML entity decoding, `desktop-automation` domain detection, and `(xN)` error deduplication in `DomainLibrary.reflect()`.
  - **Verification**: Added regression suite `tests/harness/telegram-loop-hardening.test.ts`.

### Additional 2.0.8 Features & Hardening
- **Cross-Tool Authoring, Patching & Execution Hardening (`src/agent-tools/editor/`, `file/`, `web/`, `git/`, `task/`, `shell/`, `memory/`, `system/`, `src/core/memory/artifact-manager.ts`, `src/core/seeds/runtime-constants.ts`)**:
  - Hardened `editor` (`replaceInFileAsync` empty-string replacement & ambiguity guard with `options.replaceAll`, `replaceLinesAsync` strict integer range validation & JS/Python syntax verification, `grepSearchAsync` single-file target support & safe regex error return, atomic writes, scratch filename validation) and `ArtifactManager` (`$&`/`$1`-safe `updatePlanStep()` callback & atomic writes).
  - Hardened `file` (`readFileAsync` `NaN` `endLine` guard, atomic `writeFileAsync` + auto `ensureDir` on `write`/`append`/`copy`, `EXDEV` cross-device fallback on `moveFileAsync`, workspace root `deleteDirAsync` guard) and expanded `MUTATING_TOOL_OPERATIONS` pre-mutation shadow checkpoint coverage.
  - Hardened `web.downloadFileAsync` (`assertSafeWritePath` + atomic `.tmp` staging), `git` (`commitAsync` empty message & string `files` normalization, `createBranchAsync` name validation), `task` (`scheduledAt` validation & string `statuses`), `shell` (`pruneFinishedTasks` cap), `memory` (`upsertAtomAsync` numeric string `importance`), and `system.captureScreenAsync` (`assertSafeWritePath` on explicit caller paths).
- **Skill Authoring/Editing Hardening & Plugin/MCP Runtime Governance (`src/agent-tools/skill/index.ts`, `src/core/skills/skill-loader.ts`, `src/modules/rsi/overlay-manager.ts`, `src/plugins/loader.ts`, `src/plugins/mcp/mcp-client.ts`, `src/commands/plugin.ts`, `src/server/routes/system-routes.ts`)**:
  - Hardened `SkillLoader` with YAML double-quote unescaping (`\"`, `\\`, `\n`), quote-aware inline array parsing, `extraMetadata` round-trip preservation, `scripts/` + `references/` mtime fingerprinting, and `validateSkillDefinition()`.
  - Hardened `createSkillAsync` (non-overwriting guard + read-only `project` scope protection), `updateSkillAsync` (comma-string `tools`/`tags` normalization, backup, and automatic `scripts/`/`references/` asset cloning when shadowing built-in `project` skills), `writeSkillScriptAsync` (requires parent skill + safe `project` shadow cloning), and added `patchSkillAsync`, `writeSkillReferenceAsync`, `readSkillReferenceAsync`, `deleteSkillAssetAsync`, and `validateSkillAsync`.
  - Fixed `RsiOverlayManager.applyTier2Overlay()` to copy sibling `scripts/`/`references/`/`SKILL.md` files when shadowing a skill into `~/.brain/skills/`, preventing asset disappearance.
  - Fixed MCP & custom-category plugin authorization by tagging MCP modules (`category: 'mcp'`, `isDynamic: true`) and plugins (`isDynamic: true`, `source: 'plugin'`) and checking `isDynamic`/`source` in `BrainEngine`.
  - Fixed `ToolPipeline.remove()` middleware cleanup in `PluginLoader.unloadPlugin()`, fail-closed import error reporting (`getLastErrors()`), compiled `.js` entry preference, ESM cache-busting on `reloadPlugin()`, clean re-registration on duplicate plugin names, `scaffoldPlugin()`, and `BrainServer.stop()` cleanup (`mcpClientManager.closeAll()`, `pluginLoader.unloadAll()`).
  - Added `/plugin [list|create|load|reload|unload]` CLI command, `/skills [show|create|validate]` subcommands, REST endpoints (`/v1/skills/standard*`, `/v1/plugins*`), and integration test suites (`tests/skills/skill-authoring.test.ts`, `tests/skills/plugin-and-mcp-hardening.test.ts`).
- **TTL+LRU Caching Layer, StateManager Hardening & Indexed Session Summaries (`src/infra/cache/lru-cache.ts`, `src/infra/cache/index.ts`, `src/infra/state/index.ts`, `src/server/routes/openai-compat-routes.ts`, `src/server/routes/system-routes.ts`)**:
  - Added generic zero-dependency `TtlLruCache` with hit/miss/eviction metrics and prefix invalidation, plus tenant-isolated `apiResponseCache` for deterministic `POST /v1/chat/completions` (`brain_mode: 'direct'`) requests (`X-Brain-Cache: HIT|MISS`, `x-brain-cache: bypass`, `GET/DELETE /v1/system/cache`).
  - Hardened `StateManager` with `cloneDeep` snapshot isolation across `pendingFlushes` and the bounded 64-entry hot LRU cache, retired zombie `context_layer`/`taskContext` regeneration, added idempotent SQLite metadata columns (`channel`, `tenant_id`, `active_model`, `turn_count`, `total_tokens`, `total_api_calls`, `last_input`) + `listSessionSummaries()`, and wired `flushPending()` + `checkpointAllSqliteDatabases()` into `BrainServer.stop()`.
- **End-to-End Multimodal Vision, Image Generation, Desktop Action Verification & Business AI Service API (`src/models/image-gen.ts`, `src/modules/desktop/frame-diff.ts`, `src/server/middleware/vision-input.ts`, `src/server/routes/openai-compat-routes.ts`, `src/server/web/`)**:
  - Added `file.readImageAsync` (safe workspace image reading -> `_visionImage`), protocol-driven `generateImage` + `system.generateImageAsync` (Google Gemini/Imagen & OpenAI-compatible `/images/generations`), Web Cockpit attach/paste/drag-drop preview chips & attachment rendering, and outbound photo attachment tracking in `extractAndStripVisionImages`.
  - Added zero-dependency `compareFrameBuffers`/`compareBase64Frames` (`frame-diff.ts`), `DesktopDriver.executeVerifiedAction()`, and optional `verifyChange` before/after verification + `_visionImage` feedback on desktop input tools and `POST /v1/desktop/input`.
  - Added OpenAI-compatible Business AI Service endpoints (`POST /v1/chat/completions` sync & SSE streaming with `agent`/`direct` modes and multimodal `image_url`, `POST /v1/images/generations`, `GET /v1/openapi.json`) with unified multi-tenant auth (`bk_live_...` / `BRAIN_SERVER_TOKEN`) & quota metering, plus `images[]`/`model` support on `/v1/sessions/:id/chat*` and `/v1/agent/jobs`.
- **Capability-Driven Dynamic Model Routing & Transparent Specialized Classification (`src/models/routing-profiles.ts`, `src/models/task-classifier.ts`, `src/models/index.ts`, `config/models.json`)**:
  - Replaced duplicated static `presets`/`pipelinePresets` in `config/models.json` with dynamic capability-driven strategy profiles (`balanced`, `economy`, `flagship`, `local`) derived live from non-deprecated configured/local models (`/model routing`, `/model auto [strategy] [--dry-run]`, `GET/POST /v1/models/routing`).
  - Unified `specialized` selection criteria across all 5 slots (`image`, `blender`, `reasoning`, `coding`, `fast`) via `SPECIALIZED_TASK_CRITERIA`, added `source`/`reason` telemetry and `routing.autoSpecialized` toggle (`/model routing auto <on|off>`), and updated `getStageModel()`/`getSpecializedModel()` to bypass `vendorStatus: 'deprecated'` models.
- **Protocol-Driven Vendor Model Catalog Sync & Endpoint Management (`src/models/vendor-sync.ts`, `src/models/index.ts`, `src/models/fallback-router.ts`, `src/commands/model.ts`, `src/commands/system.ts`, `src/server/routes/system-routes.ts`)**:
  - Added pluggable `VendorDiscoveryRegistry` supporting 5 protocols (`google`, `openrouter`, `anthropic`, `ollama`, `openai-compatible`) with chat-capable filtering (`isChatCapableModelId`), SSRF URL validation (loopback permitted for local endpoints), and non-destructive merge (`mergeVendorDiscoveryIntoRegistry`).
  - Protected `origin: 'custom'` models, `userOverrides` from `/model set`, and `default`/`stages`/`specialized` references; soft-deprecated missing vendor models (`vendorStatus: 'deprecated'`) and automatically skipped them in `FallbackRouter` and `_buildDynamicFallbackHops`, while keeping offline/unreachable/unconfigured endpoints untouched.
  - Added `/model sync [vendor] [--dry-run] [--no-add-new] [--prune] [--limit N] [--filter text] [--all]`, `/model endpoint [list|add|remove]`, `/model help`, `/help model`, CLI `brain model sync|endpoint`, REST endpoints (`POST /v1/models/sync`, `GET/POST/DELETE /v1/models/endpoints`), and hermetic test suite (`tests/core/vendor-sync.test.ts`).

---

## [2.0.7] - 2026-12-09 (Single-Harness Dolls 'Aria', Resilience Routing, Security & Focus Compaction Hardening)

### Added
- **Single-Harness Dolls Autonomous Identity Subsystem (`docs/DOLLS_ARCHITECTURE.md`, `src/modules/dolls/`, `src/commands/doll.ts`, `src/server/routes/doll-routes.ts`, `src/server/web/doll-view.js`)**:
  - Added modular `DollManager` subsystem (`doll-store.ts`, `identity-compiler.ts`, `state-machine.ts`, `heartbeat-engine.ts`, `evolution-engine.ts`, `channel-bridge.ts`) backed by isolated SQLite WAL `dolls.db` and `<= 280` token deterministic `<doll_identity>` projection (`low`/`medium`/`full` intensity, isolated from `character-*` personas).
  - Added 4 pluggable drives (`curiosity`, `care`, `craft`, `order`), sandboxed autonomous Heartbeat ticks with Quiet Hours + unanswered ping backoff + daily run/token caps, bounded trait evolution (`|delta| <= 0.03` + HITL Anchor lock + snapshot rollback), switchable `shared`/`dedicated` `.env`-key-only channel bridge, `/doll` CLI, Web Cockpit `#/dolls` view, and live `doll_activity` SSE telemetry.
  - Applied **Aria (아리아 · 청룡 소녀 / Azure Dragon Guardian)** canonical genome defaults, 4 seed beliefs (`DEFAULT_ARIA_SEED_BELIEFS`), approved Azure Dragon emblem (`assets/dolls/aria-logo.png` -> `src/server/web/aria-logo.png` favicon & `#view-dolls` banner, with `aria-logo.svg` fallback), `/doll help`, `/help <cmd>` lookup, and Telegram `setMyCommands` menu sync.
- **Session Delete Endpoint**: Added `DELETE /v1/sessions/:id` in `src/server/routes/session-routes.ts` and exposed live `totalTokensUsed`, `totalApiCalls`, and `updatedAt` (from `session.lastUpdated`).

### Changed & Fixed
- **Dolls Heartbeat Sandbox & Security Hardening (`src/guards/approval-grants.ts`, `src/core/engine/response-dispatcher.ts`, `src/prompts/index.ts`, `src/modules/dolls/heartbeat-engine.ts`, `src/server/web/doll-view.js`)**:
  - Enforced fail-closed `isDollToolAllowed()` allowlist checks (`DOLL_TOOL_BLOCKED`), filtered `<skill_library>` & hid `<available_skill_index>` under `unattendedDoll`, bound lightweight `chat` profile (`maxIterations: 4`, reducing heartbeat tokens by ~86%), and fixed `doll-view.js` attachment bar scale (`0..100`).
- **Model Fault-Tolerance, Slash Flag Forwarding & XML Guardrail Hardening (`src/models/`, `src/commands/`, `src/protocol/parser.ts`, `src/guards/output-interceptor.ts`)**:
  - Added 30m 1st-hit quarantine (`CircuitBreaker.recordPermanentFailure()` / `isPermanentModelError`), dynamic same-vendor & live-verified Ollama fallback (`ModelManager._buildDynamicFallbackHops`), unified runner/plan error boundaries & partial `stats` preservation.
  - Marked boolean slash flags in `FlagParser` and forwarded `ctx.flags` across `council`, `ingest`, `memory`, `doll`, `rsi`, and `model`; preserved raw command flags in `/sandbox test`; parsed XML-nested `<args>` tags in `parseToolCall` and hardened `_checkGlobalSecurity` against nested `<args>` bypasses.
- **Long-Loop Context Retention, Focus Compaction & 503 Fast-Fallback (`src/core/context/`, `src/core/engine/`, `src/protocol/builder.ts`, `src/harness/`)**:
  - Raised `buildToolResultXml` inline output cap (`2000 -> 8000` chars), `_truncateForHistory` cap (`1200 -> 3600` chars), and model-aware `keepRecentObs` (`6/8/10`) to prevent parallel-read amnesia; separated read-only repeat loop stops (`isLoopBreaker: true`) from mutating batch repeats.
  - Raised `/compact` and L2 summarization timeouts (`3000ms -> 20000/25000ms`), replaced tail-only deterministic compaction with focus/anchor-scoring retention + `[Pinned Focus]` preservation across repeated compactions (`compactor-focus.test.ts`).
- **Telegram Gateway Resilience & Session Concurrency (`src/gateway.ts`, `src/gateway/providers/telegram.ts`, `src/gateway/progress-updater.ts`, `src/core/engine/runner.ts`)**:
  - Added per-session task serialization (`enqueueSessionTask`) preventing concurrent Telegram/command race conditions on `sessions.db`.
  - Silenced outbound `sendMessage` on blocked unauthorized `chatId` (eliminating 403 Unhandled Rejections), added immediate `typing` action, transient progress cleanup, Safe HTML Markdown formatting with plain-text fallback, 502/503/504/429 retries, 5-minute polling watchdog (`ensurePollingHealthy`), and dynamic unknown-command listing from `commandRegistry.list()`.
  - Accumulated `session.metadata.totalTokensUsed`/`totalApiCalls` in `BrainRunner` and eliminated redundant per-turn `profileHistories` duplication.
  - Expanded hermetic test baseline from 59 to **64 test suites** (`dolls-core`, `dolls-heartbeat`, `dolls-evolution`, `slash-flags`, `compactor-focus`).

---

## [2.0.6] - 2026-12-03 (Safe Closed-Loop RSI-1~4, Stateless Sleep-Resilient Crons & Mission Control Web Cockpit)

### Added
- **Safe Closed-Loop Recursive Self-Improvement (`docs/RSI_ARCHITECTURE.md`, `config/rsi-boundary.json`, `src/guards/rsi-boundary.ts`, `src/modules/rsi/`, `src/agent-tools/self/`)**:
  - Added 4-Tier TCB mutability boundary (`Tier 0` Immutable Core, `Tier 1` HITL-gated Core, `Tier 2` Adaptive Layer, `Tier 3` Plastic Memory) with write-path enforcement in `PathGuard`, anti-gaming diff verification, and shell command safety guards.
  - Added 12th built-in atomic tool `self` (`inspectSelfAsync`, `checkBoundaryAsync`, `proposePatchAsync`, `listProposalsAsync`, `rejectProposalAsync`, `promoteProposalAsync`, `migrateStateAsync`) and `/rsi` command (`src/commands/rsi.ts`).
  - Added isolated Git worktree patch proposal engine (`RsiProposalEngine`, `proposals.db`), HITL/non-regression promotion engine with `GatewayWatchdog` automatic rollback (`RsiPromotionEngine`), online SQLite `.backup()` dry-run migrator (`RsiStateMigrator`), Tier 2 `~/.brain/` overlay isolation (`RsiOverlayManager`), and upstream update reconciliation (`RsiUpdateReconciler` integrated into `BrainUpdater`).
- **Mission Control Web Cockpit & Live Telemetry (`src/server/routes/dashboard-routes.ts`, `rsi-routes.ts`, `src/server/web/store.js`, `cockpit-views.js`)**:
  - Added `GET /v1/dashboard/overview`, real-time SSE `GET /v1/events/stream`, `GET/POST /v1/rsi/*`, `GET /v1/sessions`, and `POST /v1/assistant/crons/:id/{trigger,pause,resume}`.
  - Added Zero-build central state store (`BrainStore`), `Mission Control` Bento overview (Gateway/Telegram pulse, Model Circuit Breaker mesh, SVG budget arc gauge, live Cron countdowns & controls), `RSI Evolution Console` (Tier 0–3 gates & syntax-colored diff viewer), collapsible right-side `Live Agent Inspector` (`Ctrl+I`), Multi-Session Switcher, and `Ctrl+K` Command Palette.
- **Verification & Quality Baseline (`scripts/run_golden_eval.ts`, `scripts/verify_dist_smoke.js`, `tests/`)**:
  - Added 24-scenario Golden Eval (`pnpm run eval`), production `dist/` CLI smoke verification (`pnpm run test:smoke`), Web UI parity + SSE snapshot checks, and expanded coverage from 54 to **59 hermetic test suites**.

### Changed & Fixed
- **Sleep-Resilient & Stateless Cron Execution (`src/modules/tasks/`, `src/prompts/index.ts`)**:
  - Changed default `catchUpPolicy` from `'skip'` to `'run_once'`, added OS sleep/wake wall-clock jump recovery (`_lastPollAt`), transient Telegram/network delivery retry, `task.error` reset on success, and recurring cron briefing `completed` status.
  - Injected `<runtime_environment now="..." tz="..." default_deliver="..." />` timestamp context and defaulted recurring cron executions to stateless mode (`prevHistory = []` & fresh context layer unless `metadata.retainHistory: true`).
- **Global Daemon Workspace, Hardening & Maintenance**:
  - Defaulted global daemons (`brain gateway`, `brain serve`) to `~/.brain/workspace` with `BRAIN_WORKSPACE` override and per-session `/cd` isolation; decomposed `desktop-driver` and `updater` modules; normalized eval `passRate` scale in `self.inspectSelfAsync` and CRLF line endings in guardrails.

---

## [2.0.5] - 2026-11-24 (Remote Desktop Hardening, Windowless Interactive Gateway, Security & Runtime Audit)

### Added
- **Remote Desktop Session Probe, AppCatalog & Telegram Media (`src/modules/desktop/session-probe.ts`, `app-catalog.ts`, `src/gateway/providers/telegram.ts`, `src/commands/desktop.ts`)**:
  - Added `DesktopSessionProbe` to detect non-interactive Windows Session 0 execution and surface actionable recovery guidance before GUI capture/input fails.
  - Added `AppCatalog` + verified `system.findAppsAsync` / `system.openAppAsync` across Start Menu `.lnk`, Registry App Paths, UWP apps, and `PATH`.
  - Added `/desktop snap` and native Telegram `sendPhoto` multipart image delivery for direct remote desktop screenshot inspection in chat.
  - Added 3-button HITL approval scopes (`Once` / `Session` / `Reject`) with RBAC checks across Telegram, Slack, and Discord.
  - Added windowless Windows Interactive Logon Task launcher (`brain gateway startup` / `scripts/run_gateway.js`) using `wscript.exe` + VBScript hidden runner, Task Scheduler `Priority=4` (normal priority) cold-boot scheduling, and native UTF-8 logging.
- **SSRF Guard & Centralized Runtime Defaults (`src/guards/ssrf-guard.ts`, `src/infra/defaults.ts`)**:
  - Added zero-dependency `assertSafePublicUrl` / `safeFetch` blocking private, loopback, link-local, CGNAT, and IPv6-mapped addresses across DNS resolution and redirect hops.
  - Centralized runtime defaults (`DEFAULT_SERVER_PORT = 3199`, Ollama endpoints, IPC pipe path, timeout constants) into `src/infra/defaults.ts`.
- **P0 Security Audit Regression Suite (`tests/security/p0-security-audit.test.ts`)**:
  - Added dedicated regression tests covering SSRF, `PathGuard` traversal/symlink escapes, `OutputInterceptor` scoping, `FlagParser` `promptMode`, RBAC/HITL, and tenant IDOR protection (total: **54 hermetic test suites**).

### Changed & Fixed
- **Security & Integrity Hardening (P0)**:
  - Isolated API keys from leaking to foreign/Ollama endpoints (`src/models/index.ts`, `src/models/providers/openai.ts`, `src/core/memory/vector-index.ts`) and moved Gemini embedding API keys to `x-goog-api-key` headers.
  - Hardened `PathGuard` against absolute `..` lexical escapes, symlink-ancestor traversal, `sysBase` boundary bypass, and concurrent request CWD races via `AsyncLocalStorage`.
  - Scoped `OutputInterceptor` command checks outside prose (`<final_response>`/`<thinking>`) to eliminate false positives while enforcing tool-call safety, respected empty `skills: []` profiles, enforced `bin:git`/`bin:node` allowlists, and required RBAC checks on HITL callbacks.
  - Unified `/v1/agent/*` and WebSocket `/v1/agent/ws` authentication (`BRAIN_SERVER_TOKEN` / `bk_live_*`) with strict tenant ownership/IDOR isolation and fail-closed webhook secret verification.
  - Fixed Web UI & `JobWorkerPool` HITL resume payloads, `FlagParser` `promptMode`, literal `$` replacement bug in `editor.replaceInFileAsync`, Docker/Cloud/macOS `osascript` command injection vectors, and bounded PNG `zTXt`/`iTXt` zlib decompression to 2MB.
- **Reliability, Concurrency & Gateway Parity Fixes (P1)**:
  - Fixed Windows Task Scheduler cold-boot `Priority=7` starvation by setting `Priority=4`, added Slack/Discord media download, event deduplication, and debounced live progress parity.
  - Fixed logger cycle safety with `AsyncLocalStorage`, eliminated concurrent `Harness` parser cache collisions, normalized tool args before HITL evaluation, hardened XML parser `<thinking>`/JSON-block handling, fixed `make-plan`/`review` template injection, made verifier fallback report honest `UNVERIFIED`, and fixed `git`/`mcp`/`proactive-sensor`/`clarify`/`config` edge cases.
- **Web UI & Documentation Cleanup (P2)**:
  - Added Web UI 401 single-flight auth prompt, authenticated avatar blob fetching, and `escapeHtml` XSS cleanup across `src/server/web/`.
  - Synchronized `BRAIN.md`, `README.md`, `README.ko.md`, and `docs/*.md` to `v2.0.5` (54 test suites, 11 atomic tools, current security/gateway specs).

---

## [2.0.4] - 2026-11-20 (Personal AGI Rebranding, Character & Profile Studio & Telegram Live Progress)

### Added
- **Character & Profile Studio (`src/modules/character/character-forge.ts`, `card-png.ts`, `src/core/skills/orchestrator.ts`)**:
  - Added full user profile CRUD (`saveProfile`, `cloneProfile`, `deleteProfile`, `updateMemoryPolicy`) persisting to `~/.brain/profiles/<id>.json` with built-in protection, `isUserCustom` override safety, and test sandbox isolation.
  - Added one-line CLI profile commands (`/profile create|show|clone|export|delete`) and REST API endpoints (`GET/POST /v1/profiles`, `GET/DELETE /v1/profiles/:id`, `GET /v1/profiles/:id/avatar`).
  - Added **AI Character Forge** (`/profile forge <concept>` & `POST /v1/profiles/generate`) to expand a single-line concept into a complete character persona (instruction, setting, scenario, greeting, dialogue examples, constraints, tone, temperature, memory turns).
  - Added **Character Card v2/v3 JSON & PNG Import** (`POST /v1/profiles/import` supporting native JSON, SillyTavern/RisuAI JSON, and Base64 `.png` cards via zero-dependency `tEXt`/`zTXt`/`iTXt` chunk decoding + avatar rendering).
  - Added Web Cockpit **Modern 2-Column App Shell**, **Memory Hub** (Long-Term, Profile/Character Atoms & Snapshots, MemoryPolicy & Proactive Probe, Knowledge Ingest, Chronicle, Harness² Domains), **Companion Mood/Affinity Strip**, **Web Speech Voice Mode (TTS/STT)**, and **Isolated Worktree Controls**.
- **Dot / GrokBot / Orca Modular Memory, Proactive Presence & Worktrees**:
  - Added SQLite WAL `memory_atoms`, `memory_atoms_fts` (FTS5), and `memory_atom_vectors` (dense Float32 cosine + Reciprocal Rank Fusion `queryAtomsSemanticAsync`), `slotKey` contradiction `superseded` chains, `exportSnapshot`/`importSnapshot`, `<temporal>`/`<behavior_gate>`/`<open_commitment>` dynamic context tags, `memory.upsertAtomAsync`, `memory.resolveAtomAsync`, `memory.configurePolicyAsync`, `memory.ingestKnowledgeAsync`, and `/memory atoms|policy|probe|snapshot`.
  - Added `ProactiveSensorHub.probeCompanionImpulses` (due commitments, emotional care, absence check-ins guarded by `quietHours`, cooldowns, and daily caps).
  - Added **Multi-Profile Collaboration (`/council`, `POST /v1/council/run`)** with optional isolated Git Worktree handoff (`--worktree` / `/worktree` / `/v1/worktrees*` + `PathGuard` binding).
  - Added **Local Knowledge Inbox Watcher & URL/File Ingestion (`/ingest`, `POST /v1/memory/ingest`, `POST /v1/memory/inbox/scan`)** integrated into background worker polling and `DomainLibrary`.
- **Self-Update & Safe `~/.brain` Synchronization (`src/infra/updater.ts`, `src/commands/update.ts`, `/v1/system/update*`)**:
  - Added installation-mode detection (`git`, `npm-global`, `git-global`), non-blocking 12-hour cached startup update alerts in CLI & Web Cockpit, `brain update [check|apply|sync]` / `/update` command, non-destructive `~/.brain` config/profile merge with `.bak` backups and `isUserCustom` protection, plus Web Dashboard Update banner & Settings panel.
- **Phase A Companion & Cross-Channel Continuity (`preturn-router.ts`, `unified-timeline.ts`, `cognitive-extractor.ts`, `proactive-synthesizer.ts`)**:
  - Added **Pre-Turn Adaptive Memory Router** (`PreTurnMemoryRouter`) injecting hybrid FTS5 + Float32 vector RRF recall into persona/presence turns while keeping `<system>` byte-stable and operational profiles Pull-First.
  - Added **Cognitive Post-Turn Extractor v2** (`runCognitiveExtractionAsync`) resolving natural-language deadlines into ISO `dueAt`, auto-resolving finished commitments (`resolveCommitmentIds`), honoring `writeScope`, and updating mood.
  - Added **Persona Proactive Synthesizer & Unanswered Backoff Gate** (`ProactiveSensorHub` + `proactive-synthesizer.ts`) plus **Unified Cross-Channel Timeline** (`timeline_events` in `profiles.db`, `/memory timeline`, Web Memory Hub controls).
- **App-Agnostic Mobile-to-Desktop Computer Use (`src/modules/desktop/`, `src/models/providers/*`, `src/agent-tools/system/`, `src/server/routes/desktop-routes.ts`, `src/server/web/remote-desktop.js`)**:
  - Added unified multimodal VLM image injection (`ProviderImageInput`) across OpenAI-Compatible, Google GenAI, and Anthropic providers plus `Harness` and `AgentLoop` **Image Observation Decay** (capped at latest 2 frames, stripped from XML/SQLite persistence).
  - Added `src/modules/desktop/` (`DesktopDriver` with persistent hidden Per-Monitor-V2 DPI Win32+UIA JSON-Lines bridge, `0..1000` normalized coordinates, Set-of-Mark overlays, Korean/Unicode `SendInput`, smooth drag/scroll; `ComputerUseGuard` with Kill-Switch, Window Scope Lock `allowApps`, sensitive window/hotkey blocking, and Human Takeover cursor-jump protection; `RemoteTunnelInspector` for LAN/Tailscale/Cloudflared).
  - Upgraded `system` tool with 6 universal GUI actions (`inspectDesktopAsync`, `listWindowsAsync`, `focusWindowAsync`, `clickElementAsync`, `mouseDragAsync`, `mouseScrollAsync`), added `/v1/desktop/*` REST APIs, `/desktop` (`/cu`, `/remote`) CLI commands, and a mobile-first Remote Desktop Cockpit (`#desktop-modal`) in the Web Dashboard.

### Changed & Fixed
- **Full-Project Integration & Hardening Audit**:
  - **Model Routing & Hot-Reload**: Fixed `ModelManager._prepareExecution` to accept both `modelOverride` and `options.model`, switched internal callers (`cognitive-extractor`, `proactive-synthesizer`, `inbox-ingestor`) to `modelOverride`, fixed `inbox-ingestor` `pathGuard.assertSafePath` argument bug, added non-destructive `ModelManager.reloadProviders()` triggered immediately on `/v1/config/key` and `/v1/env`, and unified `config.get(...)` fallback in `vector-index.ts`.
  - **Multimodal Vision & Desktop Reliability**: Added `supportsVision` capability detection & automatic vision-model routing in `AgentLoop`, added desktop GUI intent routing keywords (`ContextRouter`/`intent-seeds`), persisted `ComputerUseGuard` policies to `~/.brain/desktop-policy.json` (excluding transient Kill-Switch), resolved dynamic server port binding in `/v1/desktop/status`, added POSIX screen resolution probing, and made `getActiveWindowAsync` report `available: false` when absent instead of fake placeholders.
  - **Web SSE Streaming, Council UI, SoM Clicks & Telegram Media**: Implemented `POST /v1/sessions/:id/chat/stream` SSE streaming wired to the Web Cockpit `app.js`, persisted session model switches, removed static `v2.0.4`/`gemma-4-26b` UI defaults, added clickable `[id]` SoM overlay badges in `remote-desktop.js`, exposed Multi-Profile Council execution inside the Web modal, and implemented Telegram `getFile` attachment downloading + multimodal image vision attachment in `gateway/media-handler.ts`.
- **Personal AGI (J.A.R.V.I.S.) Rebranding**: Unified `README.md`, `README.ko.md`, `BRAIN.md`, `package.json`, CLI banner (`src/cli/ui.ts`), and Web Cockpit (`index.html`, `i18n.js`) around Brain's Personal AGI identity, removing legacy external-agent intro references.
- **Telegram Live Progress Fix (`src/gateway.ts`)**: Fixed `sent?.result?.message_id` extraction so debounced live progress edits update Telegram messages reliably.
- **Documentation Synchronization**: Synchronized `README.md`, `README.ko.md`, `BRAIN.md`, `docs/README*.md`, `docs/ELASTIC_CONTEXT.md`, `docs/CONFIG.md`, and `docs/SECRETARY.md` with current architecture and test coverage.

---

## [2.0.3] - 2026-11-20 (Smart HITL, Uncompressed Guardrails, Model-Aware Compaction & Architectural Invariants)

### Added
- **Smart HITL Policy Modes, 4-Choice Scopes & Hardline Blocklist (`src/guards/approval-grants.ts`, `src/commands/approval.ts`)**:
  - Added `manual` / `auto` / `turbo` (`/yolo`) approval modes (`POST /v1/approvals/mode`, `/approve mode`, Web UI selector).
  - Added explicit 4-choice approval scopes (`once` / `session` / `always` / `reject`) across CLI, REST API, and Web HITL modal.
  - Added unbypassable **Hardline Security Blocklist** enforced as SSOT across `response-dispatcher`, `shell` tool, and `script-runner` (cannot be overridden even in `turbo` mode or unattended cron).
- **5 Architectural Invariants Test Suite (`tests/core/invariants.test.ts`)**:
  - Automated verification against real `config/models.json` (all 33 models), `config/profiles/*.json`, and `config/guards/*.md`, bringing total verification coverage to **48 hermetic test suites**.

### Changed & Fixed
- **Uncompressed Immutable `<system>` Guardrails (`src/guards/index.ts`, `src/harness/index.ts`)**: Removed `compactMode` guardrail stripping so `agent.md` and `coding.md` are always preserved verbatim, merged with `profile.guards`, and deduplicated `config/profiles/developer.json` constraints.
- **Model-Aware Dynamic Compaction & User Input Preservation (`src/core/context/budget/`)**: Scaled soft budget and L1–L4 compaction thresholds dynamically from real model `contextWindow`/`tpmLimit`/`capacityClass`, and updated Level 4 emergency compaction to preserve recent `<user>` inputs verbatim.
- **HITL History & Concurrency Integrity (`src/core/engine/runner.ts`, `src/guards/policies/shell-policy.ts`)**: Prevented interim HITL pause prompts and approval feedback from polluting `session.history`, expanded read-only `git` & piped command grants, and added re-entrant `AsyncLocalStorage` per-session execution locking.
- **Security & UX Hardening (`src/agent-tools/system/index.ts`, `src/gateway.ts`, `src/server/web/app.js`, `src/commands/approval.ts`)**: Replaced `execSync` screenshot string interpolation with `execFileSync`, gated dummy PNG & `:mock` fallbacks to test environments, wired `GatewayProgressStreamer` into gateway turns, added Web chat client send queue, and extracted `/approve`·`/yolo` into `src/commands/approval.ts`.

---

## [2.0.2] - 2026-11-19 (Pull-First Context, Smart Approval Grants & SQLite WAL Hygiene)

### Added & Improved
- **Pull-First Skill & Knowledge Architecture**: Default operational turns expose compact `<available_skills_catalog>` and `<available_knowledge>` indices; models hydrate full payloads on demand via `skill.getSkillAsync`, `skill.hydrateToolsAsync`, and `memory.recallAsync`.
- **Approval Grants Management**: Added persistent `approval_grants.json`, `/approve list|revoke|clear`, and `/v1/approvals/grants` REST API + Web UI management panel.
- **Reliability & Storage Hygiene**: Unified `AbortSignal` timeouts across LLM calls, hardened `PlanCoordinator` CDATA/rework handling, extracted `src/modules/tasks/task-executor.ts`, and added SQLite `wal_autocheckpoint = 200` + close-time `TRUNCATE`.

---

## [2.0.1] - 2026-11-16 (Multi-Gateway, Setup Wizard, MCP Client, CostLedger, RBAC & Webhooks)

### Added
- **Multi-Gateway Support & Per-Channel/Thread Session Isolation (`src/gateway/providers/`)**:
  - Added zero-dependency `SlackBotProvider` (Socket Mode WS + Web API + Block Kit) and `DiscordBotProvider` (Gateway WS v10 + REST v10 + Action Rows) alongside `TelegramBotProvider`.
  - Isolated conversation sessions per platform & channel (`telegram-<chatId>`, `slack-<channelId>`, `discord-<channelId>`) with optional `GATEWAY_SESSION_SCOPE=thread` isolation.
  - Added debounced live progress updater (`src/gateway/progress-updater.ts`) and multimodal attachment downloader (`src/gateway/media-handler.ts`, 15MB cap).
- **Hermes-Style Gateway Setup Wizard (`src/cli/gateway-wizard.ts`)**:
  - Added interactive `brain gateway setup` / `brain setup gateway` / `brain-gateway setup` / `/setup 8` wizard with masked secret retention, live bot token verification (`getMe`, `auth.test`, `/users/@me`), and platform reset.
- **Cost Ledger & Budget Guardrails (`src/core/budget/cost-ledger.ts`, `src/commands/budget.ts`)**:
  - Added SQLite WAL `budget.db` tracking per-model USD spend, `/budget` (`/cost`, `/usage`) command, `GET /v1/budget`, and `BRAIN_DAILY_BUDGET_USD` / `BRAIN_MONTHLY_BUDGET_USD` / `BRAIN_BUDGET_ACTION` (`warn | downgrade | pause`).
- **Native Anthropic Provider & Ollama Auto-Detect (`src/models/providers/anthropic.ts`, `src/models/index.ts`)**:
  - Added zero-dependency Anthropic `/v1/messages` adapter with ephemeral prompt caching and SSE streaming (`anthropic` / `claude`), plus `discoverLocalOllamaModels()`.
- **Checkpoint Diff Preview & API (`src/core/checkpoints/checkpoint-manager.ts`, `src/commands/session.ts`)**:
  - Added `diffCheckpoint()`, `/rewind diff` (`/undo diff`), and REST routes (`/v1/checkpoints`, `/v1/checkpoints/:id/diff`, `/v1/checkpoints/rollback`).
- **Sender RBAC & Immutable Audit Trail (`src/guards/rbac.ts`, `src/infra/audit-logger.ts`)**:
  - Added `admin | operator | viewer` role policy for shared team channels, SQLite WAL `audit.db`, and `/logs audit`.
- **Zero-Dependency Standard MCP Client (`src/plugins/mcp/`, `src/commands/mcp.ts`)**:
  - Added `StdioMcpTransport` and `HttpMcpTransport` reading `mcp.json`, registering tools into `kernelToolRegistry`, and `/mcp` management command.
- **Inbound Webhooks & One-Click Recipes (`src/modules/webhooks/`, `src/modules/recipes/`, `src/server/routes/webhook-routes.ts`)**:
  - Added HMAC-SHA256 authenticated `POST /v1/hooks/:hookId`, webhook management APIs (`/v1/hooks`), and 4 built-in `/recipe` workflows (`morning-briefing`, `github-pr-review`, `error-log-triage`, `daily-worklog`).
- **Verification**:
  - Expanded hermetic test harness to **44 test suites** (`tests/core/phase1-demand.test.ts`, `tests/harness/phase234-demand.test.ts`, `tests/server/gateways.test.ts`), 100% pass rate.

---

## [2.4.0] - 2026-11-06 (Modular Production AI Agent Backend Subsystem)

### Added
- **Modular Production AI Agent Backend Subsystem (`src/server/agent-backend/`)**:
  - **Multi-Tenant Authentication & Quota Governance (`tenant/`)**:
    - Dedicated SQLite WAL engine `tenants.db` in `data/backend/`.
    - Cryptographically secure API keys (`bk_live_...`) with one-way SHA-256 hash storage.
    - Sliding-window rate limiter per tenant (`requestsPerMinute`) with automatic HTTP 429 & `Retry-After` headers.
    - Tenant-level monthly token consumption quotas.
    - Zero-friction development mode bypass (`BRAIN_REQUIRE_AUTH=false`), ensuring 100% backward compatibility for local CLI and Web UI.
  - **Durable Asynchronous Job Queue & Worker Pool (`queue/`)**:
    - Dedicated SQLite WAL engine `agent_jobs.db` in `data/backend/`.
    - Job lifecycle state machine (`queued` $\rightarrow$ `running` $\rightarrow$ `awaiting_approval` $\rightarrow$ `completed` / `failed` / `cancelled`).
    - Event-driven Pub/Sub message broker broadcasting fine-grained events (`job:thought`, `job:tool_call`, `job:tool_result`, `job:approval_required`).
    - Configurable concurrency worker pool (default: 5 parallel jobs).
    - Asynchronous Human-in-the-Loop (HITL) session freezing and external webhook/API approval resumption (`/v1/agent/jobs/:id/approve` & `/reject`).
  - **Distributed Observability & Telemetry Tracing (`telemetry/`)**:
    - Dedicated SQLite WAL engine `traces.db` in `data/backend/`.
    - Hierarchical Trace and Span tracking for LLM completions, tool executions, sandbox commands, and context compaction.
    - Export format support for Langfuse Ingestion (`?format=langfuse`) and OpenTelemetry schemas.
  - **Zero-Dependency RFC 6455 Native WebSocket Gateway (`websocket/`)**:
    - Pure Node.js standard library implementation (`crypto`, `net.Socket`) with zero npm package overhead.
    - Real-time bi-directional streaming for conversational turns, thought stream delivery, and instant HITL approval.
  - **Cloud & Ephemeral Sandbox Isolation Driver (`src/core/sandbox/drivers/cloud-driver.ts`)**:
    - Pluggable driver for remote MicroVMs (E2B, Modal, Firecracker) and containerized webhook sandboxes.
  - **REST API Suite (`/v1/agent/*`)**:
    - Full suite of asynchronous job endpoints (`/v1/agent/jobs`, `/v1/agent/jobs/:id/events`, `/v1/agent/tenants`, `/v1/agent/traces`).
  - **Comprehensive Hermetic Verification Suite**:
    - Added `tests/test_agent_backend.ts`, expanding the repository test suite to 33 hermetic suites with 100% pass rate.
  - **Architectural Specification**:
    - Created dedicated specification manual [`docs/AGENT_BACKEND.md`](./docs/AGENT_BACKEND.md).

---

## [2.3.0] - 2026-11-06 (Hermes Deployment, Protocol v2.3.0 & Modular Architecture)

### Added
- **Hermes-Style Multi-Environment Deployment & Packaging**:
  - **Portability Separation**: Decoupled `PACKAGE_ROOT` from `USER_HOME` (`~/.brain/` or `%USERPROFILE%\.brain`), allowing Brain to be installed globally or run in containers without writing state to read-only directories.
  - **Automated Bootstrap**: `ensureBrainHomeInitialized()` initializes directory trees, default configurations (`harness-policy.json`), profiles, and `.env` template on first launch.
  - **Diagnostic Health Checker (`brain doctor`)**: Comprehensive environment diagnostics reporting Node.js version, OS/Arch, SQLite native addon, directory write permissions, AI API keys (Gemini, OpenAI, OpenRouter, NVIDIA), active models, and Telegram gateway status.
  - **One-Shot Execution**: Direct execution via `brain "<prompt>"` or `brain -p "<prompt>"` with progress events and clean exit code 0.
  - **Executable Binaries**: `bin/brain.js` and `bin/brain-gateway.js` with shebangs, auto-detecting compiled `dist/` or falling back to `tsx`.
  - **Cross-Platform Installers**: One-line install scripts `install.sh` (Linux/macOS/WSL) and `install.ps1` (Windows PowerShell).
  - **Containerization**: Multi-stage `Dockerfile`, `docker-compose.yml`, and systemd service unit `scripts/brain-gateway.service`.
- **Brain Agent XML Protocol v2.3.0**:
  - **Parallel Tool Calling**: Supports executing multiple `<tool_call>` actions concurrently via `Promise.all` in a single turn, returning batched `<tool_result>` elements and preventing turn starvation.
  - **Transparent Thinking Streaming**: Streams `<thinking>` reasoning blocks in real-time to CLI spinners and Web UI.
  - **Single-Shot Directory Inspection**: Added `file.inspectDirectoryOverview` to inspect file hierarchies and previews of key files in a single turn.
  - **Dynamic CWD & Workspace Binding**: Added `-C` / `--workspace` CLI flags and `/cd`, `/pwd`, `/workspace` slash commands for effortless multi-repo navigation.
  - **Coding & Archiving Guardrails**: Enforced persistent `BRAIN.md` updates at project roots, Conventional Commits Git discipline, and TDD workflow.
- **Kernel Layer & Plugin Subsystem (`src/kernel/`, `src/plugins/`)**:
  - `ServiceContainer`: Dependency injection container with token-based resolution (`TOKENS`) and lifecycle management.
  - `EventBus`: Decoupled publish/subscribe event bus for system lifecycle and tool events.
  - `Registry<T>`: Generic O(1) registry with override protection.
  - `PluginLoader`: Dynamic loader for in-memory, local directory, and external npm package plugins (`brain-plugin-*`) with manifest validation.
- **Command Registry & Domain Routing (`src/commands/`)**:
  - Decomposed monolithic 1,683-line slash command handler into 8 modular domain modules (`system`, `model`, `session`, `task`, `memory`, `skill`, `gateway`, `doctor`).
- **Decomposed Engine Pipeline & Resilient Routing (KISS/SOLID)**:
  - Extracted `AgentLoop`, `PlanCoordinator`, and `ResponseDispatcher` from monolithic `engine.ts`.
  - Extracted `CircuitBreaker`, `TpmPacer`, and `FallbackRouter` from `ModelManager`.
- **Hermetic Test Suite Expansion**: Expanded to 32 test suites with 100% isolation passing on Linux and Windows CI.

### Fixed
- **CI Dependency Installation**: Fixed `ERR_PNPM_OUTDATED_LOCKFILE` in CI by synchronizing `pnpm-lock.yaml` with `"tsx"` as a production dependency and adding `--no-frozen-lockfile` fallback to CI workflows.

---

## [2.0.0] - 2026-10-30 (Unified Production Major Release)

### Added
- **Brain Agent XML Protocol v2.0.0**: 100% XML-native streaming protocol (`<thinking>`, `<tool_call>`, `<tool_result>`, `<context_layer>`, `<final_response>`).
- **Google Research Harness² Dual Recursion**:
  - Task-level **PPC** (Propose–Probe–Compose) loop for iterative prompt/plan refinement.
  - Harnessing-level **Domain Library** memory accumulation (`data/domain_library/`).
- **Nous Hermes Code Engine**: Inline fuzzy indentation anchoring, pre/post syntax verification (`node -c`, `python -m py_compile`), and rich error self-correction loops.
- **Elastic Context Engine**: Dynamic intent-based tiering (Micro, Focused, Agentic), soft-budget token governance (3,500 target), and 4-stage progressive compaction.
- **Multi-Vendor LLM Mesh**: Support for Google GenAI (Gemma 4, Gemini 2.5), OpenRouter, OpenAI, NVIDIA NIM, and local offline Ollama endpoints.
- **Human-In-The-Loop (HITL) Security Tiering**: 4-tier risk classification with state freezing for high-risk tool calls.
- **Pluggable Virtual Sandbox Isolation Engine (`src/core/sandbox/`)**:
  - `SandboxManager`: Multi-driver lifecycle coordinator with hot-reload policy support and automatic host fallback.
  - `EnvSanitizer`: Dynamic environment variable cleansing to prevent host API keys and credential leakage into child execution contexts.
  - `HostJailDriver`: Zero-dependency, bounded CWD execution with timeout and cross-platform process tree termination.
  - `DockerSandboxDriver`: Containerized OS-level filesystem and network isolation (`--network none`, resource quotas).
  - Native integration with `editor.executeSnippetAsync` and `shell.executeCommandAsync`.
- **Agent Tools (`src/agent-tools/`)**: Built-in atomic tools (`editor`, `file`, `git`, `shell`, `system`, `web`) with co-located schemas (`skill.json`).
- **Modern Web Dashboard**: Glassmorphic SPA served at `http://localhost:3199` with SSE real-time streaming.
- **24/7 Autonomous Secretary**: Background worker with persistent priority queue (`data/tasks/`) and briefing generation.
- **GitHub Actions CI/CD**: Matrix testing across Windows and Ubuntu on Node.js 20.x & 22.x LTS, plus automated release publishing.

### Changed
- **Code-First Guardrail Architecture**: Offloaded programmatic rules (system paths, `.env`/`.git` access, command blocklists, symlink escape) from LLM system prompts into deterministic runtime code (`path-guard.ts`, `output-interceptor.ts`, `builder.ts`), providing structured intercept feedback on violation.
- **Removed Obsolete `safety.md` Prompt**: Fully eliminated redundant safety meta-prompts from system prompt assembly, cutting Micro turn tokens down to ~667 tokens (~30% total prompt reduction) while preserving 100% runtime security enforcement.
- **Eliminated Ineffective Keyword Filters**: Replaced brittle natural language keyword blacklists with deterministic tool-call execution checks and sandboxing, eliminating false positive blocks on benign user requests.
- **Standardized Guard Frontmatter & Clean Body Extraction**: Added standard YAML frontmatter to all guard definitions (`agent.md`, `coding.md`) while `GuardrailManager` automatically strips metadata headers before LLM injection, reducing Micro tokens further down to 635 tokens.
- Standardized runtime requirement to **Node.js >= 20.0.0** (Active LTS).
- Fully decoupled configuration into [`config/`](./config) and global types into `types/`.
- Centralized path resolution in `src/infra/paths.ts` and atomic file I/O in `src/infra/fs-utils.ts`.
- Consolidated all test suites into the dedicated `tests/` directory.

### License
- Licensed under **GPL-3.0-or-later** with Section 7 Attribution and Trademark protections by **Yoonjong Ryu (@yoonjonglyu)**.

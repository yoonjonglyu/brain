# Yongyeon Changelog

Yongyeon is an independent application within the Brain monorepo. This file records
Yongyeon application changes; its package version and the versions of installable
mods are maintained separately. The Brain harness has its own
[release changelog](../../harness/brain/CHANGELOG.md). Cross-workspace releases may
link here, without duplicating this history.

## Unreleased

### Voice input isolation

- Share a single browser speech recognition owner across Sanctuary, Broadcast Booth, Live Studio and mobile; cancel stale capture on recipient, draft/context, shell, booth/session, visibility or page changes. A current final result is consumed at most once; cancelled speech is never auto-submitted. Add actual Sanctuary/Booth and shell router regression coverage (3 tests).

See the [2027-01-02 voice checkpoint](../../harness/brain/docs/VOICE_STABILIZATION_2027-01-01.md#2027-01-02-stt-and-multi-channel-follow-up).

### Agent messaging and work recovery

- Reconnects replay pending SQLite messages in creation order beyond the first polling page. Unread counts cover the full inbox. The MCP event loop awaits handlers and backs off on disconnect.
- Direct chat retains its send key after network errors. Conflicting reuse returns HTTP 409. Receipts check the addressed bot and replies match the original sender. Public peer metadata exposes webhook configuration as a flag only.
- The work board and collaboration routes notify eligible assignees on readiness and retry. Review waits for approval. Stale transitions return HTTP 409.
- The Brain bridge resumes streaming after a successful periodic sync. Chat identifies local fallback when the enabled bridge is unavailable.

See [agent delivery and recovery](README.md#agent-delivery-and-recovery).

## [0.2.0] - 2026-12-30

### 2026-12-30 — Yongyeon v2 Play/Work Domain Separation (Phase 0–2B) & Modular i18n

Full architectural separation between `Play` (world, sanctuary, mods, games, progression, photo gallery) and `Work` (office, unified `WorkItem` board, DAG, collaboration rooms, company ops, focus sessions) completed across `8626e82`..`90ec520`. Bumps the Yongyeon application package version from `0.1.0` to `0.2.0`.

#### Added
- Core EventBus (`core.*` / `play.*` / `work.*`), `AvatarPresetProvider`, strict `Play` vs `Work` domain isolation (`tests/domain-boundary.test.mjs`), and one-way `Work → Play` projection adapter (`work-to-play-projector.js`, default ON with toggle).
- 4-Shell presentation architecture (`Play` / `Work` / `Live` / `Lab & Mods`) with last-tab persistence and scoped SSE channels (`/api/events?scope=all|play|work`).
- SQLite Play economy (`play_progression`, `play_reward_ledger`, `play_inventory`, `play_codex`) with 4-source idempotent rewards and runtime `GamePlugin` registry (`/api/play/progression*`, `/api/play/games/registry*`).
- Unified `WorkItem` service/board (`/api/work/items*`, `/api/work/office`) with list/kanban/DAG views and `work_item_receipts` (`ExecutionReceipt` links), plus `AvatarPresetProvider` visuals on 2D Office cards.
- 6-zone interactive gimmicks with cooldowns and lighting-linked NPC schedule (`sanctuary-life.js`), SQLite-backed photo gallery (`play_photo_gallery`, magic-byte verified PNG/JPEG/WebP, Photo Booth auto-persistence), and declarative `.yymod` v1.1 `game.define` (`entries.games`).
- Agent Capability Matrix (`/api/work/agents/matrix`), multi-dimensional Audit Timeline SQL filters (`/api/work/audit`), `/mobile` PWA bidirectional handover sync (`/api/events?scope=work`, `/api/work/handovers*`, `work.handover.released`), and DB-persisted Work Whiteboard & Focus Session Report (`work_whiteboard_notes`, `work_focus_sessions`).

#### Changed
- Pure-JSON 4-namespace i18n catalogs (`shared` / `play` / `work` / `live-mobile`, `en=832, ko=832`, `withI18n=31`, `rawKoOnly=0`) with unified `brain_locale` storage key and automatic `yongyeon_lang` migration.
- Legacy `localStorage` Play progression and whiteboard sticky notes perform an idempotent one-time migration into SQLite SSOT.

#### Verification
- `151` JS modules, `0` cycles, `0` Play/Work cross-imports, `124/124` tests passing across `25` Yongyeon suites + `yongyeon-bridge`, `audit:i18n` `0` errors.

### 2026-12-30 — AI Companions 1.2.0

Application integration at `13da45a`. Included in the `0.2.0` release; the companion pack version is `1.2.0`.

#### Added
- Five authored VRM 1.0 companions: Jippi (GPT/Codex), Claude (Vellum), Grok
  (Afterhours), DeepSeek (Pelagic), and Gemini (Twin Ribbons), in the free
  [AI Companions pack](examples/mods/ai-companions/README.md).
- Grok/xAI as the ninth built-in agent archetype, with a selectable chibi
  identity and a bundled VRM fallback for clean installations.

#### Changed
- Free catalog SKU `ryuislabs.ai-companions.free` now points to pack 1.2.0.
  The five final VRMs are supplied with consistent CC BY 4.0 metadata,
  attribution, checksums and provenance; third-party names and underlying rights
  are not licensed. Reference character sheets, Blender working files and
  external source assets are excluded.
- Model priority remains bot-specific upload > active mod override > default
  preset. Authored skins preserve their own geometry and accessories instead
  of inheriting duplicate procedural decorations or body adjustments.
- Gemini's preset identifier is preserved to keep existing assignments valid.
  The Grok preset builder uses the bundled model by default; explicit custom
  bases still follow the existing forge workflow.

#### Verification
- Yongyeon suite: 102/102 tests passed, including catalog installation,
  five-model overlay, license metadata, cold-cache Grok serving and assignment.
- Local pack 1.2.0 installed and enabled; package validation and avatar endpoint
  checks passed. Public release/push is a separate step.

# ryuislabs.ai-companions

Yongyeon `.yymod` (Schema v1) avatar pack for custom modeled AI companion VRM 1.0 presets.
Registered in Yongyeon's local catalog as `ryuislabs.ai-companions.free` (CC0-1.0).

## Included Models
- `ryuislabs.ai-companions:gemini-02` (`archetype: "gemini"`) — `assets/gemini.vrm` (source: `Jimin_Reference_02/Gemini.vrm`)

## How It Applies
- Setting `"archetype": "<id>"` (e.g. `"gemini"`, `"claude"`, `"codex"`) overrides that AI agent slot in Yongyeon (`all_vrm` mode) without replacing Aria.
- Precedence: bot-specific upload > active mod `archetype` override > base CC0 VRoid preset.
- Omitting `"archetype"` applies the preset to Aria via the Mod Play HUD.

## Adding Future Models (Claude, GPT, etc.)
1. Copy the verified VRM into `assets/<name>.vrm` (<= 25 MiB, no external URIs).
2. Add an entry under `avatars` in `content/avatars.json` with id `ryuislabs.ai-companions:<id>` and matching `"archetype"`.
3. Record provenance in `PROVENANCE.json`.
4. Bump `version` in `manifest.json`.
5. Pack, inspect, validate, and install:
   ```powershell
   node apps/yongyeon/src/cli.js mod pack apps/yongyeon/examples/mods/ai-companions E:\.brain\workspace\mods\ryuislabs.ai-companions-<version>.yymod
   node apps/yongyeon/src/cli.js mod inspect E:\.brain\workspace\mods\ryuislabs.ai-companions-<version>.yymod
   node apps/yongyeon/src/cli.js mod validate E:\.brain\workspace\mods\ryuislabs.ai-companions-<version>.yymod
   node apps/yongyeon/src/cli.js mod install E:\.brain\workspace\mods\ryuislabs.ai-companions-<version>.yymod --allow-unsigned
   node apps/yongyeon/src/cli.js mod enable ryuislabs.ai-companions
   ```

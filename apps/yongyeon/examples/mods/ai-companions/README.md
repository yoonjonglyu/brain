# AI Companions Model Pack

Version 1.2.0 · Yongyeon Schema v1 · VRM 1.0 · Free · CC BY 4.0

Five independently modeled, AI-inspired character skins: Jippi (GPT/Codex), Claude (Vellum),
Grok (Afterhours), DeepSeek (Pelagic), and Gemini (Twin Ribbons).
These are unofficial fan-inspired character studies, not official provider avatars.

## Install

In Yongyeon, open the mod catalog and install/enable the free **AI Companions Model Pack**.
The catalog SKU is `ryuislabs.ai-companions.free`. If using a standalone `.yymod` file, from the
Brain repository root run:

```powershell
node apps/yongyeon/src/cli.js mod validate ai-companions-1.2.0.yymod
node apps/yongyeon/src/cli.js mod install ai-companions-1.2.0.yymod --allow-unsigned
node apps/yongyeon/src/cli.js mod enable ryuislabs.ai-companions
```

Only allow unsigned packages when you trust their source. To build the package from this directory:

```powershell
node apps/yongyeon/src/cli.js mod pack apps/yongyeon/examples/mods/ai-companions ai-companions-1.2.0.yymod
```

## Avatars

| Archetype | Asset |
|---|---|
| codex | assets/codex.vrm |
| claude | assets/claude.vrm |
| grok | assets/grok.vrm |
| deepseek | assets/deepseek.vrm |
| gemini | assets/gemini.vrm |

In all-VRM mode each active archetype override replaces its corresponding default skin.
Bot-specific uploads take priority. The existing Gemini preset ID is preserved for saved assignments.
The original local 1.1.0 and its source archive are not part of this distribution.

## License / attribution

[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) applies to original contributions
for which RyuisLabs holds rights. Credit **AI Companions Model Pack by RyuisLabs (CC BY 4.0)**,
link the license and indicate changes. Third-party names, marks and underlying rights are
excluded; no provider affiliation is implied. See LICENSE.txt and PROVENANCE.json.

Only final VRM models and install metadata are included. Reference character sheets, Blender
working files, development logs and third-party source assets are excluded.

# Yongyeon Changelog

Yongyeon is an independent application within the Brain monorepo. This file records
Yongyeon application changes; its package version and the versions of installable
mods are maintained separately. The Brain harness has its own
[release changelog](../../harness/brain/CHANGELOG.md). Cross-workspace releases may
link here, without duplicating this history.

## Unreleased

### 2026-12-30 — AI Companions 1.2.0

Application integration at `13da45a`. The Yongyeon application package version
remains 0.1.0; the companion pack version is 1.2.0.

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

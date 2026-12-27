#!/usr/bin/env python3
"""
apps/yongyeon/scripts/build_agent_vrms.py

CC0 VRM preset forge for Yongyeon's 8 AI companion archetypes
(Frontier: claude, codex, gemini · Open-Weight: deepseek, llama, qwen, mistral, gemma).

Reuses pixiv VRoid Studio's CC0 1.0 base sample via `build_aria_vrm.py` helpers,
recoloring hair, eyes, neck ribbon, and outfit textures into each archetype's
palette while preserving all 17 VRMSpringBones, LookAt, and BlendShapes.

Dependencies: Python 3.9+, Pillow (PIL) only.

Usage:
  python apps/yongyeon/scripts/build_agent_vrms.py --all
  python apps/yongyeon/scripts/build_agent_vrms.py --archetype claude --output claude.vrm
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Dict, Optional, Tuple

from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_aria_vrm import (  # noqa: E402
    clamp01,
    encode_png,
    ensure_base_vrm,
    extract_image,
    lerp_rgb,
    parse_glb,
    repack_glb,
    to_u8,
)

DEFAULT_CACHE_DIR = Path.home() / ".cache" / "yongyeon" / "agents"

RGB = Tuple[float, float, float]


def hex_rgb(code: str) -> RGB:
    h = code.lstrip("#")
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


ARCHETYPES: Dict[str, dict] = {
    "claude": {
        "title": "Scribe (Yongyeon Claude Archetype)",
        "hair_dark": "#6d2e1c",
        "hair_mid": "#d97757",
        "hair_hi": "#f7c2a8",
        "eye_top": "#4c2212",
        "eye_bot": "#f59e0b",
        "ribbon": "#d97757",
        "outfit_dark": "#3b2f2f",
        "outfit_mid": "#cbb89d",
    },
    "codex": {
        "title": "Codex (Yongyeon GPT Archetype)",
        "hair_dark": "#0f3d33",
        "hair_mid": "#34d399",
        "hair_hi": "#d1fae5",
        "eye_top": "#064e3b",
        "eye_bot": "#34d399",
        "ribbon": "#10b981",
        "outfit_dark": "#0f172a",
        "outfit_mid": "#1e293b",
    },
    "gemini": {
        "title": "Starlight (Yongyeon Gemini Archetype)",
        "hair_dark": "#2e1065",
        "hair_mid": "#6366f1",
        "hair_hi": "#93c5fd",
        "eye_top": "#1d4ed8",
        "eye_bot": "#38bdf8",
        "ribbon": "#6366f1",
        "outfit_dark": "#172554",
        "outfit_mid": "#312e81",
    },
    "deepseek": {
        "title": "Abyssal (Yongyeon DeepSeek Archetype)",
        "hair_dark": "#172554",
        "hair_mid": "#2563eb",
        "hair_hi": "#93c5fd",
        "eye_top": "#0c4a6e",
        "eye_bot": "#38bdf8",
        "ribbon": "#2563eb",
        "outfit_dark": "#1e3a8a",
        "outfit_mid": "#dbeafe",
    },
    "llama": {
        "title": "Wanderer (Yongyeon Llama Archetype)",
        "hair_dark": "#312e81",
        "hair_mid": "#a5b4fc",
        "hair_hi": "#f8fafc",
        "eye_top": "#78350f",
        "eye_bot": "#f59e0b",
        "ribbon": "#4f46e5",
        "outfit_dark": "#1e1b4b",
        "outfit_mid": "#4338ca",
    },
    "qwen": {
        "title": "Astral (Yongyeon Qwen Archetype)",
        "hair_dark": "#2e1065",
        "hair_mid": "#7c3aed",
        "hair_hi": "#ddd6fe",
        "eye_top": "#78350f",
        "eye_bot": "#fbbf24",
        "ribbon": "#fbbf24",
        "outfit_dark": "#1e1b4b",
        "outfit_mid": "#4c1d95",
    },
    "mistral": {
        "title": "Zephyr (Yongyeon Mistral Archetype)",
        "hair_dark": "#7c2d12",
        "hair_mid": "#f97316",
        "hair_hi": "#fde047",
        "eye_top": "#7c2d12",
        "eye_bot": "#facc15",
        "ribbon": "#f97316",
        "outfit_dark": "#1c1917",
        "outfit_mid": "#44403c",
    },
    "gemma": {
        "title": "Crystal (Yongyeon Gemma Archetype)",
        "hair_dark": "#115e59",
        "hair_mid": "#5eead4",
        "hair_hi": "#e0f2fe",
        "eye_top": "#0f766e",
        "eye_bot": "#67e8f9",
        "ribbon": "#14b8a6",
        "outfit_dark": "#134e4a",
        "outfit_mid": "#ccfbf1",
    },
}


def tint_luminance_ramp(im: Image.Image, dark: RGB, mid: RGB, hi: RGB) -> Image.Image:
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            if lum < 0.48:
                out = lerp_rgb(dark, mid, clamp01(lum / 0.48))
            else:
                out = lerp_rgb(mid, hi, clamp01((lum - 0.48) / 0.52))
            px[x, y] = (*to_u8(out), a)
    return rgba


def recolor_iris_gradient(im: Image.Image, top_col: RGB, bot_col: RGB) -> Image.Image:
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    for y in range(h):
        vt = clamp01(y / max(1, h - 1))
        base = lerp_rgb(top_col, bot_col, vt)
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            if lum > 0.92:
                continue
            shaded = (
                clamp01(base[0] * (0.35 + lum * 0.95)),
                clamp01(base[1] * (0.35 + lum * 0.95)),
                clamp01(base[2] * (0.35 + lum * 0.95)),
            )
            px[x, y] = (*to_u8(shaded), a)
    return rgba


def build_agent_vrm(archetype_id: str, input_path: Path, output_path: Path) -> Path:
    if archetype_id not in ARCHETYPES:
        raise ValueError(f"Unknown archetype: {archetype_id}")
    spec = ARCHETYPES[archetype_id]
    raw = input_path.read_bytes()
    jc, base_bin = parse_glb(raw)

    vrm_mats = jc.get("extensions", {}).get("VRM", {}).get("materialProperties", [])
    mats = jc.get("materials", [])
    textures = jc.get("textures", [])

    def find_main_img(substring: str) -> Optional[int]:
        for i, m in enumerate(mats):
            if substring in m.get("name", ""):
                mp = vrm_mats[i] if i < len(vrm_mats) else {}
                ti = mp.get("textureProperties", {}).get("_MainTex")
                if ti is not None and ti < len(textures):
                    return textures[ti].get("source")
        return None

    hair_dark = hex_rgb(spec["hair_dark"])
    hair_mid = hex_rgb(spec["hair_mid"])
    hair_hi = hex_rgb(spec["hair_hi"])
    eye_top = hex_rgb(spec["eye_top"])
    eye_bot = hex_rgb(spec["eye_bot"])
    rib_mid = hex_rgb(spec["ribbon"])
    rib_dark = tuple(c * 0.35 for c in rib_mid)
    rib_hi = tuple(min(1.0, c * 1.35 + 0.18) for c in rib_mid)
    out_dark = hex_rgb(spec["outfit_dark"])
    out_mid = hex_rgb(spec["outfit_mid"])
    out_hi = tuple(min(1.0, c * 1.15 + 0.12) for c in out_mid)

    replacements: Dict[int, bytes] = {}
    for mat_key, fn in [
        ("HairBack", lambda im: tint_luminance_ramp(im, hair_dark, hair_mid, hair_hi)),
        ("Hair_00_HAIR_01", lambda im: tint_luminance_ramp(im, hair_dark, hair_mid, hair_hi)),
        ("EyeIris", lambda im: recolor_iris_gradient(im, eye_top, eye_bot)),
        ("AccessoryNeck", lambda im: tint_luminance_ramp(im, rib_dark, rib_mid, rib_hi)),
        ("Tops_01_CLOTH", lambda im: tint_luminance_ramp(im, out_dark, out_mid, out_hi)),
        ("Bottoms_01_CLOTH", lambda im: tint_luminance_ramp(im, out_dark, out_dark, out_mid)),
    ]:
        img_idx = find_main_img(mat_key)
        if img_idx is None:
            continue
        src = extract_image(jc, base_bin, img_idx)
        replacements[img_idx] = encode_png(fn(src))

    vrm_meta = jc.setdefault("extensions", {}).setdefault("VRM", {}).setdefault("meta", {})
    vrm_meta["title"] = spec["title"]
    vrm_meta["author"] = "Yongyeon Sanctuary (CC0 VRoid Base)"

    out_bytes = repack_glb(jc, base_bin, replacements)
    assert out_bytes[:4] == b"glTF"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp.write_bytes(out_bytes)
    os.replace(str(tmp), str(output_path))
    print(f"[{archetype_id}] wrote {output_path} ({len(out_bytes):,} bytes)")
    return output_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Build CC0 VRM presets for Yongyeon AI agent archetypes")
    parser.add_argument("--archetype", choices=sorted(ARCHETYPES.keys()), help="Single archetype to build")
    parser.add_argument("--all", action="store_true", help="Build all 8 archetypes into cache directory")
    parser.add_argument("--input", type=Path, default=None, help="Optional local Sendagaya_Shibu.vrm path")
    parser.add_argument("--output", type=Path, default=None, help="Output .vrm path (for single --archetype)")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_CACHE_DIR, help="Output directory (for --all)")
    args = parser.parse_args()

    src = ensure_base_vrm(args.input)
    if args.all or not args.archetype:
        for key in ARCHETYPES:
            build_agent_vrm(key, src, args.out_dir / f"{key}.vrm")
    else:
        out = args.output or (args.out_dir / f"{args.archetype}.vrm")
        build_agent_vrm(args.archetype, src, out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

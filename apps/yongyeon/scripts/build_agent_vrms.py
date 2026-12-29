#!/usr/bin/env python3
"""
apps/yongyeon/scripts/build_agent_vrms.py

Multi-base CC0 VRM preset forge for Yongyeon's LLM-gijinka (모에화) companion archetypes
(Frontier Big 3: claude, codex, gemini · Open-Weight: deepseek, llama, qwen, mistral, gemma).

Maps each archetype to a distinct female pixiv official CC0 1.0 VRoid sample (zero male bases,
zero duplicates across Aria + Frontier Big 3) and supports vertical hair-tip ombre gradients
(e.g., Gemini's blonde-to-pink/red twintails) plus `--base-dir` for custom VRoid Studio exports.

Dependencies: Python 3.9+, Pillow (PIL) only.

Usage:
  python apps/yongyeon/scripts/build_agent_vrms.py --all
  python apps/yongyeon/scripts/build_agent_vrms.py --archetype claude --output claude.vrm
  python apps/yongyeon/scripts/build_agent_vrms.py --all --base-dir E:\\my_vroids
"""

from __future__ import annotations

import argparse
import os
import struct
import sys
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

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
BASE_CACHE_DIR = Path.home() / ".cache" / "yongyeon" / "bases"

MADJIN_VROID_BETA = "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta"

# Female pixiv official CC0 1.0 VRoid sample models (distinct hair, face & outfit silhouettes; zero male bases)
CC0_BASE_URLS: Dict[str, List[str]] = {
    "Sendagaya_Shino": [f"{MADJIN_VROID_BETA}/Sendagaya_Shino.vrm"],
    "Vivi": [f"{MADJIN_VROID_BETA}/Vivi.vrm"],
    "Victoria_Rubin": [f"{MADJIN_VROID_BETA}/Victoria_Rubin.vrm"],
    "Darkness_Shibu": [f"{MADJIN_VROID_BETA}/Darkness_Shibu.vrm"],
    "Sendagaya_Shibu": [f"{MADJIN_VROID_BETA}/Sendagaya_Shibu.vrm"],
}

FRONTIER_ARCHETYPES: Tuple[str, ...] = ("claude", "codex", "gemini")

RGB = Tuple[float, float, float]


def hex_rgb(code: str) -> RGB:
    h = code.lstrip("#")
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


ARCHETYPES: Dict[str, dict] = {
    # LLM Big 3 — aligned to modern anime moe/gijinka community memes
    "claude": {
        "title": "Claude (Yongyeon LLM Moe Archetype)",
        "base_model": "Sendagaya_Shino",  # Female: long wavy/straight hair
        "hair_dark": "#7c5b43",
        "hair_mid": "#c9a684",
        "hair_hi": "#efe0cc",
        "eye_top": "#5c3a1e",
        "eye_bot": "#d49b4b",
        "ribbon": "#1f1c20",
        "outfit_dark": "#272226",
        "outfit_mid": "#efe6d8",
        "rim_color": "#f5d5a7",
        "outline_color": "#281e18",
    },
    "codex": {
        "title": "GPT / Codex (Yongyeon LLM Moe Archetype)",
        "base_model": "Vivi",  # Female: short silver bob + techwear silhouette
        "hair_dark": "#94a3b8",
        "hair_mid": "#e2e8f0",
        "hair_hi": "#ffffff",
        "eye_top": "#1d4ed8",
        "eye_bot": "#60a5fa",
        "ribbon": "#3b82f6",
        "outfit_dark": "#0f172a",
        "outfit_mid": "#f1f5f9",
        "rim_color": "#93c5fd",
        "outline_color": "#0f172a",
    },
    "gemini": {
        "title": "Gemini (Yongyeon School-Look LLM Moe)",
        "base_model": "Victoria_Rubin",  # Female: lively school-look silhouette (never male)
        "hair_dark": "#c99c46",
        "hair_mid": "#f7df87",
        "hair_hi": "#fff9d6",
        "hair_tip_dark": "#e07a5f",
        "hair_tip_mid": "#f9a8d4",
        "hair_tip_hi": "#fde2e4",
        "eye_top": "#1d4ed8",
        "eye_bot": "#38bdf8",
        "eye_right_top": "#be185d",
        "eye_right_bot": "#f472b6",
        "ribbon": "#2dd4bf",
        "outfit_dark": "#1e293b",
        "outfit_mid": "#293556",
        "outfit_top_dark": "#cbd5e1",
        "outfit_top_mid": "#f8fafc",
        "outfit_top_hi": "#ffffff",
        "rim_color": "#5eead4",
        "outline_color": "#1e1b33",
    },
    "grok": {
        "title": "Grok (Yongyeon Afterhours LLM Moe)",
        "base_model": "Sendagaya_Shino",
        "hair_dark": "#a76d3c",
        "hair_mid": "#f5d391",
        "hair_hi": "#ffe5b5",
        "eye_top": "#344466",
        "eye_bot": "#7594bd",
        "ribbon": "#e5e0d9",
        "outfit_dark": "#141218",
        "outfit_mid": "#30303a",
        "rim_color": "#f5d391",
        "outline_color": "#1c1820",
    },
    "deepseek": {
        "title": "DeepSeek (Yongyeon Whale Maid LLM Moe)",
        "base_model": "Darkness_Shibu",  # Female: distinct 4th base (zero overlap with Aria + Big 3)
        "hair_dark": "#1e3a8a",
        "hair_mid": "#4a7be0",
        "hair_hi": "#93c5fd",
        "hair_tip_dark": "#0284c7",
        "hair_tip_mid": "#60a5fa",
        "hair_tip_hi": "#bae6fd",
        "eye_top": "#1d4ed8",
        "eye_bot": "#7dd3fc",
        "ribbon": "#1e2444",
        "outfit_dark": "#1e2340",
        "outfit_mid": "#f8fafc",
        "rim_color": "#93c5fd",
        "outline_color": "#151a30",
    },
    "llama": {
        "title": "Llama (Yongyeon LLM Moe Archetype)",
        "base_model": "Sendagaya_Shino",
        "hair_dark": "#94a3b8",
        "hair_mid": "#e2e8f0",
        "hair_hi": "#ffffff",
        "eye_top": "#78350f",
        "eye_bot": "#f59e0b",
        "ribbon": "#6366f1",
        "outfit_dark": "#1e293b",
        "outfit_mid": "#cbd5e1",
        "rim_color": "#e2e8f0",
        "outline_color": "#1e2433",
    },
    "qwen": {
        "title": "Qwen (Yongyeon LLM Moe Archetype)",
        "base_model": "Victoria_Rubin",
        "hair_dark": "#312e81",
        "hair_mid": "#6366f1",
        "hair_hi": "#c4b5fd",
        "eye_top": "#78350f",
        "eye_bot": "#fbbf24",
        "ribbon": "#e0e7ff",
        "outfit_dark": "#312e81",
        "outfit_mid": "#c4b5fd",
        "rim_color": "#ddd6fe",
        "outline_color": "#1e1b4b",
    },
    "mistral": {
        "title": "Mistral (Yongyeon Red-Hat Blonde Mage LLM Moe)",
        "base_model": "Vivi",
        "hair_dark": "#b47b2b",
        "hair_mid": "#f5c85c",
        "hair_hi": "#fef08a",
        "eye_top": "#9a3412",
        "eye_bot": "#f59e0b",
        "ribbon": "#dc2626",
        "outfit_dark": "#3b1d1e",
        "outfit_mid": "#b91c1c",
        "rim_color": "#fca5a5",
        "outline_color": "#2b1214",
    },
    "gemma": {
        "title": "Gemma (Yongyeon Gemini Little-Sister LLM Moe)",
        "base_model": "Sendagaya_Shibu",
        "hair_dark": "#c79a4b",
        "hair_mid": "#f5d97e",
        "hair_hi": "#fff7cc",
        "hair_tip_dark": "#0f766e",
        "hair_tip_mid": "#5eead4",
        "hair_tip_hi": "#ccfbf1",
        "eye_top": "#0f766e",
        "eye_bot": "#5eead4",
        "eye_right_top": "#0284c7",
        "eye_right_bot": "#67e8f9",
        "ribbon": "#14b8a6",
        "outfit_dark": "#1e293b",
        "outfit_mid": "#f8fafc",
        "rim_color": "#99f6e4",
        "outline_color": "#0e2929",
    },
}


def tint_luminance_ramp(im: Image.Image, dark: RGB, mid: RGB, hi: RGB) -> Image.Image:
    rgba = im.convert("RGBA")
    light = rgba.convert("RGB").convert("L")
    alpha = rgba.getchannel("A")
    colors = []
    for level in range(256):
        lum = level / 255.0
        color = lerp_rgb(dark, mid, clamp01(lum / 0.48)) if lum < 0.48 else lerp_rgb(mid, hi, clamp01((lum - 0.48) / 0.52))
        colors.append(to_u8(color))
    tinted = Image.merge("RGBA", (*[light.point([col[c] for col in colors]) for c in range(3)], alpha))
    return Image.composite(tinted, rgba, alpha.point(lambda x: 255 if x else 0))


def tint_hair_ombre(
    im: Image.Image,
    dark: RGB,
    mid: RGB,
    hi: RGB,
    tip_dark: Optional[RGB] = None,
    tip_mid: Optional[RGB] = None,
    tip_hi: Optional[RGB] = None,
    mid_dark: Optional[RGB] = None,
    mid_mid: Optional[RGB] = None,
    mid_hi: Optional[RGB] = None,
) -> Image.Image:
    """Tint hair with optional 2- or 3-stop vertical root-to-tip ombre (e.g. Gemini blonde -> coral orange -> pink/red tips)."""
    base_tinted = tint_luminance_ramp(im, dark, mid, hi)
    if tip_dark is None or tip_mid is None or tip_hi is None:
        return base_tinted
    w, h = base_tinted.size
    if mid_dark is not None and mid_mid is not None and mid_hi is not None:
        mid_tinted = tint_luminance_ramp(im, mid_dark, mid_mid, mid_hi)
        m1 = Image.new("L", (w, h), 0)
        rows1 = [int(round(clamp01((y / max(1, h - 1) - 0.45) / 0.25) * 255)) for y in range(h)]
        m1.putdata([rows1[y] for y in range(h) for _ in range(w)])
        base_tinted = Image.composite(mid_tinted, base_tinted, m1)
        tip_start, tip_span = 0.68, 0.28
    else:
        tip_start, tip_span = 0.52, 0.42
    tip_tinted = tint_luminance_ramp(im, tip_dark, tip_mid, tip_hi)
    mask = Image.new("L", (w, h), 0)
    grad_rows = [int(round(clamp01((y / max(1, h - 1) - tip_start) / tip_span) * 255)) for y in range(h)]
    mask.putdata([grad_rows[y] for y in range(h) for _ in range(w)])
    return Image.composite(tip_tinted, base_tinted, mask)


def recolor_iris_gradient(
    im: Image.Image,
    top_col: RGB,
    bot_col: RGB,
    right_top: Optional[RGB] = None,
    right_bot: Optional[RGB] = None,
) -> Image.Image:
    rgba = im.convert("RGBA")
    w, h = rgba.size
    light = rgba.convert("RGB").convert("L")
    alpha = rgba.getchannel("A")
    tinted = rgba.copy()
    half_w = w // 2
    hetero = right_top is not None and right_bot is not None

    def tint_slice(x0: int, x1: int, t_col: RGB, b_col: RGB) -> None:
        for y in range(h):
            base = lerp_rgb(t_col, b_col, clamp01(y / max(1, h - 1)))
            row = light.crop((x0, y, x1, y + 1))
            a = alpha.crop((x0, y, x1, y + 1))
            channels = [
                row.point([to_u8(tuple(clamp01(c * (0.35 + level / 255.0 * 0.95)) for c in base))[ch] for level in range(256)])
                for ch in range(3)
            ]
            recolored = Image.merge("RGBA", (*channels, a))
            mask = a.point(lambda x: 255 if x else 0)
            highlight_mask = row.point(lambda x: 255 if x / 255.0 <= 0.92 else 0)
            tinted.paste(Image.composite(recolored, rgba.crop((x0, y, x1, y + 1)), highlight_mask), (x0, y), mask)

    if hetero:
        tint_slice(0, half_w, top_col, bot_col)
        tint_slice(half_w, w, right_top, right_bot)
    else:
        tint_slice(0, w, top_col, bot_col)
    return tinted


def valid_cached_vrm(file: Path) -> bool:
    try:
        with file.open("rb") as stream:
            header = stream.read(12)
        return len(header) == 12 and struct.unpack("<4sII", header) == (b"glTF", 2, file.stat().st_size)
    except OSError:
        return False


def resolve_base_vrm_for_archetype(
    archetype_id: str,
    explicit_input: Optional[Path] = None,
    base_dir: Optional[Path] = None,
) -> Tuple[Path, str]:
    """
    Resolve the CC0 VRoid base VRM for a given archetype:
      1) Explicit --input path (if provided)
      2) Local custom base in --base-dir/<archetype_id>.vrm (e.g. VRoid Studio export)
      3) Cached/downloaded archetype-specific CC0 VRoid sample from CC0_BASE_URLS
      4) Safe fallback to Sendagaya_Shibu.vrm
    """
    if explicit_input and explicit_input.is_file():
        return explicit_input, explicit_input.stem

    if base_dir and base_dir.is_dir():
        custom = base_dir / f"{archetype_id}.vrm"
        if custom.is_file() and valid_cached_vrm(custom):
            return custom, f"custom:{custom.name}"

    base_name = ARCHETYPES[archetype_id].get("base_model", "Sendagaya_Shibu")
    BASE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached = BASE_CACHE_DIR / f"{base_name}.vrm"
    if cached.is_file() and valid_cached_vrm(cached):
        return cached, base_name

    for url in CC0_BASE_URLS.get(base_name, []):
        try:
            print(f"[{archetype_id}] downloading CC0 base '{base_name}' from {url} ...")
            tmp = cached.with_suffix(".vrm.tmp")
            urllib.request.urlretrieve(url, str(tmp))
            if valid_cached_vrm(tmp):
                os.replace(str(tmp), str(cached))
                return cached, base_name
            tmp.unlink(missing_ok=True)
        except Exception as exc:
            print(f"[{archetype_id}] base '{base_name}' unavailable ({exc}); falling back to Sendagaya_Shibu")

    fallback = ensure_base_vrm(None)
    return fallback, "Sendagaya_Shibu(fallback)"


def _classify_material(mat_name: str) -> Optional[str]:
    low = mat_name.lower()
    if any(k in low for k in ("face", "skin", "body", "mouth", "eyewhite", "eyehighlight", "eyeline", "eyelash", "brow")):
        return None
    if "eyeiris" in low or ("iris" in low and "eye" in low):
        return "iris"
    if "hair" in low:
        return "hair"
    if any(k in low for k in ("accessory", "ribbon", "tie", "neck", "scarf")):
        return "ribbon"
    if any(k in low for k in ("bottom", "skirt", "pants", "shoes", "boots", "socks")):
        return "bottom"
    if any(k in low for k in ("top", "onepiece", "dress", "coat", "jacket", "cloth", "shirt", "vest")):
        return "top"
    return None


def _get_main_image_index(jc: dict, mat_idx: int) -> Optional[int]:
    vrm_mats = jc.get("extensions", {}).get("VRM", {}).get("materialProperties", [])
    mats = jc.get("materials", [])
    textures = jc.get("textures", [])
    mp = vrm_mats[mat_idx] if mat_idx < len(vrm_mats) else {}
    ti = mp.get("textureProperties", {}).get("_MainTex")
    if ti is None and mat_idx < len(mats):
        pbr = mats[mat_idx].get("pbrMetallicRoughness", {})
        ti = pbr.get("baseColorTexture", {}).get("index")
    if ti is not None and ti < len(textures):
        return textures[ti].get("source")
    return None


def build_agent_vrm(
    archetype_id: str,
    input_path: Path,
    output_path: Path,
    base_label: str = "Sendagaya_Shibu",
) -> Path:
    if archetype_id not in ARCHETYPES:
        raise ValueError(f"Unknown archetype: {archetype_id}")
    spec = ARCHETYPES[archetype_id]
    raw = input_path.read_bytes()
    jc, base_bin = parse_glb(raw)

    vrm_mats = jc.get("extensions", {}).get("VRM", {}).get("materialProperties", [])
    mats = jc.get("materials", [])

    hair_dark = hex_rgb(spec["hair_dark"])
    hair_mid = hex_rgb(spec["hair_mid"])
    hair_hi = hex_rgb(spec["hair_hi"])
    hair_mid_dark = hex_rgb(spec["hair_mid_dark"]) if "hair_mid_dark" in spec else None
    hair_mid_mid = hex_rgb(spec["hair_mid_mid"]) if "hair_mid_mid" in spec else None
    hair_mid_hi = hex_rgb(spec["hair_mid_hi"]) if "hair_mid_hi" in spec else None
    hair_tip_dark = hex_rgb(spec["hair_tip_dark"]) if "hair_tip_dark" in spec else None
    hair_tip_mid = hex_rgb(spec["hair_tip_mid"]) if "hair_tip_mid" in spec else None
    hair_tip_hi = hex_rgb(spec["hair_tip_hi"]) if "hair_tip_hi" in spec else None
    eye_top = hex_rgb(spec["eye_top"])
    eye_bot = hex_rgb(spec["eye_bot"])
    eye_r_top = hex_rgb(spec["eye_right_top"]) if "eye_right_top" in spec else None
    eye_r_bot = hex_rgb(spec["eye_right_bot"]) if "eye_right_bot" in spec else None
    rib_mid = hex_rgb(spec["ribbon"])
    rib_dark = tuple(c * 0.35 for c in rib_mid)
    rib_hi = tuple(min(1.0, c * 1.35 + 0.18) for c in rib_mid)
    out_dark = hex_rgb(spec["outfit_dark"])
    out_mid = hex_rgb(spec["outfit_mid"])
    out_hi = tuple(min(1.0, c * 1.15 + 0.12) for c in out_mid)
    top_dark = hex_rgb(spec["outfit_top_dark"]) if "outfit_top_dark" in spec else out_dark
    top_mid = hex_rgb(spec["outfit_top_mid"]) if "outfit_top_mid" in spec else out_mid
    top_hi = hex_rgb(spec["outfit_top_hi"]) if "outfit_top_hi" in spec else out_hi
    rim_rgb = hex_rgb(spec.get("rim_color", spec["hair_hi"]))
    outline_rgb = hex_rgb(spec.get("outline_color", "#1a2230"))

    fn_by_role = {
        "hair": lambda im: tint_hair_ombre(
            im, hair_dark, hair_mid, hair_hi,
            hair_tip_dark, hair_tip_mid, hair_tip_hi,
            hair_mid_dark, hair_mid_mid, hair_mid_hi,
        ),
        "iris": lambda im: recolor_iris_gradient(im, eye_top, eye_bot, eye_r_top, eye_r_bot),
        "ribbon": lambda im: tint_luminance_ramp(im, rib_dark, rib_mid, rib_hi),
        "top": lambda im: tint_luminance_ramp(im, top_dark, top_mid, top_hi),
        "bottom": lambda im: tint_luminance_ramp(im, out_dark, out_dark, out_mid),
    }

    replacements: Dict[int, bytes] = {}
    processed_imgs: Set[int] = set()
    for i, m in enumerate(mats):
        role = _classify_material(m.get("name", ""))
        if not role:
            continue
        img_idx = _get_main_image_index(jc, i)
        if img_idx is None or img_idx in processed_imgs:
            continue
        processed_imgs.add(img_idx)
        src = extract_image(jc, base_bin, img_idx)
        replacements[img_idx] = encode_png(fn_by_role[role](src))

    # Tune VRM 0.x MToon rim lighting & cel outline color per archetype
    for i, mp in enumerate(vrm_mats):
        mat_name = mats[i].get("name", "") if i < len(mats) else ""
        is_face = any(k in mat_name for k in ("Face", "Skin", "Eye", "Brow", "Mouth"))
        vp = mp.setdefault("vectorProperties", {})
        fp = mp.setdefault("floatProperties", {})
        rim_scale = 0.28 if is_face else 0.58
        vp["_RimColor"] = [round(rim_rgb[0] * rim_scale, 4), round(rim_rgb[1] * rim_scale, 4), round(rim_rgb[2] * rim_scale, 4), 1.0]
        vp["_OutlineColor"] = [round(outline_rgb[0], 4), round(outline_rgb[1], 4), round(outline_rgb[2], 4), 1.0]
        fp["_RimFresnelPower"] = 5.4 if is_face else 3.6
        fp["_RimLift"] = 0.05 if is_face else 0.16

    vrm_meta = jc.setdefault("extensions", {}).setdefault("VRM", {}).setdefault("meta", {})
    vrm_meta["title"] = spec["title"]
    vrm_meta["author"] = f"Yongyeon Sanctuary (CC0 VRoid Base: {base_label})"

    out_bytes = repack_glb(jc, base_bin, replacements)
    assert out_bytes[:4] == b"glTF"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp.write_bytes(out_bytes)
    os.replace(str(tmp), str(output_path))
    print(f"[{archetype_id}] base={base_label} -> {output_path} ({len(out_bytes):,} bytes, {len(replacements)} textures)")
    return output_path


def build_default_or_custom_agent(archetype, output, explicit_input, base_dir):
    # Keep the approved artist-authored Grok default intact. Explicit custom
    # source inputs still use the legacy CC0 forge.
    bundled_grok = SCRIPT_DIR.parent / "examples" / "mods" / "ai-companions" / "assets" / "grok.vrm"
    if archetype == "grok" and explicit_input is None and base_dir is None and valid_cached_vrm(bundled_grok):
        if output.resolve() == bundled_grok.resolve():
            return output
        output.parent.mkdir(parents=True, exist_ok=True)
        tmp = output.with_suffix(output.suffix + ".tmp")
        tmp.write_bytes(bundled_grok.read_bytes())
        os.replace(str(tmp), str(output))
        print(f"[grok] bundled CC BY 4.0 model -> {output}")
        return output
    src, label = resolve_base_vrm_for_archetype(archetype, explicit_input, base_dir)
    return build_agent_vrm(archetype, src, output, base_label=label)


def main() -> int:
    parser = argparse.ArgumentParser(description="Build multi-base CC0 VRM presets for Yongyeon AI agent archetypes")
    parser.add_argument("--archetype", choices=sorted(ARCHETYPES.keys()), help="Single archetype to build")
    parser.add_argument("--frontier", action="store_true", help="Build the Frontier Big 3 (claude, codex, gemini)")
    parser.add_argument("--all", action="store_true", help="Build all 9 archetypes into cache directory")
    parser.add_argument("--missing-only", action="store_true", help="Skip already complete cached presets")
    parser.add_argument("--input", type=Path, default=None, help="Optional single local .vrm path override")
    parser.add_argument("--base-dir", type=Path, default=None, help="Optional directory containing custom <archetype>.vrm bases")
    parser.add_argument("--output", type=Path, default=None, help="Output .vrm path (for single --archetype)")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_CACHE_DIR, help="Output directory (for --all / --frontier)")
    args = parser.parse_args()

    if args.frontier or args.all or not args.archetype:
        keys = FRONTIER_ARCHETYPES if args.frontier else tuple(ARCHETYPES.keys())
        for key in keys:
            target = args.out_dir / f"{key}.vrm"
            if args.missing_only and valid_cached_vrm(target):
                print(f"[{key}] existing cache verified")
                continue
            build_default_or_custom_agent(key, target, args.input, args.base_dir)
    else:
        out = args.output or (args.out_dir / f"{args.archetype}.vrm")
        build_default_or_custom_agent(args.archetype, out, args.input, args.base_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

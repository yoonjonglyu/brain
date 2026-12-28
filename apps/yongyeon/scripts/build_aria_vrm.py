#!/usr/bin/env python3
"""
apps/yongyeon/scripts/build_aria_vrm.py

Reproducible Aria (아리아 - 청룡 돌) VRM forge script.
Transforms pixiv VRoid Studio's CC0 1.0 Public Domain sample (`Sendagaya_Shino.vrm`)
into Aria's canonical color palette & MToon shading while preserving 100% of the
original artist-sculpted anime mesh, 17 VRMSpringBones, LookAt, and BlendShapes.

Dependencies: Python 3.9+, Pillow (PIL) only.

Usage:
  python apps/yongyeon/scripts/build_aria_vrm.py
  python apps/yongyeon/scripts/build_aria_vrm.py --input base.vrm --output aria.vrm --meta-out avatar.meta.json
"""

from __future__ import annotations

import argparse
import colorsys
import json
import math
import os
import struct
import sys
import urllib.request
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PIL import Image, ImageFilter

DEFAULT_BASE_URL = (
    "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Sendagaya_Shibu.vrm"
)
DEFAULT_OUTPUT = Path(r"E:\.brain\data\yongyeon\avatars\aria.vrm")
DEFAULT_META_OUT = Path(r"E:\.brain\data\yongyeon\avatars\avatar.meta.json")
DEFAULT_CACHE = Path.home() / ".cache" / "yongyeon" / "Sendagaya_Shibu.vrm"


def clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_rgb(c1: Tuple[float, float, float], c2: Tuple[float, float, float], t: float) -> Tuple[float, float, float]:
    return (lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t))


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 0.0
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def to_u8(c: Tuple[float, float, float]) -> Tuple[int, int, int]:
    return (
        max(0, min(255, int(round(c[0] * 255.0)))),
        max(0, min(255, int(round(c[1] * 255.0)))),
        max(0, min(255, int(round(c[2] * 255.0)))),
    )


def ensure_base_vrm(input_path: Optional[Path]) -> Path:
    if input_path and input_path.is_file():
        return input_path
    DEFAULT_CACHE.parent.mkdir(parents=True, exist_ok=True)
    if not DEFAULT_CACHE.is_file() or DEFAULT_CACHE.stat().st_size < 1_000_000:
        print(f"Downloading CC0 base VRM from {DEFAULT_BASE_URL} ...")
        urllib.request.urlretrieve(DEFAULT_BASE_URL, str(DEFAULT_CACHE))
    return DEFAULT_CACHE


def parse_glb(data: bytes) -> Tuple[dict, bytes]:
    magic, version, total_len = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError(f"Invalid GLB/VRM header: magic={magic!r} version={version}")
    off = 12
    json_chunk = None
    bin_chunk = b""
    while off + 8 <= len(data):
        clen, ctype = struct.unpack_from("<II", data, off)
        off += 8
        cdata = data[off : off + clen]
        off += clen
        if ctype == 0x4E4F534A:
            json_chunk = json.loads(cdata.decode("utf-8"))
        elif ctype == 0x004E4942:
            bin_chunk = cdata
    if json_chunk is None:
        raise ValueError("GLB missing JSON chunk")
    return json_chunk, bin_chunk


def repack_glb(jc: dict, base_bin: bytes, replacements: Dict[int, bytes]) -> bytes:
    """
    Repack GLB keeping all original non-image bufferViews untouched at their exact
    original byte offsets, appending updated PNG payloads 4-byte aligned at the end.
    """
    new_bin = bytearray(base_bin)
    # Pad base_bin to 4-byte alignment
    pad0 = (-len(new_bin)) % 4
    if pad0:
        new_bin.extend(b"\x00" * pad0)

    images = jc.get("images", [])
    bvs = jc.get("bufferViews", [])
    for img_idx, png_bytes in replacements.items():
        img = images[img_idx]
        bv_idx = img["bufferView"]
        offset = len(new_bin)
        new_bin.extend(png_bytes)
        pad = (-len(png_bytes)) % 4
        if pad:
            new_bin.extend(b"\x00" * pad)
        bvs[bv_idx]["byteOffset"] = offset
        bvs[bv_idx]["byteLength"] = len(png_bytes)
        img["mimeType"] = "image/png"

    jc["buffers"][0]["byteLength"] = len(new_bin)
    json_bytes = json.dumps(jc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    jpad = (-len(json_bytes)) % 4
    if jpad:
        json_bytes += b" " * jpad

    total_len = 12 + 8 + len(json_bytes) + 8 + len(new_bin)
    out = bytearray()
    out.extend(struct.pack("<4sII", b"glTF", 2, total_len))
    out.extend(struct.pack("<II", len(json_bytes), 0x4E4F534A))
    out.extend(json_bytes)
    out.extend(struct.pack("<II", len(new_bin), 0x004E4942))
    out.extend(new_bin)
    return bytes(out)


def encode_png(im: Image.Image) -> bytes:
    buf = BytesIO()
    im.save(buf, format="PNG", optimize=False)
    return buf.getvalue()


# ── Texture Retexturing Routines (Aria Canonical Palette) ───────────────────

def recolor_hair_strands(im: Image.Image) -> Image.Image:
    """
    Recolor VRoid grayscale hair strand sheet (`Hair_01`, 512x1024).
    UV V increases downward in PNG: top = roots (silver-white #eef4f8),
    bottom = tips (mint-cyan ombre #5ad9c9 -> #7cf4e3).
    """
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    silver_dark = (0.60, 0.67, 0.75)
    silver_mid = (0.85, 0.89, 0.94)
    silver_hi = (0.97, 0.99, 1.00)

    mint_dark = (0.16, 0.56, 0.57)
    mint_mid = (0.37, 0.84, 0.78)
    mint_hi = (0.72, 0.98, 0.94)

    for y in range(h):
        vy = y / float(max(1, h - 1))
        # Subtle silver root depth, bright silver body, crisp mint-cyan ombre tips visible on bob hair
        ombre = smoothstep(0.46, 0.88, vy)
        root_lift = 0.08 * (1.0 - smoothstep(0.0, 0.16, vy))
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            # Lift dark edges gracefully so silver hair reads luminous, not muddy charcoal
            s = clamp01(0.18 + lum * 0.82 + root_lift)
            if s < 0.58:
                t = s / 0.58
                sc = lerp_rgb(silver_dark, silver_mid, t)
                mc = lerp_rgb(mint_dark, mint_mid, t)
            else:
                t = (s - 0.58) / 0.42
                sc = lerp_rgb(silver_mid, silver_hi, t)
                mc = lerp_rgb(mint_mid, mint_hi, t)
            out = lerp_rgb(sc, mc, ombre)
            px[x, y] = (*to_u8(out), a)
    return rgba


def recolor_hair_back(im: Image.Image) -> Image.Image:
    """
    Recolor VRoid `HairBack` cap texture (1024x1024).
    Keep crown luminous silver-white with delicate mint-cyan blush near lower tips.
    """
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    silver_dark = (0.64, 0.71, 0.79)
    silver_mid = (0.87, 0.91, 0.95)
    silver_hi = (0.97, 0.99, 1.00)

    mint_dark = (0.22, 0.62, 0.62)
    mint_mid = (0.44, 0.86, 0.80)
    mint_hi = (0.76, 0.98, 0.95)

    for y in range(h):
        vy = y / float(max(1, h - 1))
        ombre = smoothstep(0.68, 0.96, vy) * 0.68
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            s = clamp01(0.24 + lum * 0.76)
            if s < 0.62:
                t = s / 0.62
                sc = lerp_rgb(silver_dark, silver_mid, t)
                mc = lerp_rgb(mint_dark, mint_mid, t)
            else:
                t = (s - 0.62) / 0.38
                sc = lerp_rgb(silver_mid, silver_hi, t)
                mc = lerp_rgb(mint_mid, mint_hi, t)
            out = lerp_rgb(sc, mc, ombre)
            px[x, y] = (*to_u8(out), a)
    return rgba


def recolor_hair_accent(im: Image.Image) -> Image.Image:
    """
    Hide Shibu's baked orange 'P' hairpin (`Hair_02`) cleanly so Aria's bone-mounted
    jade cloud hairpin sits cleanly at the left temple with zero competing clip.
    """
    return Image.new("RGBA", im.size, (0, 0, 0, 0))


def recolor_face_skin(im: Image.Image) -> Image.Image:
    """
    Preserve warm porcelain anime face skin while adding soft peach-rose cheek blush
    matching `aria-2d.png`.
    """
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    # Gentle cheek blush ovals just below Shibu's eye cutouts (approx x=0.31/0.69, y=0.635)
    centers = [(0.31, 0.635), (0.69, 0.635)]
    rx = 0.105
    ry = 0.055
    blush_rgb = (1.0, 0.64, 0.62)
    for y in range(int(h * 0.54), int(h * 0.74)):
        vy = y / float(h)
        for x in range(int(w * 0.16), int(w * 0.84)):
            vx = x / float(w)
            strength = 0.0
            for cx, cy in centers:
                d2 = ((vx - cx) / rx) ** 2 + ((vy - cy) / ry) ** 2
                if d2 < 2.2:
                    strength = max(strength, math.exp(-d2 * 1.45) * 0.24)
            if strength > 0.004:
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                out = lerp_rgb((r / 255.0, g / 255.0, b / 255.0), blush_rgb, strength)
                px[x, y] = (*to_u8(out), a)
    return rgba


def recolor_eye_iris(im: Image.Image) -> Image.Image:
    """
    Repaint both VRoid anime irises (1024x512 RGBA) into Aria's signature
    sapphire-to-cyan gradient (#0f2d6e -> #1e6ec4 -> #3bd0eb -> #9ef8f0)
    while preserving exact painted alpha cutout masks and subtle dark pupil.
    """
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    # Locate bounding boxes of left and right iris ovals using alpha / non-white mask
    xs_left: List[int] = []
    ys_left: List[int] = []
    xs_right: List[int] = []
    ys_right: List[int] = []
    mid_x = w // 2
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            is_opaque = a > 128 and not (r > 248 and g > 248 and b > 248)
            if not is_opaque:
                continue
            if x < mid_x:
                xs_left.append(x)
                ys_left.append(y)
            else:
                xs_right.append(x)
                ys_right.append(y)

    boxes = []
    for xs, ys in ((xs_left, ys_left), (xs_right, ys_right)):
        if xs and ys:
            boxes.append((min(xs), min(ys), max(xs), max(ys)))

    for x0, y0, x1, y1 in boxes:
        cx = (x0 + x1) * 0.5
        cy = (y0 + y1) * 0.5
        rx = max(1.0, (x1 - x0) * 0.5)
        ry = max(1.0, (y1 - y0) * 0.5)

        for y in range(y0, y1 + 1):
            ny = (y - cy) / ry  # -1 top, +1 bottom
            for x in range(x0, x1 + 1):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                nx = (x - cx) / rx
                dist = math.sqrt(nx * nx + ny * ny)
                if dist > 1.06:
                    continue

                # Vertical sapphire -> azure -> cyan gradient
                v_t = clamp01((ny + 1.0) * 0.5)
                if v_t < 0.42:
                    col = lerp_rgb((0.05, 0.14, 0.36), (0.11, 0.36, 0.72), v_t / 0.42)
                elif v_t < 0.76:
                    col = lerp_rgb((0.11, 0.36, 0.72), (0.20, 0.74, 0.90), (v_t - 0.42) / 0.34)
                else:
                    col = lerp_rgb((0.20, 0.74, 0.90), (0.58, 0.96, 0.95), (v_t - 0.76) / 0.24)

                # Radial jewel rays
                ang = math.atan2(ny, nx)
                ray = 0.045 * math.sin(ang * 14.0) * smoothstep(0.28, 0.65, dist) * (1.0 - smoothstep(0.75, 0.98, dist))
                col = (clamp01(col[0] + ray * 0.6), clamp01(col[1] + ray), clamp01(col[2] + ray))

                # Glowing lower anime aqua crescent
                c_dist = math.sqrt((nx * 1.15) ** 2 + ((ny - 0.56) * 1.85) ** 2)
                crescent = (1.0 - smoothstep(0.25, 0.92, c_dist)) * smoothstep(0.18, 0.55, ny)
                col = lerp_rgb(col, (0.68, 0.99, 0.98), crescent * 0.88)

                # Crisp upper eyelid shadow arc inside top of iris
                top_sh = smoothstep(-0.35, -0.92, ny)
                col = lerp_rgb(col, (0.04, 0.10, 0.25), top_sh * 0.62)

                # Deep sapphire-navy pupil (slightly taller oval)
                p_dist = math.sqrt((nx / 0.34) ** 2 + ((ny + 0.03) / 0.40) ** 2)
                pupil = 1.0 - smoothstep(0.70, 1.02, p_dist)
                col = lerp_rgb(col, (0.04, 0.08, 0.20), pupil * 0.92)

                # Dark outer limbal ring
                rim = smoothstep(0.83, 0.99, dist)
                col = lerp_rgb(col, (0.04, 0.11, 0.28), rim * 0.85)

                # Subtle secondary diamond glint inside eye (lower-right)
                glint = 1.0 - smoothstep(0.06, 0.16, math.sqrt((nx - 0.34) ** 2 + (ny - 0.32) ** 2))
                col = lerp_rgb(col, (1.0, 1.0, 1.0), glint * 0.95)

                px[x, y] = (*to_u8(col), a)

    return rgba


def recolor_eye_highlight(im: Image.Image) -> Image.Image:
    """Neutralize warm yellow halo around eye catchlights to pure sparkling white-cyan."""
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            if lum > 0.86:
                px[x, y] = (255, 255, 255, a)
            else:
                # Cool aqua micro-halo instead of yellow-brown
                t = clamp01(lum)
                px[x, y] = (*to_u8(lerp_rgb((0.45, 0.88, 0.95), (1.0, 1.0, 1.0), t)), int(a * 0.55))
    return rgba


def recolor_neck_ribbon(im: Image.Image) -> Image.Image:
    """
    Remap `AccessoryNeck` ribbon (red on Shibu, cyan on Shino) to Aria's canonical
    jade-turquoise bow (#26ad9d -> #5ce4d2 -> #9ffbf0) preserving all silk fold shadows.
    """
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    dark_jade = (0.07, 0.26, 0.27)
    mid_jade = (0.19, 0.74, 0.67)
    hi_jade = (0.56, 0.96, 0.90)
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            if lum < 0.18:
                out = lerp_rgb((0.03, 0.08, 0.11), dark_jade, lum / 0.18)
            elif lum < 0.56:
                out = lerp_rgb(dark_jade, mid_jade, (lum - 0.18) / 0.38)
            else:
                out = lerp_rgb(mid_jade, hi_jade, (lum - 0.56) / 0.44)
            px[x, y] = (*to_u8(out), a)
    return rgba


def recolor_tops(im: Image.Image) -> Image.Image:
    """
    Transform `Tops` (2048x2048):
      - Upper region (y < 0.365*H): Shirt collar & rolled sleeves -> crisp white (#f4f7fb)
        with cool soft gray-blue shadows instead of saturated purple-blue.
      - Lower region (y >= 0.365*H): V-neck vest -> deep obsidian-navy (#1e273c)
        with subtle antique-gold trim (#dbb974) along the bottom ribbing & V-neck band.
    """
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    split_y = int(h * 0.365)

    for y in range(h):
        vy = y / float(h)
        is_gold_hem = 0.892 <= vy <= 0.903 or 0.909 <= vy <= 0.916
        for x in range(w):
            vx = x / float(w)
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
            lum = 0.299 * rf + 0.587 * gf + 0.114 * bf

            # Detect the center white button placket extending down into the vest V-neck
            in_inner_placket = (
                0.355 <= vy <= 0.488
                and abs(vx - 0.50) <= max(0.0, (0.488 - vy) / (0.488 - 0.355) * 0.068 + 0.012)
                and lum > 0.42
            )

            if y < split_y or in_inner_placket:
                # Shirt sleeves, collar & center placket: preserve buttons/creases, neutralize loud blue
                in_collar = 0.32 <= vx <= 0.68 and vy >= 0.12
                if lum < 0.12:
                    px[x, y] = (r, g, b, a)
                else:
                    sh_t = clamp01((lum - 0.15) / 0.85)
                    if in_collar and bf > rf + 0.12:
                        col = lerp_rgb((0.76, 0.82, 0.89), (0.97, 0.98, 1.00), sh_t)
                    else:
                        col = lerp_rgb((0.70, 0.75, 0.83), (0.98, 0.98, 1.00), smoothstep(0.10, 0.72, sh_t))
                    px[x, y] = (*to_u8(col), a)
            else:
                # Vest: rich obsidian-navy keeping knitted fold shading
                t = clamp01(lum / 0.62)
                col = lerp_rgb((0.06, 0.08, 0.14), (0.20, 0.25, 0.38), t)
                if is_gold_hem and lum > 0.06:
                    gcol = lerp_rgb((0.68, 0.55, 0.30), (0.90, 0.78, 0.48), clamp01(lum * 2.2))
                    col = lerp_rgb(col, gcol, 0.88)
                px[x, y] = (*to_u8(col), a)

    # Subtle antique-gold edge highlight curving gently along the outer V-neck rib seam
    cx = w * 0.50
    for y in range(int(h * 0.365), int(h * 0.515)):
        vy = y / float(h)
        t_v = (vy - 0.365) / (0.515 - 0.365)
        half_w = (1.0 - t_v) * 0.095 + 0.008 * math.sin(t_v * math.pi)
        for side in (-1.0, 1.0):
            target_x = cx + side * half_w * w
            for dx in range(-4, 5):
                xi = int(target_x + dx)
                if 0 <= xi < w:
                    r, g, b, a = px[xi, y]
                    if a == 0:
                        continue
                    wgt = math.exp(-(dx * dx) / 6.0) * 0.85
                    col = lerp_rgb((r / 255.0, g / 255.0, b / 255.0), (0.86, 0.73, 0.46), wgt)
                    px[xi, y] = (*to_u8(col), a)
    return rgba


def recolor_bottoms(im: Image.Image) -> Image.Image:
    """Deepen pleated skirt (`Bottoms`, 1024x512) to obsidian-navy with crisp antique-gold hem stripe."""
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    for y in range(h):
        vy = y / float(h)
        is_gold = 0.944 <= vy <= 0.960
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            if lum < 0.02:
                continue
            t = clamp01(lum / 0.55)
            col = lerp_rgb((0.06, 0.08, 0.14), (0.20, 0.25, 0.37), t)
            if is_gold:
                gcol = lerp_rgb((0.64, 0.52, 0.28), (0.90, 0.78, 0.49), clamp01(lum * 2.4))
                col = lerp_rgb(col, gcol, 0.90)
            px[x, y] = (*to_u8(col), a)
    return rgba


def recolor_shoes(im: Image.Image) -> Image.Image:
    """Recolor brown leather loafers (`Shoes`, 512x512) to obsidian-navy boots/shoes."""
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            t = clamp01(lum / 0.48)
            col = lerp_rgb((0.06, 0.08, 0.13), (0.22, 0.27, 0.40), t)
            px[x, y] = (*to_u8(col), a)
    return rgba


def tune_mtoon_materials(jc: dict) -> None:
    """Tune VRM/MToon material multipliers for crisp silver-mint-navy anime shading & jade rim-light."""
    vrm = jc.get("extensions", {}).get("VRM", {})
    mat_props = vrm.get("materialProperties", [])
    mats = jc.get("materials", [])

    for i, mp in enumerate(mat_props):
        name = mats[i].get("name", "") if i < len(mats) else ""
        vp = mp.setdefault("vectorProperties", {})
        fp = mp.setdefault("floatProperties", {})

        if "HairBack" in name or "Hair_00_HAIR_01" in name:
            vp["_Color"] = [1.0, 1.0, 1.0, 1.0]
            vp["_ShadeColor"] = [0.72, 0.85, 0.91, 1.0]
            vp["_RimColor"] = [0.52, 0.96, 0.88, 1.0]
            vp["_OutlineColor"] = [0.18, 0.27, 0.35, 1.0]
            fp["_RimFresnelPower"] = 3.4
            fp["_RimLift"] = 0.16
            fp["_ShadeShift"] = -0.06
            fp["_ShadeToony"] = 0.82
        elif "Hair_00_HAIR_02" in name:
            # Fully hide Shibu's baked orange 'P' hairpin so Aria's jade cloud hairpin is clean
            vp["_Color"] = [1.0, 1.0, 1.0, 0.0]
            vp["_ShadeColor"] = [1.0, 1.0, 1.0, 0.0]
            fp["_OutlineWidth"] = 0.0
            fp["_OutlineWidthMode"] = 0.0
            fp["_Cutoff"] = 0.5
            if i < len(mats):
                mats[i]["alphaMode"] = "MASK"
                mats[i]["alphaCutoff"] = 0.5
                mats[i].setdefault("pbrMetallicRoughness", {})["baseColorFactor"] = [1.0, 1.0, 1.0, 0.0]
        elif "FaceBrow" in name:
            # Soft cool silver-slate eyebrows to harmonize with silver hair
            vp["_Color"] = [0.46, 0.55, 0.65, 1.0]
            vp["_ShadeColor"] = [0.33, 0.40, 0.50, 1.0]
        elif "FaceEyeline" in name or "FaceEyelash" in name:
            # Deep charcoal-navy eyelashes (replaces warm brown)
            vp["_Color"] = [0.13, 0.16, 0.25, 1.0]
            vp["_ShadeColor"] = [0.09, 0.12, 0.20, 1.0]
        elif "EyeIris" in name or "EyeHighlight" in name or "EyeWhite" in name:
            vp["_Color"] = [1.0, 1.0, 1.0, 1.0]
            vp["_ShadeColor"] = [0.95, 0.98, 1.0, 1.0]
            fp["_RimLift"] = 0.0
        elif "Face_00_SKIN" in name or "Body_00_SKIN" in name:
            vp["_Color"] = [1.0, 1.0, 1.0, 1.0]
            vp["_ShadeColor"] = [0.93, 0.85, 0.88, 1.0]
            vp["_RimColor"] = [0.85, 0.96, 0.94, 1.0]
            vp["_OutlineColor"] = [0.34, 0.24, 0.28, 1.0]
            fp["_RimFresnelPower"] = 5.6
            fp["_RimLift"] = 0.06
            fp["_ShadeShift"] = -0.10
            fp["_ShadeToony"] = 0.78
        elif "CLOTH" in name:
            vp["_Color"] = [1.0, 1.0, 1.0, 1.0]
            if "AccessoryNeck" in name:
                vp["_ShadeColor"] = [0.56, 0.79, 0.82, 1.0]
                vp["_RimColor"] = [0.52, 0.96, 0.90, 1.0]
                fp["_RimFresnelPower"] = 3.2
                fp["_RimLift"] = 0.18
            else:
                vp["_ShadeColor"] = [0.62, 0.69, 0.82, 1.0]
                vp["_RimColor"] = [0.38, 0.72, 0.76, 1.0]
                fp["_RimFresnelPower"] = 4.0
                fp["_RimLift"] = 0.12
            vp["_OutlineColor"] = [0.09, 0.13, 0.21, 1.0]
            fp["_ShadeShift"] = -0.05
            fp["_ShadeToony"] = 0.85


def update_vrm_meta(jc: dict) -> None:
    meta = jc.setdefault("extensions", {}).setdefault("VRM", {}).setdefault("meta", {})
    meta["title"] = "Aria (Yongyeon Azure Dragon)"
    meta["version"] = "1.1.0"
    meta["author"] = "Yongyeon Sanctuary (derived from pixiv VRoid Studio CC0 sample Sendagaya Shibu)"
    meta["licenseName"] = "CC0"
    meta["allowedUserName"] = "Everyone"
    meta["commercialUssageName"] = "Allow"


def extract_image(jc: dict, bin_chunk: bytes, img_idx: int) -> Image.Image:
    img = jc["images"][img_idx]
    bv = jc["bufferViews"][img["bufferView"]]
    bo = bv.get("byteOffset", 0)
    bl = bv.get("byteLength", 0)
    return Image.open(BytesIO(bin_chunk[bo : bo + bl]))


def build_aria_vrm(
    input_path: Path,
    output_path: Path,
    meta_out: Optional[Path] = None,
    preview_dir: Optional[Path] = None,
) -> dict:
    raw = input_path.read_bytes()
    jc, base_bin = parse_glb(raw)

    # Map material names -> main image indices dynamically so script stays robust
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

    pipeline = [
        ("EyeIris", "iris", recolor_eye_iris),
        ("EyeHighlight", "eye_highlight", recolor_eye_highlight),
        ("Face_00_SKIN", "face_skin", recolor_face_skin),
        ("AccessoryNeck", "neck_ribbon", recolor_neck_ribbon),
        ("Tops_01_CLOTH", "tops", recolor_tops),
        ("Bottoms_01_CLOTH", "bottoms", recolor_bottoms),
        ("Shoes_01_CLOTH", "shoes", recolor_shoes),
        ("HairBack", "hair_back", recolor_hair_back),
        ("Hair_00_HAIR_01", "hair_01", recolor_hair_strands),
        ("Hair_00_HAIR_02", "hair_02_hidden", recolor_hair_accent),
    ]

    if preview_dir:
        preview_dir.mkdir(parents=True, exist_ok=True)

    replacements: Dict[int, bytes] = {}
    for mat_key, label, fn in pipeline:
        img_idx = find_main_img(mat_key)
        if img_idx is None:
            print(f"[warn] Material matching {mat_key!r} not found; skipping {label}")
            continue
        src = extract_image(jc, base_bin, img_idx)
        dst = fn(src)
        replacements[img_idx] = encode_png(dst)
        if preview_dir:
            dst.save(preview_dir / f"aria_{img_idx:02d}_{label}.png")
        print(f"  retextured [{img_idx:02d}] {mat_key} ({src.width}x{src.height}) -> {len(replacements[img_idx])} bytes")

    tune_mtoon_materials(jc)
    update_vrm_meta(jc)

    out_bytes = repack_glb(jc, base_bin, replacements)
    # Sanity-check repacked GLB parses cleanly
    verify_jc, _ = parse_glb(out_bytes)
    assert out_bytes[:4] == b"glTF"
    assert verify_jc["extensions"]["VRM"]["meta"]["title"] == "Aria (Yongyeon Azure Dragon)"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp_path.write_bytes(out_bytes)
    os.replace(str(tmp_path), str(output_path))

    # Mirror to shared preset cache so the UI 1-click button switches instantaneously
    preset_cache = Path.home() / ".cache" / "yongyeon" / "aria-vrm-shibu-v1.1.vrm"
    try:
        if output_path.resolve() != preset_cache.resolve():
            preset_cache.parent.mkdir(parents=True, exist_ok=True)
            pc_tmp = preset_cache.with_suffix(preset_cache.suffix + ".tmp")
            pc_tmp.write_bytes(out_bytes)
            os.replace(str(pc_tmp), str(preset_cache))
    except OSError:
        pass

    meta = {
        "filename": "aria-yongyeon-vrm.vrm",
        "format": "vrm",
        "size": len(out_bytes),
        "uploadedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    if meta_out:
        meta_out.parent.mkdir(parents=True, exist_ok=True)
        meta_tmp = meta_out.with_suffix(meta_out.suffix + ".tmp")
        meta_tmp.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        os.replace(str(meta_tmp), str(meta_out))

    print(f"Wrote {output_path} ({len(out_bytes):,} bytes)")
    if meta_out:
        print(f"Wrote {meta_out}")
    return meta


def main() -> int:
    parser = argparse.ArgumentParser(description="Build canonical Aria VRM from CC0 Sendagaya_Shino.vrm")
    parser.add_argument("--input", type=Path, default=None, help="Path to Sendagaya_Shino.vrm (auto-downloads if omitted)")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Output .vrm path")
    parser.add_argument("--meta-out", type=Path, default=DEFAULT_META_OUT, help="Output avatar.meta.json path")
    parser.add_argument("--preview-dir", type=Path, default=None, help="Optional dir to save retextured PNG previews")
    args = parser.parse_args()

    src = ensure_base_vrm(args.input)
    build_aria_vrm(src, args.output, args.meta_out, args.preview_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

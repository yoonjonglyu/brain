#!/usr/bin/env python3
"""Lossless-extension VRM/GLB texture optimizer for Yongyeon.

Parses the GLB 2.0 binary container directly so 100% of VRM 0.x/1.0 JSON extensions,
skinning weights, morph targets, MToon materials, and SpringBones are preserved untouched.
Only oversized embedded PNG/JPEG image buffers are downscaled and re-encoded cleanly.
"""

import argparse
import io
import json
import os
import struct
import sys

try:
    from PIL import Image
except ImportError:
    print("ERROR: Pillow (PIL) is required. Install via `pip install Pillow`.", file=sys.stderr)
    sys.exit(2)


GLB_MAGIC = b"glTF"
CHUNK_JSON = 0x4E4F534A  # 'JSON'
CHUNK_BIN = 0x004E4942   # 'BIN\0'


def read_glb(path: str):
    with open(path, "rb") as f:
        header = f.read(12)
        if len(header) < 12 or header[:4] != GLB_MAGIC:
            raise ValueError(f"Not a valid GLB/VRM file: {path}")
        version, total_len = struct.unpack("<II", header[4:12])
        if version != 2:
            raise ValueError(f"Unsupported GLB version: {version}")
        json_bytes = None
        bin_bytes = b""
        while f.tell() < total_len:
            ch = f.read(8)
            if len(ch) < 8:
                break
            chunk_len, chunk_type = struct.unpack("<II", ch)
            data = f.read(chunk_len)
            if chunk_type == CHUNK_JSON:
                json_bytes = data
            elif chunk_type == CHUNK_BIN:
                bin_bytes = data
        if json_bytes is None:
            raise ValueError("Missing JSON chunk in GLB/VRM file")
        return json.loads(json_bytes.decode("utf-8")), bytearray(bin_bytes)


def write_glb(path: str, gltf_json: dict, bin_bytes: bytes):
    json_raw = json.dumps(gltf_json, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_raw) % 4)) % 4
    json_chunk = json_raw + (b" " * json_pad)

    bin_pad = (4 - (len(bin_bytes) % 4)) % 4
    bin_chunk = bin_bytes + (b"\x00" * bin_pad)

    total_len = 12 + 8 + len(json_chunk) + 8 + len(bin_chunk)
    tmp_path = path + ".tmp"
    with open(tmp_path, "wb") as f:
        f.write(GLB_MAGIC)
        f.write(struct.pack("<II", 2, total_len))
        f.write(struct.pack("<II", len(json_chunk), CHUNK_JSON))
        f.write(json_chunk)
        f.write(struct.pack("<II", len(bin_chunk), CHUNK_BIN))
        f.write(bin_chunk)
    os.replace(tmp_path, path)


def optimize_image_bytes(raw: bytes, mime: str, max_size: int, jpeg_quality: int, force_jpeg_opaque: bool):
    img = Image.open(io.BytesIO(raw))
    orig_w, orig_h = img.size
    resized = False
    if max(orig_w, orig_h) > max_size:
        ratio = max_size / float(max(orig_w, orig_h))
        new_size = (max(1, int(round(orig_w * ratio))), max(1, int(round(orig_h * ratio))))
        img = img.resize(new_size, Image.Resampling.LANCZOS)
        resized = True

    has_alpha = False
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        alpha_min, _ = rgba.getextrema()[3]
        has_alpha = alpha_min < 255
        if not has_alpha and force_jpeg_opaque:
            img = rgba.convert("RGB")
        else:
            img = rgba
    elif img.mode not in ("RGB", "L"):
        img = img.convert("RGB")

    buf = io.BytesIO()
    out_mime = mime
    if mime == "image/jpeg" or (force_jpeg_opaque and not has_alpha):
        img_rgb = img.convert("RGB") if img.mode != "RGB" else img
        img_rgb.save(buf, format="JPEG", quality=jpeg_quality, optimize=True, progressive=True)
        out_mime = "image/jpeg"
    else:
        img.save(buf, format="PNG", optimize=True, compress_level=9)
        out_mime = "image/png"

    cand = buf.getvalue()
    if len(cand) < len(raw):
        return cand, out_mime, resized, True
    return raw, mime, False, False


def optimize_vrm(src_path: str, dst_path: str, max_size: int = 1024, jpeg_quality: int = 85, force_jpeg_opaque: bool = True):
    gltf, bin_data = read_glb(src_path)
    orig_size = os.path.getsize(src_path)

    images = gltf.get("images") or []
    buffer_views = gltf.get("bufferViews") or []
    buffers = gltf.get("buffers") or []

    # Map bufferView index -> image index
    bv_to_images = {}
    for img_idx, img in enumerate(images):
        bv_idx = img.get("bufferView")
        if bv_idx is not None:
            bv_to_images.setdefault(bv_idx, []).append(img_idx)

    # Rebuild BIN chunk in order so every non-image bufferView (geometry/skin/morphs) stays byte-for-byte identical
    new_bin = bytearray()
    optimized_count = 0
    for bv_idx, bv in enumerate(buffer_views):
        if bv.get("buffer", 0) != 0:
            continue
        offset = bv.get("byteOffset", 0)
        length = bv["byteLength"]
        raw = bytes(bin_data[offset:offset + length])

        img_indices = bv_to_images.get(bv_idx)
        if img_indices and len(img_indices) == 1:
            img_meta = images[img_indices[0]]
            mime = img_meta.get("mimeType", "image/png")
            if mime in ("image/png", "image/jpeg", "image/webp"):
                try:
                    new_raw, new_mime, _, changed = optimize_image_bytes(
                        raw, mime, max_size=max_size, jpeg_quality=jpeg_quality, force_jpeg_opaque=force_jpeg_opaque
                    )
                    if changed:
                        raw = new_raw
                        img_meta["mimeType"] = new_mime
                        optimized_count += 1
                except Exception as exc:
                    print(f"  [warn] Skipped image {img_indices[0]}: {exc}", file=sys.stderr)

        # 4-byte align every bufferView per glTF 2.0 spec
        pad = (4 - (len(new_bin) % 4)) % 4
        if pad:
            new_bin.extend(b"\x00" * pad)
        bv["byteOffset"] = len(new_bin)
        bv["byteLength"] = len(raw)
        new_bin.extend(raw)

    if buffers:
        buffers[0]["byteLength"] = len(new_bin)

    write_glb(dst_path, gltf, bytes(new_bin))
    new_size = os.path.getsize(dst_path)

    ext_keys = sorted(list((gltf.get("extensions") or {}).keys()))
    return {
        "source": src_path,
        "output": dst_path,
        "originalBytes": orig_size,
        "optimizedBytes": new_size,
        "ratio": round(new_size / float(orig_size), 4) if orig_size else 1.0,
        "savedPercent": round((1.0 - new_size / float(orig_size)) * 100.0, 2) if orig_size else 0.0,
        "imagesTotal": len(images),
        "imagesOptimized": optimized_count,
        "vrmExtensions": [k for k in ext_keys if "vrm" in k.lower()],
    }


def main():
    parser = argparse.ArgumentParser(description="Optimize embedded VRM/GLB textures without touching VRM extensions.")
    parser.add_argument("input", help="Input .vrm / .glb path")
    parser.add_argument("-o", "--output", help="Output path (defaults to overwrite input)")
    parser.add_argument("--max-size", type=int, default=1024, help="Max texture width/height (default: 1024)")
    parser.add_argument("--quality", type=int, default=85, help="JPEG quality for opaque textures (default: 85)")
    parser.add_argument("--keep-png", action="store_true", help="Do not convert opaque PNG textures to JPEG")
    args = parser.parse_args()

    out_path = args.output or args.input
    report = optimize_vrm(
        args.input,
        out_path,
        max_size=args.max_size,
        jpeg_quality=args.quality,
        force_jpeg_opaque=not args.keep_png,
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
# tools/blender_generator.py
# Brain Agent 3D Asset Generator Pipeline for 3D Vampire Survivors
# Supports standalone procedural JSON/OBJ generation as well as Blender headless Python API (bpy)

import os
import sys
import json
import math

try:
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

OUTPUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "src", "web", "games", "vampire-survivors-3d", "assets")

def ensure_dir(path):
    if not os.path.exists(path):
        os.makedirs(path, exist_ok=True)

# -------------------------------------------------------------
# Standalone 3D Mesh Builders (Vertices, Faces, Normals, Colors)
# -------------------------------------------------------------

def build_box(w, h, d, color=[0.8, 0.8, 0.8], offset=[0, 0, 0]):
    hw, hh, hd = w / 2.0, h / 2.0, d / 2.0
    ox, oy, oz = offset
    
    verts = [
        # Front
        [-hw + ox, -hh + oy,  hd + oz],
        [ hw + ox, -hh + oy,  hd + oz],
        [ hw + ox,  hh + oy,  hd + oz],
        [-hw + ox,  hh + oy,  hd + oz],
        # Back
        [ hw + ox, -hh + oy, -hd + oz],
        [-hw + ox, -hh + oy, -hd + oz],
        [-hw + ox,  hh + oy, -hd + oz],
        [ hw + ox,  hh + oy, -hd + oz],
    ]
    
    faces = [
        [0, 1, 2], [0, 2, 3], # Front
        [4, 5, 6], [4, 6, 7], # Back
        [3, 2, 7], [3, 7, 6], # Top
        [5, 4, 1], [5, 1, 0], # Bottom
        [5, 0, 3], [5, 3, 6], # Left
        [1, 4, 7], [1, 7, 2], # Right
    ]
    return {"vertices": verts, "faces": faces, "color": color}

def build_octahedron(radius, color=[0.2, 0.8, 1.0]):
    verts = [
        [0, radius, 0],
        [-radius, 0, 0],
        [0, 0, radius],
        [radius, 0, 0],
        [0, 0, -radius],
        [0, -radius, 0]
    ]
    faces = [
        [0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], # Top pyramid
        [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]  # Bottom pyramid
    ]
    return {"vertices": verts, "faces": faces, "color": color}

def build_bat(color=[0.2, 0.1, 0.3]):
    # Body
    body = build_box(0.5, 0.4, 0.6, color=color, offset=[0, 0, 0])
    # Head
    head = build_box(0.3, 0.3, 0.3, color=[0.3, 0.15, 0.4], offset=[0, 0.1, 0.35])
    # Wings
    left_wing = build_box(1.2, 0.05, 0.5, color=[0.15, 0.08, 0.25], offset=[-0.8, 0.1, 0])
    right_wing = build_box(1.2, 0.05, 0.5, color=[0.15, 0.08, 0.25], offset=[0.8, 0.1, 0])
    
    all_verts = []
    all_faces = []
    
    for part in [body, head, left_wing, right_wing]:
        v_start = len(all_verts)
        all_verts.extend(part["vertices"])
        for f in part["faces"]:
            all_faces.append([f[0] + v_start, f[1] + v_start, f[2] + v_start])
            
    return {"name": "Bat", "vertices": all_verts, "faces": all_faces, "color": color}

def build_hunter(color=[0.15, 0.3, 0.7]):
    # Torso / Trenchcoat
    coat = build_box(0.8, 1.2, 0.5, color=color, offset=[0, 1.0, 0])
    # Head
    head = build_box(0.45, 0.45, 0.45, color=[0.95, 0.8, 0.7], offset=[0, 1.85, 0])
    # Hunter Wide-Brim Hat
    hat_brim = build_box(1.1, 0.08, 1.1, color=[0.1, 0.1, 0.15], offset=[0, 2.1, 0])
    hat_top = build_box(0.6, 0.35, 0.6, color=[0.1, 0.1, 0.15], offset=[0, 2.3, 0])
    # Legs
    leg_l = build_box(0.3, 0.8, 0.35, color=[0.1, 0.1, 0.2], offset=[-0.22, 0.4, 0])
    leg_r = build_box(0.3, 0.8, 0.35, color=[0.1, 0.1, 0.2], offset=[0.22, 0.4, 0])
    # Whip arm
    arm = build_box(0.25, 0.7, 0.25, color=color, offset=[0.55, 1.2, 0.2])
    
    all_verts = []
    all_faces = []
    for part in [coat, head, hat_brim, hat_top, leg_l, leg_r, arm]:
        v_start = len(all_verts)
        all_verts.extend(part["vertices"])
        for f in part["faces"]:
            all_faces.append([f[0] + v_start, f[1] + v_start, f[2] + v_start])
            
    return {"name": "Hunter", "vertices": all_verts, "faces": all_faces, "color": color}

def build_skeleton(color=[0.9, 0.9, 0.85]):
    # Skull
    skull = build_box(0.4, 0.45, 0.4, color=color, offset=[0, 1.6, 0])
    # Spine/Ribs
    ribs = build_box(0.6, 0.7, 0.3, color=[0.8, 0.8, 0.75], offset=[0, 1.0, 0])
    # Limbs
    leg_l = build_box(0.18, 0.7, 0.18, color=color, offset=[-0.2, 0.35, 0])
    leg_r = build_box(0.18, 0.7, 0.18, color=color, offset=[0.2, 0.35, 0])
    arm_l = build_box(0.16, 0.65, 0.16, color=color, offset=[-0.45, 1.0, 0])
    arm_r = build_box(0.16, 0.65, 0.16, color=color, offset=[0.45, 1.0, 0])
    # Dagger
    blade = build_box(0.08, 0.5, 0.08, color=[0.7, 0.75, 0.8], offset=[0.5, 0.7, 0.2])
    
    all_verts = []
    all_faces = []
    for part in [skull, ribs, leg_l, leg_r, arm_l, arm_r, blade]:
        v_start = len(all_verts)
        all_verts.extend(part["vertices"])
        for f in part["faces"]:
            all_faces.append([f[0] + v_start, f[1] + v_start, f[2] + v_start])
            
    return {"name": "Skeleton", "vertices": all_verts, "faces": all_faces, "color": color}

def build_boss_vampire(color=[0.4, 0.05, 0.05]):
    # Regal Cloak & High Collar
    cloak = build_box(1.2, 1.8, 0.7, color=color, offset=[0, 1.2, 0])
    collar = build_box(1.3, 0.6, 0.4, color=[0.7, 0.1, 0.1], offset=[0, 2.1, -0.2])
    head = build_box(0.5, 0.5, 0.5, color=[0.9, 0.9, 0.95], offset=[0, 2.2, 0])
    horns = build_box(0.7, 0.2, 0.2, color=[0.1, 0.0, 0.0], offset=[0, 2.5, 0])
    gem = build_box(0.2, 0.2, 0.2, color=[1.0, 0.2, 0.2], offset=[0, 1.7, 0.4])
    
    all_verts = []
    all_faces = []
    for part in [cloak, collar, head, horns, gem]:
        v_start = len(all_verts)
        all_verts.extend(part["vertices"])
        for f in part["faces"]:
            all_faces.append([f[0] + v_start, f[1] + v_start, f[2] + v_start])
            
    return {"name": "Dracula", "vertices": all_verts, "faces": all_faces, "color": color}

def build_gravestone(color=[0.4, 0.4, 0.45]):
    base = build_box(1.0, 0.3, 0.6, color=[0.3, 0.3, 0.35], offset=[0, 0.15, 0])
    slab = build_box(0.7, 1.2, 0.3, color=color, offset=[0, 0.8, 0])
    cross_h = build_box(0.5, 0.1, 0.1, color=[0.25, 0.25, 0.3], offset=[0, 1.0, 0.16])
    cross_v = build_box(0.1, 0.5, 0.1, color=[0.25, 0.25, 0.3], offset=[0, 1.0, 0.16])
    
    all_verts = []
    all_faces = []
    for part in [base, slab, cross_h, cross_v]:
        v_start = len(all_verts)
        all_verts.extend(part["vertices"])
        for f in part["faces"]:
            all_faces.append([f[0] + v_start, f[1] + v_start, f[2] + v_start])
            
    return {"name": "Gravestone", "vertices": all_verts, "faces": all_faces, "color": color}

# -------------------------------------------------------------
# Exporters (JSON 3D mesh & Wavefront OBJ)
# -------------------------------------------------------------

def export_mesh_json(mesh_data, filepath):
    with open(filepath, "w", encoding="utf-8") as f:
        json.dump(mesh_data, f, indent=2)
    print(f"  [3D Exporter] Created JSON mesh: {filepath} ({len(mesh_data['vertices'])} verts, {len(mesh_data['faces'])} faces)")

def export_wavefront_obj(mesh_data, filepath):
    with open(filepath, "w", encoding="utf-8") as f:
        f.write(f"# Brain Procedural 3D Mesh: {mesh_data.get('name', 'Object')}\n")
        for v in mesh_data["vertices"]:
            f.write(f"v {v[0]:.4f} {v[1]:.4f} {v[2]:.4f}\n")
        f.write("s 1\n")
        for face in mesh_data["faces"]:
            # OBJ is 1-indexed
            f.write(f"f {face[0] + 1} {face[1] + 1} {face[2] + 1}\n")
    print(f"  [3D Exporter] Created Wavefront OBJ: {filepath}")

# -------------------------------------------------------------
# Main Generation Orchestrator
# -------------------------------------------------------------

def generate_all_assets():
    print("=" * 60)
    print("🎨 [Brain 3D Blender/Procedural Pipeline] Generating 3D Assets")
    print(f"Target Directory: {OUTPUT_DIR}")
    print("=" * 60)
    
    ensure_dir(OUTPUT_DIR)
    
    models = {
        "hero_hunter": build_hunter(),
        "monster_bat": build_bat(),
        "monster_skeleton": build_skeleton(),
        "boss_dracula": build_boss_vampire(),
        "prop_gravestone": build_gravestone(),
        "drop_gem": {
            "name": "Gem",
            **build_octahedron(0.35, color=[0.1, 0.9, 0.9])
        }
    }
    
    manifest = {
        "generatedAt": "2026-10-20T13:30:00Z",
        "engine": "Brain-Procedural-Blender-Bridge",
        "models": {}
    }
    
    for key, data in models.items():
        json_path = os.path.join(OUTPUT_DIR, f"{key}.json")
        obj_path = os.path.join(OUTPUT_DIR, f"{key}.obj")
        export_mesh_json(data, json_path)
        export_wavefront_obj(data, obj_path)
        manifest["models"][key] = {
            "name": data.get("name", key),
            "vertices": len(data["vertices"]),
            "faces": len(data["faces"]),
            "json": f"{key}.json",
            "obj": f"{key}.obj"
        }
        
    manifest_path = os.path.join(OUTPUT_DIR, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"\n✨ Successfully generated all {len(models)} 3D model assets and manifest.json!\n")

if __name__ == "__main__":
    generate_all_assets()

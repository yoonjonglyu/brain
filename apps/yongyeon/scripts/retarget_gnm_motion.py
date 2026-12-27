#!/usr/bin/env python3
"""Offline google/GNM (GNM Body 64-joint) -> VRM 1.0 motion clip retargeter for Yongyeon.

Works on Python 3.9+ stdlib alone for JSON sequences and default curated clip generation.
Optionally imports `numpy` / `gnm.shape` when executed inside a Python 3.12 `uv` environment
with `google-gnm` installed to retarget `.npz` GNM Body exports.

Output schema: `yongyeon.vrma.v1` (canonical VRM 1.0 normalized bones: +Z fwd, +X left, +Y up).
VRM 0.x conversion is handled at runtime by `motion-player.js` via R_y(pi) conjugation.
"""

from __future__ import annotations

import argparse
import json
import math
import pathlib
import sys
from typing import Any, Dict, List, Optional, Tuple

MOTION_SCHEMA = "yongyeon.vrma.v1"
DEFAULT_FPS = 20
FOOT_GROUND_MIN_Y = -0.06

# GNM Body 64-joint canonical names -> VRM 1.0 normalized humanoid bone names.
GNM_TO_VRM1_BONE_MAP: Dict[str, str] = {
    "pelvis": "hips",
    "hips": "hips",
    "spine1": "spine",
    "spine": "spine",
    "spine2": "chest",
    "chest": "chest",
    "spine3": "upperChest",
    "upper_chest": "upperChest",
    "neck": "neck",
    "head": "head",
    "l_clavicle": "leftShoulder",
    "left_clavicle": "leftShoulder",
    "r_clavicle": "rightShoulder",
    "right_clavicle": "rightShoulder",
    "l_shoulder": "leftUpperArm",
    "left_shoulder": "leftUpperArm",
    "r_shoulder": "rightUpperArm",
    "right_shoulder": "rightUpperArm",
    "l_elbow": "leftLowerArm",
    "left_elbow": "leftLowerArm",
    "r_elbow": "rightLowerArm",
    "right_elbow": "rightLowerArm",
    "l_wrist": "leftHand",
    "left_wrist": "leftHand",
    "r_wrist": "rightHand",
    "right_wrist": "rightHand",
    "l_hip": "leftUpperLeg",
    "left_hip": "leftUpperLeg",
    "r_hip": "rightUpperLeg",
    "right_hip": "rightUpperLeg",
    "l_knee": "leftLowerLeg",
    "left_knee": "leftLowerLeg",
    "r_knee": "rightLowerLeg",
    "right_knee": "rightLowerLeg",
    "l_ankle": "leftFoot",
    "left_ankle": "leftFoot",
    "r_ankle": "rightFoot",
    "right_ankle": "rightFoot",
}

ALL_VRM1_BONES: Tuple[str, ...] = (
    "hips",
    "spine",
    "chest",
    "upperChest",
    "neck",
    "head",
    "leftShoulder",
    "rightShoulder",
    "leftUpperArm",
    "rightUpperArm",
    "leftLowerArm",
    "rightLowerArm",
    "leftHand",
    "rightHand",
    "leftUpperLeg",
    "rightUpperLeg",
    "leftLowerLeg",
    "rightLowerLeg",
)


def _q(val: float) -> float:
    return round(float(val), 4)


def _q3(vec: List[float]) -> List[float]:
    return [_q(vec[0]), _q(vec[1]), _q(vec[2])]


def _clamp(val: float, lo: float, hi: float) -> float:
    return lo if val < lo else hi if val > hi else val


def _axis_angle_to_euler_xyz(aa: List[float]) -> List[float]:
    """Converts a 3D rotation vector (axis * angle, radians) to XYZ Euler radians."""
    rx, ry, rz = float(aa[0]), float(aa[1]), float(aa[2])
    theta = math.sqrt(rx * rx + ry * ry + rz * rz)
    if theta < 1e-8:
        return [0.0, 0.0, 0.0]
    ux, uy, uz = rx / theta, ry / theta, rz / theta
    s = math.sin(theta * 0.5)
    qx, qy, qz, qw = ux * s, uy * s, uz * s, math.cos(theta * 0.5)

    # Rotation matrix from quaternion
    m00 = 1.0 - 2.0 * (qy * qy + qz * qz)
    m01 = 2.0 * (qx * qy - qz * qw)
    m02 = 2.0 * (qx * qz + qy * qw)
    m10 = 2.0 * (qx * qy + qz * qw)
    m11 = 1.0 - 2.0 * (qx * qx + qz * qz)
    m12 = 2.0 * (qy * qz - qx * qw)
    m22 = 1.0 - 2.0 * (qx * qx + qy * qy)

    # Three.js XYZ Euler decomposition
    sy = _clamp(m02, -1.0, 1.0)
    ey = math.asin(sy)
    if abs(sy) < 0.9999999:
        ex = math.atan2(-m12, m22)
        ez = math.atan2(-m01, m00)
    else:
        ex = math.atan2(m10, m11)
        ez = 0.0
    return [ex, ey, ez]


def _gnm_runtime_available() -> bool:
    try:
        import importlib.util

        if importlib.util.find_spec("gnm") is None:
            return False
        return importlib.util.find_spec("gnm.shape") is not None
    except Exception:
        return False


def _load_gnm_input(input_path: pathlib.Path) -> Dict[str, Any]:
    suffix = input_path.suffix.lower()
    if suffix == ".json":
        return json.loads(input_path.read_text(encoding="utf-8"))
    if suffix == ".npz":
        try:
            import numpy as np  # type: ignore
        except ImportError as exc:
            raise RuntimeError(
                "Reading .npz GNM Body exports requires numpy (run inside a Python 3.12 uv venv)."
            ) from exc
        data = np.load(str(input_path), allow_pickle=False)
        fps = float(data["fps"].item()) if "fps" in data else float(DEFAULT_FPS)
        joint_names = [str(n) for n in data["joint_names"]] if "joint_names" in data else list(GNM_TO_VRM1_BONE_MAP.keys())
        poses = data["poses"]  # shape (T, J, 3) axis-angle or (T, J*3)
        if poses.ndim == 2:
            poses = poses.reshape(poses.shape[0], -1, 3)
        pelvis_offsets = data["pelvis_offset"] if "pelvis_offset" in data else None
        frames = []
        for idx in range(int(poses.shape[0])):
            joints: Dict[str, List[float]] = {}
            for j_idx, j_name in enumerate(joint_names[: poses.shape[1]]):
                joints[j_name] = _axis_angle_to_euler_xyz(poses[idx, j_idx].tolist())
            frame: Dict[str, Any] = {"joints": joints}
            if pelvis_offsets is not None:
                frame["pelvis_offset"] = [float(v) for v in pelvis_offsets[idx].tolist()]
            frames.append(frame)
        return {"fps": fps, "frames": frames, "source": "gnm-npz"}
    raise ValueError(f"Unsupported input format: {input_path.suffix} (expected .json or .npz)")


def retarget_gnm_sequence(
    data: Dict[str, Any],
    clip_id: str,
    name: str,
    category: str = "emote",
    loop: bool = False,
    fps: Optional[float] = None,
    representation: str = "euler",
    expression_hint: Optional[str] = None,
) -> Dict[str, Any]:
    """Converts a GNM Body 64-joint frame sequence into a `yongyeon.vrma.v1` clip dict."""
    frames = data.get("frames") or []
    if not isinstance(frames, list) or len(frames) == 0:
        raise ValueError("Input sequence contains no frames.")

    eff_fps = float(fps if fps is not None else data.get("fps", DEFAULT_FPS))
    if eff_fps <= 0:
        eff_fps = float(DEFAULT_FPS)
    duration_sec = _q(max(0.0, (len(frames) - 1) / eff_fps)) if len(frames) > 1 else 0.0

    tracks: Dict[str, List[Dict[str, Any]]] = {}
    hips_pos: List[Dict[str, Any]] = []
    finger_curl: List[Dict[str, Any]] = []

    for i, frame in enumerate(frames):
        t = _q(float(frame.get("t", i / eff_fps)))
        joints = frame.get("joints") or {}
        for gnm_joint, raw_rot in joints.items():
            vrm_bone = GNM_TO_VRM1_BONE_MAP.get(str(gnm_joint).lower())
            if not vrm_bone or not isinstance(raw_rot, (list, tuple)) or len(raw_rot) < 3:
                continue
            rot_xyz = (
                _axis_angle_to_euler_xyz([float(raw_rot[0]), float(raw_rot[1]), float(raw_rot[2])])
                if representation == "axis_angle"
                else [float(raw_rot[0]), float(raw_rot[1]), float(raw_rot[2])]
            )
            tracks.setdefault(vrm_bone, []).append({"t": t, "r": _q3(rot_xyz)})

        if "pelvis_offset" in frame and isinstance(frame["pelvis_offset"], (list, tuple)) and len(frame["pelvis_offset"]) >= 3:
            px, py, pz = frame["pelvis_offset"][0], frame["pelvis_offset"][1], frame["pelvis_offset"][2]
            # Foot grounding: keep hips offset above floor penetration limit
            hips_pos.append({"t": t, "p": [_q(px), _q(max(FOOT_GROUND_MIN_Y, float(py))), _q(pz)]})

        if "finger_curl" in frame and isinstance(frame["finger_curl"], dict):
            fc = frame["finger_curl"]
            finger_curl.append(
                {
                    "t": t,
                    "l": _q(_clamp(float(fc.get("left", 0.38)), 0.04, 1.05)),
                    "r": _q(_clamp(float(fc.get("right", 0.38)), 0.04, 1.05)),
                }
            )

    if len(tracks) == 0:
        raise ValueError("No GNM joints mapped to VRM 1.0 humanoid bones.")

    clip: Dict[str, Any] = {
        "schema": MOTION_SCHEMA,
        "id": clip_id,
        "name": name,
        "category": category,
        "loop": bool(loop),
        "durationSec": duration_sec,
        "fps": _q(eff_fps),
        "source": str(data.get("source") or "gnm-retarget"),
        "tracks": tracks,
    }
    if hips_pos:
        clip["hipsPos"] = hips_pos
    if finger_curl:
        clip["fingerCurl"] = finger_curl
    if expression_hint:
        clip["expressionHint"] = expression_hint
    return clip


def _base_relaxed_vrm1_pose() -> Dict[str, List[float]]:
    """Verified natural resting pose in canonical VRM 1.0 space (+Z fwd, +X left, +Y up).

    Matches vrm-avatar.js VRM 0.x verified pose after R_y(pi): (rx, ry, rz) -> (-rx, ry, -rz).
    """
    return {
        "hips": [0.0, 0.0, 0.0],
        "spine": [0.015, 0.0, 0.0],
        "chest": [-0.01, 0.0, 0.0],
        "upperChest": [0.0, 0.0, 0.0],
        "neck": [0.0, 0.0, 0.0],
        "head": [0.0, 0.0, -0.025],
        "leftShoulder": [0.0, 0.0, -0.06],
        "leftUpperArm": [-0.06, -0.08, -1.26],
        "leftLowerArm": [0.0, -0.32, 0.0],
        "leftHand": [0.0, 0.0, -0.08],
        "rightShoulder": [0.0, 0.0, 0.06],
        "rightUpperArm": [-0.06, 0.08, 1.26],
        "rightLowerArm": [0.0, 0.32, 0.0],
        "rightHand": [0.0, 0.0, 0.08],
        "leftUpperLeg": [0.0, 0.0, 0.025],
        "leftLowerLeg": [0.0, 0.0, 0.0],
        "rightUpperLeg": [0.0, 0.0, -0.025],
        "rightLowerLeg": [0.0, 0.0, 0.0],
    }


def _pose_with_overrides(overrides: Dict[str, List[float]]) -> Dict[str, List[float]]:
    pose = _base_relaxed_vrm1_pose()
    for bone, vec in overrides.items():
        pose[bone] = [float(vec[0]), float(vec[1]), float(vec[2])]
    return pose


def _build_clip_from_keyframes(
    clip_id: str,
    name: str,
    category: str,
    loop: bool,
    duration_sec: float,
    keyframes: List[Tuple[float, Dict[str, List[float]]]],
    hips_pos: Optional[List[Dict[str, Any]]] = None,
    finger_curl: Optional[List[Dict[str, Any]]] = None,
    orb_focus: Optional[Any] = None,
    expression_hint: Optional[str] = None,
    idle_loops: int = 1,
) -> Dict[str, Any]:
    tracks: Dict[str, List[Dict[str, Any]]] = {bone: [] for bone in ALL_VRM1_BONES}
    for t, pose in keyframes:
        tq = _q(t)
        for bone in ALL_VRM1_BONES:
            vec = pose.get(bone, [0.0, 0.0, 0.0])
            tracks[bone].append({"t": tq, "r": _q3(vec)})

    clip: Dict[str, Any] = {
        "schema": MOTION_SCHEMA,
        "id": clip_id,
        "name": name,
        "category": category,
        "loop": bool(loop),
        "durationSec": _q(duration_sec),
        "fps": DEFAULT_FPS,
        "source": "curated-vrm1",
        "tracks": tracks,
    }
    if category == "idle":
        clip["idleLoops"] = max(1, int(idle_loops))
    if hips_pos:
        # Enforce foot-grounding floor clamp on all keyframes
        clip["hipsPos"] = [
            {"t": _q(k["t"]), "p": [_q(k["p"][0]), _q(max(FOOT_GROUND_MIN_Y, k["p"][1])), _q(k["p"][2])]}
            for k in hips_pos
        ]
    if finger_curl:
        clip["fingerCurl"] = [
            {"t": _q(k["t"]), "l": _q(_clamp(k["l"], 0.04, 1.05)), "r": _q(_clamp(k["r"], 0.04, 1.05))}
            for k in finger_curl
        ]
    if orb_focus is not None:
        clip["orbFocus"] = orb_focus
    if expression_hint:
        clip["expressionHint"] = expression_hint
    return clip


def build_default_clips() -> List[Dict[str, Any]]:
    """Generates 6 curated, anatomically verified VRM 1.0 clips for Aria in Yongyeon."""
    relaxed = _base_relaxed_vrm1_pose()

    # 1. idle_breathe_sway — gentle contrapposto sway & soft breathing
    sway_l = _pose_with_overrides(
        {
            "hips": [0.0, 0.04, -0.025],
            "spine": [0.022, 0.0, 0.022],
            "chest": [-0.015, -0.035, 0.0],
            "head": [-0.02, -0.09, -0.055],
            "leftShoulder": [0.0, 0.0, -0.075],
            "leftUpperArm": [-0.09, -0.06, -1.23],
            "leftLowerArm": [0.0, -0.38, 0.0],
            "leftHand": [-0.04, 0.03, -0.1],
            "rightShoulder": [0.0, 0.0, 0.048],
            "rightUpperArm": [-0.03, 0.1, 1.28],
            "rightLowerArm": [0.0, 0.34, 0.0],
            "rightHand": [0.04, -0.03, 0.08],
            "leftUpperLeg": [0.0, 0.0, 0.035],
            "rightUpperLeg": [0.0, 0.0, -0.01],
        }
    )
    sway_r = _pose_with_overrides(
        {
            "hips": [0.0, -0.04, 0.025],
            "spine": [0.012, 0.0, -0.022],
            "chest": [-0.005, 0.035, 0.0],
            "head": [0.015, 0.1, 0.02],
            "leftShoulder": [0.0, 0.0, -0.048],
            "leftUpperArm": [-0.03, -0.1, -1.28],
            "leftLowerArm": [0.0, -0.31, 0.0],
            "leftHand": [0.04, 0.02, -0.08],
            "rightShoulder": [0.0, 0.0, 0.075],
            "rightUpperArm": [-0.09, 0.06, 1.23],
            "rightLowerArm": [0.0, 0.39, 0.0],
            "rightHand": [-0.04, -0.02, 0.1],
            "leftUpperLeg": [0.0, 0.0, 0.01],
            "rightUpperLeg": [0.0, 0.0, -0.035],
        }
    )
    clip_breathe = _build_clip_from_keyframes(
        clip_id="idle_breathe_sway",
        name="고요한 호흡 대기",
        category="idle",
        loop=True,
        duration_sec=6.0,
        idle_loops=1,
        keyframes=[
            (0.0, relaxed),
            (1.5, sway_l),
            (3.0, relaxed),
            (4.5, sway_r),
            (6.0, relaxed),
        ],
        hips_pos=[
            {"t": 0.0, "p": [0.0, 0.0, 0.0]},
            {"t": 1.5, "p": [0.016, -0.006, 0.0]},
            {"t": 3.0, "p": [0.0, 0.005, 0.0]},
            {"t": 4.5, "p": [-0.016, -0.006, 0.0]},
            {"t": 6.0, "p": [0.0, 0.0, 0.0]},
        ],
        finger_curl=[
            {"t": 0.0, "l": 0.38, "r": 0.38},
            {"t": 1.5, "l": 0.42, "r": 0.36},
            {"t": 3.0, "l": 0.39, "r": 0.39},
            {"t": 4.5, "l": 0.36, "r": 0.42},
            {"t": 6.0, "l": 0.38, "r": 0.38},
        ],
        orb_focus=0.0,
    )

    # 2. idle_orb_communion — canonical aria-2d.png right-palm jade orb cradling
    cradle_main = _pose_with_overrides(
        {
            "hips": [0.0, -0.03, 0.018],
            "spine": [0.02, 0.0, -0.015],
            "chest": [-0.015, 0.04, 0.0],
            "head": [0.04, 0.22, 0.07],
            "leftShoulder": [0.0, 0.0, -0.06],
            "leftUpperArm": [-0.08, -0.12, -1.24],
            "leftLowerArm": [0.0, -0.38, 0.0],
            "leftHand": [-0.02, 0.0, -0.08],
            "rightShoulder": [0.0, 0.0, 0.02],
            "rightUpperArm": [-0.28, 0.05, 0.82],
            "rightLowerArm": [-0.1, 1.62, -0.15],
            "rightHand": [0.9, 0.06, -0.12],
            "leftUpperLeg": [0.0, 0.0, 0.02],
            "rightUpperLeg": [0.0, 0.0, -0.028],
        }
    )
    cradle_lift = _pose_with_overrides(
        {
            "hips": [0.0, -0.04, 0.022],
            "spine": [0.01, 0.0, -0.018],
            "chest": [-0.022, 0.05, 0.0],
            "head": [0.025, 0.25, 0.08],
            "leftShoulder": [0.0, 0.0, -0.06],
            "leftUpperArm": [-0.08, -0.12, -1.24],
            "leftLowerArm": [0.0, -0.4, 0.0],
            "leftHand": [-0.02, 0.0, -0.08],
            "rightShoulder": [0.0, 0.0, 0.01],
            "rightUpperArm": [-0.32, 0.08, 0.78],
            "rightLowerArm": [-0.1, 1.66, -0.15],
            "rightHand": [0.96, 0.06, -0.12],
            "leftUpperLeg": [0.0, 0.0, 0.02],
            "rightUpperLeg": [0.0, 0.0, -0.028],
        }
    )
    clip_orb = _build_clip_from_keyframes(
        clip_id="idle_orb_communion",
        name="여의주 교감 대기",
        category="idle",
        loop=True,
        duration_sec=7.2,
        idle_loops=1,
        keyframes=[
            (0.0, relaxed),
            (1.6, cradle_main),
            (3.6, cradle_lift),
            (5.4, cradle_main),
            (7.2, relaxed),
        ],
        hips_pos=[
            {"t": 0.0, "p": [0.0, 0.0, 0.0]},
            {"t": 1.6, "p": [-0.012, -0.005, 0.0]},
            {"t": 3.6, "p": [-0.015, 0.004, 0.0]},
            {"t": 5.4, "p": [-0.012, -0.005, 0.0]},
            {"t": 7.2, "p": [0.0, 0.0, 0.0]},
        ],
        finger_curl=[
            {"t": 0.0, "l": 0.4, "r": 0.36},
            {"t": 1.6, "l": 0.42, "r": 0.16},
            {"t": 3.6, "l": 0.42, "r": 0.14},
            {"t": 5.4, "l": 0.42, "r": 0.16},
            {"t": 7.2, "l": 0.4, "r": 0.36},
        ],
        orb_focus=[
            {"t": 0.0, "v": 0.0},
            {"t": 1.4, "v": 0.95},
            {"t": 3.6, "v": 1.0},
            {"t": 5.4, "v": 0.92},
            {"t": 7.2, "v": 0.0},
        ],
    )

    # 3. idle_sanctuary_look — curious calm glance across Yongyeon pond
    gaze_left = _pose_with_overrides(
        {
            "hips": [0.0, 0.05, -0.018],
            "spine": [0.012, 0.03, 0.015],
            "chest": [-0.02, 0.06, 0.0],
            "neck": [0.0, 0.08, 0.0],
            "head": [-0.04, 0.22, -0.05],
            "leftShoulder": [0.0, 0.0, -0.06],
            "leftUpperArm": [-0.07, -0.1, -1.25],
            "leftLowerArm": [0.0, -0.36, 0.0],
            "rightShoulder": [0.0, 0.0, 0.04],
            "rightUpperArm": [-0.22, 0.58, 1.06],
            "rightLowerArm": [0.0, 1.62, 0.0],
            "rightHand": [-0.15, 0.18, 0.1],
        }
    )
    gaze_right = _pose_with_overrides(
        {
            "hips": [0.0, -0.05, 0.018],
            "spine": [0.01, -0.03, -0.015],
            "chest": [-0.015, -0.06, 0.0],
            "neck": [0.0, -0.08, 0.0],
            "head": [-0.03, -0.22, 0.04],
            "leftShoulder": [0.0, 0.0, -0.06],
            "leftUpperArm": [-0.07, -0.1, -1.25],
            "leftLowerArm": [0.0, -0.36, 0.0],
            "rightShoulder": [0.0, 0.0, 0.04],
            "rightUpperArm": [-0.2, 0.52, 1.08],
            "rightLowerArm": [0.0, 1.54, 0.0],
            "rightHand": [-0.12, 0.15, 0.1],
        }
    )
    clip_look = _build_clip_from_keyframes(
        clip_id="idle_sanctuary_look",
        name="성역 둘러보기 대기",
        category="idle",
        loop=True,
        duration_sec=6.8,
        idle_loops=1,
        keyframes=[
            (0.0, relaxed),
            (1.9, gaze_left),
            (4.4, gaze_right),
            (6.8, relaxed),
        ],
        hips_pos=[
            {"t": 0.0, "p": [0.0, 0.0, 0.0]},
            {"t": 1.9, "p": [0.01, -0.004, 0.0]},
            {"t": 4.4, "p": [-0.01, -0.004, 0.0]},
            {"t": 6.8, "p": [0.0, 0.0, 0.0]},
        ],
        finger_curl=[
            {"t": 0.0, "l": 0.4, "r": 0.38},
            {"t": 1.9, "l": 0.4, "r": 0.26},
            {"t": 4.4, "l": 0.4, "r": 0.28},
            {"t": 6.8, "l": 0.4, "r": 0.38},
        ],
        orb_focus=0.0,
    )

    # 4. emote_greeting_bow — East Asian respectful bow followed by a warm wave
    bow_pose = _pose_with_overrides(
        {
            "hips": [0.0, 0.0, 0.0],
            "spine": [0.16, 0.0, 0.0],
            "chest": [0.1, 0.0, 0.0],
            "upperChest": [0.06, 0.0, 0.0],
            "neck": [0.05, 0.0, 0.0],
            "head": [0.08, 0.0, 0.0],
            "leftUpperArm": [-0.18, -0.45, -1.16],
            "leftLowerArm": [0.0, -0.82, 0.0],
            "leftHand": [0.0, -0.1, -0.1],
            "rightUpperArm": [-0.18, 0.45, 1.16],
            "rightLowerArm": [0.0, 0.82, 0.0],
            "rightHand": [0.0, 0.1, 0.1],
        }
    )
    wave_a = _pose_with_overrides(
        {
            "spine": [0.02, 0.0, 0.0],
            "chest": [-0.01, 0.0, 0.0],
            "head": [-0.03, 0.0, -0.09],
            "leftUpperArm": [-0.06, -0.08, -1.24],
            "leftLowerArm": [0.0, -0.34, 0.0],
            "rightShoulder": [0.0, 0.0, -0.04],
            "rightUpperArm": [-0.1, 0.22, -0.38],
            "rightLowerArm": [0.0, 1.38, -0.46],
            "rightHand": [0.0, 0.0, -0.22],
        }
    )
    wave_b = _pose_with_overrides(
        {
            "spine": [0.02, 0.0, 0.0],
            "chest": [-0.01, 0.0, 0.0],
            "head": [-0.03, 0.0, -0.07],
            "leftUpperArm": [-0.06, -0.08, -1.24],
            "leftLowerArm": [0.0, -0.34, 0.0],
            "rightShoulder": [0.0, 0.0, -0.04],
            "rightUpperArm": [-0.1, 0.22, -0.38],
            "rightLowerArm": [0.0, 0.9, 0.06],
            "rightHand": [0.0, 0.0, -0.02],
        }
    )
    clip_bow = _build_clip_from_keyframes(
        clip_id="emote_greeting_bow",
        name="인사 및 손인사",
        category="emote",
        loop=False,
        duration_sec=2.6,
        keyframes=[
            (0.0, relaxed),
            (0.6, bow_pose),
            (1.15, wave_a),
            (1.5, wave_b),
            (1.85, wave_a),
            (2.6, relaxed),
        ],
        hips_pos=[
            {"t": 0.0, "p": [0.0, 0.0, 0.0]},
            {"t": 0.6, "p": [0.0, -0.025, 0.0]},
            {"t": 1.3, "p": [0.0, 0.015, 0.0]},
            {"t": 1.85, "p": [0.0, 0.008, 0.0]},
            {"t": 2.6, "p": [0.0, 0.0, 0.0]},
        ],
        finger_curl=[
            {"t": 0.0, "l": 0.38, "r": 0.38},
            {"t": 0.6, "l": 0.44, "r": 0.44},
            {"t": 1.15, "l": 0.38, "r": 0.12},
            {"t": 1.85, "l": 0.38, "r": 0.12},
            {"t": 2.6, "l": 0.38, "r": 0.38},
        ],
        expression_hint="success",
    )

    # 5. emote_tea_ceremony — serene two-hand tea offering forward poise
    tea_hold = _pose_with_overrides(
        {
            "spine": [0.09, 0.0, 0.0],
            "chest": [0.04, 0.0, 0.0],
            "head": [0.06, 0.0, -0.03],
            "leftShoulder": [0.0, 0.0, -0.05],
            "leftUpperArm": [-0.14, -0.45, -1.14],
            "leftLowerArm": [0.0, -0.96, 0.0],
            "leftHand": [0.0, -0.1, -0.08],
            "rightShoulder": [0.0, 0.0, 0.03],
            "rightUpperArm": [-0.22, 0.62, 1.02],
            "rightLowerArm": [0.0, 1.56, 0.0],
            "rightHand": [-0.1, 0.15, 0.1],
        }
    )
    tea_offer = _pose_with_overrides(
        {
            "spine": [0.13, 0.0, 0.0],
            "chest": [0.06, 0.0, 0.0],
            "head": [0.1, 0.0, 0.0],
            "leftShoulder": [0.0, 0.0, -0.05],
            "leftUpperArm": [-0.2, -0.48, -1.08],
            "leftLowerArm": [0.0, -1.1, 0.0],
            "leftHand": [-0.08, -0.12, -0.08],
            "rightShoulder": [0.0, 0.0, 0.03],
            "rightUpperArm": [-0.28, 0.66, 0.96],
            "rightLowerArm": [0.0, 1.62, 0.0],
            "rightHand": [-0.14, 0.18, 0.1],
        }
    )
    clip_tea = _build_clip_from_keyframes(
        clip_id="emote_tea_ceremony",
        name="차 올리기 예절",
        category="emote",
        loop=False,
        duration_sec=3.0,
        keyframes=[
            (0.0, relaxed),
            (0.85, tea_hold),
            (1.75, tea_offer),
            (2.3, tea_hold),
            (3.0, relaxed),
        ],
        hips_pos=[
            {"t": 0.0, "p": [0.0, 0.0, 0.0]},
            {"t": 1.75, "p": [0.0, -0.02, 0.0]},
            {"t": 3.0, "p": [0.0, 0.0, 0.0]},
        ],
        finger_curl=[
            {"t": 0.0, "l": 0.38, "r": 0.38},
            {"t": 0.85, "l": 0.46, "r": 0.48},
            {"t": 1.75, "l": 0.44, "r": 0.46},
            {"t": 3.0, "l": 0.38, "r": 0.38},
        ],
        expression_hint="observing",
    )

    # 6. emote_celebrate_twirl — joyful celebratory arm lift & light bounce
    joy_up = _pose_with_overrides(
        {
            "hips": [0.0, 0.08, 0.0],
            "spine": [-0.04, 0.0, 0.0],
            "chest": [-0.03, 0.06, 0.0],
            "head": [-0.08, 0.0, -0.06],
            "leftShoulder": [0.0, 0.0, 0.04],
            "leftUpperArm": [0.1, -0.25, 0.42],
            "leftLowerArm": [0.0, -0.55, 0.18],
            "leftHand": [0.0, 0.0, 0.1],
            "rightShoulder": [0.0, 0.0, -0.04],
            "rightUpperArm": [0.1, 0.25, -0.42],
            "rightLowerArm": [0.0, 0.55, -0.18],
            "rightHand": [0.0, 0.0, -0.1],
        }
    )
    joy_mid = _pose_with_overrides(
        {
            "hips": [0.0, -0.08, 0.0],
            "spine": [-0.02, 0.0, 0.0],
            "chest": [-0.02, -0.06, 0.0],
            "head": [-0.05, 0.0, 0.06],
            "leftShoulder": [0.0, 0.0, 0.03],
            "leftUpperArm": [0.06, -0.22, 0.24],
            "leftLowerArm": [0.0, -0.68, 0.14],
            "leftHand": [0.0, 0.0, 0.08],
            "rightShoulder": [0.0, 0.0, -0.03],
            "rightUpperArm": [0.06, 0.22, -0.24],
            "rightLowerArm": [0.0, 0.68, -0.14],
            "rightHand": [0.0, 0.0, -0.08],
        }
    )
    clip_celebrate = _build_clip_from_keyframes(
        clip_id="emote_celebrate_twirl",
        name="기쁜 환호 도약",
        category="emote",
        loop=False,
        duration_sec=2.4,
        keyframes=[
            (0.0, relaxed),
            (0.55, joy_up),
            (1.15, joy_mid),
            (1.65, joy_up),
            (2.4, relaxed),
        ],
        hips_pos=[
            {"t": 0.0, "p": [0.0, 0.0, 0.0]},
            {"t": 0.55, "p": [0.0, 0.085, 0.0]},
            {"t": 0.85, "p": [0.0, 0.0, 0.0]},
            {"t": 1.15, "p": [0.0, 0.06, 0.0]},
            {"t": 1.4, "p": [0.0, 0.0, 0.0]},
            {"t": 1.65, "p": [0.0, 0.075, 0.0]},
            {"t": 2.4, "p": [0.0, 0.0, 0.0]},
        ],
        finger_curl=[
            {"t": 0.0, "l": 0.38, "r": 0.38},
            {"t": 0.55, "l": 0.14, "r": 0.14},
            {"t": 1.65, "l": 0.14, "r": 0.14},
            {"t": 2.4, "l": 0.38, "r": 0.38},
        ],
        expression_hint="success",
    )

    return [clip_breathe, clip_orb, clip_look, clip_bow, clip_tea, clip_celebrate]


def write_default_library(out_dir: pathlib.Path) -> Dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    clips = build_default_clips()
    manifest_entries = []
    for clip in clips:
        filename = f"{clip['id']}.vrma.json"
        out_path = out_dir / filename
        out_path.write_text(json.dumps(clip, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        manifest_entries.append(
            {
                "id": clip["id"],
                "name": clip["name"],
                "category": clip["category"],
                "loop": clip["loop"],
                "durationSec": clip["durationSec"],
                "source": clip["source"],
                "file": filename,
            }
        )
    manifest = {
        "schema": MOTION_SCHEMA,
        "version": 1,
        "coordinateSpace": "vrm1.0-normalized",
        "gnmBodyJointCount": 64,
        "clips": manifest_entries,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return manifest


def parse_args(argv: List[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Retarget google/GNM Body 64-joint motion sequences to Yongyeon VRM 1.0 JSON clips."
    )
    parser.add_argument("--generate-defaults", action="store_true", help="Generate the 6 curated default clips + manifest.json.")
    parser.add_argument("--out-dir", type=pathlib.Path, help="Output directory for --generate-defaults.")
    parser.add_argument("--input", type=pathlib.Path, help="Input GNM Body sequence (.json or .npz).")
    parser.add_argument("--output", type=pathlib.Path, help="Output .vrma.json file path.")
    parser.add_argument("--id", dest="clip_id", default="gnm_custom_clip", help="Clip ID.")
    parser.add_argument("--name", default="GNM 리타게팅 클립", help="Display name.")
    parser.add_argument("--category", choices=("idle", "emote"), default="emote", help="Clip category.")
    parser.add_argument("--loop", action="store_true", help="Mark clip as looping.")
    parser.add_argument("--fps", type=float, default=None, help="Override frame rate.")
    parser.add_argument(
        "--representation",
        choices=("euler", "axis_angle"),
        default="euler",
        help="Input joint rotation representation for JSON inputs.",
    )
    parser.add_argument("--expression-hint", default=None, help="Optional VRM expression hint.")
    return parser.parse_args(argv)


def main(argv: List[str]) -> int:
    args = parse_args(argv)
    if args.generate_defaults:
        if not args.out_dir:
            print("ERROR: --out-dir is required with --generate-defaults", file=sys.stderr)
            return 2
        manifest = write_default_library(args.out_dir)
        print(
            f"[retarget_gnm_motion] Generated {len(manifest['clips'])} clips in {args.out_dir} "
            f"(gnm_runtime={_gnm_runtime_available()})"
        )
        return 0

    if not args.input or not args.output:
        print("ERROR: Specify either --generate-defaults --out-dir <dir> or --input <file> --output <file>", file=sys.stderr)
        return 2

    raw = _load_gnm_input(args.input)
    clip = retarget_gnm_sequence(
        raw,
        clip_id=args.clip_id,
        name=args.name,
        category=args.category,
        loop=args.loop,
        fps=args.fps,
        representation=args.representation,
        expression_hint=args.expression_hint,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(clip, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[retarget_gnm_motion] Wrote {args.output} ({len(clip['tracks'])} bones, {clip['durationSec']}s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

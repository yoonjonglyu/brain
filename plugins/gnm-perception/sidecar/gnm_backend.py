# plugins/gnm-perception/sidecar/gnm_backend.py
"""
Local-only perception backends for the GNM sidecar:
- MockPerceptionBackend: zero-camera, zero-dependency OpenXR stream for testing
  and offline development (works on Python 3.9+ and 3.12+).
- GnmEdgeBackend: real local webcam inference adapter for google/GNM Prediction
  (Python 3.12+ isolated via uv, prefers lightweight `edge_xxs` preset, strictly
  in-memory frame processing with immediate discard & >150ms backpressure drop).

Privacy contract:
  Raw RGB webcam frames are NEVER written to disk, logged, or sent over HTTP/SSE.
"""

from __future__ import annotations

import importlib.util
import math
import sys
import time
from typing import Any, Dict, Optional


def detect_gnm_available() -> Dict[str, Any]:
    try:
        gnm_installed = (
            importlib.util.find_spec("gnm") is not None
            and importlib.util.find_spec("gnm.prediction") is not None
        )
    except (ImportError, ModuleNotFoundError, ValueError):
        gnm_installed = False
    try:
        cv2_installed = importlib.util.find_spec("cv2") is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        cv2_installed = False
    return {
        "gnmInstalled": gnm_installed,
        "cv2Installed": cv2_installed,
        "pythonVersion": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "readyForWebcam": gnm_installed and cv2_installed and sys.version_info >= (3, 12),
    }


def _clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


class MockPerceptionBackend:
    """Emits smooth synthetic OpenXR XR_FB_face_tracking2 blendshapes + head pose."""

    name = "mock"

    def __init__(self) -> None:
        self._start_ts = time.monotonic()
        self._opened = False

    def start(self) -> None:
        self._start_ts = time.monotonic()
        self._opened = True

    def stop(self) -> None:
        self._opened = False

    def read_frame(self) -> Optional[Dict[str, Any]]:
        if not self._opened:
            return None
        t = time.monotonic() - self._start_ts
        # Periodic soft smile, gentle blink every ~4.5s, mild talk wave, soft head sway
        smile = 0.25 + 0.45 * max(0.0, math.sin(t * 0.65))
        blink_wave = t % 4.5
        blink = math.sin((blink_wave / 0.18) * math.pi) if blink_wave < 0.18 else 0.0
        brow_up = 0.12 + 0.2 * max(0.0, math.sin(t * 0.45 + 0.8))
        brow_down = 0.1 * max(0.0, math.sin(t * 0.35 + 2.4))
        jaw = 0.08 + 0.28 * max(0.0, math.sin(t * 1.9)) * max(0.0, math.sin(t * 0.32))
        funnel = 0.12 * max(0.0, math.sin(t * 1.3 + 0.5))

        blendshapes = {
            "lipCornerPullerL": round(_clamp01(smile), 4),
            "lipCornerPullerR": round(_clamp01(smile * 0.96), 4),
            "eyesClosedL": round(_clamp01(blink), 4),
            "eyesClosedR": round(_clamp01(blink), 4),
            "innerBrowRaiserL": round(_clamp01(brow_up), 4),
            "innerBrowRaiserR": round(_clamp01(brow_up), 4),
            "browLowererL": round(_clamp01(brow_down), 4),
            "browLowererR": round(_clamp01(brow_down), 4),
            "jawDrop": round(_clamp01(jaw), 4),
            "lipFunnel": round(_clamp01(funnel), 4),
            "lipStretcherL": round(_clamp01(0.06 * smile), 4),
            "lipStretcherR": round(_clamp01(0.06 * smile), 4),
            "eyeLookUpL": 0.0,
            "eyeLookUpR": 0.0,
            "eyeLookDownL": 0.0,
            "eyeLookDownR": 0.0,
            "eyeLookLeftL": round(_clamp01(max(0.0, math.sin(t * 0.5)) * 0.25), 4),
            "eyeLookRightR": round(_clamp01(max(0.0, -math.sin(t * 0.5)) * 0.25), 4),
        }
        head_pose = {
            "pitch": round(math.sin(t * 0.55) * 0.09, 4),
            "yaw": round(math.sin(t * 0.38) * 0.18, 4),
            "roll": round(math.cos(t * 0.44) * 0.07, 4),
        }
        return {
            "backend": "mock",
            "blendshapes": blendshapes,
            "headPose": head_pose,
            "confidence": 0.94,
            "latencyMs": 1.2,
            "timestamp": time.time(),
        }


class GnmEdgeBackend:
    """
    Real webcam backend wrapping google/GNM Prediction (`edge_xxs` landmark preset).
    Requires Python 3.12+ isolated via `uv` with `google-gnm[predict]` and `opencv-python`.
    Processes frames strictly in memory and discards raw RGB immediately after inference.
    """

    name = "gnm"

    def __init__(self, camera_index: int = 0, preset: str = "edge_xxs", max_latency_ms: float = 150.0) -> None:
        self.camera_index = int(camera_index)
        self.preset = preset
        self.max_latency_ms = float(max_latency_ms)
        self._cap = None
        self._cv2 = None
        self._predictor = None
        self.dropped_frames = 0

    def start(self) -> None:
        info = detect_gnm_available()
        if not info["readyForWebcam"]:
            raise RuntimeError(
                "google/GNM Prediction requires Python 3.12+, google-gnm[predict], and opencv-python. "
                "Run plugins/gnm-perception/sidecar/setup.ps1 (or setup.sh) or start with --backend mock."
            )
        import cv2  # type: ignore

        self._cv2 = cv2
        self._cap = cv2.VideoCapture(self.camera_index)
        if not self._cap or not self._cap.isOpened():
            self.stop()
            raise RuntimeError(f"Failed to open local webcam index {self.camera_index}.")

        # Lazy-init google.gnm.prediction landmark/mesh regressor using edge_xxs when exposed
        try:
            from gnm import prediction as gnm_pred  # type: ignore

            if hasattr(gnm_pred, "create_landmark_regressor"):
                self._predictor = gnm_pred.create_landmark_regressor(preset=self.preset)
            else:
                self._predictor = gnm_pred
        except Exception as exc:
            self.stop()
            raise RuntimeError(f"Failed to initialize GNM Prediction ({self.preset}): {exc}") from exc

    def stop(self) -> None:
        if self._cap is not None:
            try:
                self._cap.release()
            except Exception:
                pass
            self._cap = None
        self._predictor = None

    def read_frame(self) -> Optional[Dict[str, Any]]:
        if self._cap is None or self._cv2 is None:
            return None
        t0 = time.monotonic()
        ok, frame_bgr = self._cap.read()
        if not ok or frame_bgr is None:
            return None

        try:
            # Convert to RGB purely in memory; drop raw frame reference immediately after inference
            rgb = self._cv2.cvtColor(frame_bgr, self._cv2.COLOR_BGR2RGB)
            del frame_bgr

            blendshapes: Dict[str, float] = {}
            head_pose = {"pitch": 0.0, "yaw": 0.0, "roll": 0.0}
            confidence = 0.0

            if self._predictor is not None and callable(getattr(self._predictor, "predict_openxr", None)):
                out = self._predictor.predict_openxr(rgb)
                blendshapes = {k: round(_clamp01(float(v)), 4) for k, v in (out.get("blendshapes") or {}).items()}
                raw_pose = out.get("head_pose") or {}
                head_pose = {
                    "pitch": round(float(raw_pose.get("pitch", 0.0)), 4),
                    "yaw": round(float(raw_pose.get("yaw", 0.0)), 4),
                    "roll": round(float(raw_pose.get("roll", 0.0)), 4),
                }
                confidence = round(_clamp01(float(out.get("confidence", 0.85))), 4)
            del rgb

            latency_ms = (time.monotonic() - t0) * 1000.0
            if latency_ms > self.max_latency_ms:
                self.dropped_frames += 1
                return None

            return {
                "backend": "gnm",
                "preset": self.preset,
                "blendshapes": blendshapes,
                "headPose": head_pose,
                "confidence": confidence,
                "latencyMs": round(latency_ms, 2),
                "droppedFrames": self.dropped_frames,
                "timestamp": time.time(),
            }
        except Exception:
            self.dropped_frames += 1
            return None

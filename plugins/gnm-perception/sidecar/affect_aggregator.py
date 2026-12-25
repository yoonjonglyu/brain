# plugins/gnm-perception/sidecar/affect_aggregator.py
"""
Sliding-window affect aggregator for the local-only GNM Perception sidecar.
Compresses high-frequency OpenXR blendshapes (10-15 fps) into low-frequency
numeric summaries (valence, arousal, attention, fatigue) so Brain DOLL/LLM
is never flooded with raw frame updates or image pixels.

Compatible with Python 3.9+ and 3.12+ (stdlib only).
"""

from __future__ import annotations

import collections
import time
from typing import Deque, Dict, Optional, Tuple


def _clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    if v < lo:
        return lo
    if v > hi:
        return hi
    return v


def _mean(vals: list) -> float:
    return sum(vals) / len(vals) if vals else 0.0


class AffectAggregator:
    """Aggregates numeric OpenXR blendshapes and head pose over a sliding time window."""

    def __init__(self, window_sec: float = 8.0, change_threshold: float = 0.14) -> None:
        self.window_sec = max(2.0, float(window_sec))
        self.change_threshold = max(0.05, float(change_threshold))
        self._samples: Deque[Tuple[float, Dict[str, float]]] = collections.deque()
        self._last_emitted: Optional[Dict[str, float]] = None

    def reset(self) -> None:
        self._samples.clear()
        self._last_emitted = None

    def ingest(
        self,
        blendshapes: Dict[str, float],
        head_pose: Optional[Dict[str, float]] = None,
        confidence: float = 0.8,
        ts: Optional[float] = None,
    ) -> None:
        now = time.monotonic() if ts is None else float(ts)
        bs = blendshapes or {}
        hp = head_pose or {}

        smile = 0.5 * (float(bs.get("lipCornerPullerL", 0.0)) + float(bs.get("lipCornerPullerR", 0.0)))
        blink = 0.5 * (float(bs.get("eyesClosedL", 0.0)) + float(bs.get("eyesClosedR", 0.0)))
        brow_down = 0.5 * (float(bs.get("browLowererL", 0.0)) + float(bs.get("browLowererR", 0.0)))
        brow_up = 0.5 * (float(bs.get("innerBrowRaiserL", 0.0)) + float(bs.get("innerBrowRaiserR", 0.0)))
        jaw = float(bs.get("jawDrop", 0.0))
        stretch = 0.5 * (float(bs.get("lipStretcherL", 0.0)) + float(bs.get("lipStretcherR", 0.0)))
        yaw = abs(float(hp.get("yaw", 0.0)))
        pitch = abs(float(hp.get("pitch", 0.0)))

        # Strictly bounded numeric affect estimates (no raw frames, no identity features)
        valence = _clamp((smile * 1.15 + brow_up * 0.15) - (brow_down * 0.72 + stretch * 0.25), -1.0, 1.0)
        arousal = _clamp(jaw * 0.65 + brow_up * 0.55 + smile * 0.35 + brow_down * 0.25 - blink * 0.3, 0.0, 1.0)
        attention = _clamp(1.0 - (yaw * 1.25 + pitch * 0.95 + blink * 0.55), 0.0, 1.0)
        fatigue = _clamp(blink * 0.78 + max(0.0, pitch - 0.18) * 0.5, 0.0, 1.0)

        self._samples.append(
            (
                now,
                {
                    "valence": valence,
                    "arousal": arousal,
                    "attention": attention,
                    "fatigue": fatigue,
                    "confidence": _clamp(float(confidence), 0.0, 1.0),
                },
            )
        )
        self._prune(now)

    def _prune(self, now: float) -> None:
        cutoff = now - self.window_sec
        while self._samples and self._samples[0][0] < cutoff:
            self._samples.popleft()

    def summary(self, ts: Optional[float] = None) -> Dict[str, object]:
        now = time.monotonic() if ts is None else float(ts)
        self._prune(now)
        if not self._samples:
            return {
                "windowSec": round(self.window_sec, 1),
                "sampleCount": 0,
                "valence": 0.0,
                "arousal": 0.0,
                "attention": 0.0,
                "fatigue": 0.0,
                "dominantEmotion": "calm",
                "confidence": 0.0,
                "changed": False,
            }

        vals = [s[1] for s in self._samples]
        valence = round(_mean([v["valence"] for v in vals]), 3)
        arousal = round(_mean([v["arousal"] for v in vals]), 3)
        attention = round(_mean([v["attention"] for v in vals]), 3)
        fatigue = round(_mean([v["fatigue"] for v in vals]), 3)
        confidence = round(_mean([v["confidence"] for v in vals]), 3)

        if fatigue >= 0.58:
            dominant = "tired"
        elif valence >= 0.28:
            dominant = "happy"
        elif arousal >= 0.58 and valence >= -0.1:
            dominant = "surprised"
        elif valence <= -0.25 and arousal >= 0.28:
            dominant = "tense"
        elif attention >= 0.72 and arousal >= 0.2:
            dominant = "focused"
        else:
            dominant = "calm"

        changed = False
        if self._last_emitted is None:
            changed = True
        else:
            delta = max(
                abs(valence - self._last_emitted["valence"]),
                abs(arousal - self._last_emitted["arousal"]),
                abs(attention - self._last_emitted["attention"]),
                abs(fatigue - self._last_emitted["fatigue"]),
            )
            if delta >= self.change_threshold:
                changed = True

        if changed:
            self._last_emitted = {
                "valence": valence,
                "arousal": arousal,
                "attention": attention,
                "fatigue": fatigue,
            }

        return {
            "windowSec": round(self.window_sec, 1),
            "sampleCount": len(self._samples),
            "valence": valence,
            "arousal": arousal,
            "attention": attention,
            "fatigue": fatigue,
            "dominantEmotion": dominant,
            "confidence": confidence,
            "changed": changed,
        }

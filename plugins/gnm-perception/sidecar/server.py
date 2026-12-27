# plugins/gnm-perception/sidecar/server.py
"""
Local-only HTTP + SSE sidecar for google/GNM Perception.
- Always binds strictly to 127.0.0.1 (never 0.0.0.0).
- Boots with webcam capture OFF by default (explicit opt-in via POST /api/capture/start).
- Never saves, logs, or broadcasts raw camera frames; exposes ONLY numeric OpenXR
  blendshapes, head pose, and 8-second aggregated affect summaries.
- Works on Python 3.9+ in `mock` mode (stdlib only) and Python 3.12+ (uv) with `google-gnm[predict]`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Optional
from urllib.parse import urlparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from affect_aggregator import AffectAggregator  # noqa: E402
from gnm_backend import GnmEdgeBackend, MockPerceptionBackend, detect_gnm_available  # noqa: E402

LOOPBACK_ORIGIN_RE = re.compile(r"^https?://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$", re.IGNORECASE)


class SidecarRuntime:
    """Thread-safe capture loop & shared latest numeric state."""

    def __init__(self, default_backend: str = "auto", default_fps: int = 12, window_sec: float = 8.0) -> None:
        self.default_backend = default_backend
        self.fps = max(1, min(15, int(default_fps)))
        self.aggregator = AffectAggregator(window_sec=window_sec)
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._backend = None
        self._backend_name = "none"
        self._capturing = False
        self._latest_frame: Optional[Dict[str, Any]] = None
        self._last_error: Optional[str] = None
        self._frame_seq = 0

    def _pick_backend(self, mode: str):
        avail = detect_gnm_available()
        if mode == "mock":
            return MockPerceptionBackend()
        if mode == "gnm":
            return GnmEdgeBackend()
        # auto: use real GNM if Python 3.12 + google-gnm[predict] + cv2 are installed, else mock
        if avail["readyForWebcam"]:
            return GnmEdgeBackend()
        return MockPerceptionBackend()

    def start_capture(self, mode: Optional[str] = None, fps: Optional[int] = None) -> Dict[str, Any]:
        req_mode = (mode or self.default_backend or "auto").lower()
        if req_mode not in ("auto", "gnm", "mock"):
            req_mode = "auto"
        req_fps = max(1, min(15, int(fps if fps is not None else self.fps)))

        with self._lock:
            if self._capturing:
                self.fps = req_fps
                return self.health()

            backend = self._pick_backend(req_mode)
            try:
                backend.start()
            except Exception as exc:
                self._last_error = str(exc)
                raise

            self._backend = backend
            self._backend_name = backend.name
            self.fps = req_fps
            self._last_error = None
            self.aggregator.reset()
            self._stop_event.clear()
            self._capturing = True
            self._thread = threading.Thread(target=self._loop, name="gnm-capture", daemon=True)
            self._thread.start()
            return self.health()

    def stop_capture(self) -> Dict[str, Any]:
        with self._lock:
            thread = self._thread
            backend = self._backend
            self._stop_event.set()
            self._capturing = False
            self._thread = None
            self._backend = None
            self._backend_name = "none"

        if thread is not None and thread.is_alive():
            thread.join(timeout=1.5)
        if backend is not None:
            try:
                backend.stop()
            except Exception:
                pass
        return self.health()

    def _loop(self) -> None:
        while not self._stop_event.is_set():
            t_start = time.monotonic()
            backend = self._backend
            if backend is None:
                break
            try:
                frame = backend.read_frame()
                if frame is not None:
                    with self._lock:
                        self._frame_seq += 1
                        frame["seq"] = self._frame_seq
                        self._latest_frame = frame
                        self.aggregator.ingest(
                            frame.get("blendshapes") or {},
                            frame.get("headPose") or {},
                            float(frame.get("confidence", 0.0)),
                        )
            except Exception as exc:
                with self._lock:
                    self._last_error = str(exc)

            interval = 1.0 / max(1, self.fps)
            elapsed = time.monotonic() - t_start
            wait_s = max(0.01, interval - elapsed)
            self._stop_event.wait(wait_s)

    def health(self) -> Dict[str, Any]:
        avail = detect_gnm_available()
        return {
            "ok": True,
            "service": "gnm-perception-sidecar",
            "capturing": self._capturing,
            "backend": self._backend_name,
            "defaultBackend": self.default_backend,
            "fps": self.fps,
            "frameSeq": self._frame_seq,
            "lastError": self._last_error,
            "gnmAvailable": avail["gnmInstalled"],
            "cv2Available": avail["cv2Installed"],
            "readyForWebcam": avail["readyForWebcam"],
            "pythonVersion": avail["pythonVersion"],
            "privacy": "loopback-only; raw frames discarded in memory",
        }

    def latest_frame(self) -> Optional[Dict[str, Any]]:
        with self._lock:
            return dict(self._latest_frame) if self._latest_frame is not None else None

    def affect_summary(self) -> Dict[str, Any]:
        with self._lock:
            s = self.aggregator.summary()
            s["capturing"] = self._capturing
            s["backend"] = self._backend_name
            return s


def make_handler(runtime: SidecarRuntime):
    class SidecarHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return  # keep stdout clean for READY handshake

        def _set_cors(self) -> None:
            origin = self.headers.get("Origin", "")
            if origin and LOOPBACK_ORIGIN_RE.match(origin):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _send_json(self, status: int, body: Dict[str, Any]) -> None:
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self._set_cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def _read_json(self) -> Dict[str, Any]:
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                length = 0
            if length <= 0 or length > 65536:
                return {}
            raw = self.rfile.read(length).decode("utf-8", errors="replace").strip()
            if not raw:
                return {}
            try:
                data = json.loads(raw)
                return data if isinstance(data, dict) else {}
            except json.JSONDecodeError:
                return {}

        def _check_local_request(self, require_json: bool = False) -> bool:
            host = (self.headers.get("Host") or "").strip().lower()
            host_only = host.split(":")[0] if not host.startswith("[") else host.split("]")[0] + "]"
            if host_only and host_only not in ("127.0.0.1", "localhost", "[::1]"):
                self._send_json(403, {"ok": False, "error": "Forbidden Host header"})
                return False
            sfs = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
            if sfs == "cross-site":
                self._send_json(403, {"ok": False, "error": "Forbidden cross-site request"})
                return False
            origin = (self.headers.get("Origin") or "").strip()
            if origin and not LOOPBACK_ORIGIN_RE.match(origin):
                self._send_json(403, {"ok": False, "error": "Forbidden Origin header"})
                return False
            if require_json:
                ctype = (self.headers.get("Content-Type") or "").lower()
                if "application/json" not in ctype:
                    self._send_json(415, {"ok": False, "error": "Content-Type: application/json required"})
                    return False
            return True

        def do_OPTIONS(self) -> None:  # noqa: N802
            if not self._check_local_request(require_json=False):
                return
            self.send_response(204)
            self._set_cors()
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            if not self._check_local_request(require_json=False):
                return
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/health":
                self._send_json(200, runtime.health())
                return

            if path == "/api/frame/latest":
                frame = runtime.latest_frame()
                self._send_json(200, {"ok": True, "capturing": runtime.health()["capturing"], "frame": frame})
                return

            if path == "/api/affect/summary":
                self._send_json(200, {"ok": True, **runtime.affect_summary()})
                return

            if path == "/api/stream":
                self.send_response(200)
                self._set_cors()
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache, no-transform")
                self.send_header("Connection", "keep-alive")
                self.end_headers()

                last_seq = -1
                last_affect_ts = 0.0
                try:
                    # Send initial status snapshot immediately
                    init_payload = json.dumps(runtime.health(), ensure_ascii=False)
                    self.wfile.write(f"event: status\ndata: {init_payload}\n\n".encode("utf-8"))
                    self.wfile.flush()

                    while True:
                        frame = runtime.latest_frame()
                        if frame is not None and frame.get("seq", 0) != last_seq:
                            last_seq = frame["seq"]
                            data = json.dumps(frame, ensure_ascii=False)
                            self.wfile.write(f"event: frame\ndata: {data}\n\n".encode("utf-8"))
                            self.wfile.flush()

                        now = time.monotonic()
                        if now - last_affect_ts >= 2.0:
                            last_affect_ts = now
                            aff = json.dumps(runtime.affect_summary(), ensure_ascii=False)
                            self.wfile.write(f"event: affect\ndata: {aff}\n\n".encode("utf-8"))
                            self.wfile.flush()

                        time.sleep(0.06)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                    return

            self._send_json(404, {"ok": False, "error": f"Not found: {path}"})

        def do_POST(self) -> None:  # noqa: N802
            if not self._check_local_request(require_json=True):
                return
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/api/capture/start":
                body = self._read_json()
                try:
                    state = runtime.start_capture(mode=body.get("mode"), fps=body.get("fps"))
                    self._send_json(200, state)
                except Exception as exc:
                    self._send_json(422, {"ok": False, "error": str(exc), **runtime.health()})
                return

            if path == "/api/capture/stop":
                state = runtime.stop_capture()
                self._send_json(200, state)
                return

            self._send_json(404, {"ok": False, "error": f"Not found: {path}"})

    return SidecarHandler


def main() -> int:
    parser = argparse.ArgumentParser(description="Local-only GNM Perception sidecar (127.0.0.1)")
    parser.add_argument("--port", type=int, default=3399, help="Loopback port (0 for ephemeral)")
    parser.add_argument("--backend", choices=("auto", "gnm", "mock"), default="auto")
    parser.add_argument("--fps", type=int, default=12, help="Max capture FPS (1..15)")
    parser.add_argument("--autostart", action="store_true", help="Start capture immediately on boot")
    args = parser.parse_args()

    runtime = SidecarRuntime(default_backend=args.backend, default_fps=args.fps)
    if args.autostart:
        runtime.start_capture(mode=args.backend, fps=args.fps)

    # Strictly loopback only — never bind to 0.0.0.0
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(runtime))
    host, actual_port = server.server_address[0], server.server_address[1]
    print(f"READY http://{host}:{actual_port} backend={args.backend}", flush=True)

    def _shutdown(_sig=None, _frame=None):
        runtime.stop_capture()
        threading.Thread(target=server.shutdown, daemon=True).start()

    try:
        signal.signal(signal.SIGINT, _shutdown)
        signal.signal(signal.SIGTERM, _shutdown)
    except Exception:
        pass

    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        runtime.stop_capture()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

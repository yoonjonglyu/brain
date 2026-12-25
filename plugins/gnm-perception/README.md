# `@ryuislabs/brain-plugin-gnm-perception`

Optional, **non-bundled** Brain plugin and local-only Python sidecar for **`google/GNM` Prediction** (OpenXR face tracking & low-frequency affect summaries).

- **Zero Core Coupling**: NOT staged into `ryuis-brain` npm bundles; zero Python/GNM dependencies added to `harness/brain`.
- **Loopback-Only Privacy**: Sidecar always binds to `127.0.0.1` (default port `3399`). Webcam capture boots **OFF** by default, raw RGB frames are discarded immediately in memory, and only numeric OpenXR blendshapes / head pose / 8s aggregated affect summaries are exposed.
- **SSRF Guard**: Rejects any model-provided `baseUrl`/`url`/`endpoint` arguments and refuses non-loopback `GNM_SIDECAR_URL` hosts.

## Quick Start (Zero-Camera Mock Mode — Python 3.9+ stdlib only)

```bash
python plugins/gnm-perception/sidecar/server.py --backend mock --port 3399
```

Then open Yongyeon (`http://127.0.0.1:3299`), load the Aria VRM avatar, and click **`🎭 표정 미러 OFF`**.

## Real Webcam Mode (`google/GNM` `edge_xxs`, Python 3.12+ isolated via `uv`)

Windows PowerShell:
```powershell
.\plugins\gnm-perception\sidecar\setup.ps1
.\plugins\gnm-perception\sidecar\.venv\Scripts\python.exe .\plugins\gnm-perception\sidecar\server.py --backend auto --port 3399
```

macOS / Linux:
```bash
bash plugins/gnm-perception/sidecar/setup.sh
plugins/gnm-perception/sidecar/.venv/bin/python plugins/gnm-perception/sidecar/server.py --backend auto --port 3399
```

## Sidecar HTTP / SSE Endpoints (`127.0.0.1:3399`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Capturing state, backend (`mock`/`gnm`/`none`), Python & GNM availability |
| `GET` | `/api/frame/latest` | Latest numeric OpenXR blendshapes + `headPose` (`pitch`, `yaw`, `roll`) |
| `GET` | `/api/affect/summary` | 8s sliding-window affect (`valence`, `arousal`, `attention`, `fatigue`, `dominantEmotion`, `changed`) |
| `GET` | `/api/stream` | SSE stream (`event: status`, `event: frame`, `event: affect`) for loopback origins |
| `POST` | `/api/capture/start` | Opt-in start (`{ mode: "auto" \| "gnm" \| "mock", fps: 1..15 }`) |
| `POST` | `/api/capture/stop` | Stop capture & release webcam handle immediately |

## Tool Functions (`gnm_perception`)

- `statusAsync()`
- `getAffectSummaryAsync()`
- `startCaptureAsync({ mode, fps })`
- `stopCaptureAsync()`

## Tests

```bash
npm.cmd --prefix plugins/gnm-perception test
```

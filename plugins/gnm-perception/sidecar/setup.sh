#!/usr/bin/env bash
# plugins/gnm-perception/sidecar/setup.sh
# Provisions an isolated Python 3.12 virtual environment via `uv` for google/GNM Prediction.
set -euo pipefail
command -v uv >/dev/null 2>&1 || { echo "uv is required: https://docs.astral.sh/uv/" >&2; exit 1; }
cd "$(dirname "$0")"
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -e ".[gnm]"
echo "Ready! Start the sidecar with:"
echo "  .venv/bin/python server.py --backend auto --port 3399"

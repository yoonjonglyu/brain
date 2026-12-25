# plugins/gnm-perception/sidecar/setup.ps1
# Provisions an isolated Python 3.12 virtual environment via `uv` for google/GNM Prediction.
# Leaves system Python 3.9 and harness/brain Node runtime completely untouched.
$ErrorActionPreference = "Stop"
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Write-Error "uv is required. Install from https://docs.astral.sh/uv/"
  exit 1
}
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -e ".[gnm]"
Write-Host "Ready! Start the sidecar with:"
Write-Host "  .venv\Scripts\python.exe server.py --backend auto --port 3399"

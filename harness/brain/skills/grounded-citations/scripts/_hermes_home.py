"""Resolve workspace home directory for standalone citation ledger scripts."""

from __future__ import annotations

import os
from pathlib import Path


def get_hermes_home() -> Path:
    """Return the Brain citation cache directory (default: ``.brain``)."""
    val = os.environ.get("BRAIN_HOME", "").strip() or os.environ.get("HERMES_HOME", "").strip()
    return Path(val) if val else Path.cwd() / ".brain"

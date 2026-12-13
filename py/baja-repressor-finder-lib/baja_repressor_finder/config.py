"""Where the reference data and the calibration tables live."""
from __future__ import annotations
import os
from pathlib import Path

__all__ = ["roots", "find", "calibration_path", "data_root"]

def roots() -> list[str]:
    """Directories searched for reference files, nearest first."""
    env = [p for p in (os.environ.get("BAJA_REPRESSOR_DATA"), os.environ.get("CRYPTIC_BIOLOGY")) if p]
    return env + [os.path.expanduser("~/ml/cryptic_biology"),
                  "/mnt/c/Users/milto/temp/cryptic_biology",
                  os.path.expanduser("~/mnt/cryptic_biology"),
                  os.path.expanduser("~/ml/rbp-splice"),
                  os.path.expanduser("~/mnt/rbp-splice")]

def find(rel: str, extra=()) -> str | None:
    for base in list(extra) + roots():
        q = os.path.join(base, rel)
        if os.path.exists(q):
            return q
    return None

def data_root() -> str:
    return next((r for r in roots() if os.path.isdir(r)), ".")

def calibration_path(name: str) -> Path:
    return Path(__file__).parent / "calibration" / name

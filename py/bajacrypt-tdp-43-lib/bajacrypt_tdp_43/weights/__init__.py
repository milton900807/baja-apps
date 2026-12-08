"""Shipped calibration data.

calibration.tsv: 80 cryptic exons in 67 genes with both an occupancy score and a
measured T50, from the TDP-43 knockdown dose compendium. Used to turn a score
into a predicted threshold, at quantile resolution.
"""
from pathlib import Path


def path(name: str) -> Path:
    return Path(__file__).with_name(name)

"""Trained weights shipped with the package.

The BajaCLIP RNA-binding-protein predictor (170 RBPs, ~7.6 MB) is bundled, so the
model is usable from a bare install with no download and no reference genome —
it scores sequence windows directly.

    bajaclip_predict.v1   sphere-CNN, 64-nt windows -> per-RBP binding probability

A SECOND MODEL IS NAMED HERE BUT DOES NOT RIDE ALONG. bajaclip_v3 is the same network
retrained to tell one protein's sites from another's, and it reads 200 nt around a 64-nt
core. *.pt is not in git, so its weights reach a machine by being copied into this
directory; until they are, bundled('bajaclip_v3') answers None and a caller that asked
for v3 is told it is absent rather than being handed v1 under v3's name.

    bajaclip_v3           same network, 200-nt windows, 168 RBPs, trained on ENCODE
                          eCLIP with other proteins' sites as negatives

The direction table (direction_map.v3.tsv) IS in git: it is a result, not a weight.
"""
from __future__ import annotations

from pathlib import Path

__all__ = ["bundled", "reliable_path", "direction_path", "BUNDLED"]

BUNDLED = {
    "bajaclip_predict.v1": "bajaclip_predict.v1.pt",
    "bajaclip_v3": "bajaclip_v3.pt",
}


def bundled(name: str = "bajaclip_predict.v1"):
    """Path to a bundled checkpoint, or None if that name is not shipped."""
    fn = BUNDLED.get(name)
    if fn is None:
        return None
    p = Path(__file__).parent / fn
    return p if p.exists() else None


def reliable_path():
    """Path to the reliable-RBP table (AUROC>=0.90 held-out), or None."""
    p = Path(__file__).parent / "reliable_rbps.tsv"
    return p if p.exists() else None


def direction_path(name: str = "bajaclip_v3"):
    """Path to the knockdown direction table measured with that model, or None."""
    fn = {"bajaclip_v3": "direction_map.v3.tsv"}.get(name)
    if fn is None:
        return None
    p = Path(__file__).parent / fn
    return p if p.exists() else None

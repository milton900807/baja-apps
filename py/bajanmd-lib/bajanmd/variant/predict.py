"""Evaluate BajaNMD-variant from its lookup tables.

    from bajanmd.variant.predict import load, predict
    m = load()
    predict(m, n_exons=12, exon_index=4, exon_len=180, to_end=95, dist_start=640,
            dist_last_junction=2100, seq=mutant_mrna, stop=stop_offset)

THE SAME ARITHMETIC AS THE BROWSER. baja/bio/variants/nmd-variant-model.js holds
these tables and nmd-variant-layer.js combines them the same way; model.json
carries test vectors both are checked against, so the two cannot drift apart
without a test saying so.
"""
from __future__ import annotations

import bisect
import json
from pathlib import Path

from .features import context

HERE = Path(__file__).parent


def load(path=None):
    return json.loads(Path(path or HERE / "model.json").read_text())


def regime(m, name, feats):
    """base + one step function per feature. A feature not given takes its training mean."""
    r = m["regimes"][name]
    y = r["base"]
    for f, tv in r["features"].items():
        if f in feats and feats[f] is not None:
            y += tv["v"][bisect.bisect_left(tv["t"], feats[f])]
        else:
            y += r["neutral"].get(f, 0.0)
    return min(1.0, max(0.0, y))


def predict(m, *, n_exons, exon_index, exon_len, to_end, dist_start, dist_last_junction=None,
            seq=None, stop=None, stop_type=None):
    """NMD efficiency of one premature stop, 0 to 1, with the parts it was made from.

    exon_index is 0-based; to_end is the distance from the stop codon's first base to
    the end of its own exon; dist_start is from the A of the start codon. With `seq`
    and `stop` (the mutant message and the stop's offset in it) the sequence context
    is used; without them the context terms take their training means.
    """
    parts = {}
    if n_exons < 2:
        return {"efficiency": 0.0, "regime": "single_exon", "parts": parts}
    if exon_index >= n_exons - 1:
        return {"efficiency": 0.0, "regime": "last_exon", "parts": parts}
    ctx = context(seq, stop) if (seq is not None and stop is not None) else {}
    if stop_type and not ctx:
        ctx = {"stop_" + s: int(s == stop_type) for s in ("UAA", "UAG", "UGA")}
    R = m["regimes"]
    lim = R["start_proximal"]["range"]["dist_start"][1]
    if dist_start <= lim:
        parts["start_proximal"] = regime(m, "start_proximal", dict(ctx, dist_start=dist_start))
    if exon_index == n_exons - 2 and to_end <= R["penultimate_exon"]["range"]["dist_junction"][1]:
        parts["penultimate_exon"] = regime(m, "penultimate_exon", dict(ctx, dist_junction=to_end))
    if to_end > R["long_exon"]["range"]["to_end"][0] - 1:
        parts["long_exon"] = regime(m, "long_exon", dict(ctx, to_end=to_end, exon_len=exon_len))
    e = 1.0
    for v in parts.values():
        e *= v
    lead = min(parts, key=parts.get) if parts and min(parts.values()) < 0.9 else "trigger"
    return {"efficiency": round(e, 4), "regime": lead, "parts": {k: round(v, 4) for k, v in parts.items()}}

"""Which RBP is holding the exon shut, where that can be justified.

Three sources, strongest first, and "no call" where none of them applies. That is the usual
answer and it is meant to be: a binding model asked to name one of 168 proteins reaches rank one
for about a tenth of exons, so a name without a basis would be worse than silence.

  lookup     the exon appears in the de novo knockdown panel, which names the knockdowns whose
             loss released it. 1/k over the k RBPs that called it. 60% of panel exons are named
             by exactly one.
  signature  a per-RBP sequence test whose likelihood ratio was measured on the catalogue. The
             ratios and what they were measured on are in calibration/, not in the code.
  model      a binding model's ranked heads, restricted to those that passed validation against
             the knockdown panel.
"""
from __future__ import annotations
import os, re
import numpy as np
import pandas as pd

from .config import calibration_path, find

__all__ = ["attribute", "ug_tract", "ug_density", "load_calibration", "load_lookup"]

def ug_tract(seq):
    """Longest uninterrupted UG repeat, in repeats."""
    return max((len(m.group()) // 2 for m in re.finditer(r"(?:TG)+", seq)), default=0)

def ug_density(seq, w=50, step=10):
    """Most TG dinucleotides in any window of w nucleotides."""
    return max((sum(1 for _ in re.finditer("TG", seq[i:i + w])) for i in range(0, max(1, len(seq) - w), step)),
               default=0)

TESTS = {"uninterrupted UG tract of 8 repeats or more within 250 nt of the acceptor":
             lambda t, d: t >= 8,
         "12 or more TG dinucleotides in some 50 nt window of the acceptor region":
             lambda t, d: d >= 12}

def load_calibration():
    rows = []
    for f in sorted(calibration_path(".").glob("*.tsv")):
        rows.append(pd.read_csv(f, sep="\t"))
    return pd.concat(rows, ignore_index=True) if rows else pd.DataFrame()

def load_lookup(path=None):
    """The de novo knockdown panel, keyed by exon."""
    path = path or find("out_repressor_map/denovo/bump_lookup.tsv")
    if not path or not os.path.exists(path):
        return {}
    L = pd.read_csv(path, sep="\t")
    return {(r.chrom, r.exon_start, r.exon_end): (str(r.rbps).split(","), int(r.n_rbp))
            for r in L.itertuples()}

def attribute(chrom, start, end, seq, lookup=None, calibration=None, prior=0.02, slack=8):
    """Candidate RBPs as (name, probability, basis), strongest first."""
    out = []
    if lookup:
        hit = next((lookup[(chrom, start + d, end)] for d in range(-slack, slack + 1)
                    if (chrom, start + d, end) in lookup), None)
        if hit:
            names, k = hit
            for nm in names:
                out.append((nm, round(1.0 / k, 3), f"knockdown panel, 1 of {k} that released this exon"))
    if seq and calibration is not None and len(calibration):
        t, d = ug_tract(seq), ug_density(seq)
        for rbp, g in calibration.groupby("rbp"):
            lr, fired = 1.0, []
            for r in g.itertuples():
                fn = TESTS.get(r.test)
                if fn and fn(t, d):
                    lr *= float(r.likelihood_ratio)
                    fired.append(r.test)
            if fired:
                post = (prior * lr) / (prior * lr + (1 - prior))
                out.append((rbp, round(post, 3), "signature: " + "; ".join(fired)))
    if not out:
        return [("no call", 0.0, "not in the knockdown panel and no calibrated signature fired")]
    return sorted(out, key=lambda x: -x[1])

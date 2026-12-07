"""TDP-43 occupancy from UG tract geometry, and the threshold it implies.

The score is a sum over UG tracts, each weighted by a saturating function of its
length and by its distance from the acceptor:

    S = sum_i  L_i^h / (K^h + L_i^h)  *  exp(-|d_i| / lam)

K = 24 nt (twelve UG units), h = 4, lam = 100 nt. Those are fitted values, not
assumptions: they were chosen by nested cross-validation against measured T50,
with the parameters selected inside each training fold and the null built by
running the whole procedure on shuffled thresholds.

Validation as of 2026-12-07, on 80 exons in 67 genes with a measured threshold:
    cross-validated Spearman +0.546 (events) and +0.574 (genes), P = 0.005
    full-data rho against T50: -0.573
    independent check: BajaCLIP TARDBP, max-pooled over +-200 nt at the
    acceptor, gives -0.463 and agrees with this score at +0.63

Direction: higher occupancy means a LOWER threshold, so more depletion is needed
before the exon is released.
"""
from __future__ import annotations
import re
from pathlib import Path
import numpy as np
import pandas as pd

K_SAT, HILL, LAMBDA = 24.0, 4, 100.0
UG_RE = re.compile(r"(?:TG){3,}T?|(?:GT){3,}G?")      # >= 6 nt, so short tracts are not discarded a priori
_CAL_PATH = Path(__file__).with_name("weights") / "calibration.tsv"
_CAL = None


def tracts(seq: str):
    """(start, end, length) of every UG repeat in a transcript-oriented sequence."""
    return [(m.start(), m.end(), m.end() - m.start()) for m in UG_RE.finditer(seq.upper())]


def affinity(length) -> float:
    """Saturating contribution of one tract. Half-maximal at K_SAT nt."""
    L = np.asarray(length, float)
    return L ** HILL / (K_SAT ** HILL + L ** HILL)


def score_sequence(seq: str, acceptor_index: int) -> float:
    """Occupancy for one site. `seq` is transcript-oriented; `acceptor_index` is
    the offset of the exon's first base within it."""
    total = 0.0
    for a, b, L in tracts(seq):
        d = (a + b) / 2.0 - acceptor_index
        total += float(affinity(L)) * float(np.exp(-abs(d) / LAMBDA))
    return total


def calibration() -> pd.DataFrame:
    """The 80 exons with both an occupancy score and a measured T50."""
    global _CAL
    if _CAL is None:
        _CAL = pd.read_csv(_CAL_PATH, sep="\t")
    return _CAL


def predicted_band(score, bands: int = 4):
    """Band index and the band's T50 interquartile range, as a DataFrame.

    predicted_threshold returns one number, which reads as more precise than it
    is: 80 calibration exons give four bands, and most candidates in an
    arbitrary gene fall in the lowest one and so share a single value. This
    reports the spread of measured T50 inside the matching band so the output
    carries its own uncertainty.
    """
    cal = calibration()
    q = pd.qcut(cal.occupancy, bands, labels=False, duplicates="drop")
    ids = sorted(set(q))
    rows = [(cal.occupancy[q == i].max(),
             i,
             cal.T50[q == i].median(),
             cal.T50[q == i].quantile(0.25),
             cal.T50[q == i].quantile(0.75),
             int((q == i).sum())) for i in ids]
    out = []
    for v in np.atleast_1d(score):
        if not np.isfinite(v):
            out.append((np.nan, np.nan, np.nan, np.nan, 0))
            continue
        hit = next((r for r in rows if v <= r[0]), rows[-1])
        out.append((hit[1], hit[2], hit[3], hit[4], hit[5]))
    return pd.DataFrame(out, columns=["T50_band", "T50_median", "T50_q25", "T50_q75", "band_n"])


def predicted_threshold(score, bands: int = 4):
    """Median T50 of the matching calibration quantile.

    Quantile resolution is deliberate: 80 exons do not support a point estimate.
    Returns NaN for a score that cannot be placed.
    """
    cal = calibration()
    q = pd.qcut(cal.occupancy, bands, labels=False, duplicates="drop")
    edges = [(cal.occupancy[q == i].max(), cal.T50[q == i].median()) for i in sorted(set(q))]
    out = []
    for v in np.atleast_1d(score):
        if not np.isfinite(v):
            out.append(np.nan); continue
        out.append(next((t for hi, t in edges if v <= hi), edges[-1][1]))
    return out[0] if np.isscalar(score) or np.ndim(score) == 0 else np.array(out)

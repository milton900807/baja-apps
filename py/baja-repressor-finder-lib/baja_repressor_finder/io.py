"""Getting candidate exons out of RNA-seq evidence.

Junctions are the better entry point and coverage is the fallback. A cassette built from a
skipping junction and its two inclusion junctions already carries evidence on both sides of the
ratio; a coverage bump does not, and an inclusion level computed without skipping reads is not a
measurement, so it is reported as unmeasurable instead.
"""
from __future__ import annotations
import gzip, sys
from collections import defaultdict
import numpy as np
import pandas as pd

__all__ = ["from_junctions", "from_coverage", "assign_host", "norm_chrom"]

def norm_chrom(c):
    c = str(c)
    return c if c.startswith("chr") else ("chrM" if c in ("MT", "M") else "chr" + c)

def _junction_table(path):
    head = pd.read_csv(path, sep="\t", nrows=1)
    headerless = head.shape[1] == 4 and not str(head.columns[0]).lower().startswith("chr")
    J = (pd.read_csv(path, sep="\t", header=None, names=["chrom", "start", "end", "n"], dtype={0: str})
         if headerless else pd.read_csv(path, sep="\t"))
    J.columns = [str(c).lower() for c in J.columns]
    ren = {}
    for want, opts in (("chrom", ("chrom", "chr", "chromosome")), ("start", ("start",)),
                       ("end", ("end",)), ("n", ("n", "count", "reads", "score"))):
        for o in opts:
            if o in J.columns:
                ren[o] = want
                break
    J = J.rename(columns=ren)
    if not {"chrom", "start", "end"} <= set(J.columns):
        sys.exit("a junction table needs chrom, start, end and a read count")
    if "n" not in J.columns:
        J["n"] = 1.0
    J["chrom"] = J.chrom.map(norm_chrom)
    return J[["chrom", "start", "end", "n"]].astype({"start": int, "end": int, "n": float})

def from_junctions(path, min_inc=5, min_skip=3, min_len=20, max_len=2000):
    """Cassette exons the junctions themselves imply."""
    J = _junction_table(path)
    out = []
    for chrom, d in J.groupby("chrom", sort=False):
        by_s, by_e = defaultdict(list), defaultdict(list)
        for s, e, n in zip(d.start, d.end, d.n):
            by_s[s].append((e, n))
            by_e[e].append((s, n))
        for s, e, n in zip(d.start, d.end, d.n):
            if n < min_skip or e - s < min_len + 2:
                continue
            for a, na in by_s[s]:
                if a >= e or na < min_inc:
                    continue
                for b, nb in by_e[e]:
                    if b <= a or nb < min_inc:
                        continue
                    if min_len <= b - a - 1 <= max_len:
                        out.append((chrom, a + 1, b - 1, na, nb, n))
    B = pd.DataFrame(out, columns=["chrom", "start", "end", "inc_left", "inc_right", "skip"]) \
          .drop_duplicates(["chrom", "start", "end"])
    inc = B[["inc_left", "inc_right"]].min(axis=1)
    B["usage"] = inc / (inc + B.skip)
    B["usage_measurable"] = True
    return B.reset_index(drop=True)

def _coverage(path, chrom=None):
    if path.endswith((".bw", ".bigwig", ".bigWig")):
        try:
            import pyBigWig
        except ImportError:
            sys.exit("reading a bigWig needs pyBigWig (pip install baja-repressor-finder[bigwig]), "
                     "or pass a bedGraph")
        bw = pyBigWig.open(path)
        out = {c: bw.intervals(c) for c in bw.chroms() if (not chrom or c == chrom) and bw.intervals(c)}
        bw.close()
        return out
    out = defaultdict(list)
    op = gzip.open if path.endswith(".gz") else open
    with op(path, "rt") as fh:
        for ln in fh:
            f = ln.split()
            if len(f) < 4 or f[0].startswith(("track", "#")):
                continue
            if chrom and f[0] != chrom:
                continue
            out[f[0]].append((int(f[1]), int(f[2]), float(f[3])))
    return dict(out)

def from_coverage(path, introns, chrom=None, min_cov=3.0, min_fold=4.0, min_len=20, max_len=2000, flank=500):
    """Runs of coverage inside a coding intron that stand above that intron's own background."""
    cov = _coverage(path, chrom)
    out = []
    for c, iv in cov.items():
        if c not in introns:
            continue
        iv = sorted(iv)
        starts = np.array([x[0] for x in iv]); ends = np.array([x[1] for x in iv])
        vals = np.array([x[2] for x in iv])
        for lo, hi, tx in introns[c]:
            if hi - lo < min_len + 2 * flank:
                continue
            k = (ends > lo) & (starts < hi)
            if not k.any():
                continue
            s, e, v = starts[k], ends[k], vals[k]
            width = np.maximum(np.minimum(e, hi) - np.maximum(s, lo), 1).astype(int)
            bg = float(np.median(np.repeat(v, width)[:200000])) if width.sum() else 0.0
            thr = max(min_cov, min_fold * max(bg, 0.25))
            ra = rb = None
            for a, b, q in zip(np.maximum(s, lo), np.minimum(e, hi), v):
                if q >= thr:
                    if ra is None or a - rb > 10:
                        if ra is not None and min_len <= rb - ra <= max_len:
                            out.append((c, int(ra), int(rb), tx, round(bg, 2), round(thr, 2)))
                        ra, rb = a, b
                    else:
                        rb = max(rb, b)
            if ra is not None and min_len <= rb - ra <= max_len:
                out.append((c, int(ra), int(rb), tx, round(bg, 2), round(thr, 2)))
    B = pd.DataFrame(out, columns=["chrom", "start", "end", "tx", "intron_background", "threshold"]) \
          .drop_duplicates(["chrom", "start", "end"])
    for col in ("inc_left", "inc_right", "skip", "usage"):
        B[col] = np.nan
    B["usage_measurable"] = False
    return B.reset_index(drop=True)

def assign_host(B, introns):
    """The smallest coding intron containing each candidate."""
    spans = {c: v for c, v in introns.items()}
    tx = []
    for r in B.itertuples():
        best = None
        for lo, hi, t in spans.get(r.chrom, ()):
            if lo < r.start and r.end < hi and (best is None or (hi - lo) < best[0]):
                best = (hi - lo, t)
        tx.append(best[1] if best else None)
    B = B.copy()
    B["tx"] = tx
    return B[B.tx.notna()].reset_index(drop=True)

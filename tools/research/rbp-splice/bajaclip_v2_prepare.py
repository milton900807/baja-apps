#!/usr/bin/env python
"""Build a BajaCLIP training set that can teach RBP identity.

The lowfdr dataset (rna_binding/prepare_low_fdr_binding_dataset.py) has four
properties that together explain why its channels track generic bindability
instead of the RBP:

  1. STRAND. Windows were cut from the plus strand whatever the peak's strand,
     so about half the positives are the reverse complement of the bound RNA.
  2. NEGATIVES are random genome positions, mostly never transcribed. Telling
     a real site from intergenic sequence only needs "does this look genic".
  3. OTHER RBPs' SITES ARE MASKED. On a positive window only the observed RBP
     is supervised, so nothing ever says "bound by A, not by B".
  4. SIZE. 17,686 positive windows over 147 RBPs, median 8 per RBP per split.

What this does instead:

  positives   every ENCODE IDR eCLIP peak (the files eclip_readout.py already
              downloaded), a 64 nt window on the peak midpoint, read in
              TRANSCRIPT orientation through bajasplice's GenomeReader.
  labels      multi-label by overlap: a window is positive for every RBP with a
              same-strand peak on it.
  negatives   (a) cross-RBP: a window bound by some RBP in a cell line is a
              supervised NEGATIVE for every other RBP assayed in that cell line
              that has no peak within 200 nt. The RNA was there to be bound
              and was not.
              (b) flank: for each positive, a window 300..3000 nt away on the
              same strand with no peak from any RBP within 100 nt. Transcribed
              neighborhood, unbound.
  mask        an RBP is unsupervised on a window when it has a peak nearby but
              not on it (ambiguous), or was not assayed in a cell line where
              the window shows binding (unknown).
  split       bajasplice's chromosome split (test chr1/3/5/7/9, val chr2/4), so
              BajaSplice and BajaCLIP hold out the same chromosomes.

Window size, encoding and sphere features are unchanged, so the trained
checkpoint loads through bajasplice.bajaclip like the current ones.

    cd ~/ml/rbp-splice
    python scripts/bajaclip_v2_prepare.py
    python scripts/bajaclip_v2_train.py

v3 (same rows and labels, 200 nt of sequence around each 64 nt core):

    python scripts/bajaclip_v2_prepare.py --context 200 --out out_bajaclip_v3/dataset.npz
    python scripts/bajaclip_v2_train.py --dataset out_bajaclip_v3/dataset.npz \
        --out out_bajaclip_v3/bajaclip_v3.pt
"""
from __future__ import annotations

import argparse
import json
import os
from multiprocessing import Pool

import numpy as np
import pandas as pd

WIN = 64
NEAR = 200          # a peak this close but not overlapping = ambiguous
CLEAR = 100         # flank negatives keep this far from every peak
SPLIT = {"train": 0, "val": 1, "test": 2}
_MOTIFS = None


def read_peaks(path, min_l2fc, min_logp, max_peaks):
    p = pd.read_csv(path, sep="\t", header=None, usecols=[0, 1, 2, 5, 6, 7],
                    names=["chrom", "start", "end", "strand", "l2fc", "logp"], comment="#")
    p = p[(p["l2fc"] >= min_l2fc) & (p["logp"] >= min_logp)]
    return p.nlargest(max_peaks, "l2fc") if len(p) > max_peaks else p


class PeakIndex:
    """Sorted starts/ends per (chrom, strand) for interval-overlap queries."""

    def __init__(self, peaks):
        self.idx = {k: (np.sort(g["start"].values), np.sort(g["end"].values))
                    for k, g in peaks.groupby(["chrom", "strand"])}

    def hits(self, groups, qs, qe, pad=0):
        """bool per query: any peak overlapping [qs - pad, qe + pad)."""
        out = np.zeros(len(qs), dtype=bool)
        for key, (starts, ends) in self.idx.items():
            w = groups.get(key)
            if w is None:
                continue
            cnt = (np.searchsorted(starts, qe[w] + pad, "left")
                   - np.searchsorted(ends, qs[w] - pad, "right"))
            out[w] = cnt > 0
        return out


def group_windows(chrom, strand):
    d = pd.DataFrame({"c": chrom, "s": strand, "i": np.arange(len(chrom))})
    return {k: v.values for k, v in d.groupby(["c", "s"])["i"]}


def _init(motifs):
    global _MOTIFS
    _MOTIFS = motifs


def _sphere(seq):
    from bajasplice import bajaclip as bc
    return bc.sphere_features(seq, _MOTIFS)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--manifest", default="out_eclip/eclip_manifest.tsv")
    ap.add_argument("--out", default="out_bajaclip_v2/dataset.npz")
    ap.add_argument("--init-model", default="lowfdr",
                    help="existing checkpoint to take the sphere motif list from")
    ap.add_argument("--context", type=int, default=WIN,
                    help="nt of sequence the model sees. Labels are always defined on the "
                         "central 64 nt, so a wider context changes the input, not the rows "
                         "or labels: results stay comparable with the 64 nt model")
    ap.add_argument("--cell-lines", nargs="+", default=["K562", "HepG2"])
    ap.add_argument("--min-l2fc", type=float, default=3.0)
    ap.add_argument("--min-logp", type=float, default=3.0)
    ap.add_argument("--max-peaks", type=int, default=20000, help="per eCLIP experiment")
    ap.add_argument("--min-train-pos", type=int, default=100,
                    help="drop RBPs with fewer positive training windows")
    ap.add_argument("--flank-per-positive", type=float, default=1.0)
    ap.add_argument("--workers", type=int, default=10)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)

    from bajasplice import bajaclip as bc
    from bajasplice.config import split_of, MAIN_CHROMS
    from bajasplice.genome import GenomeReader, codes_to_str

    man = pd.read_csv(a.manifest, sep="\t")
    man = man[man["cell_line"].isin(a.cell_lines)].reset_index(drop=True)
    rbps = sorted(man["rbp"].unique())
    r_of = {r: i for i, r in enumerate(rbps)}
    cells = list(a.cell_lines)
    print(f"{len(man)} eCLIP experiments, {len(rbps)} RBPs, cell lines {cells}")

    # ---- positive windows
    files, pos = [], []
    for fi, row in man.iterrows():
        p = read_peaks(row["path"], a.min_l2fc, a.min_logp, a.max_peaks)
        p = p[p["chrom"].isin(MAIN_CHROMS) & p["strand"].isin(["+", "-"])]
        files.append(p)
        mid = (p["start"].values + p["end"].values) // 2
        pos.append(pd.DataFrame({"chrom": p["chrom"].values, "strand": p["strand"].values,
                                 "start": mid - WIN // 2, "cell": cells.index(row["cell_line"])}))
    pos = pd.concat(pos, ignore_index=True)
    # the same window can come from several experiments; keep one row per
    # (window, cell line) so each cell line's evidence survives
    pos = pos.drop_duplicates(["chrom", "strand", "start", "cell"]).reset_index(drop=True)
    print(f"{len(pos):,} positive windows")

    # ---- flank negatives: near a positive, clear of every peak
    every = PeakIndex(pd.concat(files, ignore_index=True))
    n_fl = int(len(pos) * a.flank_per_positive)
    src = pos.iloc[rng.integers(0, len(pos), n_fl * 3)].reset_index(drop=True)
    off = rng.integers(300, 3000, len(src)) * rng.choice([-1, 1], len(src))
    cand = pd.DataFrame({"chrom": src["chrom"], "strand": src["strand"],
                         "start": src["start"].values + off, "cell": src["cell"]})
    cand = cand[cand["start"] > 1000].reset_index(drop=True)
    g = group_windows(cand["chrom"].values, cand["strand"].values)
    cs = cand["start"].values
    clear = ~every.hits(g, cs, cs + WIN, pad=CLEAR)
    flank = cand[clear].drop_duplicates(["chrom", "strand", "start"]).head(n_fl)
    print(f"{len(flank):,} flank negatives ({clear.mean():.0%} of candidates were clear)")

    win = pd.concat([pos.assign(bg=False), flank.assign(bg=True)], ignore_index=True)
    n, R = len(win), len(rbps)
    chrom, strand, ws = win["chrom"].values, win["strand"].values, win["start"].values
    groups = group_windows(chrom, strand)

    # ---- labels and mask
    Y = np.zeros((n, R), dtype=bool)       # peak on the window
    N = np.zeros((n, R), dtype=bool)       # peak within NEAR of the window
    E = np.zeros((n, len(cells)), dtype=bool)   # binding evidence in this cell line
    assayed = np.zeros((len(cells), R), dtype=bool)
    E[np.arange(n), win["cell"].values] = True
    for (fi, row), p in zip(man.iterrows(), files):
        ix = PeakIndex(p)
        r, c = r_of[row["rbp"]], cells.index(row["cell_line"])
        on = ix.hits(groups, ws, ws + WIN)
        near = ix.hits(groups, ws, ws + WIN, pad=NEAR)
        Y[:, r] |= on
        N[:, r] |= near
        E[:, c] |= near
        assayed[c, r] = True
    M = np.zeros((n, R), dtype=bool)
    for c in range(len(cells)):
        M |= E[:, c][:, None] & assayed[c][None, :]
    M &= ~(N & ~Y)        # near but not on: ambiguous
    M |= Y
    del N

    split = np.array([SPLIT[split_of(c)] for c in chrom], dtype=np.uint8)
    keep = Y[split == 0].sum(0) >= a.min_train_pos
    dropped = [r for r, k in zip(rbps, keep) if not k]
    rbps = [r for r, k in zip(rbps, keep) if k]
    Y, M = Y[:, keep], M[:, keep]
    print(f"{len(rbps)} RBPs kept; dropped for < {a.min_train_pos} training positives: "
          f"{', '.join(dropped) or 'none'}")
    # a positive window whose only RBPs were dropped is no longer a positive
    live = win["bg"].values | Y.any(1)
    win, Y, M, split = win[live].reset_index(drop=True), Y[live], M[live], split[live]
    chrom, strand, ws = win["chrom"].values, win["strand"].values, win["start"].values
    n = len(win)

    # ---- sequence, in transcript orientation
    genome = GenomeReader()
    assert a.context >= WIN and (a.context - WIN) % 2 == 0, "--context must be 64 + an even number"
    pad = (a.context - WIN) // 2
    X = np.full((n, a.context), 4, dtype=np.uint8)
    seqs = []
    for i in range(n):
        codes = genome.codes(chrom[i], int(ws[i]) + 1 - pad, int(ws[i]) + WIN + pad, strand[i])
        X[i] = np.where(codes == 0, 4, codes - 1)          # A C G T N = 0 1 2 3 4
        seqs.append(codes_to_str(codes))
        if (i + 1) % 200000 == 0:
            print(f"  fetched {i + 1:,}/{n:,} sequences", flush=True)
    ok = (X != 4).mean(1) >= 0.9
    print(f"{(~ok).sum():,} windows dropped for N content")

    _, _, max_len, _, motifs = bc.load(a.init_model, "cpu")
    assert np.array_equal(np.asarray(bc.encode(seqs[0], a.context)), X[0].astype(np.int64)), \
        "sequence encoding here does not match bajasplice.bajaclip.encode"
    print(f"sphere features for {n:,} windows ({len(motifs):,} motifs) ...", flush=True)
    with Pool(a.workers, initializer=_init, initargs=(motifs,)) as pool:
        S = np.asarray(pool.map(_sphere, seqs, chunksize=2000), dtype=np.float32)

    bg = win["bg"].values
    np.savez_compressed(a.out, X=X[ok], S=S[ok], Y=Y[ok], M=M[ok], split=split[ok], bg=bg[ok],
                        chrom=np.asarray(chrom[ok], dtype="U"), start=ws[ok],
                        strand=np.asarray(strand[ok], dtype="U"),
                        proteins=np.array(rbps))
    Y, M, split, bg = Y[ok], M[ok], split[ok], bg[ok]
    cross = (M & ~Y)[~bg].sum(1)
    qc = {"n_windows": int(ok.sum()), "n_positive_windows": int((~bg).sum()),
          "n_flank_negatives": int(bg.sum()), "n_rbps": len(rbps), "dropped_rbps": dropped,
          "context_nt": int(a.context),
          "rows_by_split": {k: int((split == v).sum()) for k, v in SPLIT.items()},
          "minus_strand_fraction": float((strand[ok] == "-").mean()),
          "mean_rbps_per_positive_window": float(Y[~bg].sum(1).mean()),
          "median_cross_rbp_negatives_per_positive_window": float(np.median(cross)),
          "median_train_positives_per_rbp": float(np.median(Y[split == 0].sum(0)))}
    with open(os.path.splitext(a.out)[0] + "_qc.json", "w") as fh:
        json.dump(qc, fh, indent=2)
    print(json.dumps(qc, indent=2))


if __name__ == "__main__":
    main()

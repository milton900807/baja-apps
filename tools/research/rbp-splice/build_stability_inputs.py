#!/usr/bin/env python
"""Build the three input tables for exon_rbp_stability.py from real data.

    exons.tsv       one cassette exon per row. stability = logit of the median
                    control PSI across the ENCODE knockdown experiments (a
                    measured baseline inclusion in K562/HepG2, not a model
                    output), plus covariates: BajaSplice acceptor and donor
                    scores, exon length, flanking intron lengths, GC.
    occupancy.tsv   BajaCLIP predicted occupancy per exon, RBP and region
                    (up_intron, exon, down_intron), as the mean LOGIT over 64 nt
                    windows. Logit, because the probabilities saturate on
                    genomic windows.
    knockdown.tsv   measured dPSI per (RBP, exon) from the same ENCODE matrix,
                    for RBPs that BajaCLIP also has a channel for. Used only to
                    validate the fitted directions.

Regions are in transcript orientation. GenomeReader reverse-complements minus
strand requests, so index FLANK of the fetched string is always the first exon
base and lower indices are always the upstream intron.

    up_intron     the 288 nt before the acceptor (15 windows, stride 16)
    exon          windows tiled across the exon (one centered window if < 64 nt)
    down_intron   the 288 nt after the donor

Run in WSL, where bajasplice, bajaclip and the GPU are:

    cd ~/ml/rbp-splice
    python scripts/build_stability_inputs.py --model lowfdr --out-dir out_stability
    python scripts/exon_rbp_stability.py fit \
        --exons out_stability/exons.tsv --occupancy out_stability/occupancy.tsv \
        --knockdown out_stability/knockdown.tsv --remove-shared \
        --out out_stability/model

--dry-run writes exons.tsv (without sequence covariates) and knockdown.tsv
only; it needs no genome, torch or bajaclip.
"""
from __future__ import annotations

import argparse
import os
import sys

import numpy as np
import pandas as pd

HALF = 32
WIN = 2 * HALF
FLANK = 288
STEP = 16
REGIONS = ("up_intron", "exon", "down_intron")
PSI_BINS = [0.0, 0.2, 0.4, 0.6, 0.8, 1.0000001]


# ------------------------------------------------------------- exon table
def build_exons(in_dir, min_reads, min_exps, max_exons, cell_line, seed):
    ev = pd.read_csv(os.path.join(in_dir, "rmats_events.tsv.gz"), sep="\t")
    exps = pd.read_csv(os.path.join(in_dir, "rmats_experiments.tsv"), sep="\t")
    z = np.load(os.path.join(in_dir, "rmats_long.npz"))
    e_idx, x_idx = z["event_idx"], z["exp_idx"]
    ijc2, sjc2 = z["ijc2"].astype(np.float32), z["sjc2"].astype(np.float32)
    ok = (ijc2 + sjc2) >= min_reads
    if cell_line:
        ok &= (exps["cell_line"].values == cell_line)[x_idx]
    psi = ijc2 / np.maximum(ijc2 + 2 * sjc2, 1e-9)

    g = pd.DataFrame({"e": e_idx[ok], "psi": psi[ok]}).groupby("e")["psi"]
    stat = pd.DataFrame({"psi": g.median(), "n_exps": g.size()})
    ev = ev.join(stat, how="inner")
    ev = ev[ev["lifted"].astype(str).eq("True") & (ev["n_exps"] >= min_exps)].copy()
    for c in ("a_start_38", "a_end_38", "c1_end_38", "c2_start_38"):
        ev[c] = ev[c].astype(np.int64)

    # one row per exon: the same exon appears with several flank pairs
    ev["event_idx"] = ev.index
    ev = (ev.sort_values("n_exps", ascending=False)
            .drop_duplicates(["chr", "strand", "a_start_38", "a_end_38"]))

    # constitutive exons dominate; sample evenly across PSI so the model sees
    # the whole range rather than mostly PSI > 0.95
    rng = np.random.default_rng(seed)
    ev["psi_bin"] = np.digitize(ev["psi"], PSI_BINS[1:-1])
    per = max_exons // (len(PSI_BINS) - 1)
    keep = [d.index if len(d) <= per else rng.choice(d.index, per, replace=False)
            for _, d in ev.groupby("psi_bin")]
    ev = ev.loc[np.concatenate(keep)].sort_values(["chr", "a_start_38"])

    plus = ev["strand"].eq("+")
    gap_lo = ev["a_start_38"] - ev["c1_end_38"] - 1      # genomic-left intron
    gap_hi = ev["c2_start_38"] - ev["a_end_38"] - 1      # genomic-right intron
    gene = ev["gene_nmd"].astype(object) if "gene_nmd" in ev else pd.Series(None, index=ev.index)
    locus = ev["chr"] + ":" + (ev["a_start_38"] // 100_000).astype(str)
    out = pd.DataFrame({
        "exon_id": ev["chr"] + ":" + ev["a_start_38"].astype(str) + "-"
                   + ev["a_end_38"].astype(str) + ":" + ev["strand"],
        "chrom": ev["chr"], "start": ev["a_start_38"], "end": ev["a_end_38"],
        "strand": ev["strand"],
        "gene": gene.where(gene.notna(), locus),
        "stability": np.log(np.clip(ev["psi"], 0.01, 0.99) / (1 - np.clip(ev["psi"], 0.01, 0.99))),
        "log_exon_len": np.log10(ev["a_end_38"] - ev["a_start_38"] + 1),
        "log_up_intron": np.log10(np.where(plus, gap_lo, gap_hi).clip(1)),
        "log_down_intron": np.log10(np.where(plus, gap_hi, gap_lo).clip(1)),
    })
    out.index = ev["event_idx"].values
    print(f"{len(out):,} exons; control PSI bins: "
          f"{ev['psi_bin'].value_counts().sort_index().tolist()}")
    return out, exps, z


def build_knockdown(exons, exps, z, rbps, min_reads):
    e_idx, x_idx = z["event_idx"], z["exp_idx"]
    cov = ((z["ijc1"] + z["sjc1"]) >= min_reads) & ((z["ijc2"] + z["sjc2"]) >= min_reads)
    target = exps["target"].values
    want = np.isin(target, list(rbps)) if rbps is not None else np.ones(len(exps), bool)
    m = cov & want[x_idx] & np.isin(e_idx, exons.index.values) & np.isfinite(z["dpsi"])
    kd = pd.DataFrame({"rbp": target[x_idx[m]],
                       "exon_id": exons["exon_id"].reindex(e_idx[m]).values,
                       "dpsi": z["dpsi"][m]})
    kd = kd.groupby(["rbp", "exon_id"], as_index=False)["dpsi"].mean()
    print(f"knockdown: {len(kd):,} (RBP, exon) pairs over {kd['rbp'].nunique()} RBPs")
    return kd


# ------------------------------------------------------------ occupancy
def window_starts(exon_len):
    """Start indices into the transcript-oriented string, per region."""
    up = list(range(0, FLANK - WIN + 1, STEP))                       # fully intronic
    if exon_len >= WIN:
        ex = list(range(FLANK, FLANK + exon_len - WIN + 1, STEP))
        if len(ex) > 12:
            ex = [ex[i] for i in np.linspace(0, len(ex) - 1, 12).astype(int)]
    else:
        ex = [FLANK + exon_len // 2 - HALF]
    d0 = FLANK + exon_len
    down = list(range(d0, d0 + FLANK - WIN + 1, STEP))
    return {"up_intron": up, "exon": ex, "down_intron": down}


def gc(s):
    n = sum(s.count(b) for b in "ACGT")
    return (s.count("G") + s.count("C")) / n if n else np.nan


def scan_occupancy(exons, score_fn, n_rbp, genome, codes_to_str, chunk=400):
    occ = np.zeros((len(exons), len(REGIONS), n_rbp), dtype=np.float32)
    gcs = np.zeros((len(exons), 3), dtype=np.float32)
    rows = list(exons[["chrom", "start", "end", "strand"]].itertuples(index=False))
    for lo in range(0, len(rows), chunk):
        wins, owner, region = [], [], []
        for i in range(lo, min(len(rows), lo + chunk)):
            chrom, s, e, strand = rows[i]
            L = e - s + 1
            seq = codes_to_str(genome.codes(chrom, s - FLANK, e + FLANK, strand))
            gcs[i] = gc(seq[FLANK:FLANK + L]), gc(seq[:FLANK]), gc(seq[FLANK + L:])
            for r, starts in enumerate(window_starts(L).values()):
                for st in starts:
                    wins.append(seq[st:st + WIN])
                    owner.append(i)
                    region.append(r)
        P = np.clip(score_fn(wins), 1e-6, 1 - 1e-6)
        logit = np.log(P / (1 - P))
        owner, region = np.array(owner), np.array(region)
        for r in range(len(REGIONS)):
            m = region == r
            cnt = np.bincount(owner[m] - lo, minlength=min(chunk, len(rows) - lo))
            acc = np.zeros((len(cnt), n_rbp), dtype=np.float64)
            np.add.at(acc, owner[m] - lo, logit[m])
            occ[lo:lo + len(cnt), r] = acc / np.maximum(cnt, 1)[:, None]
        print(f"  BajaCLIP scored {min(len(rows), lo + chunk):,}/{len(rows):,} exons", flush=True)
    return occ, gcs


def splice_site_scores(exons, genome):
    """BajaSplice (SpliceNet) acceptor and donor probability at the exon's own
    sites. Takes the max within 2 nt, so it does not depend on whether the
    model labels the first exon base or the last intron base."""
    from bajasplice.scan import load_splicenet, scan_region
    model, context, device = load_splicenet()
    acc_s, don_s = np.zeros(len(exons), np.float32), np.zeros(len(exons), np.float32)
    rows = list(exons[["chrom", "start", "end", "strand"]].itertuples(index=False))
    for i, (chrom, s, e, strand) in enumerate(rows):
        a_pos, d_pos = (s, e) if strand == "+" else (e, s)
        acc, _ = scan_region(model, context, chrom, a_pos - 2, a_pos + 2, strand,
                             device, genome=genome)
        _, don = scan_region(model, context, chrom, d_pos - 2, d_pos + 2, strand,
                             device, genome=genome)
        acc_s[i], don_s[i] = acc.max(), don.max()
        if (i + 1) % 2000 == 0:
            print(f"  BajaSplice scored {i + 1:,}/{len(rows):,} exons", flush=True)
    eps = 1e-5
    lg = lambda p: np.log(np.clip(p, eps, 1 - eps) / (1 - np.clip(p, eps, 1 - eps)))
    return lg(acc_s), lg(don_s)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--in-dir", default="out_nmd")
    ap.add_argument("--out-dir", default="out_stability")
    ap.add_argument("--model", default="lowfdr")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--max-exons", type=int, default=20000)
    ap.add_argument("--min-reads", type=int, default=20)
    ap.add_argument("--min-exps", type=int, default=20,
                    help="experiments in which the control covers the exon")
    ap.add_argument("--cell-line", default=None, help="K562 or HepG2; default both")
    ap.add_argument("--reliable-only", action="store_true",
                    help="keep only BajaCLIP channels in the reliable set")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)

    exons, exps, z = build_exons(a.in_dir, a.min_reads, a.min_exps, a.max_exons,
                                 a.cell_line, a.seed)

    if a.dry_run:
        exons.drop(columns=["start", "end", "strand"]).to_csv(
            os.path.join(a.out_dir, "exons.tsv"), sep="\t", index=False, float_format="%.5g")
        build_knockdown(exons, exps, z, None, 10).to_csv(
            os.path.join(a.out_dir, "knockdown.tsv"), sep="\t", index=False, float_format="%.4g")
        print("dry run: no occupancy, no sequence covariates")
        return

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from cryptic_binding import get_scorer, resolve_device
    from bajasplice.genome import GenomeReader, codes_to_str

    genome = GenomeReader()
    score_fn, proteins, reliable = get_scorer(a.model, resolve_device(a.device))
    keep = [i for i, p in enumerate(proteins) if (p in reliable or not a.reliable_only)]
    proteins = [proteins[i] for i in keep]
    print(f"BajaCLIP model {a.model}: {len(proteins)} channels")

    occ, gcs = scan_occupancy(exons, lambda w: score_fn(w)[:, keep], len(proteins),
                              genome, codes_to_str)
    exons["gc_exon"], exons["gc_up"], exons["gc_down"] = gcs.T
    try:
        exons["acceptor_score"], exons["donor_score"] = splice_site_scores(exons, genome)
    except Exception as err:  # keep going, but say so loudly
        print(f"WARNING: BajaSplice site scores unavailable ({err!r}). Without them, "
              f"RBP effects will absorb splice-site strength.")

    exons.drop(columns=["start", "end", "strand"]).to_csv(
        os.path.join(a.out_dir, "exons.tsv"), sep="\t", index=False, float_format="%.5g")
    wide = pd.DataFrame(occ.reshape(len(exons), -1), index=exons["exon_id"].values,
                        columns=[f"{p}|{r}" for r in REGIONS for p in proteins])
    wide.index.name = "exon_id"
    wide.to_csv(os.path.join(a.out_dir, "occupancy.tsv"), sep="\t", float_format="%.4g")
    build_knockdown(exons, exps, z, set(proteins), 10).to_csv(
        os.path.join(a.out_dir, "knockdown.tsv"), sep="\t", index=False, float_format="%.4g")
    print(f"wrote exons.tsv, occupancy.tsv, knockdown.tsv to {a.out_dir}/")


if __name__ == "__main__":
    main()

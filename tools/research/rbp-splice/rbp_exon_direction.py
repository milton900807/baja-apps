#!/usr/bin/env python
"""Which RBPs stabilize cassette exons and which destabilize them? Measured.

Uses the ENCODE knockdown rMATS matrix that rmats_assemble.py wrote. For each
knockdown experiment:

    dPSI < 0   exon is lost when the RBP is removed  -> RBP stabilizes it
    dPSI > 0   exon is gained when the RBP is removed -> RBP destabilizes it

Raw direction is confounded by headroom: an exon at control PSI 0.98 can only
go down (rmats_direction_audit.py found this for poison exons). Two controls:

  band      only events with control PSI in [lo, hi], where both signs are
            detectable.
  matched   expected fraction of negative hits given each hit's control-PSI
            decile, pooled over all 451 experiments. excess = observed minus
            expected, with a z test and BH FDR.

Also reports mean dPSI over ALL covered in-band events (no hit threshold), so
the call does not rest on the FDR cut alone.

Needs only numpy and pandas.

Usage:
    python scripts/rbp_exon_direction.py
    python scripts/rbp_exon_direction.py --band 0.2 0.8 --out-dir out_stability
"""
from __future__ import annotations

import argparse
import json
import math
import os

import numpy as np
import pandas as pd

SR = {"SRSF1", "SRSF2", "SRSF3", "SRSF4", "SRSF5", "SRSF6", "SRSF7", "SRSF9",
      "SRSF10", "SRSF11", "TRA2A", "TRA2B"}
HNRNP = {"HNRNPA1", "HNRNPA2B1", "HNRNPC", "HNRNPD", "HNRNPF", "HNRNPH1",
         "HNRNPK", "HNRNPL", "HNRNPM", "HNRNPU", "PTBP1", "PTBP2"}
CORE = ("SF3", "SNRNP", "U2AF", "PRPF", "SNRP", "SF1", "PUF60", "RBM17",
        "SMNDC1", "CDC40", "EFTUD2", "BUD13", "AQR", "XAB2", "SART3", "CRNKL1")


def bh(p):
    p = np.asarray(p, float)
    o = np.argsort(p)
    q = p[o] * len(p) / np.arange(1, len(p) + 1)
    q = np.minimum.accumulate(q[::-1])[::-1]
    out = np.empty_like(q)
    out[o] = np.clip(q, 0, 1)
    return out


def two_sided(z):
    return math.erfc(abs(z) / math.sqrt(2))


def klass(t):
    if t in SR:
        return "SR"
    if t in HNRNP:
        return "hnRNP"
    if t.startswith(CORE):
        return "core"
    return "other"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in-dir", default="out_nmd")
    ap.add_argument("--out-dir", default="out_stability")
    ap.add_argument("--min-reads", type=int, default=10)
    ap.add_argument("--fdr", type=float, default=0.05)
    ap.add_argument("--dpsi", type=float, default=0.1)
    ap.add_argument("--band", type=float, nargs=2, default=[0.2, 0.8])
    ap.add_argument("--min-hits", type=int, default=30)
    a = ap.parse_args()

    z = np.load(os.path.join(a.in_dir, "rmats_long.npz"))
    exps = pd.read_csv(os.path.join(a.in_dir, "rmats_experiments.tsv"), sep="\t")
    exp = z["exp_idx"]
    dpsi = z["dpsi"]
    ijc2, sjc2 = z["ijc2"].astype(np.float32), z["sjc2"].astype(np.float32)
    cov = ((z["ijc1"] + z["sjc1"]) >= a.min_reads) & ((ijc2 + sjc2) >= a.min_reads)
    den = ijc2 + 2 * sjc2
    psi = np.where(den > 0, ijc2 / np.maximum(den, 1e-9), np.nan).astype(np.float32)
    ok = cov & np.isfinite(psi) & np.isfinite(dpsi)
    hit = ok & (z["fdr"] < a.fdr) & (np.abs(dpsi) >= a.dpsi)
    band = ok & (psi >= a.band[0]) & (psi <= a.band[1])
    del ijc2, sjc2, den

    # pooled P(negative | control-PSI decile) over all hits
    edges = np.quantile(psi[hit], np.linspace(0, 1, 11))[1:-1]
    dec = np.digitize(psi, edges)
    neg = dpsi < 0
    p_neg = np.array([neg[hit & (dec == d)].mean() for d in range(10)])
    print("pooled P(dPSI<0 | hit) by control-PSI decile:",
          np.round(p_neg, 3).tolist())

    n_exp = len(exps)
    cnt = lambda m: np.bincount(exp[m], minlength=n_exp).astype(float)
    n_hit, n_down = cnt(hit), cnt(hit & neg)
    exp_down = np.bincount(exp[hit], weights=p_neg[dec[hit]], minlength=n_exp)
    var_down = np.bincount(exp[hit], weights=(p_neg * (1 - p_neg))[dec[hit]],
                           minlength=n_exp)
    hb = hit & band
    nb_hit, nb_down = cnt(hb), cnt(hb & neg)
    nb_all = cnt(band)
    sum_b = np.bincount(exp[band], weights=dpsi[band], minlength=n_exp)
    sq_b = np.bincount(exp[band], weights=dpsi[band].astype(np.float64) ** 2,
                       minlength=n_exp)
    mean_b = sum_b / np.maximum(nb_all, 1)
    se_b = np.sqrt(np.maximum(sq_b / np.maximum(nb_all, 1) - mean_b ** 2, 0)
                   / np.maximum(nb_all, 1))

    d = exps[["experiment", "target", "cell_line"]].copy()
    d["n_covered"] = cnt(ok).astype(int)
    d["n_hits"] = n_hit.astype(int)
    d["frac_down"] = n_down / np.maximum(n_hit, 1)
    d["expected_frac_down"] = exp_down / np.maximum(n_hit, 1)
    d["excess_down"] = d["frac_down"] - d["expected_frac_down"]
    zs = (n_down - exp_down) / np.sqrt(np.maximum(var_down, 1e-9))
    d["z"] = zs
    d["p"] = [two_sided(v) for v in zs]
    d["n_hits_band"] = nb_hit.astype(int)
    d["frac_down_band"] = nb_down / np.maximum(nb_hit, 1)
    d["mean_dpsi_band"] = mean_b
    d["mean_dpsi_band_z"] = mean_b / np.maximum(se_b, 1e-12)
    d["class"] = d["target"].map(klass)
    d = d[d["n_hits"] >= a.min_hits].copy()
    d["fdr"] = bh(d["p"].values)

    def call(r):
        if r["fdr"] >= 0.05:
            return "unresolved"
        # matched excess and in-band direction must agree
        if r["excess_down"] > 0 and r["frac_down_band"] > 0.5:
            return "stabilizer"
        if r["excess_down"] < 0 and r["frac_down_band"] < 0.5:
            return "destabilizer"
        return "unresolved"
    d["call"] = d.apply(call, axis=1)

    def rbp_call(c):
        s = set(c) - {"unresolved"}
        if len(s) == 2:
            return "cell-line-dependent"
        if not s:
            return "unresolved"
        return next(iter(s)) + ("" if len(set(c)) == 1 else " (one cell line)")
    g = d.groupby("target")
    rbp = pd.DataFrame({
        "class": g["class"].first(),
        "n_experiments": g.size(),
        "cell_lines": g["cell_line"].agg(lambda s: ",".join(sorted(set(s)))),
        "n_hits": g["n_hits"].sum(),
        "excess_down": g.apply(lambda x: np.average(x["excess_down"], weights=x["n_hits"])),
        "frac_down_band": g.apply(lambda x: np.average(
            x["frac_down_band"], weights=np.maximum(x["n_hits_band"], 1))),
        "mean_dpsi_band": g["mean_dpsi_band"].mean(),
        "call": g["call"].agg(rbp_call),
    }).sort_values("excess_down", ascending=False)

    os.makedirs(a.out_dir, exist_ok=True)
    d.sort_values("excess_down", ascending=False).to_csv(
        os.path.join(a.out_dir, "rbp_direction_experiments.tsv"), sep="\t",
        index=False, float_format="%.4g")
    rbp.to_csv(os.path.join(a.out_dir, "rbp_direction.tsv"), sep="\t",
               float_format="%.4g")

    both = d.pivot_table(index="target", columns="cell_line", values="excess_down").dropna()
    conc = float(np.corrcoef(both.iloc[:, 0], both.iloc[:, 1])[0, 1]) if len(both) > 5 else None
    summary = {
        "n_experiments": int(len(d)), "n_rbps": int(len(rbp)),
        "band": a.band, "pooled_p_neg_by_decile": np.round(p_neg, 4).tolist(),
        "calls": rbp["call"].value_counts().to_dict(),
        "cell_line_agreement": {"n_rbps_both": int(len(both)), "pearson_excess": conc,
                                "same_sign": float((np.sign(both.iloc[:, 0]) ==
                                                    np.sign(both.iloc[:, 1])).mean())},
        "by_class": {k: {"n": int(len(v)), "median_excess_down": float(v["excess_down"].median()),
                         "calls": v["call"].value_counts().to_dict()}
                     for k, v in rbp.groupby("class")},
    }
    with open(os.path.join(a.out_dir, "rbp_direction.json"), "w") as fh:
        json.dump(summary, fh, indent=2)
    print(json.dumps(summary, indent=2))
    cols = ["class", "cell_lines", "n_hits", "excess_down", "frac_down_band", "call"]
    print("\nTop stabilizers (exons lost on knockdown):")
    print(rbp[rbp["call"].str.startswith("stabilizer")].head(20)[cols].to_string())
    print("\nTop destabilizers (exons gained on knockdown):")
    print(rbp[rbp["call"].str.startswith("destabilizer")].iloc[::-1].head(20)[cols].to_string())


if __name__ == "__main__":
    main()

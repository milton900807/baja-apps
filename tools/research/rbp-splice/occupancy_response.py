#!/usr/bin/env python
"""One number for any occupancy table: does RBP k's occupancy at an exon say
whether that exon responds when k is knocked down, better than another RBP's
occupancy does?

For each RBP with a knockdown and a channel, and each region:

    rho[j] = Spearman( |dPSI on knockdown of k| , occupancy of channel j )

over the exons measured in that knockdown. The matched channel is j = k; the
rest are the mismatched control. Reported per RBP as the percentile of the
matched rho among the mismatched ones (0.5 = no RBP-specific information).

Runs on any wide occupancy table (exon_id, then RBP|region columns), so the
same test scores BajaCLIP lowfdr, BajaCLIP v2 and measured eCLIP peaks:

    python scripts/occupancy_response.py --occupancy out_stability/occupancy.tsv \
        --knockdown out_stability/knockdown.tsv --label lowfdr
    python scripts/occupancy_response.py --occupancy out_stability_v2/occupancy.tsv \
        --knockdown out_stability_v2/knockdown.tsv --label v2
    python scripts/occupancy_response.py --occupancy out_eclip/occupancy_eclip.tsv \
        --knockdown out_stability/knockdown.tsv --label eclip

--rbps restricts to a shared list so the three are compared on the same RBPs.

CAVEAT (Nov 2026): this test is too weak to judge a model. Measured eCLIP peaks
score 0.52 on it, against 0.79 in eclip_readout.py, because it uses 13k sampled
exons, dPSI averaged over cell lines and no significance cut. Use it only as a
quick sanity check; a number near 0.5 here is not evidence against a model.
Needs numpy and pandas only.
"""
from __future__ import annotations

import argparse
import json
import os

import numpy as np
import pandas as pd


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--occupancy", required=True)
    ap.add_argument("--knockdown", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--out-dir", default="out_response")
    ap.add_argument("--rbps", default=None, help="file with one RBP per line")
    ap.add_argument("--min-exons", type=int, default=1000)
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)

    occ = pd.read_csv(a.occupancy, sep="\t", index_col=0)
    rbp = np.array([c.split("|")[0] for c in occ.columns])
    reg = np.array([c.split("|")[1] for c in occ.columns])
    kd = pd.read_csv(a.knockdown, sep="\t")
    kd = kd[kd["exon_id"].isin(occ.index)]
    want = set(rbp) & set(kd["rbp"])
    if a.rbps:
        want &= {x.strip() for x in open(a.rbps) if x.strip()}
    regions = list(pd.unique(reg)) + ["any"]

    rows = []
    for k, d in kd.groupby("rbp"):
        if k not in want or len(d) < a.min_exons:
            continue
        O = occ.loc[d["exon_id"].values]
        resp = d["dpsi"].abs().rank().values
        resp = (resp - resp.mean()) / resp.std()
        for r in regions:
            if r == "any":       # strongest region per RBP
                names = sorted(set(rbp))
                Z = np.stack([O.loc[:, rbp == p].values.max(1) for p in names], 1)
            else:
                names = list(rbp[reg == r])
                Z = O.loc[:, reg == r].values
            if k not in names:
                continue
            R = pd.DataFrame(Z).rank().values
            sd = R.std(0)
            with np.errstate(divide="ignore", invalid="ignore"):
                rho = ((R - R.mean(0)) / sd * resp[:, None]).mean(0)
            rho[sd == 0] = np.nan
            j = names.index(k)
            others = np.delete(rho, j)
            others = others[np.isfinite(others)]
            if not np.isfinite(rho[j]) or len(others) < 10:
                continue
            rows.append({"rbp": k, "region": r, "n_exons": len(d), "rho_matched": rho[j],
                         "rho_mismatched_median": float(np.median(others)),
                         "pct_mm": float((others < rho[j]).mean()),
                         "z_mm": float((rho[j] - others.mean()) / others.std())})
    res = pd.DataFrame(rows)
    res.to_csv(os.path.join(a.out_dir, f"response_{a.label}.tsv"), sep="\t", index=False,
               float_format="%.4g")
    g = res.groupby("region")
    summary = {"label": a.label, "n_rbps": int(res["rbp"].nunique()),
               "median_pct_mm": g["pct_mm"].median().round(3).to_dict(),
               "frac_rbps_above_0.9": (g["pct_mm"].apply(lambda s: (s > 0.9).mean())).round(3).to_dict(),
               "median_rho_matched": g["rho_matched"].median().round(4).to_dict(),
               "median_rho_mismatched": g["rho_mismatched_median"].median().round(4).to_dict()}
    with open(os.path.join(a.out_dir, f"response_{a.label}.json"), "w") as fh:
        json.dump(summary, fh, indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()

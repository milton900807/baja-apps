#!/usr/bin/env python
"""Stabilize or destabilize, by region, for every RBP with a knockdown.

Reads out_predicted/predicted_readout.tsv (from predicted_readout.py) and turns
one model's direction results into a table and a figure.

The number behind every cell is the direction AUROC: among exons that respond
to the RBP's knockdown (control PSI 0.2 to 0.8), how well does the RBP's
predicted occupancy in that region separate exons that go DOWN from exons that
go up.

    above 0.5   more occupancy where the exon is lost without the RBP
                -> the RBP STABILIZES the exon where it binds
    below 0.5   more occupancy where the exon is gained without the RBP
                -> the RBP DESTABILIZES the exon where it binds

z is that AUROC against the same statistic computed with every other RBP's
channel (the mismatched control), so a call means "this RBP's occupancy, not
occupancy in general".

Calls, per RBP and region:

    replicated   |z| >= 2.5 with the same sign in both cell lines
    single       |z| >= 2.5 in one cell line, and the other (if tested) does
                 not contradict it
    conflicting  |z| >= 2.5 in one cell line, opposite sign with |z| >= 1.5 in
                 the other
    (blank)      nothing reaches 2.5

A call also needs the raw AUROC on the matching side of 0.5. Support columns
say whether measured eCLIP peaks and the other models point the same way.
`uncalled_opposite_lean` lists regions where the raw AUROC leans the other way
by 0.05 or more without reaching a call: a hint of position dependence that is
not specific enough to this RBP to claim. About 1% of tests pass |z| >= 2.5 by chance, so "single" calls with
no support are the weakest tier.

    python scripts/direction_map.py
    python scripts/direction_map.py --source bajaclip_v2
"""
from __future__ import annotations

import argparse
import os

import numpy as np
import pandas as pd

REGIONS = ["up_distal", "up_prox", "exon", "down_prox", "down_distal"]
NICE = {"up_distal": "Upstream\n300 to 1,000 nt", "up_prox": "Upstream\n0 to 300 nt",
        "exon": "Exon", "down_prox": "Downstream\n0 to 300 nt",
        "down_distal": "Downstream\n300 to 1,000 nt"}
# general splicing machinery: below 0.5 means "exons with weak sites depend on it
# most", not "it represses"
CORE = ("U2AF", "SF3", "SF1", "PRPF", "SNRNP", "SNRP", "EFTUD2", "AQR", "BUD13", "RBM22",
        "PUF60", "SMNDC1", "CDC40", "XAB2", "GPKOW", "SUGP")
BLUE, RED, MID = "#257de0", "#ec4647", "#efefef"
INK, INK2 = "#191919", "#666666"


def call_cell(d, z_call, z_conflict):
    """d: rows for one RBP/region in one source (one per cell line)."""
    d = d.dropna(subset=["direction_z_mm"])
    # z must agree with the raw AUROC: a channel that is above the others but
    # still on the wrong side of 0.5 (or the reverse) is not a direction
    strong = d[(d["direction_z_mm"].abs() >= z_call)
               & (np.sign(d["direction_z_mm"]) == np.sign(d["direction_auroc"] - 0.5))]
    if strong.empty:
        return "", 0
    sign = int(np.sign(strong["direction_z_mm"].iloc[strong["direction_z_mm"].abs().argmax()]))
    same = strong[np.sign(strong["direction_z_mm"]) == sign]
    against = d[(np.sign(d["direction_z_mm"]) == -sign) & (d["direction_z_mm"].abs() >= z_conflict)]
    if len(against):
        return "conflicting", sign
    return ("replicated" if same["cell_line"].nunique() >= 2 else "single"), sign


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--readout", default="out_predicted/predicted_readout.tsv")
    ap.add_argument("--source", default="bajaclip_v3")
    ap.add_argument("--out-dir", default="out_direction_map")
    ap.add_argument("--z", type=float, default=2.5)
    ap.add_argument("--z-conflict", type=float, default=1.5)
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)

    r = pd.read_csv(a.readout, sep="\t")
    r = r[r["region"].isin(REGIONS)]
    main_src = r[r["source"] == a.source]
    if main_src.empty:
        raise SystemExit(f"no rows for source {a.source!r}; have {sorted(r['source'].unique())}")
    others = [s for s in r["source"].unique() if s not in (a.source, "eclip")]

    rows = []
    for (rbp, reg), d in main_src.groupby(["rbp", "region"]):
        call, sign = call_cell(d, a.z, a.z_conflict)
        ok = d.dropna(subset=["direction_auroc"])
        if ok.empty:
            continue
        w = ok["n_hits_band"].clip(lower=1)
        row = {"rbp": rbp, "region": reg, "call": call,
               "direction": {1: "stabilizes", -1: "destabilizes", 0: ""}[sign],
               "auroc": float(np.average(ok["direction_auroc"], weights=w)),
               "cell_lines_tested": ",".join(sorted(ok["cell_line"])),
               **{f"auroc_{c}": v for c, v in zip(ok["cell_line"], ok["direction_auroc"])},
               **{f"z_{c}": v for c, v in zip(ok["cell_line"], ok["direction_z_mm"])},
               "responders_in_band": int(ok["n_hits_band"].sum())}
        # support: do measured peaks and the other models point the same way?
        e = r[(r["source"] == "eclip") & (r["rbp"] == rbp) & (r["region"] == reg)] \
            .dropna(subset=["direction_auroc"])
        row["eclip_auroc"] = float(e["direction_auroc"].mean()) if len(e) else np.nan
        # eCLIP is compared with the raw direction of the cell, called or not, and
        # only where both lean at least 0.05 away from 0.5
        lean = np.sign(row["auroc"] - 0.5) if abs(row["auroc"] - 0.5) >= 0.05 else 0
        ref = sign or lean
        row["eclip"] = ("" if not len(e) or not ref or abs(row["eclip_auroc"] - 0.5) < 0.05 else
                        "agrees" if np.sign(row["eclip_auroc"] - 0.5) == ref else "disagrees")
        n_sup = 0
        for s in others:
            o = r[(r["source"] == s) & (r["rbp"] == rbp) & (r["region"] == reg)]
            if sign and (np.sign(o["direction_z_mm"]) == sign).any() \
                    and (o["direction_z_mm"].abs() >= 2.0).any():
                n_sup += 1
        row["other_models_agree"] = f"{n_sup}/{len(others)}" if sign else ""
        row["core_splicing_factor"] = rbp.startswith(CORE)
        rows.append(row)
    cells = pd.DataFrame(rows)
    cells["region"] = pd.Categorical(cells["region"], REGIONS, ordered=True)
    cells = cells.sort_values(["rbp", "region"])
    cells.to_csv(os.path.join(a.out_dir, f"direction_map_{a.source}.tsv"), sep="\t", index=False,
                 float_format="%.3f")

    # ---- one line per RBP
    def summarize(d):
        good = d[d["call"].isin(["replicated", "single"])]
        dirs = set(good["direction"])
        where = lambda k: ", ".join(f"{g}{'*' if c == 'replicated' else ''}" for g, c in
                                    zip(good.loc[good["direction"] == k, "region"],
                                        good.loc[good["direction"] == k, "call"]))
        overall = ("position-dependent" if len(dirs) == 2 else
                   "stabilizer" if dirs == {"stabilizes"} else
                   "destabilizer" if dirs == {"destabilizes"} else
                   "conflicting" if (d["call"] == "conflicting").any() else "unresolved")
        # regions with no call whose raw AUROC leans the other way: a hint of
        # position dependence that is not RBP-specific enough to call
        opp = d[(d["call"] == "") & (len(dirs) == 1)]
        if len(dirs) == 1:
            want = -1 if dirs == {"stabilizes"} else 1
            opp = opp[np.sign(opp["auroc"] - 0.5).eq(want) & ((opp["auroc"] - 0.5).abs() >= 0.05)]
        hint = ", ".join(f"{g} ({v:.2f}{', eCLIP agrees' if e == 'agrees' else ''})"
                         for g, v, e in zip(opp["region"], opp["auroc"], opp["eclip"]))
        return pd.Series({"overall": overall, "replicated": bool((good["call"] == "replicated").any()),
                          "uncalled_opposite_lean": hint,
                          "stabilizes_at": where("stabilizes"),
                          "destabilizes_at": where("destabilizes"),
                          "eclip_agrees": int((good["eclip"] == "agrees").sum()),
                          "eclip_disagrees": int((good["eclip"] == "disagrees").sum()),
                          "core_splicing_factor": bool(d["core_splicing_factor"].iloc[0]),
                          "mean_auroc": float(d["auroc"].mean())})
    summ = cells.groupby("rbp").apply(summarize)
    order = {"position-dependent": 0, "stabilizer": 1, "destabilizer": 2, "conflicting": 3,
             "unresolved": 4}
    summ["n_calls"] = cells[cells["call"].isin(["replicated", "single"])].groupby("rbp").size() \
        .reindex(summ.index).fillna(0).astype(int)
    summ = summ.sort_values(["overall", "replicated", "n_calls", "mean_auroc"],
                            key=lambda s: s.map(order) if s.name == "overall" else s,
                            ascending=[True, False, False, True])
    summ.to_csv(os.path.join(a.out_dir, f"rbp_direction_summary_{a.source}.tsv"), sep="\t",
                float_format="%.3f")
    n_tests = int(main_src["direction_z_mm"].notna().sum())
    n_pass = int((main_src["direction_z_mm"].abs() >= a.z).sum())
    print(f"{a.source}: {summ.shape[0]} RBPs, {n_tests} tests, {n_pass} beyond {a.z} SD "
          f"(about {0.0124 * n_tests:.0f} expected by chance)")
    print(summ["overall"].value_counts().to_string())
    print(summ[summ["overall"] != "unresolved"].drop(columns="mean_auroc").to_string())

    # ---- figure: RBPs with a call, regions in transcript order
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        from matplotlib.colors import LinearSegmentedColormap, TwoSlopeNorm
        from matplotlib.lines import Line2D
    except ImportError:
        return
    show = summ[summ["overall"].isin(["position-dependent", "stabilizer", "destabilizer"])]
    if show.empty:
        return
    blocks = [("Position-dependent", show.index[show["overall"] == "position-dependent"]),
              ("Stabilizers", show.index[show["overall"] == "stabilizer"]),
              ("Destabilizers", show.index[show["overall"] == "destabilizer"])]
    names, gaps = [], []
    for title, idx in blocks:
        if len(idx):
            gaps.append((len(names), title))
            names += list(idx)
    M = cells.pivot(index="rbp", columns="region", values="auroc").reindex(index=names,
                                                                           columns=REGIONS)
    Cc = cells.pivot(index="rbp", columns="region", values="call").reindex(index=names,
                                                                          columns=REGIONS)
    Ec = cells.pivot(index="rbp", columns="region", values="eclip").reindex(index=names,
                                                                           columns=REGIONS)
    nresp = cells.groupby("rbp")["responders_in_band"].max()
    cmap = LinearSegmentedColormap.from_list("div", [RED, MID, BLUE])
    cmap.set_bad("#ffffff")
    lim = max(0.12, float(np.nanmax(np.abs(M.values - 0.5))))
    norm = TwoSlopeNorm(vmin=0.5 - lim, vcenter=0.5, vmax=0.5 + lim)

    # leave a blank row before each block for its title
    ypos, y = {}, 0
    starts = {i: t for i, t in gaps}
    for i, nme in enumerate(names):
        if i in starts:
            y += 1
        ypos[nme] = y
        y += 1
    H = y
    fig, ax = plt.subplots(figsize=(8.6, 0.30 * H + 2.3))
    for nme in names:
        for j, reg in enumerate(REGIONS):
            v = M.loc[nme, reg]
            if not np.isfinite(v):
                continue
            ax.add_patch(plt.Rectangle((j + 0.03, ypos[nme] + 0.06), 0.94, 0.88,
                                       facecolor=cmap(norm(v)), edgecolor="none"))
            c = Cc.loc[nme, reg]
            ink = INK            # one ink everywhere, so a marker means the same on any cell
            if c == "replicated":
                ax.plot(j + 0.5, ypos[nme] + 0.5, "o", ms=6.5, color=ink, mec=ink)
            elif c == "single":
                ax.plot(j + 0.5, ypos[nme] + 0.5, "o", ms=6.5, mfc="none", mec=ink, mew=1.4)
            elif c == "conflicting":
                ax.text(j + 0.5, ypos[nme] + 0.5, "?", ha="center", va="center", color=ink,
                        fontsize=9)
            if Ec.loc[nme, reg] == "agrees":
                ax.text(j + 0.86, ypos[nme] + 0.3, "e", ha="center", va="center", color=ink,
                        fontsize=7.5, fontweight="bold")
        tag = " (core)" if summ.loc[nme, "core_splicing_factor"] else ""
        ax.text(-0.62, ypos[nme] + 0.5, nme + tag, ha="right", va="center", fontsize=8.5,
                color=INK)
        ax.text(-0.12, ypos[nme] + 0.5, f"{int(nresp[nme]):,}", ha="right", va="center",
                fontsize=8, color=INK2)
    for i, t in gaps:
        ax.text(-0.62, ypos[names[i]] - 0.45, t, ha="right", va="center", fontsize=8.5,
                color=INK2, fontweight="bold")
    ax.text(-0.12, -0.62, "responders", ha="right", va="center", fontsize=7.5, color=INK2)
    ax.set_xlim(0, len(REGIONS))
    ax.set_ylim(H, -0.2)
    ax.set_xticks(np.arange(len(REGIONS)) + 0.5, [NICE[x] for x in REGIONS], fontsize=8.5,
                  color=INK)
    ax.xaxis.tick_top()
    ax.set_yticks([])
    ax.tick_params(length=0)
    for sp in ax.spines.values():
        sp.set_visible(False)
    sm = plt.cm.ScalarMappable(norm=norm, cmap=cmap)
    cb = fig.colorbar(sm, ax=ax, fraction=0.03, pad=0.03, shrink=min(1.0, 6.0 / max(H * 0.3, 1)))
    cb.outline.set_visible(False)
    cb.set_ticks([0.5 - lim, 0.5, 0.5 + lim],
                 labels=[f"{0.5 - lim:.2f}\ndestabilizes", "0.50", f"{0.5 + lim:.2f}\nstabilizes"])
    cb.ax.tick_params(labelsize=8, length=0, colors=INK2)
    handles = [Line2D([], [], marker="o", ls="", ms=6.5, color=INK, label="replicated in both cell lines"),
               Line2D([], [], marker="o", ls="", ms=6.5, mfc="none", mec=INK, mew=1.4,
                      label="one cell line"),
               Line2D([], [], marker="$e$", ls="", ms=6, color=INK,
                      label="measured eCLIP leans the same way")]
    ax.legend(handles=handles, loc="upper center", bbox_to_anchor=(0.5, -0.01), ncol=3,
              frameon=False, fontsize=8, labelcolor=INK2, handletextpad=0.3, columnspacing=1.6)
    fig.suptitle(f"Where each RBP stabilizes or destabilizes exons ({a.source})",
                 x=0.02, ha="left", fontsize=11, color=INK, fontweight="bold")
    fig.text(0.02, 0.965 - 0.25 / fig.get_figheight(),
             "Color: raw direction AUROC from knockdown responders, cell lines pooled. Dots: the "
             "effect is specific to this RBP (2.5 SD\nbeyond other RBPs' channels). "
             "Only RBPs with a call are shown; few responders means a noisy color.", fontsize=8, color=INK2, ha="left", va="top")
    fig.tight_layout(rect=(0, 0, 1, 0.94))
    fig.savefig(os.path.join(a.out_dir, f"direction_map_{a.source}.png"), dpi=170,
                facecolor="#ffffff")


if __name__ == "__main__":
    main()

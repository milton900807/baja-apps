"""Figures. matplotlib is imported here and nowhere else, so the rest of the package runs without it.

    bajacrypt-tdp-43 calibration --plot ladder.png

How well occupancy predicts the ladder, on the exons with a measured T50. Two
panels on one y axis:

    left    measured T50 against occupancy, one dot per exon, with the
            prediction the package actually makes drawn over it: the median of
            each occupancy quartile, and its middle half as a band
    right   the same exons grouped by predicted band, so the overlap between
            bands is visible

The prediction is fitted and drawn on the same exons, which flatters it. The
cross-validated correlation is printed in the title for that reason.
"""
from __future__ import annotations

import numpy as np

INK, MUTED, GRID = "#191919", "#666666", "#e4e4e4"
DOT, FIT = "#257de0", "#191919"
CV_RHO = 0.546          # nested cross-validation, events, n = 80 (see README)
LABEL = ("UNC13A", "AARS1", "PFKP", "KALRN")

__all__ = ["plot_calibration"]


def _style(ax):
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(GRID)
    ax.tick_params(colors=MUTED, length=0, labelsize=9)
    ax.grid(axis="y", color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)


def plot_calibration(path, label=LABEL, dpi=200):
    """Write the calibration figure to `path` (png, pdf or svg by extension). Returns the summary numbers drawn."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import pandas as pd
    from .occupancy import calibration, predicted_band

    c = calibration().reset_index(drop=True)
    b = predicted_band(c.occupancy.to_numpy()).reset_index(drop=True)
    c = pd.concat([c, b], axis=1)
    rho = float(c.occupancy.rank().corr(c.T50.rank()))
    mae = float((c.T50 - c.T50_median).abs().mean())
    mae0 = float((c.T50 - c.T50.median()).abs().mean())
    floor = 1e-4                                            # occupancy runs from 0 to 0.7; zeros are drawn at the floor
    x = np.maximum(c.occupancy.to_numpy(), floor)

    fig, (ax, bx) = plt.subplots(1, 2, figsize=(10.5, 4.6), sharey=True, gridspec_kw={"width_ratios": [1.55, 1], "wspace": 0.06})
    fig.patch.set_facecolor("white")
    bands = c.groupby("T50_band").agg(lo=("occupancy", "min"), hi=("occupancy", "max"), med=("T50_median", "first"),
                                      q25=("T50_q25", "first"), q75=("T50_q75", "first"), n=("T50", "size")).sort_index()
    edges = [floor * 0.6] + [float(np.sqrt(max(bands.hi.iloc[i], floor) * max(bands.lo.iloc[i + 1], floor)))
                             for i in range(len(bands) - 1)] + [1.0]
    for i, r in enumerate(bands.itertuples()):
        ax.fill_between(edges[i:i + 2], r.q25, r.q75, color=FIT, alpha=0.07, linewidth=0)
        ax.plot(edges[i:i + 2], [r.med, r.med], color=FIT, linewidth=2, solid_capstyle="butt")
    ax.scatter(x, c.T50, s=34, color=DOT, edgecolor="white", linewidth=1.2, zorder=3)
    for g in label:
        hit = c[c.gene == g]
        if len(hit):
            k = hit.T50.idxmax()
            ax.annotate(g, (x[k], c.T50[k]), xytext=(6, 5), textcoords="offset points", fontsize=9, color=INK)
    ax.set_xscale("log")
    ax.set_xlim(edges[0], 1.0)
    ax.set_xticks([floor, 1e-3, 1e-2, 1e-1, 1])
    ax.set_xticklabels(["0 to 0.0001", "0.001", "0.01", "0.1", "1"])
    ax.set_xlabel("UG occupancy at the acceptor", color=MUTED, fontsize=10)
    ax.set_ylabel("measured T50 (% TDP-43 remaining at half release)", color=MUTED, fontsize=10)
    ax.set_ylim(0, float(c.T50.max()) * 1.08)
    ax.text(edges[0] * 1.25, bands.q75.iloc[0] - 1.2, "predicted: median of the band (line) and its middle half (shade)",
            va="top", ha="left", fontsize=8.5, color=MUTED)
    _style(ax)

    rng = np.random.default_rng(0)
    for i, (band, g) in enumerate(c.groupby("T50_band")):
        bx.scatter(i + rng.uniform(-0.16, 0.16, len(g)), g.T50, s=34, color=DOT, edgecolor="white", linewidth=1.2, zorder=3)
        bx.plot([i - 0.3, i + 0.3], [g.T50.median()] * 2, color=FIT, linewidth=2, solid_capstyle="butt", zorder=4)
    def short(v):
        return "0" if v < 5e-4 else f"{v:.1g}" if v < 0.1 else f"{v:.2f}"

    bx.set_xticks(range(len(bands)))
    bx.set_xticklabels([f"band {int(k)}\n{short(r.lo)} to {short(r.hi)}" for k, r in zip(bands.index, bands.itertuples())])
    bx.set_xlim(-0.6, len(bands) - 0.4)
    bx.set_xlabel("predicted band and its occupancy range", color=MUTED, fontsize=10)
    _style(bx)

    fig.suptitle("Occupancy separates the deep-loss exons and little else", x=0.065, y=0.99, ha="left",
                 fontsize=13, color=INK, fontweight="bold")
    fig.text(0.065, 0.905, f"{len(c)} exons with a measured T50. Rank correlation {rho:+.2f} in sample, {-CV_RHO:+.2f} cross-validated. "
                           f"Mean error {mae:.1f} points against {mae0:.1f} for a constant guess.",
             fontsize=9.5, color=MUTED, ha="left")
    fig.subplots_adjust(top=0.84, bottom=0.2, left=0.065, right=0.955)
    fig.savefig(path, dpi=dpi, facecolor="white")
    plt.close(fig)
    return {"n": int(len(c)), "rho": rho, "mae": mae, "mae_constant": mae0}

#!/usr/bin/env python3
"""
exon_rbp_stability.py

Which RBPs stabilize exons and which destabilize them?

Inputs (TSV):
  --exons      one row per exon. Required: exon_id, stability.
               Optional: chrom, gene (used to group cross-validation and the
               bootstrap), plus any numeric covariates (acceptor_score,
               donor_score, exon_len, gc, ...). All extra numeric columns are
               treated as covariates unless --covariates is given.
  --occupancy  BajaCLIP occupancy, either
               long:  exon_id, rbp, region, occupancy   (region optional)
               wide:  exon_id, then one column per feature named RBP|region
  --knockdown  optional validation table: rbp, exon_id, dpsi
               (dpsi = PSI after knockdown minus control).

"stability" is whatever exon-level score you choose: BajaSplice exon
inclusion score, measured PSI, or a perturbation robustness score. Higher
must mean more stable.

Method:
  1. Build an exon x (RBP, region) occupancy matrix; z-score it.
  2. Remove what the covariates explain from both stability and occupancy
     (Frisch-Waugh), so an RBP is not credited for splice-site strength, GC
     or exon length.
  3. Marginal test: partial correlation of each feature with stability, BH FDR.
  4. Joint model: elastic net over all features at once, so co-bound RBPs
     compete for the same signal.
  5. Group bootstrap (by gene): how often does each coefficient keep its sign?
  6. Held-out chromosomes: does occupancy predict stability beyond the
     covariates, and does a nonlinear model beat the linear one?
  (--remove-shared first strips the generic bindability component that all
   BajaCLIP channels share, so calls rest on RBP-specific occupancy.)
  7. Call each feature stabilizing / destabilizing / unresolved, and each RBP
     stabilizer / destabilizer / position-dependent / unresolved.

Usage:
  python exon_rbp_stability.py simulate --out demo
  python exon_rbp_stability.py fit --exons demo/exons.tsv \
      --occupancy demo/occupancy.tsv --knockdown demo/knockdown.tsv --out demo/results
"""
import argparse
import json
import os
import warnings

import numpy as np
import pandas as pd
from scipy import stats
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import ElasticNet, ElasticNetCV
from sklearn.model_selection import GroupKFold

warnings.filterwarnings("ignore", category=ConvergenceWarning)
SEP = "|"
L1_RATIOS = [0.2, 0.5, 0.8]


# ----------------------------------------------------------------- loading
def load_inputs(exon_path, occ_path, covariates=None, log1p=False, min_frac=0.01,
                remove_shared=False):
    ex = pd.read_csv(exon_path, sep="\t").drop_duplicates("exon_id").set_index("exon_id")
    if "stability" not in ex.columns:
        raise SystemExit("exons table needs a 'stability' column")
    ex = ex[np.isfinite(ex["stability"])]

    occ = pd.read_csv(occ_path, sep="\t")
    if {"rbp", "occupancy"} <= set(occ.columns):  # long format
        if "region" not in occ.columns:
            occ["region"] = "all"
        occ["feature"] = occ["rbp"].astype(str) + SEP + occ["region"].astype(str)
        X = occ.pivot_table(index="exon_id", columns="feature", values="occupancy",
                            aggfunc="mean")
    else:  # wide format
        X = occ.set_index("exon_id")
        X.columns = [c if SEP in c else c + SEP + "all" for c in X.columns]

    ids = ex.index.intersection(X.index)
    if len(ids) < 200:
        raise SystemExit(f"only {len(ids)} exons shared between the two tables")
    ex, X = ex.loc[ids], X.loc[ids].fillna(0.0).astype(float)

    if log1p:
        X = np.log1p(X.clip(lower=0))
    varies = (X.std() > 0) & ((X != 0).mean() >= min_frac)
    X = X.loc[:, varies]

    if covariates is None:
        skip = {"stability", "chrom", "gene", "start", "end", "strand"}
        covariates = [c for c in ex.columns
                      if c not in skip and pd.api.types.is_numeric_dtype(ex[c])]
    C = ex[covariates].astype(float)
    C = C.fillna(C.median())

    if remove_shared:
        # BajaCLIP channels share a large "generic bindability" component.
        # Per region, take the across-RBP mean of z-scored occupancy, subtract
        # it from every channel, and keep it as a covariate. What is left is
        # how much MORE this RBP is predicted to bind than RBPs in general.
        X = (X - X.mean()) / X.std()
        region = pd.Series([c.split(SEP)[1] for c in X.columns], index=X.columns)
        for reg in region.unique():
            cols = region.index[region == reg]
            if len(cols) < 3:
                continue
            shared = X[cols].mean(axis=1)
            X[cols] = X[cols].sub(shared, axis=0)
            C["shared_" + reg] = shared

    cv_group = ex["chrom"] if "chrom" in ex else (ex["gene"] if "gene" in ex else None)
    boot_group = ex["gene"] if "gene" in ex else cv_group
    if cv_group is None:
        raise SystemExit("exons table needs 'chrom' or 'gene' to group cross-validation")
    return ex["stability"].astype(float), X, C, cv_group.astype(str), boot_group.astype(str)


# ------------------------------------------------------------------- stats
def zfit(A):
    mu, sd = A.mean(0), A.std(0)
    sd = np.where(sd == 0, 1.0, sd)
    return mu, sd


def design(C):
    return np.column_stack([np.ones(len(C)), C])


def bh_fdr(p):
    p = np.asarray(p)
    order = np.argsort(p)
    q = p[order] * len(p) / np.arange(1, len(p) + 1)
    q = np.minimum.accumulate(q[::-1])[::-1]
    out = np.empty_like(q)
    out[order] = np.clip(q, 0, 1)
    return out


def marginal_tests(yr, Xr, n_cov):
    """Partial correlation of each feature with stability, given covariates."""
    n = len(yr)
    yc = yr - yr.mean()
    Xc = Xr - Xr.mean(0)
    r = (Xc.T @ yc) / (np.linalg.norm(Xc, axis=0) * np.linalg.norm(yc) + 1e-12)
    dof = n - n_cov - 2
    t = r * np.sqrt(dof / np.clip(1 - r ** 2, 1e-12, None))
    p = 2 * stats.t.sf(np.abs(t), dof)
    return r, p, bh_fdr(p)


def cross_validate(y, X, C, groups, n_splits=5, seed=0):
    """Out-of-fold predictions for: covariates only, + RBP linear, + RBP GBM."""
    groups = np.asarray(groups, dtype=str)
    n_splits = min(n_splits, len(set(groups)))
    oof = {k: np.full(len(y), np.nan) for k in ("covariates", "linear", "gbm")}
    for tr, te in GroupKFold(n_splits).split(X, y, groups):
        mu, sd = zfit(X[tr])
        Xtr, Xte = (X[tr] - mu) / sd, (X[te] - mu) / sd
        cmu, csd = zfit(C[tr]) if C.shape[1] else (0, 1)
        Ctr, Cte = design((C[tr] - cmu) / csd), design((C[te] - cmu) / csd)

        by = np.linalg.lstsq(Ctr, y[tr], rcond=None)[0]
        bx = np.linalg.lstsq(Ctr, Xtr, rcond=None)[0]
        oof["covariates"][te] = Cte @ by

        inner = min(3, len(set(groups[tr])))
        en = ElasticNetCV(l1_ratio=L1_RATIOS, max_iter=5000,
                          cv=GroupKFold(inner).split(Xtr, y[tr], groups[tr]))
        en.fit(Xtr - Ctr @ bx, y[tr] - Ctr @ by)
        oof["linear"][te] = Cte @ by + en.predict(Xte - Cte @ bx)

        gbm = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.05,
                                            max_leaf_nodes=15, random_state=seed)
        gbm.fit(np.column_stack([Ctr[:, 1:], Xtr]), y[tr])
        oof["gbm"][te] = gbm.predict(np.column_stack([Cte[:, 1:], Xte]))

    ss_tot = ((y - y.mean()) ** 2).sum()
    return {k: {"r2": float(1 - ((y - v) ** 2).sum() / ss_tot),
                "spearman": float(stats.spearmanr(y, v)[0])} for k, v in oof.items()}


def fit(args):
    y_s, X_df, C_df, cv_group, boot_group = load_inputs(
        args.exons, args.occupancy, args.covariates, args.log1p, args.min_frac,
        args.remove_shared)
    y, X, C = y_s.values, X_df.values, C_df.values
    feats = X_df.columns.to_numpy()
    n, p = X.shape
    print(f"{n} exons, {p} RBP-region features, {C.shape[1]} covariates "
          f"({', '.join(C_df.columns) or 'none'})")
    if C.shape[1] == 0:
        print("WARNING: no covariates. Effects will absorb splice-site strength, GC and length.")

    mu, sd = zfit(X)
    Z = (X - mu) / sd
    cmu, csd = zfit(C) if C.shape[1] else (0, 1)
    D = design((C - cmu) / csd)
    yr = y - D @ np.linalg.lstsq(D, y, rcond=None)[0]
    Zr = Z - D @ np.linalg.lstsq(D, Z, rcond=None)[0]

    r, pval, fdr = marginal_tests(yr, Zr, C.shape[1])

    g = np.asarray(cv_group, dtype=str)
    en = ElasticNetCV(l1_ratio=L1_RATIOS, max_iter=10000,
                      cv=GroupKFold(min(5, cv_group.nunique())).split(Zr, yr, g))
    en.fit(Zr, yr)
    coef = en.coef_
    print(f"elastic net: alpha={en.alpha_:.4g}, l1_ratio={en.l1_ratio_}, "
          f"{int((coef != 0).sum())} nonzero")

    # Group bootstrap: resample genes, refit, track coefficient sign.
    rng = np.random.default_rng(args.seed)
    codes, uniq = pd.factorize(boot_group.values)
    members = [np.flatnonzero(codes == i) for i in range(len(uniq))]
    boots = np.zeros((args.bootstraps, p))
    for b in range(args.bootstraps):
        idx = np.concatenate([members[i] for i in rng.integers(0, len(uniq), len(uniq))])
        boots[b] = ElasticNet(alpha=en.alpha_, l1_ratio=en.l1_ratio_,
                              max_iter=5000).fit(Zr[idx], yr[idx]).coef_
    same_sign = np.where(coef > 0, (boots > 0).mean(0),
                         np.where(coef < 0, (boots < 0).mean(0), 0.0))
    lo, hi = np.percentile(boots, [2.5, 97.5], axis=0)

    call = np.full(p, "unresolved", dtype=object)
    ok = (same_sign >= args.sign_threshold) & (fdr < args.fdr) & (np.sign(r) == np.sign(coef))
    call[ok & (coef > 0)] = "stabilizing"
    call[ok & (coef < 0)] = "destabilizing"

    eff = pd.DataFrame({
        "rbp": [f.split(SEP)[0] for f in feats],
        "region": [f.split(SEP)[1] for f in feats],
        "coef": coef,                 # stability change per 1 SD occupancy, joint model
        "coef_lo": lo, "coef_hi": hi,
        "sign_consistency": same_sign,
        "partial_r": r, "p": pval, "fdr": fdr,
        "call": call,
    }).sort_values("coef")

    def rbp_call(calls):
        s = set(calls) - {"unresolved"}
        if s == {"stabilizing", "destabilizing"}:
            return "position-dependent"
        return {"stabilizing": "stabilizer", "destabilizing": "destabilizer"}.get(
            next(iter(s), ""), "unresolved")

    summ = eff.groupby("rbp").agg(
        call=("call", rbp_call), net_coef=("coef", "sum"),
        strongest_region=("coef", lambda s: eff.loc[s.abs().idxmax(), "region"]),
        min_fdr=("fdr", "min")).sort_values("net_coef")

    cv = cross_validate(y, X, C, g, seed=args.seed)
    cv["rbp_gain_r2_linear"] = cv["linear"]["r2"] - cv["covariates"]["r2"]
    cv["nonlinear_gain_r2"] = cv["gbm"]["r2"] - cv["linear"]["r2"]

    os.makedirs(args.out, exist_ok=True)
    eff.to_csv(os.path.join(args.out, "rbp_region_effects.tsv"), sep="\t", index=False)
    summ.to_csv(os.path.join(args.out, "rbp_summary.tsv"), sep="\t")

    report = {"n_exons": n, "n_features": p, "covariates": list(C_df.columns),
              "cv": cv, "rbp_calls": summ["call"].value_counts().to_dict()}

    if args.knockdown:
        report["knockdown_validation"] = validate_knockdown(
            args.knockdown, eff, pd.DataFrame(Zr, index=X_df.index, columns=feats), args.out)

    with open(os.path.join(args.out, "report.json"), "w") as fh:
        json.dump(report, fh, indent=2)
    plot_heatmap(eff, summ, os.path.join(args.out, "rbp_effects.png"))

    print("\nHeld-out chromosomes (R2):")
    for k in ("covariates", "linear", "gbm"):
        print(f"  {k:<11} R2={cv[k]['r2']:.3f}  spearman={cv[k]['spearman']:.3f}")
    print(f"  gain from RBP occupancy: {cv['rbp_gain_r2_linear']:+.3f}; "
          f"extra from nonlinearity: {cv['nonlinear_gain_r2']:+.3f}")
    print("\nRBP calls:", report["rbp_calls"])
    for label in ("stabilizer", "destabilizer", "position-dependent"):
        names = summ.index[summ["call"] == label].tolist()
        print(f"  {label}: {', '.join(names) or 'none'}")
    return report


def validate_knockdown(path, eff, Zr, out):
    """If an RBP stabilizes an exon, knocking it down should lower inclusion.
    So the model's per-exon contribution should correlate negatively with dPSI."""
    kd = pd.read_csv(path, sep="\t")
    rows = []
    for rbp, d in kd.groupby("rbp"):
        e = eff[(eff["rbp"] == rbp) & (eff["coef"] != 0)]
        d = d[d["exon_id"].isin(Zr.index)]
        if e.empty or len(d) < 30:
            continue
        cols = [rbp + SEP + reg for reg in e["region"]]
        contrib = Zr.loc[d["exon_id"], cols].values @ e["coef"].values
        rho, pv = stats.spearmanr(contrib, d["dpsi"].values)
        rows.append({"rbp": rbp, "n_exons": len(d), "spearman": rho, "p": pv,
                     "concordant": bool(rho < 0 and pv < 0.05)})
    res = pd.DataFrame(rows)
    if res.empty:
        return {"tested": 0}
    res.to_csv(os.path.join(out, "knockdown_validation.tsv"), sep="\t", index=False)
    return {"tested": len(res), "concordant": int(res["concordant"].sum())}


def plot_heatmap(eff, summ, path, top=40):
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return
    called = summ.index[summ["call"] != "unresolved"]
    keep = summ.loc[called, "net_coef"].abs().sort_values(ascending=False).index[:top]
    if len(keep) == 0:
        return
    M = eff[eff["rbp"].isin(keep)].pivot(index="rbp", columns="region", values="coef")
    M = M.loc[summ.loc[keep, "net_coef"].sort_values().index].fillna(0)
    lim = np.abs(M.values).max() or 1
    fig, ax = plt.subplots(figsize=(1.2 * M.shape[1] + 3, 0.28 * len(M) + 1.5))
    im = ax.imshow(M.values, cmap="RdBu_r", vmin=-lim, vmax=lim, aspect="auto")
    ax.set_xticks(range(M.shape[1]), M.columns, rotation=30, ha="right")
    ax.set_yticks(range(len(M)), M.index, fontsize=8)
    ax.set_title("Exon stability effect per SD of occupancy\n(red stabilizes, blue destabilizes)",
                 fontsize=10)
    fig.colorbar(im, ax=ax, shrink=0.6)
    fig.tight_layout()
    fig.savefig(path, dpi=150)


# --------------------------------------------------------------- simulation
def simulate(args):
    """Synthetic data with planted effects, to check the model recovers them."""
    rng = np.random.default_rng(args.seed)
    n, n_rbp, regions = args.n_exons, 40, ["up_intron", "exon", "down_intron"]
    rbps = [f"RBP{i:02d}" for i in range(n_rbp)]
    genes = rng.integers(0, n // 6, n)
    chrom = np.array([f"chr{1 + g % 22}" for g in genes])
    gc = rng.normal(0, 1, n)
    cov = pd.DataFrame({
        "acceptor_score": rng.normal(8, 2, n), "donor_score": rng.normal(8, 2, n),
        "exon_len": rng.lognormal(4.9, 0.5, n), "gc": 0.45 + 0.07 * gc})

    feats = [f"{r}{SEP}{g}" for r in rbps for g in regions]
    load = rng.normal(0, 0.6, len(feats))          # shared GC confounding
    shared = rng.normal(0, 1, (n, 5)) @ rng.normal(0, 0.4, (5, len(feats)))
    occ = np.exp(0.8 * (np.outer(gc, load) + shared + rng.normal(0, 1, (n, len(feats))))) * 0.1

    truth = {}
    for r in rbps[:6]:
        truth[f"{r}{SEP}exon"] = 0.25               # stabilizers (SR-like)
    for r in rbps[6:12]:
        truth[f"{r}{SEP}exon"] = -0.25              # destabilizers (hnRNP-like)
    for r in rbps[12:14]:                           # position-dependent
        truth[f"{r}{SEP}up_intron"], truth[f"{r}{SEP}down_intron"] = -0.25, 0.25
    Z = (np.log1p(occ) - np.log1p(occ).mean(0)) / np.log1p(occ).std(0)
    beta = np.array([truth.get(f, 0.0) for f in feats])
    y = (0.3 * (cov["acceptor_score"] - 8) + 0.3 * (cov["donor_score"] - 8)
         + 0.4 * gc + Z @ beta + rng.normal(0, 1, n))

    os.makedirs(args.out, exist_ok=True)
    ex = cov.assign(exon_id=[f"ex{i}" for i in range(n)], chrom=chrom,
                    gene=[f"g{g}" for g in genes], stability=y)
    ex.to_csv(os.path.join(args.out, "exons.tsv"), sep="\t", index=False)
    long = pd.DataFrame(occ, columns=feats, index=ex["exon_id"]).stack().reset_index()
    long.columns = ["exon_id", "feature", "occupancy"]
    long[["rbp", "region"]] = long["feature"].str.split(SEP, expand=True, regex=False)
    long.drop(columns="feature").to_csv(os.path.join(args.out, "occupancy.tsv"),
                                        sep="\t", index=False)
    pd.DataFrame({"feature": list(truth), "true_coef": list(truth.values())}).to_csv(
        os.path.join(args.out, "truth.tsv"), sep="\t", index=False)
    kd = []
    for r in rbps[:14]:
        cols = [i for i, f in enumerate(feats) if f.startswith(r + SEP)]
        d = -(Z[:, cols] @ beta[cols]) * 0.1 + rng.normal(0, 0.05, n)
        kd.append(pd.DataFrame({"rbp": r, "exon_id": ex["exon_id"], "dpsi": d}))
    pd.concat(kd).to_csv(os.path.join(args.out, "knockdown.tsv"), sep="\t", index=False)
    print(f"wrote synthetic inputs to {args.out}/")


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fit")
    f.add_argument("--exons", required=True)
    f.add_argument("--occupancy", required=True)
    f.add_argument("--knockdown")
    f.add_argument("--out", default="results")
    f.add_argument("--covariates", nargs="*", default=None)
    f.add_argument("--log1p", action="store_true", help="log1p-transform occupancy")
    f.add_argument("--remove-shared", action="store_true",
                   help="subtract the per-region across-RBP mean occupancy and use it "
                        "as a covariate (recommended for BajaCLIP)")
    f.add_argument("--min-frac", type=float, default=0.01,
                   help="drop features nonzero in fewer than this fraction of exons")
    f.add_argument("--bootstraps", type=int, default=200)
    f.add_argument("--sign-threshold", type=float, default=0.95)
    f.add_argument("--fdr", type=float, default=0.05)
    f.add_argument("--seed", type=int, default=0)
    f.set_defaults(func=fit)
    s = sub.add_parser("simulate")
    s.add_argument("--out", default="demo")
    s.add_argument("--n-exons", type=int, default=6000)
    s.add_argument("--seed", type=int, default=0)
    s.set_defaults(func=simulate)
    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()

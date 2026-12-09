"""Fit BajaNMD-variant from deep mutational scans of premature stops.

    python -m bajanmd.variant.train_dms --dms /path/to/NMDetectiveAI/data/raw/DMS

THE DATA. Three reporter experiments from Veiner et al. 2026 (NMDetective-AI,
github.com/Vejni/NMDetectiveAI, MIT licence), each of which moves a stop codon
through one of the three ways a premature stop escapes decay and reads the RNA
that is left:

    SP   start-proximal: ~8,600 stops in the first 84 codons of 100+ genes
    PE   penultimate exon: ~450 stops across the last 240 nt before the last
         junction, in BRCA1 and ATP7A
    LE   long exon: ~930 stops in one BRCA1 exon rebuilt at nine lengths, 125 nt
         to 3.4 kb

WHAT IS PREDICTED. NMD efficiency as a FRACTION OF FULL DECAY in that reporter:
0 is RNA at the level of the construct with no premature stop, 1 is the level a
stop reaches where nothing lets it escape. That is a measured quantity on a
ratio scale, which the tumour allele-specific numbers behind the rule tree are
not, and it is why the three experiments can be put on one axis.

HOW. One additive model per experiment: boosted stumps, so the prediction is a
sum of one curve per feature and can be written out as plain lookup tables that
a browser evaluates without a model runtime. Distance curves are constrained to
run the way the mechanism says they must (further from the start, more decay;
closer to the last junction, less), which stops a noisy bin from inventing a
bump.

HOW IT IS CHECKED. Never on a gene, or an exon length, it was fitted to: SP is
five-fold by gene, PE is fitted on one gene and tested on the other, LE leaves
one exon length out at a time. Each is reported beside the rule it replaces and
beside the ceiling set by how well the measurement repeats.

WHAT IS NOT LEARNED. Whether the stop is in the LAST EXON is still a rule: none
of the experiments puts a stop there. And the three fractions are multiplied
when more than one applies, which is an assumption no experiment here tests.
"""
from __future__ import annotations

import argparse
import collections
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import r2_score
from sklearn.model_selection import GroupKFold

from .features import CONTEXT_FEATS, STOP_FEATS, context, first_stop

HERE = Path(__file__).parent
SOURCE = {
    "paper": "Veiner et al. 2026, Quantitative prediction of nonsense-mediated mRNA decay across "
             "human genes by genomic language model and large-scale mutational scanning",
    "repo": "https://github.com/Vejni/NMDetectiveAI", "commit": "3c04f01", "licence": "MIT",
}
# The rule tree's leaves as fractions of its own triggering leaf, for the comparison.
RULE = {"trigger": 1.0, "start_proximal": 0.12 / 0.65, "ejc_50": 0.20 / 0.65, "long_exon": 0.41 / 0.65}
PARAMS = dict(objective="regression", n_estimators=400, learning_rate=0.03, num_leaves=2,
              min_child_samples=20, subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
              reg_lambda=1.0, verbose=-1, random_state=0)


# ---------------------------------------------------------------- the experiments
def load_sp(d: Path) -> pd.DataFrame:
    """Start-proximal scan. Distance is read off each construct's own sequence."""
    sp = pd.read_csv(d / "SP.csv")
    sp = sp[sp.quality_genes == "good"]
    wt = sp[sp.wild_type == "yes"].groupby("gene").fitness.first()
    v = sp[(sp.wild_type == "no") & sp.fitness.between(-3, 3)].copy()
    # the authors' own filter: a gene whose stops mostly sit ABOVE its wild type was not read
    above = (v.fitness > v.gene.map(wt)).groupby(v.gene).mean()
    v = v[~v.gene.isin(above[above > 0.5].index)]
    seq = v.nt_seq.str.upper()
    v["stop"] = [first_stop(s) for s in seq]
    v = v[v["stop"] >= 3]
    v["dist_start"] = v["stop"]
    ctx = pd.DataFrame([context(s, k) for s, k in zip(seq.loc[v.index], v["stop"])], index=v.index)
    v = pd.concat([v, ctx], axis=1)
    hi = float(wt[wt.index.isin(v.gene)].median())                 # no premature stop
    lo = float(v[v.dist_start >= 195].fitness.median())            # the far plateau
    v["eff"] = (hi - v.fitness) / (hi - lo)
    v["w"] = 1.0 / (v.sigma ** 2 + v.sigma.median() ** 2)
    v.attrs["anchors"] = {"no_decay": hi, "full_decay": lo}
    return v


def load_pe(d: Path) -> pd.DataFrame:
    """Penultimate-exon scan. fitness_TGG is ln(RNA) against the same site without a stop."""
    pe = pd.read_csv(d / "PE.csv")
    pe = pe[pe.fitness_TGG >= -2].copy()
    pe["dist_junction"] = -pe.nt_position
    plateau = pe[pe.dist_junction > 100].groupby("gene").fitness_TGG.median()
    pe["eff"] = pe.fitness_TGG / pe.gene.map(plateau)
    for s in ("UAA", "UAG", "UGA"):
        pe["stop_" + s] = (pe.stop_type == s).astype(int)
    pe["w"] = 1.0 / (pe.sigma ** 2 + pe.sigma.median() ** 2)
    pe.attrs["anchors"] = {"full_decay_by_gene": plateau.round(4).to_dict(), "no_decay": 0.0}
    return pe


def load_le(d: Path) -> pd.DataFrame:
    """Long-exon scan. The stop is found by lining the rebuilt exons up at their 3' ends."""
    le = pd.read_csv(d / "LE.csv").dropna(subset=["fitness", "nt_seq"]).copy()
    le["exon_len"] = le.exon_length.str.replace("bps", "").astype(int)
    to_end = pd.Series(-1, index=le.index)
    for _, g in le.groupby("exon_len"):
        rev = [s.upper()[::-1] for s in g.nt_seq]
        n = min(map(len, rev))
        cons = "".join(collections.Counter(s[i] for s in rev).most_common(1)[0][0] for i in range(n))
        for idx, s in zip(g.index, rev):
            diff = [i for i in range(n) if s[i] != cons[i]]
            if diff:
                to_end[idx] = max(diff) + 1
    le["to_end"] = to_end
    codon = [s.upper()[len(s) - t:len(s) - t + 3] if t > 0 else "" for s, t in zip(le.nt_seq, le.to_end)]
    le = le[[c in ("TAA", "TAG", "TGA") for c in codon]].copy()      # the stop is where it was placed
    # Within 55 nt of the junction is the penultimate-exon experiment's question, not this one's.
    le = le[(le.fifty_nt_boundary == "no") & (le.to_end > 55)]
    ref = le[(le.exon_len <= 750) & le.to_end.between(75, 400)]
    plateau = float(ref.fitness.median())
    le["eff"] = le.fitness / plateau
    for s in ("UAA", "UAG", "UGA"):
        le["stop_" + s] = (le.stop_type == s).astype(int)
    le["w"] = 1.0 / (le.sigma ** 2 + le.sigma.median() ** 2)
    le.attrs["anchors"] = {"full_decay": plateau, "no_decay": 0.0}
    return le


# ---------------------------------------------------------------- fitting
def fit(df, feats, mono):
    m = lgb.LGBMRegressor(**PARAMS, monotone_constraints=[mono.get(f, 0) for f in feats])
    m.fit(df[feats], df.eff, sample_weight=df.w)
    return m


def tables(model, feats):
    """An additive stump model as one step function per feature: {feature: {t, v}}.

    v[i] applies for x <= t[i]; v[-1] applies above the last threshold.
    """
    per = {f: collections.defaultdict(float) for f in feats}
    base = 0.0
    for tree in model.booster_.dump_model()["tree_info"]:
        n = tree["tree_structure"]
        if "split_feature" not in n:
            base += n["leaf_value"]
            continue
        f = feats[n["split_feature"]]
        left, right = n["left_child"]["leaf_value"], n["right_child"]["leaf_value"]
        base += right                              # everything gets the right value ...
        per[f][float(n["threshold"])] += left - right   # ... and x <= threshold gets the difference
    out = {}
    for f, steps in per.items():
        if not steps:
            continue
        ts = sorted(steps)
        # value for x <= ts[i] is the sum of the differences at every threshold >= ts[i]
        v, acc = [], 0.0
        for t in reversed(ts):
            acc += steps[t]
            v.append(acc)
        out[f] = {"t": [round(t, 6) for t in ts], "v": [round(x, 6) for x in reversed(v)] + [0.0]}
    return round(base, 6), out


def evaluate(base, tabs, row):
    y = base
    for f, tv in tabs.items():
        x = row[f]
        i = int(np.searchsorted(tv["t"], x, side="left"))
        y += tv["v"][i]
    return y


def score(y, p, w=None):
    return {"r2": round(float(r2_score(y, p, sample_weight=w)), 3),
            "spearman": round(float(spearmanr(y, p).correlation), 3),
            "mae": round(float(np.average(np.abs(y - p), weights=w)), 3), "n": int(len(y))}


def cv(df, feats, mono, groups, splits):
    p = np.zeros(len(df))
    for tr, te in splits:
        p[te] = fit(df.iloc[tr], feats, mono).predict(df.iloc[te][feats])
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dms", required=True, help="the data/raw/DMS folder of a NMDetectiveAI checkout")
    ap.add_argument("--out", default=str(HERE / "model.json"))
    a = ap.parse_args()
    d = Path(a.dms)
    sp, pe, le = load_sp(d), load_pe(d), load_le(d)
    report, regimes = {}, {}

    # ---- start-proximal: five-fold by gene ---------------------------------------------
    f_sp = ["dist_start"] + CONTEXT_FEATS
    mono_sp = {"dist_start": 1}
    gkf = list(GroupKFold(5).split(sp, groups=sp.gene))
    p_full = cv(sp, f_sp, mono_sp, sp.gene, gkf)
    p_dist = cv(sp, ["dist_start"], mono_sp, sp.gene, gkf)
    p_rule = np.where(sp.dist_start < 150, RULE["start_proximal"], RULE["trigger"])
    rep = pd.read_csv(d.parent.parent.parent / "manuscript/tables/Table S4.csv") \
        if (d.parent.parent.parent / "manuscript/tables/Table S4.csv").exists() else None
    ceiling = None
    if rep is not None:
        r = rep[["RNA_levels_r1", "RNA_levels_r2", "RNA_levels_r3"]].dropna()
        ceiling = round(float(np.mean([spearmanr(r.iloc[:, i], r.iloc[:, [j for j in range(3) if j != i]].mean(1)).correlation
                                       for i in range(3)])), 3)
    report["start_proximal"] = {
        "held_out": "five folds, whole genes held out", "genes": int(sp.gene.nunique()),
        "model": score(sp.eff, p_full, sp.w), "distance_only": score(sp.eff, p_dist, sp.w),
        "rule_150nt": score(sp.eff, p_rule, sp.w),
        "replicate_spearman_one_vs_other_two": ceiling, "anchors": sp.attrs["anchors"]}

    # ---- penultimate exon: one gene in, the other out -----------------------------------
    f_pe = ["dist_junction"] + STOP_FEATS
    mono_pe = {"dist_junction": 1}
    genes = sorted(pe.gene.unique())
    idx = np.arange(len(pe))
    loo = [(idx[(pe.gene != g).values], idx[(pe.gene == g).values]) for g in genes]
    p_pe = cv(pe, f_pe, mono_pe, pe.gene, loo)
    p_rule = np.where(pe.dist_junction <= 50, RULE["ejc_50"], RULE["trigger"])
    report["penultimate_exon"] = {
        "held_out": "fitted on one gene, tested on the other (" + ", ".join(genes) + ")",
        "model": score(pe.eff, p_pe, pe.w), "rule_50nt": score(pe.eff, p_rule, pe.w),
        "anchors": pe.attrs["anchors"]}

    # ---- long exon: one exon length out at a time ---------------------------------------
    f_le = ["to_end", "exon_len"] + STOP_FEATS
    mono_le = {"to_end": -1, "exon_len": -1}
    lens = sorted(le.exon_len.unique())
    idx = np.arange(len(le))
    lolo = [(idx[(le.exon_len != L).values], idx[(le.exon_len == L).values]) for L in lens]
    p_le = cv(le, f_le, mono_le, le.exon_len, lolo)
    p_rule = np.where(le.exon_len > 407, RULE["long_exon"], RULE["trigger"])
    report["long_exon"] = {
        "held_out": "one exon length left out at a time, of " + str([int(x) for x in lens]) + "; one gene (BRCA1)",
        "model": score(le.eff, p_le, le.w), "rule_407nt": score(le.eff, p_rule, le.w),
        "anchors": le.attrs["anchors"]}

    # ---- fit on everything, write the tables, and check them against the model ----------
    for name, df, feats, mono in (("start_proximal", sp, f_sp, mono_sp),
                                  ("penultimate_exon", pe, f_pe, mono_pe),
                                  ("long_exon", le, f_le, mono_le)):
        m = fit(df, feats, mono)
        base, tabs = tables(m, feats)
        check = df.sample(min(300, len(df)), random_state=0)
        got = np.array([evaluate(base, tabs, r) for _, r in check.iterrows()])
        err = float(np.abs(got - m.predict(check[feats])).max())
        assert err < 1e-4, f"{name}: the exported tables do not reproduce the model ({err})"
        # What each term contributes on average, for when a caller cannot supply it.
        neutral = {f: round(float(np.average([tv["v"][int(np.searchsorted(tv["t"], x, side="left"))]
                                               for x in df[f]], weights=df.w)), 6)
                   for f, tv in tabs.items()}
        regimes[name] = {"base": base, "features": tabs, "neutral": neutral, "n": int(len(df)),
                         "range": {f: [float(df[f].min()), float(df[f].max())]
                                   for f in feats if df[f].nunique() > 2}}
        report[name]["table_check_max_abs_error"] = round(err, 7)

    out = {"name": "BajaNMD-variant", "version": "1.0",
           "predicts": "NMD efficiency as a fraction of full decay, 0 to 1",
           "combine": "last exon -> 0 (a rule: no experiment here covers it); otherwise the product of "
                      "the regime fractions that apply, each clipped to 0..1",
           "source": SOURCE, "regimes": regimes, "validation": report}
    # ---- test vectors: the browser's copy is checked against these ------------------------
    from .predict import predict
    vec = []
    grid = [(12, 4, 180, 95, 640), (12, 4, 180, 95, 60), (12, 4, 180, 95, 120), (6, 4, 200, 20, 900),
            (6, 4, 200, 45, 900), (6, 4, 200, 70, 900), (6, 4, 200, 150, 900), (8, 2, 1500, 1200, 700),
            (8, 2, 3000, 2500, 700), (8, 2, 3000, 300, 3100), (8, 7, 300, 100, 2000), (1, 0, 900, 400, 300),
            (9, 1, 110, 60, 30), (9, 7, 2600, 2000, 5000)]
    seq = "GCCACC" + "ATG" + "GCA" * 400
    for n_ex, ei, L, te, ds in grid:
        for st, ctxseq in (("UGA", None), ("UAA", "GGC" + "TAA" + "GATGGCAGCA")):
            kw = dict(n_exons=n_ex, exon_index=ei, exon_len=L, to_end=te, dist_start=ds)
            if ctxseq:
                kw.update(seq=ctxseq, stop=3)
            else:
                kw.update(stop_type=st)
            vec.append({"in": kw, "out": predict(out, **kw)})
    out["test_vectors"] = vec

    # ---- where the rule tree and the published deep model DISAGREE, whose side is this on?
    s9 = d.parent.parent.parent / "manuscript/tables/Table S9.csv"
    if s9.exists():
        t = pd.read_csv(s9)
        ours = np.array([predict(out, n_exons=int(r.num_cds_exons), exon_index=int(r.ptc_exon_idx),
                                 exon_len=int(r.ptc_exon_length), to_end=int(r.distance_to_downstream_junction),
                                 dist_start=int(r.ptc_cds_position))["efficiency"]
                         for r in t.itertuples()])
        ai = (t.ai_category == "Triggering").values
        by = {}
        for cat, g in t.groupby("rule_category"):
            k = g.index.values
            by[cat] = {"n": int(len(k)), "agree_with_deep_model": round(float(((ours[k] >= 0.5) == ai[k]).mean()), 3)}
        report["disputed_calls"] = {
            "what": "2,147 gnomAD stops the authors list because the rule tree and NMDetective-AI call "
                    "them differently. By construction the rule tree agrees with the deep model on none. "
                    "Position only: this table has no sequence, so the context terms are at their means.",
            "agree_with_deep_model": round(float(((ours >= 0.5) == ai).mean()), 3),
            "spearman_with_deep_model": round(float(spearmanr(ours, t.NMDetectiveAI_prediction).correlation), 3),
            "by_rule_category": by}
        out["validation"] = report
    Path(a.out).write_text(json.dumps(out, indent=1))
    print(json.dumps(report, indent=2))
    print("wrote", a.out, round(Path(a.out).stat().st_size / 1024, 1), "kB")


if __name__ == "__main__":
    main()

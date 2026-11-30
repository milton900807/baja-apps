#!/usr/bin/env python
"""Does MEASURED binding (ENCODE eCLIP) predict which exons an RBP controls,
and in which direction?

The BajaCLIP stability model came out null (out_stability/model). That leaves
two explanations: binding does not localize regulation, or sequence-predicted
occupancy is too generic to stand in for binding. This swaps the predicted
occupancy for eCLIP peaks from the SAME cell line as the knockdown and asks
the question again.

For every RBP with both an eCLIP experiment and a knockdown in a cell line:

  response   are exons that change on knockdown more often bound by this RBP
             than exons that do not change? (log odds ratio)
  direction  among responding exons, do bound ones go down more often than
             unbound ones? (difference in fraction with dPSI < 0, restricted
             to control PSI in a band where both signs are detectable)

             dPSI < 0 on knockdown = the RBP was holding the exon in = stabilizer
             dPSI > 0 on knockdown = the RBP was keeping it out   = destabilizer

Both are run per region, in transcript orientation:

  up_distal    300..1000 nt upstream of the exon (capped at the intron)
  up_prox      the 300 nt before the acceptor
  exon
  down_prox    the 300 nt after the donor
  down_distal  300..1000 nt downstream
  any          a peak in any of the five (most power, no position)

THE CONTROL. Every statistic is also computed with every OTHER RBP's peaks
from the same cell line (mismatched). Highly expressed, accessible transcripts
collect peaks from everything, so a matched number only means something
relative to the mismatched distribution. z_mm is the matched value in units of
the mismatched spread; pct_mm is its percentile among them. eCLIP peaks are
sparse over cassette exons, so few single mismatched channels have enough bound
responders for the direction test. Direction is therefore also tested against
a pooled control: responders bound by some other RBP but not this one. A call
needs both, bound vs unbound and bound vs other-bound, in the same direction.

Also writes occupancy_eclip.tsv for the exons in out_stability/exons.tsv, so
the stability model can be refit on measured binding:

    python scripts/exon_rbp_stability.py fit --exons out_stability/exons.tsv \
        --occupancy out_eclip/occupancy_eclip.tsv \
        --knockdown out_stability/knockdown.tsv --out out_eclip/model

Caveat for that refit: an eCLIP peak inside an exon can only be seen if the
exon is in the RNA, so exon-region peaks are biased toward high-PSI exons.
Read the intron regions first.

Run where encodeproject.org is reachable (WSL). Needs numpy, pandas, requests.

    cd ~/ml/rbp-splice
    python scripts/eclip_readout.py
"""
from __future__ import annotations

import argparse
import io
import json
import math
import os
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

BASE = "https://www.encodeproject.org"
PROX, DIST = 300, 1000
REGIONS = ["up_distal", "up_prox", "exon", "down_prox", "down_distal"]
TESTED = REGIONS + ["any"]          # "any" = a peak in any of the five


# ---------------------------------------------------------------- ENCODE
def fetch_manifest():
    import requests
    params = [("type", "Experiment"), ("assay_title", "eCLIP"), ("status", "released"),
              ("field", "accession"), ("field", "target.label"),
              ("field", "biosample_ontology.term_name"), ("field", "files.accession"),
              ("field", "files.href"), ("field", "files.assembly"),
              ("field", "files.file_type"), ("field", "files.biological_replicates"),
              ("field", "files.status"), ("field", "files.preferred_default"),
              ("format", "json"), ("limit", "all")]
    rows = []
    try:
        r = requests.get(BASE + "/search/", params=params, timeout=300,
                         headers={"accept": "application/json"})
        r.raise_for_status()
        for e in r.json().get("@graph", []):
            tgt = e.get("target") or {}
            tgt = tgt.get("label") if isinstance(tgt, dict) else str(tgt)
            cell = (e.get("biosample_ontology") or {}).get("term_name")
            best = None
            for f in e.get("files", []):
                if (f.get("file_type") == "bed narrowPeak" and f.get("assembly") == "GRCh38"
                        and f.get("status", "released") == "released"
                        and len(f.get("biological_replicates") or []) == 2):
                    if best is None or f.get("preferred_default"):
                        best = f
            if best and tgt and cell:
                rows.append({"experiment": e.get("accession"), "rbp": tgt, "cell_line": cell,
                             "file": best["accession"], "url": BASE + best["href"]})
    except Exception as err:
        print(f"search API failed ({err!r}); trying the metadata table")
    if not rows:
        r = requests.get(BASE + "/metadata/", timeout=600, params=[
            ("type", "Experiment"), ("assay_title", "eCLIP"), ("status", "released"),
            ("files.file_type", "bed narrowPeak")])
        r.raise_for_status()
        m = pd.read_csv(io.StringIO(r.text), sep="\t", dtype=str)
        col = lambda *names: next(c for c in m.columns if c in names)
        m = m[(m[col("File type")] == "bed narrowPeak")
              & (m[col("File assembly", "Assembly")] == "GRCh38")
              & m[col("Biological replicate(s)")].fillna("").str.contains(",")]
        m = m.drop_duplicates(col("Experiment accession"))
        rows = [{"experiment": x[col("Experiment accession")],
                 "rbp": str(x[col("Experiment target")]).replace("-human", ""),
                 "cell_line": x[col("Biosample term name")],
                 "file": x[col("File accession")], "url": x[col("File download URL")]}
                for _, x in m.iterrows()]
    if not rows:
        raise SystemExit("no eCLIP peak files found; ENCODE query returned nothing usable")
    return pd.DataFrame(rows)


def download(man, peaks_dir):
    import requests
    os.makedirs(peaks_dir, exist_ok=True)

    def one(row):
        path = os.path.join(peaks_dir, row["file"] + ".bed.gz")
        if not (os.path.exists(path) and os.path.getsize(path) > 0):
            resp = requests.get(row["url"], timeout=900)
            resp.raise_for_status()
            with open(path + ".part", "wb") as fh:
                fh.write(resp.content)
            os.replace(path + ".part", path)
        return path
    with ThreadPoolExecutor(8) as pool:
        man["path"] = list(pool.map(one, [r for _, r in man.iterrows()]))
    return man


def read_peaks(path, min_l2fc, min_logp):
    p = pd.read_csv(path, sep="\t", header=None, usecols=[0, 1, 2, 5, 6, 7],
                    names=["chrom", "start", "end", "strand", "l2fc", "logp"],
                    comment="#")
    return p[(p["l2fc"] >= min_l2fc) & (p["logp"] >= min_logp)]


# --------------------------------------------------------------- regions
def region_intervals(chrom, strand, a_start, a_end, c1_end, c2_start):
    """0-based half-open (start, end) per region, transcript-oriented.
    Inputs are 1-based inclusive exon bounds and the flanking exon edges."""
    left_len = np.maximum(a_start - c1_end - 1, 0)      # genomic-left intron
    right_len = np.maximum(c2_start - a_end - 1, 0)
    ex = (a_start - 1, a_end)
    lp = (a_start - 1 - np.minimum(PROX, left_len), a_start - 1)
    ld = (a_start - 1 - np.minimum(DIST, left_len), a_start - 1 - np.minimum(PROX, left_len))
    rp = (a_end, a_end + np.minimum(PROX, right_len))
    rd = (a_end + np.minimum(PROX, right_len), a_end + np.minimum(DIST, right_len))
    plus = strand == "+"
    pick = lambda a, b: (np.where(plus, a[0], b[0]), np.where(plus, a[1], b[1]))
    return {"up_distal": pick(ld, rd), "up_prox": pick(lp, rp), "exon": ex,
            "down_prox": pick(rp, lp), "down_distal": pick(rd, ld)}


def overlap_matrix(peaks, groups, iv, n):
    """(n, n_regions) bool: does any same-strand peak overlap each region."""
    out = np.zeros((n, len(REGIONS)), dtype=bool)
    for (chrom, strand), pk in peaks.groupby(["chrom", "strand"]):
        idx = groups.get((chrom, strand))
        if idx is None:
            continue
        starts = np.sort(pk["start"].values)
        ends = np.sort(pk["end"].values)
        for r, name in enumerate(REGIONS):
            qs, qe = iv[name][0][idx], iv[name][1][idx]
            cnt = np.searchsorted(starts, qe, "left") - np.searchsorted(ends, qs, "right")
            out[idx, r] = (cnt > 0) & (qe > qs)
    return out


# ------------------------------------------------------------------ stats
def bh(p):
    p = np.asarray(p, float)
    ok = np.isfinite(p)
    out = np.full(len(p), np.nan)
    if ok.sum():
        v = p[ok]
        o = np.argsort(v)
        q = v[o] * len(v) / np.arange(1, len(v) + 1)
        q = np.minimum.accumulate(q[::-1])[::-1]
        t = np.empty_like(q)
        t[o] = np.clip(q, 0, 1)
        out[ok] = t
    return out


def p_from_z(z):
    return math.erfc(abs(z) / math.sqrt(2)) if np.isfinite(z) else np.nan


def vs_mismatched(vals, j):
    """Matched value j against the other channels: z and percentile."""
    others = np.delete(vals, j)
    others = others[np.isfinite(others)]
    if len(others) < 10 or not np.isfinite(vals[j]):
        return np.nan, np.nan
    sd = others.std()
    return ((vals[j] - others.mean()) / sd if sd > 0 else np.nan,
            float((others < vals[j]).mean()))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--in-dir", default="out_nmd")
    ap.add_argument("--out-dir", default="out_eclip")
    ap.add_argument("--stability-dir", default="out_stability")
    ap.add_argument("--manifest", default=None,
                    help="existing manifest TSV (rbp, cell_line, file, path); skips ENCODE")
    ap.add_argument("--min-l2fc", type=float, default=3.0)
    ap.add_argument("--min-logp", type=float, default=3.0)
    ap.add_argument("--min-reads", type=int, default=10)
    ap.add_argument("--fdr", type=float, default=0.05)
    ap.add_argument("--dpsi", type=float, default=0.1)
    ap.add_argument("--band", type=float, nargs=2, default=[0.2, 0.8])
    ap.add_argument("--min-bound-hits", type=int, default=15)
    ap.add_argument("--min-bound", type=int, default=20,
                    help="bound covered exons a channel needs before its odds ratio is scored")
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)

    # ---- peaks
    if a.manifest:
        man = pd.read_csv(a.manifest, sep="\t")
    else:
        man = download(fetch_manifest(), os.path.join(a.out_dir, "peaks"))
        man.to_csv(os.path.join(a.out_dir, "eclip_manifest.tsv"), sep="\t", index=False)
    print(f"eCLIP: {len(man)} experiments, {man['rbp'].nunique()} RBPs, "
          f"cell lines {sorted(man['cell_line'].unique())}")

    # ---- events and regions
    ev = pd.read_csv(os.path.join(a.in_dir, "rmats_events.tsv.gz"), sep="\t")
    n = len(ev)
    lifted = ev["lifted"].astype(str).eq("True").values
    num = lambda c: pd.to_numeric(ev[c], errors="coerce").fillna(0).astype(np.int64).values
    chrom, strand = ev["chr"].values, ev["strand"].values
    iv = region_intervals(chrom, strand, num("a_start_38"), num("a_end_38"),
                          num("c1_end_38"), num("c2_start_38"))
    gb = pd.DataFrame({"c": chrom, "s": strand, "i": np.arange(n)})[lifted].groupby(["c", "s"])["i"]
    groups = {k: v.values for k, v in gb}

    cells = {}
    for cell, m in man.groupby("cell_line"):
        rbps = sorted(m["rbp"].unique())
        B = np.zeros((n, len(TESTED), len(rbps)), dtype=bool)
        for _, row in m.iterrows():
            B[:, :len(REGIONS), rbps.index(row["rbp"])] |= overlap_matrix(
                read_peaks(row["path"], a.min_l2fc, a.min_logp), groups, iv, n)
        B[:, -1, :] = B[:, :len(REGIONS), :].any(axis=1)
        cells[cell] = (rbps, B)
        print(f"  {cell}: {len(rbps)} RBPs, mean fraction of exon regions bound "
              f"{B[lifted][:, :len(REGIONS)].mean():.4f}", flush=True)

    # ---- knockdown matrix
    exps = pd.read_csv(os.path.join(a.in_dir, "rmats_experiments.tsv"), sep="\t")
    z = np.load(os.path.join(a.in_dir, "rmats_long.npz"))
    e_idx, x_idx, dpsi = z["event_idx"], z["exp_idx"], z["dpsi"]
    ijc2, sjc2 = z["ijc2"].astype(np.float32), z["sjc2"].astype(np.float32)
    psi = ijc2 / np.maximum(ijc2 + 2 * sjc2, 1e-9)
    ok = (((z["ijc1"] + z["sjc1"]) >= a.min_reads) & ((ijc2 + sjc2) >= a.min_reads)
          & np.isfinite(dpsi) & lifted[e_idx])
    hit = ok & (z["fdr"] < a.fdr) & (np.abs(dpsi) >= a.dpsi)
    band = (psi >= a.band[0]) & (psi <= a.band[1])
    order = np.argsort(x_idx, kind="stable")
    bounds = np.searchsorted(x_idx[order], np.arange(len(exps) + 1))

    rows = []
    for xi, ex in exps.iterrows():
        cell, tgt = ex["cell_line"], ex["target"]
        if cell not in cells or tgt not in cells[cell][0]:
            continue
        rbps, B = cells[cell]
        j = rbps.index(tgt)
        sl = order[bounds[xi]:bounds[xi + 1]]
        cov, h = sl[ok[sl]], sl[hit[sl]]
        hb = h[band[h]]
        if len(h) < 30:
            continue
        Bc, Bh, Bb = B[e_idx[cov]], B[e_idx[h]], B[e_idx[hb]]     # (., region, rbp)
        down = (dpsi[hb] < 0)[:, None, None]
        # response: log odds ratio of bound among hits vs covered non-hits
        bh_, bc_ = Bh.sum(0).astype(float), Bc.sum(0).astype(float)
        nh, nc = len(h), len(cov) - len(h)
        bn = bc_ - bh_
        lor = np.log(((bh_ + .5) / (nh - bh_ + .5)) / ((bn + .5) / (nc - bn + .5)))
        # with almost no bound exons the pseudo-counts alone make a large odds
        # ratio, so a channel needs real counts before it is scored at all
        lor = np.where((bc_ >= a.min_bound) & (bh_ >= 3), lor, np.nan)
        se = np.sqrt(1 / (bh_ + .5) + 1 / (nh - bh_ + .5) + 1 / (bn + .5) + 1 / (nc - bn + .5))
        # direction: frac down among bound hits minus among unbound hits, in band
        nb = Bb.sum(0).astype(float)
        nu = len(hb) - nb
        db = (Bb & down).sum(0).astype(float)
        du = down.sum() - db
        with np.errstate(divide="ignore", invalid="ignore"):
            fb, fu = db / nb, du / nu
            pool = down.sum() / max(len(hb), 1)
            zdir = (fb - fu) / np.sqrt(pool * (1 - pool) * (1 / nb + 1 / nu))
        delta = np.where((nb >= a.min_bound_hits) & (nu >= a.min_bound_hits), fb - fu, np.nan)
        # pooled control: responders bound by some OTHER RBP but not this one.
        # Works when too few single mismatched channels have enough bound hits.
        other = (Bb.sum(2) - Bb[:, :, j] > 0) & ~Bb[:, :, j]            # (hits, region)
        no = other.sum(0).astype(float)
        do = (other & down[:, :, 0]).sum(0).astype(float)
        with np.errstate(divide="ignore", invalid="ignore"):
            fo = do / no
            po = (db[:, j] + do) / (nb[:, j] + no)
            z_other = (fb[:, j] - fo) / np.sqrt(po * (1 - po) * (1 / nb[:, j] + 1 / no))
        z_other = np.where((no >= a.min_bound_hits) & np.isfinite(delta[:, j]), z_other, np.nan)
        for r, reg in enumerate(TESTED):
            z_r, pct_r = vs_mismatched(lor[r], j)
            z_d, pct_d = vs_mismatched(delta[r], j)
            rows.append({
                "rbp": tgt, "cell_line": cell, "region": reg,
                "n_covered": len(cov), "n_hits": nh, "n_hits_band": len(hb),
                "bound_hits": int(bh_[r, j]), "frac_bound_hits": bh_[r, j] / nh,
                "frac_bound_nonhits": bn[r, j] / max(nc, 1),
                "log_or": lor[r, j], "log_or_z": lor[r, j] / se[r, j],
                "log_or_z_mm": z_r, "log_or_pct_mm": pct_r,
                "bound_hits_band": int(nb[r, j]),
                "frac_down_bound": fb[r, j], "frac_down_unbound": fu[r, j],
                "delta_down": delta[r, j], "delta_z": zdir[r, j] if np.isfinite(delta[r, j]) else np.nan,
                "frac_down_other_bound": fo[r], "n_other_bound": int(no[r]),
                "delta_vs_other_z": z_other[r],
                "delta_z_mm": z_d, "delta_pct_mm": pct_d})
    res = pd.DataFrame(rows)
    if res.empty:
        raise SystemExit("no RBP has both eCLIP and knockdown in the same cell line")
    res["log_or_fdr"] = bh([p_from_z(v) for v in res["log_or_z"]])
    res["delta_fdr"] = bh([p_from_z(v) for v in res["delta_z"]])

    res["delta_vs_other_fdr"] = bh([p_from_z(v) for v in res["delta_vs_other_z"]])

    def call(r):
        # must differ from unbound responders AND from responders bound by
        # other RBPs, in the same direction
        if not (r["delta_fdr"] < 0.05 and r["delta_vs_other_fdr"] < 0.05):
            return "unresolved"
        if r["delta_down"] > 0 and r["delta_vs_other_z"] > 0:
            return "stabilizes"
        if r["delta_down"] < 0 and r["delta_vs_other_z"] < 0:
            return "destabilizes"
        return "unresolved"
    res["direction_call"] = res.apply(call, axis=1)
    res["response_call"] = np.where((res["log_or_fdr"] < 0.05) & (res["log_or"] > 0)
                                    & (res["log_or_z_mm"] > 3.0), "bound exons respond", "no")
    res.to_csv(os.path.join(a.out_dir, "eclip_readout.tsv"), sep="\t", index=False,
               float_format="%.4g")

    def rbp_call(d):
        s = set(d["direction_call"]) - {"unresolved"}
        where = lambda c: ",".join(sorted(set(
            d.loc[d["direction_call"] == c, "region"] + "/" + d.loc[d["direction_call"] == c, "cell_line"])))
        if len(s) == 2:
            return pd.Series({"call": "position-dependent", "stabilizes_at": where("stabilizes"),
                              "destabilizes_at": where("destabilizes")})
        return pd.Series({"call": {"stabilizes": "stabilizer", "destabilizes": "destabilizer"}.get(
            next(iter(s), ""), "unresolved"), "stabilizes_at": where("stabilizes"),
            "destabilizes_at": where("destabilizes")})
    calls = res.groupby("rbp").apply(rbp_call)
    calls["responds_at"] = res[res["response_call"] != "no"].groupby("rbp").apply(
        lambda d: ",".join(sorted(set(d["region"] + "/" + d["cell_line"]))))
    calls["responds_at"] = calls["responds_at"].fillna("")
    ind_path = os.path.join(a.stability_dir, "rbp_direction.tsv")
    if os.path.exists(ind_path):
        calls["knockdown_only_call"] = pd.read_csv(ind_path, sep="\t", index_col=0)["call"]
    calls.to_csv(os.path.join(a.out_dir, "eclip_rbp_calls.tsv"), sep="\t")

    pct = res["log_or_pct_mm"].dropna()
    summary = {
        "n_rbp_cell_pairs": int(res.groupby(["rbp", "cell_line"]).ngroups),
        "n_rbps": int(res["rbp"].nunique()),
        "response": {
            "median_percentile_of_matched_among_mismatched": float(pct.median()),
            "by_region_median_percentile": res.groupby("region")["log_or_pct_mm"].median().round(3).to_dict(),
            "by_region_median_log_or": res.groupby("region")["log_or"].median().round(3).to_dict(),
            "rbps_where_bound_exons_respond": int((calls["responds_at"] != "").sum())},
        "direction": {"calls": calls["call"].value_counts().to_dict(),
                      "by_region": res.groupby("region")["direction_call"].value_counts()
                                      .unstack(fill_value=0).to_dict("index")},
    }
    with open(os.path.join(a.out_dir, "eclip_readout.json"), "w") as fh:
        json.dump(summary, fh, indent=2)
    print(json.dumps(summary, indent=2))
    show = calls[calls["call"] != "unresolved"]
    print("\nRBPs with a direction call from measured binding:")
    print(show.to_string() if len(show) else "  none")

    # ---- measured-binding features for the stability model
    ex_path = os.path.join(a.stability_dir, "exons.tsv")
    if os.path.exists(ex_path):
        ids = pd.read_csv(ex_path, sep="\t", usecols=["exon_id"])["exon_id"]
        ev_id = pd.Series(ev["chr"] + ":" + ev["a_start_38"].astype(str).str.replace(r"\.0$", "", regex=True)
                          + "-" + ev["a_end_38"].astype(str).str.replace(r"\.0$", "", regex=True)
                          + ":" + ev["strand"])
        first = pd.Series(np.arange(n), index=ev_id.values)
        first = first[lifted & ~ev_id.duplicated().values]
        rowi = first.reindex(ids).dropna().astype(int)
        all_rbps = sorted(set().union(*[c[0] for c in cells.values()]))
        occ = np.zeros((len(rowi), len(REGIONS), len(all_rbps)), dtype=np.int8)
        for rbps, B in cells.values():           # union over cell lines
            cols = [all_rbps.index(r) for r in rbps]
            occ[:, :, cols] |= B[rowi.values][:, :len(REGIONS)][:, :, :len(rbps)].astype(np.int8)
        wide = pd.DataFrame(occ.reshape(len(rowi), -1), index=rowi.index,
                            columns=[f"{p}|{r}" for r in REGIONS for p in all_rbps])
        wide.index.name = "exon_id"
        wide.to_csv(os.path.join(a.out_dir, "occupancy_eclip.tsv"), sep="\t")
        print(f"\nwrote occupancy_eclip.tsv: {wide.shape[0]:,} exons x {wide.shape[1]} features")


if __name__ == "__main__":
    main()

#!/usr/bin/env python
"""The eCLIP readout, run on PREDICTED occupancy.

eclip_readout.py showed that an RBP's own measured peaks mark the exons that
respond to its knockdown better than other RBPs' peaks do. This asks the same
of a BajaCLIP checkpoint, on the same events with the same statistic, and puts
measured eCLIP next to it so the three are on one scale.

For every knockdown experiment whose target the model has a channel for:

  response   AUROC, responders (FDR < 0.05, |dPSI| >= 0.1) vs covered
             non-responders, ranked by a channel's occupancy in a region.
  direction  AUROC among responders with control PSI in the band, exons that
             go DOWN on knockdown vs exons that go up. Above 0.5: more of this
             RBP where the exon depends on it (stabilizer); below: destabilizer.

Each is computed for every channel. The matched channel is the knocked-down
RBP; the others are the control. Reported as the matched value's percentile
among the mismatched ones (0.5 = no RBP-specific information) and z_mm.

Occupancy is the max logit over 64 nt cores (stride 32) in each region, each
scored with whatever context its model takes (64 nt, or 200 nt for v3):
up_distal, up_prox, exon, down_prox, down_distal (as in eclip_readout.py) and
any (max of the five).

Scanning is the slow part, so events are limited to every responder plus a
shared random pool of non-responders, and the scores are cached per model:

    cd ~/ml/rbp-splice
    python scripts/predicted_readout.py --models lowfdr out_bajaclip_v2/bajaclip_v2.pt

A checkpoint from context_sweep.py is accepted too. Each core is then scored
with that model's own context (for example 6,400 nt centered on the core):

    python scripts/predicted_readout.py --models lowfdr out_bajaclip_v2/bajaclip_v2.pt \
        out_bajaclip_v3/bajaclip_v3.pt out_context_sweep_long/context_6400_seed0.pt
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from multiprocessing import Pool

import numpy as np
import pandas as pd
from scipy.stats import rankdata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from eclip_readout import (REGIONS, TESTED, overlap_matrix, read_peaks,  # noqa: E402
                           region_intervals, vs_mismatched)

CORE, STRIDE = 64, 32       # occupancy is scored on 64 nt cores, 32 nt apart
_MOTIFS = None


def _init(motifs):
    global _MOTIFS
    _MOTIFS = motifs


def _sphere(seq):
    from bajasplice import bajaclip as bc
    return bc.sphere_features(seq, _MOTIFS)


def auroc_cols(scores, y):
    """AUROC of every column of `scores` for boolean y (ties averaged)."""
    n1, n0 = int(y.sum()), int((~y).sum())
    if n1 < 10 or n0 < 10:
        return np.full(scores.shape[1], np.nan)
    r = rankdata(scores, axis=0)
    auc = (r[y].sum(0) - n1 * (n1 + 1) / 2) / (n1 * n0)
    auc[scores.std(0) == 0] = np.nan
    return auc


def label(m):
    return os.path.splitext(os.path.basename(m))[0]


def load_any(m, device):
    """A named bundle model goes through bajasplice.bajaclip; a .pt written by
    bajaclip_v2_train.py is loaded directly, so any window size works."""
    import torch
    from bajasplice import bajaclip as bc
    if os.path.exists(m):
        ck = torch.load(m, map_location="cpu", weights_only=False)
        if "blocks" in ck and "context" in ck:          # written by context_sweep.py
            from context_sweep import ContextNet
            model = ContextNet(len(ck["proteins"]), int(ck["channels"]))
            model.load_state_dict(ck["model_state_dict"])
            return (model.to(device).eval(), list(ck["proteins"]), int(ck["context"]),
                    "contextnet", None)
        if "BajaCLIP v2" in str(ck.get("training_note", "")):
            from bajaclip_v2_train import load_checkpoint
            return load_checkpoint(m, device)
    return bc.load(m, device)


def scan(models, ev_rows, iv, chrom, strand, out_dir, workers):
    """Scan every model that has no cached scores, grouped by window size."""
    import torch
    device = "cuda" if torch.cuda.is_available() else "cpu"
    todo = [m for m in models
            if not os.path.exists(os.path.join(out_dir, f"scores_{label(m)}.npz"))]
    loaded = {m: load_any(m, device) for m in todo}
    for m in [m for m in todo if loaded[m][3] == "contextnet"]:
        print(f"scanning {label(m)} with {loaded[m][2]:,} nt of context per core", flush=True)
        scan_context(m, loaded[m], ev_rows, iv, chrom, strand, out_dir, workers, device)
    todo = [m for m in todo if loaded[m][3] != "contextnet"]
    for win in sorted({loaded[m][2] for m in todo}):
        group = [m for m in todo if loaded[m][2] == win]
        print(f"scanning {[label(m) for m in group]} with {win} nt windows", flush=True)
        scan_group(group, [loaded[m] for m in group], int(win), ev_rows, iv, chrom, strand,
                   out_dir, workers, device)


def scan_context(m, entry, ev_rows, iv, chrom, strand, out_dir, workers, device,
                 chunk=150, nt_per_batch=1_500_000, sphere_from="lowfdr"):
    """Scan a context_sweep.py model. Each 64 nt core gets exactly what the model
    was trained on: `ctx` nt centered on the core, and sphere features from the
    core alone (motif list from `sphere_from`)."""
    import torch
    from bajasplice import bajaclip as bc
    from bajasplice.genome import GenomeReader, codes_to_str
    model, proteins, ctx, _, _ = entry
    motifs = bc.load(sphere_from, "cpu")[4]
    half = ctx // 2
    genome = GenomeReader()
    out = np.full((len(ev_rows), len(TESTED), len(proteins)), np.nan, dtype=np.float32)
    batch = max(8, nt_per_batch // ctx)
    amp = str(device) == "cuda"
    pool = Pool(workers, initializer=_init, initargs=(motifs,))
    for lo in range(0, len(ev_rows), chunk):
        idx = ev_rows[lo:lo + chunk]
        wins, cores, owner, reg = [], [], [], []
        for k, e in enumerate(idx):
            for r, name in enumerate(REGIONS):
                s, t = int(iv[name][0][e]), int(iv[name][1][e])        # 0-based half-open
                if t - s < 20:
                    continue
                if t - s < CORE:
                    c = (s + t) // 2
                    s, t = c - CORE // 2, c - CORE // 2 + CORE
                # the window for the core starting at offset st is centered on that core
                left = half - CORE // 2
                codes = genome.codes(chrom[e], s + 1 - left, t + (ctx - left - CORE), strand[e])
                enc = np.where(codes == 0, 4, codes - 1).astype(np.uint8)
                starts = np.arange(0, (t - s) - CORE + 1, STRIDE)
                wins.append(np.lib.stride_tricks.sliding_window_view(enc, ctx)[starts])
                txt = codes_to_str(codes[left:left + (t - s)])
                cores.extend(txt[st:st + CORE] for st in starts)
                owner.extend([k] * len(starts))
                reg.extend([r] * len(starts))
        if not wins:
            continue
        X = np.concatenate(wins)
        S = torch.as_tensor(np.asarray(pool.map(_sphere, cores, chunksize=2000),
                                       dtype=np.float32))
        L = np.empty((len(X), len(proteins)), dtype=np.float32)
        with torch.no_grad():
            for i in range(0, len(X), batch):
                xb = torch.from_numpy(X[i:i + batch].astype(np.int64)).to(device)
                with torch.autocast("cuda", dtype=torch.bfloat16, enabled=amp):
                    L[i:i + batch] = model(xb, S[i:i + batch].to(device)).float().cpu().numpy()
        owner, reg = np.array(owner), np.array(reg)
        block = np.full((len(idx), len(REGIONS), len(proteins)), -np.inf, dtype=np.float32)
        np.maximum.at(block, (owner, reg), L)
        block[np.isinf(block)] = np.nan
        out[lo:lo + len(idx), :len(REGIONS)] = block
        with np.errstate(all="ignore"):
            out[lo:lo + len(idx), -1] = np.nanmax(block, axis=1)
        if (lo // chunk) % 10 == 0 or lo + chunk >= len(ev_rows):
            print(f"  scanned {min(lo + chunk, len(ev_rows)):,}/{len(ev_rows):,} events", flush=True)
    pool.close()
    np.savez_compressed(os.path.join(out_dir, f"scores_{label(m)}.npz"),
                        scores=out.astype(np.float16), events=ev_rows,
                        proteins=np.array([str(p) for p in proteins]))


def scan_group(todo, loaded, WIN, ev_rows, iv, chrom, strand, out_dir, workers, device,
               chunk=1500):
    """Region scores (n_events, 6, n_proteins) per model, cached to npz."""
    import torch
    from bajasplice import bajaclip as bc
    from bajasplice.genome import GenomeReader, codes_to_str
    pad = (WIN - CORE) // 2
    motifs = loaded[0][4]
    assert all(list(l[4]) == list(motifs) for l in loaded), "models use different sphere motifs"
    genome = GenomeReader()
    out = [np.full((len(ev_rows), len(TESTED), len(l[1])), np.nan, dtype=np.float32)
           for l in loaded]
    pool = Pool(workers, initializer=_init, initargs=(motifs,))
    for lo in range(0, len(ev_rows), chunk):
        idx = ev_rows[lo:lo + chunk]
        seqs, owner, reg = [], [], []
        for k, e in enumerate(idx):
            for r, name in enumerate(REGIONS):
                s, t = int(iv[name][0][e]), int(iv[name][1][e])        # 0-based half-open
                if t - s < 20:
                    continue
                if t - s < CORE:                                        # one centered core
                    c = (s + t) // 2
                    s, t = c - CORE // 2, c - CORE // 2 + CORE
                # cores tile the region; each is scored with its model's context
                codes = genome.codes(chrom[e], s + 1 - pad, t + pad, strand[e])
                txt = codes_to_str(codes)
                for st in range(0, (t - s) - CORE + 1, STRIDE):
                    seqs.append(txt[st:st + WIN])
                    owner.append(k)
                    reg.append(r)
        if not seqs:
            continue
        X = np.stack([bc.encode(s, WIN) for s in seqs])
        S = np.asarray(pool.map(_sphere, seqs, chunksize=2000), dtype=np.float32)
        owner, reg = np.array(owner), np.array(reg)
        for (model, proteins, _, mtype, _), o in zip(loaded, out):
            model.eval()
            L = np.empty((len(seqs), len(proteins)), dtype=np.float32)
            with torch.no_grad():
                for i in range(0, len(seqs), 8192):
                    xb = torch.as_tensor(X[i:i + 8192], dtype=torch.long, device=device)
                    sb = torch.as_tensor(S[i:i + 8192], dtype=torch.float32, device=device)
                    lg = model(xb, sb) if str(mtype).startswith("sphere") else model(xb)
                    L[i:i + 8192] = lg.float().cpu().numpy()
            block = np.full((len(idx), len(REGIONS), len(proteins)), -np.inf, dtype=np.float32)
            np.maximum.at(block, (owner, reg), L)
            block[np.isinf(block)] = np.nan
            o[lo:lo + len(idx), :len(REGIONS)] = block
            with np.errstate(all="ignore"):
                o[lo:lo + len(idx), -1] = np.nanmax(block, axis=1)
        print(f"  scanned {min(lo + chunk, len(ev_rows)):,}/{len(ev_rows):,} events", flush=True)
    pool.close()
    for m, l, o in zip(todo, loaded, out):
        np.savez_compressed(os.path.join(out_dir, f"scores_{label(m)}.npz"),
                            scores=o.astype(np.float16), events=ev_rows,
                            proteins=np.array([str(p) for p in l[1]]))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", nargs="+", default=["lowfdr", "out_bajaclip_v2/bajaclip_v2.pt"])
    ap.add_argument("--in-dir", default="out_nmd")
    ap.add_argument("--manifest", default="out_eclip/eclip_manifest.tsv")
    ap.add_argument("--out-dir", default="out_predicted")
    ap.add_argument("--nonhit-pool", type=int, default=20000)
    ap.add_argument("--max-hit-events", type=int, default=60000)
    ap.add_argument("--min-reads", type=int, default=10)
    ap.add_argument("--fdr", type=float, default=0.05)
    ap.add_argument("--dpsi", type=float, default=0.1)
    ap.add_argument("--band", type=float, nargs=2, default=[0.2, 0.8])
    ap.add_argument("--workers", type=int, default=10)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)
    rng = np.random.default_rng(a.seed)

    ev = pd.read_csv(os.path.join(a.in_dir, "rmats_events.tsv.gz"), sep="\t")
    exps = pd.read_csv(os.path.join(a.in_dir, "rmats_experiments.tsv"), sep="\t")
    n = len(ev)
    lifted = ev["lifted"].astype(str).eq("True").values
    num = lambda c: pd.to_numeric(ev[c], errors="coerce").fillna(0).astype(np.int64).values
    chrom, strand = ev["chr"].values, ev["strand"].values
    iv = region_intervals(chrom, strand, num("a_start_38"), num("a_end_38"),
                          num("c1_end_38"), num("c2_start_38"))

    z = np.load(os.path.join(a.in_dir, "rmats_long.npz"))
    e_idx, x_idx, dpsi = z["event_idx"], z["exp_idx"], z["dpsi"]
    ijc2, sjc2 = z["ijc2"].astype(np.float32), z["sjc2"].astype(np.float32)
    psi = ijc2 / np.maximum(ijc2 + 2 * sjc2, 1e-9)
    ok = (((z["ijc1"] + z["sjc1"]) >= a.min_reads) & ((ijc2 + sjc2) >= a.min_reads)
          & np.isfinite(dpsi) & lifted[e_idx])
    hit = ok & (z["fdr"] < a.fdr) & (np.abs(dpsi) >= a.dpsi)
    band = (psi >= a.band[0]) & (psi <= a.band[1])

    # ---- which events to scan: every responder, plus a shared non-responder pool
    sel_path = os.path.join(a.out_dir, "events.npy")
    if os.path.exists(sel_path):
        ev_rows = np.load(sel_path)
    else:
        hits = np.unique(e_idx[hit])
        if len(hits) > a.max_hit_events:
            hits = rng.choice(hits, a.max_hit_events, replace=False)
        rest = np.setdiff1d(np.flatnonzero(lifted), hits)
        ev_rows = np.sort(np.concatenate([hits, rng.choice(rest, min(a.nonhit_pool, len(rest)),
                                                          replace=False)]))
        np.save(sel_path, ev_rows)
    print(f"{len(ev_rows):,} events to scan ({a.nonhit_pool:,} from the non-responder pool)")
    scan(a.models, ev_rows, iv, chrom, strand, a.out_dir, a.workers)

    pos = np.full(n, -1, dtype=np.int64)
    pos[ev_rows] = np.arange(len(ev_rows))

    # ---- sources: each model, plus measured eCLIP per cell line on the same events
    sources = {}
    for m in a.models:
        d = np.load(os.path.join(a.out_dir, f"scores_{label(m)}.npz"))
        assert np.array_equal(d["events"], ev_rows), f"{label(m)} cache is for another event set"
        sources[label(m)] = {None: ([str(p) for p in d["proteins"]], d["scores"].astype(np.float32))}
    if a.manifest and os.path.exists(a.manifest):
        man = pd.read_csv(a.manifest, sep="\t")
        gb = pd.DataFrame({"c": chrom[ev_rows], "s": strand[ev_rows],
                           "i": np.arange(len(ev_rows))}).groupby(["c", "s"])["i"]
        groups = {k: v.values for k, v in gb}
        iv_sel = {k: (v[0][ev_rows], v[1][ev_rows]) for k, v in iv.items()}
        sources["eclip"] = {}
        for cell, mm in man.groupby("cell_line"):
            rbps = sorted(mm["rbp"].unique())
            B = np.zeros((len(ev_rows), len(TESTED), len(rbps)), dtype=np.float32)
            for _, row in mm.iterrows():
                o = overlap_matrix(read_peaks(row["path"], 3.0, 3.0), groups, iv_sel, len(ev_rows))
                B[:, :len(REGIONS), rbps.index(row["rbp"])] = np.maximum(
                    B[:, :len(REGIONS), rbps.index(row["rbp"])], o)
            B[:, -1] = B[:, :len(REGIONS)].max(1)
            sources["eclip"][cell] = (rbps, B)

    order = np.argsort(x_idx, kind="stable")
    bounds = np.searchsorted(x_idx[order], np.arange(len(exps) + 1))
    rows = []
    for xi, ex in exps.iterrows():
        sl = order[bounds[xi]:bounds[xi + 1]]
        sl = sl[ok[sl] & (pos[e_idx[sl]] >= 0)]
        if hit[sl].sum() < 30:
            continue
        p_all, y_hit = pos[e_idx[sl]], hit[sl]
        hb = sl[hit[sl] & band[sl]]
        p_hb, y_down = pos[e_idx[hb]], dpsi[hb] < 0
        for src, by_cell in sources.items():
            entry = by_cell.get(None) or by_cell.get(ex["cell_line"])
            if entry is None or ex["target"] not in entry[0]:
                continue
            names, sc = entry
            j = names.index(ex["target"])
            for r, reg in enumerate(TESTED):
                A, D = sc[p_all, r], sc[p_hb, r]
                va, vd = np.isfinite(A[:, 0]), np.isfinite(D[:, 0])
                resp = auroc_cols(A[va], y_hit[va])
                dirn = auroc_cols(D[vd], y_down[vd]) if len(D) else np.full(len(names), np.nan)
                if src == "eclip":      # binary: a channel needs real bound counts
                    resp[A[va].sum(0) < 20] = np.nan
                    dirn[D[vd].sum(0) < 15] = np.nan
                z_r, pct_r = vs_mismatched(resp, j)
                z_d, pct_d = vs_mismatched(dirn, j)
                rows.append({"source": src, "rbp": ex["target"], "cell_line": ex["cell_line"],
                             "region": reg, "n_hits": int(y_hit.sum()),
                             "n_hits_band": int(len(hb)),
                             "response_auroc": resp[j], "response_z_mm": z_r,
                             "response_pct_mm": pct_r, "direction_auroc": dirn[j],
                             "direction_z_mm": z_d, "direction_pct_mm": pct_d})
    res = pd.DataFrame(rows)
    res.to_csv(os.path.join(a.out_dir, "predicted_readout.tsv"), sep="\t", index=False,
               float_format="%.4g")

    # like for like: only RBP/cell pairs that every source could score
    key = res["rbp"] + "/" + res["cell_line"]
    scored = [set(key[(res["source"] == s) & res["response_pct_mm"].notna()]) for s in sources]
    scored = [s for s in scored if s] or [set()]
    common = set.intersection(*scored)
    sub = res[key.isin(common)]
    summary = {"n_events_scanned": int(len(ev_rows)), "n_pairs_common": len(common)}
    for name, d in (("common_pairs", sub), ("all_pairs", res)):
        if d.empty:
            continue
        summary[name] = {
            "median_response_pct_mm": d.groupby(["source", "region"])["response_pct_mm"]
                                       .median().round(3).unstack().to_dict("index"),
            "median_response_auroc": d.groupby(["source", "region"])["response_auroc"]
                                      .median().round(3).unstack().to_dict("index"),
            "frac_pairs_response_z_gt_2": d.groupby(["source", "region"])["response_z_mm"]
                .apply(lambda s: float((s > 2).mean())).round(3).unstack().to_dict("index"),
            "n_direction_abs_z_gt_2.5": d[d["direction_z_mm"].abs() > 2.5]
                .groupby("source").size().to_dict()}
    with open(os.path.join(a.out_dir, "predicted_readout.json"), "w") as fh:
        json.dump(summary, fh, indent=2)
    print(f"\nRBP/cell pairs scored by every source: {len(common)}")
    print("median percentile of the matched channel among mismatched (0.5 = chance):")
    print(sub.groupby(["source", "region"])["response_pct_mm"].median().round(3)
             .unstack().reindex(columns=TESTED).to_string() if len(sub) else "  none")
    strong = res[res["direction_z_mm"].abs() > 2.5].sort_values("direction_z_mm")
    print("\ndirection, matched channel beyond 2.5 SD of mismatched "
          "(auroc > 0.5 = stabilizer where bound):")
    cols = ["source", "rbp", "cell_line", "region", "n_hits_band", "direction_auroc", "direction_z_mm"]
    print(strong[cols].to_string(index=False) if len(strong) else "  none")


if __name__ == "__main__":
    main()

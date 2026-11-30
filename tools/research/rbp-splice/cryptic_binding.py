#!/usr/bin/env python
"""Does predicted TDP-43 binding say which cryptic splice sites activate?

The companion question to evaluate/binding_vs_response.py, but against a DIRECT
readout. Knockdown dPSI mixes direct regulation with network effects, which is
where that analysis ran out of signal (matched 0.549 vs mismatched 0.549). TDP-43
cryptic exons are different: TDP-43 normally occupies the UG-rich intronic region
and represses the site, and losing TDP-43 de-represses it. If sequence-intrinsic
binding potential carries regulatory information anywhere, it should be here.

Positives are the unannotated splice sites of junctions induced by TDP-43
depletion (prepare/cryptic.py, recount3).

Decoys are built by importing evaluate.cryptic_benchmark.decoys with the same
seed, radius and count, so these are the SAME positions that scored AUC 0.866
for the splice-site model. The binding number is therefore directly comparable.

Three controls decide whether anything here is real:

  mismatched RBP   score the same contrast with other RBPs' channels. The
                   bajaclip adapter's own docstring reports the channels stay
                   highly correlated, so a raw AUC above 0.5 proves nothing;
                   only TARDBP-minus-mismatched is evidence about TDP-43.

  UG baseline      TDP-43 binds UG repeats. Longest UG run and UG dinucleotide
                   density in the same window are a motif count anyone can
                   compute. A 7.6 MB CNN has to beat them to have earned its
                   place.

  decoy distance   a TDP-43 footprint is hundreds of nt wide, so a decoy 200 nt
                   from the true site sits under the same footprint. AUC is
                   reported stratified by decoy distance; if signal appears only
                   for far decoys, the model is locating the region, not the site.

Positional structure is kept rather than collapsed with a max: binding is
aggregated into transcript-oriented offset bins, so an intronic enhancer and an
exonic one stay separable. Acceptors and donors are analysed separately because
the intron is on opposite sides.

Usage:
    python cryptic_binding.py --out-dir out
    python cryptic_binding.py --model lowfdr --chroms test
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np
import pandas as pd
from scipy.stats import spearmanr, wilcoxon
from sklearn.metrics import roc_auc_score

from bajasplice.config import paths
from bajasplice.genome import GenomeReader, MAIN_CHROMS, TEST_CHROMS, codes_to_str

# window-center offsets in TRANSCRIPT orientation, relative to the splice site.
# negative = upstream in transcript orientation (intronic for an acceptor,
# exonic for a donor), positive = downstream.
BINS = [(-500, -250), (-250, -100), (-100, -32), (-32, 32),
        (32, 100), (100, 250), (250, 500)]
HALF = 32                      # bajaclip window is 64 nt
FLANK = 500 + HALF             # sequence fetched either side of the site
MIN_POS = 20


def bin_name(lo, hi):
    return f"{lo:+d}_{hi:+d}".replace("+", "p").replace("-", "m")


BIN_NAMES = [bin_name(*b) for b in BINS]


# ---------------------------------------------------------------- model adapter


def resolve_device(d):
    """'auto' is a bajaclip convention; the bundle passes device straight to
    torch.load(map_location=...), which rejects it. Resolve it here."""
    if d and d != "auto":
        return d
    try:
        import torch
        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"


def get_scorer(which, device):
    """Returns (score_fn, proteins, reliable_set).

    score_fn(list_of_seqs) -> (n_seqs, n_proteins) probabilities.

    'libv1' is the packaged bajaclip (bundled weights, no config needed).
    'lowfdr' / 'enhanced_final' go through bajasplice.bajaclip to the original
    rbp_gene_scan bundle. Prefer lowfdr where RBP identity matters: that
    adapter's docstring measures it at 0.698 matched vs 0.516 mismatched on
    held-out eCLIP, against 0.598 vs 0.536 for enhanced.final.
    """
    if which == "libv1":
        from bajaclip.scan import load_model, load_reliable
        m = load_model(device=device)
        return (lambda seqs: m.score_windows(seqs)), list(m.proteins), load_reliable()

    # load the bundle checkpoint ONCE. bajasplice.bajaclip.score_sequences
    # reloads it per call, which here would mean once per batch.
    import torch
    from bajasplice import bajaclip as bc
    model, proteins, max_len, mtype, motifs = bc.load(which, device)
    model.eval()
    is_sphere = str(mtype).startswith("sphere")

    def score(seqs, batch=4096):
        X = np.stack([bc.encode(s, max_len) for s in seqs])
        S = np.stack([bc.sphere_features(s, motifs) for s in seqs])
        out = np.empty((len(seqs), len(proteins)), dtype=np.float32)
        with torch.no_grad():
            for i in range(0, len(seqs), batch):
                xb = torch.tensor(X[i:i + batch], dtype=torch.long, device=device)
                sb = torch.tensor(S[i:i + batch], dtype=torch.float32, device=device)
                logits = model(xb, sb) if is_sphere else model(xb)
                out[i:i + batch] = torch.sigmoid(logits).float().cpu().numpy()
        return out

    try:
        from bajaclip.scan import load_reliable
        reliable = load_reliable()
    except Exception:
        reliable = set()
    return score, list(proteins), reliable


# ---------------------------------------------------------------- site loading

def load_sites(chroms, fname="cryptic_junctions.tsv"):
    """Cryptic splice sites, in the same order cryptic_benchmark builds them.

    Order matters: the decoy rng is advanced site by site, so reproducing the
    published decoy set requires reproducing the iteration order exactly.
    """
    J = pd.read_csv(os.path.join(paths().interim, fname),
                    sep="\t", low_memory=False)
    # recount3 reports junctions on scaffolds and alt contigs
    # (chr1_KI270706v1_random and friends), which are absent from the primary
    # assembly FASTA and from every model's training set. cryptic_benchmark
    # never trips over them because TEST_CHROMS excludes them already, so this
    # filter changes nothing in test mode and the decoy rng stream is
    # unaffected there.
    n_all = len(J)
    J = J[J.chromosome.isin(MAIN_CHROMS)]
    if len(J) < n_all:
        print(f"dropped {n_all - len(J):,} junctions on scaffolds/alt contigs",
              flush=True)
    if chroms == "test":
        J = J[J.chromosome.isin(TEST_CHROMS)]
    sites, kd = [], {}
    for r in J.itertuples(index=False):
        st = r.strand if r.strand in "+-" else "+"
        if r.left_novel:
            k = (r.chromosome, int(r.start), st, "donor" if st == "+" else "acceptor")
            sites.append(k)
            kd[k] = max(kd.get(k, 0.0), float(r.kd_mean))
        if r.right_novel:
            k = (r.chromosome, int(r.end), st, "acceptor" if st == "+" else "donor")
            sites.append(k)
            kd[k] = max(kd.get(k, 0.0), float(r.kd_mean))
    sites = list(dict.fromkeys(sites))
    return sites, kd


# canonical TDP-43 cryptic acceptors, in the orientation evaluate/cryptic_known.py
# implies (STMN2 on +, UNC13A on -). Used only as a dataset positive control.
KNOWN_ACCEPTORS = [("STMN2", "chr8", 79616821),
                   ("UNC13A", "chr19", 17642542),
                   ("UNC13A", "chr19", 17642592)]


def check_positive_control(sites):
    """Does the positive set contain the events whose TDP-43 dependence is known?

    prepare/cryptic.py requires an UNANNOTATED splice site, so a cryptic exon
    that has since been annotated is excluded at the first step. GENCODE v50
    annotates the STMN2 cryptic exon in a minor isoform, which is the same trap
    the README documents for the gene index. That selects against the
    best-characterised events, so if none are present the positive set is not
    what its name suggests and no conclusion about TDP-43 follows from it.
    """
    found = []
    for gene, chrom, pos in KNOWN_ACCEPTORS:
        hit = any(c == chrom and abs(p - pos) <= 10 for c, p, _, _ in sites)
        found.append((gene, chrom, pos, hit))
        print(f"  positive control {gene:7s} {chrom}:{pos:,}  "
              f"{'present' if hit else 'ABSENT'}", flush=True)
    if not any(h for *_, h in found):
        print("\n  WARNING: no canonical TDP-43 cryptic event is in the positive\n"
              "  set. A null result here is a statement about this discovery\n"
              "  filter, not about TDP-43. See the note in check_positive_control.\n",
              flush=True)
    return [{"gene": g, "chrom": c, "pos": p, "present": h} for g, c, p, h in found]


def build_decoys(sites):
    """Dinucleotide-matched decoys, identical to evaluate/cryptic_benchmark."""
    from bajasplice.evaluate.cryptic_benchmark import decoys as make_decoys
    g = GenomeReader()
    rng = np.random.default_rng(0)
    items, owner = [], []
    for i, (chrom, pos, strand, which) in enumerate(sites):
        for d in make_decoys(g, chrom, strand, pos, which, rng):
            items.append((chrom, d, strand, which))
            owner.append(i)
    return items, np.array(owner, dtype=np.int64)


# ------------------------------------------------------------------- sequence

def fetch(g, chrom, pos, strand):
    """Transcript-oriented sequence centred on the site.

    GenomeReader reverse-complements a minus-strand request, so the site always
    lands at index FLANK and lower indices are always transcript-upstream. That
    is the whole reason strand is never handled downstream of here.
    """
    codes = g.codes(chrom, pos - FLANK, pos + FLANK, strand)
    return codes_to_str(codes)


def ug_features(seq, lo, hi):
    """Longest UG run and UG dinucleotide density over a bin's covered span."""
    a = max(0, FLANK + lo - HALF)
    b = min(len(seq), FLANK + hi + HALF)
    s = seq[a:b].replace("U", "T")
    if len(s) < 4:
        return 0.0, 0.0
    best = run = 0
    i = 0
    while i + 1 < len(s):
        if s[i:i + 2] in ("TG", "GT"):
            run += 1
            best = max(best, run)
            i += 2
        else:
            run = 0
            i += 1
    n_ug = sum(1 for i in range(len(s) - 1) if s[i:i + 2] in ("TG", "GT"))
    return float(best), n_ug / max(1, len(s) - 1)


# ------------------------------------------------------------------- scanning

def scan_positions(items, score_fn, cols, step, chunk, g):
    """Per-position binding aggregated into offset bins.

    Returns (B, UG, profile_sum, profile_n) where
      B  (n_items, n_bins, len(cols))  max score per bin per RBP
      UG (n_items, n_bins, 2)          longest UG run, UG density
      profile_sum/n                    for the mean positional profile
    """
    n = len(items)
    B = np.zeros((n, len(BINS), len(cols)), dtype=np.float32)
    UG = np.zeros((n, len(BINS), 2), dtype=np.float32)
    offsets_ref = None
    prof_sum = None
    prof_n = 0

    for lo_i in range(0, n, chunk):
        hi_i = min(n, lo_i + chunk)
        seqs, wins, who = [], [], []
        for idx in range(lo_i, hi_i):
            chrom, pos, strand, _ = items[idx]
            s = fetch(g, chrom, pos, strand)
            seqs.append(s)
            for start in range(0, len(s) - 2 * HALF + 1, step):
                wins.append(s[start:start + 2 * HALF])
                who.append((idx, start + HALF - FLANK))   # transcript offset
        P = score_fn(wins)[:, cols]
        who = np.array(who, dtype=np.int64)
        offs = who[:, 1]

        for j, (blo, bhi) in enumerate(BINS):
            m = (offs >= blo) & (offs < bhi)
            if not m.any():
                continue
            # unbuffered max-scatter: B starts at 0 and scores are >= 0, so this
            # is the per-position maximum over the bin's windows
            np.maximum.at(B[:, j, :], who[m, 0], P[m])

        for k, idx in enumerate(range(lo_i, hi_i)):
            for j, (blo, bhi) in enumerate(BINS):
                UG[idx, j] = ug_features(seqs[k], blo, bhi)

        # mean positional profile, first RBP column only (the RBP of interest)
        uniq = np.unique(offs)
        if offsets_ref is None:
            offsets_ref = uniq
            prof_sum = np.zeros(len(uniq), dtype=np.float64)
        if np.array_equal(uniq, offsets_ref):
            for t, o in enumerate(uniq):
                prof_sum[t] += P[offs == o, 0].sum()
            prof_n += hi_i - lo_i

        print(f"  scored {hi_i}/{n} positions", flush=True)

    return B, UG, offsets_ref, prof_sum, prof_n


# ------------------------------------------------------------------- analysis

def auc_or_nan(y, s):
    y = np.asarray(y)
    if y.sum() < MIN_POS or y.sum() == len(y) or np.allclose(s, s.flat[0]):
        return float("nan")
    return float(roc_auc_score(y, s))


def within_site(pos_scores, dec_scores, owner, n_sites):
    """Paired design: each site's percentile against its own decoys."""
    out = []
    for i in range(n_sites):
        d = dec_scores[owner == i]
        if len(d):
            out.append(float((pos_scores[i] > d).mean()))
    return np.array(out)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rbp", default="TARDBP")
    ap.add_argument("--model", default="libv1",
                    choices=["libv1", "lowfdr", "lowfdr_noposweight",
                             "enhanced", "enhanced_final"])
    ap.add_argument("--chroms", default="all", choices=["all", "test"])
    ap.add_argument("--junctions", default="cryptic_junctions.tsv",
                    help="junction table under the interim directory")
    ap.add_argument("--step", type=int, default=8, help="window stride (nt)")
    ap.add_argument("--chunk", type=int, default=200, help="positions per batch")
    ap.add_argument("--n-mismatch", type=int, default=25)
    ap.add_argument("--device", default="auto")
    ap.add_argument("--out-dir", default="out")
    a = ap.parse_args()

    os.makedirs(a.out_dir, exist_ok=True)

    sites, kd = load_sites(a.chroms, a.junctions)
    print(f"cryptic splice sites ({a.chroms} chromosomes): {len(sites)}", flush=True)
    if len(sites) < MIN_POS:
        raise SystemExit("too few cryptic sites to test")

    pc = check_positive_control(sites)
    dec_items, owner = build_decoys(sites)
    print(f"dinucleotide-matched decoys: {len(dec_items):,}", flush=True)

    dev = resolve_device(a.device)
    score_fn, proteins, reliable = get_scorer(a.model, dev)
    idx = {p.upper(): i for i, p in enumerate(proteins)}
    if a.rbp.upper() not in idx:
        raise SystemExit(f"{a.rbp} is not one of this model's {len(proteins)} channels")

    # column 0 is the RBP of interest, so the positional profile tracks it;
    # the rest are the mismatched control, drawn from the reliable set where
    # one is available (the other ~120 channels are documented as noisier).
    pool = [p for p in proteins
            if p.upper() != a.rbp.upper() and (not reliable or p.upper() in reliable)]
    rng = np.random.default_rng(0)
    mism = [pool[i] for i in rng.choice(len(pool), min(a.n_mismatch, len(pool)),
                                        replace=False)]
    names = [a.rbp] + mism
    cols = [idx[n.upper()] for n in names]
    print(f"model={a.model}  {a.rbp} + {len(mism)} mismatched channels "
          f"(reliable pool: {len(pool)})", flush=True)

    g = GenomeReader()
    print("scanning cryptic sites", flush=True)
    Bp, UGp, offs, prof_pos, np_pos = scan_positions(sites, score_fn, cols,
                                                     a.step, a.chunk, g)
    print("scanning decoys", flush=True)
    Bd, UGd, _, prof_dec, np_dec = scan_positions(dec_items, score_fn, cols,
                                                  a.step, a.chunk, g)

    # decoy distance to its own site, for stratification
    dist = np.array([abs(dec_items[i][1] - sites[owner[i]][1])
                     for i in range(len(dec_items))], dtype=np.int64)

    results = {"model": a.model, "rbp": a.rbp, "chroms": a.chroms,
               "junctions": a.junctions,
               "positive_control": pc,
               "step": a.step, "n_sites": len(sites), "n_decoys": len(dec_items),
               "n_mismatched_channels": len(mism), "by_site_type": {}}

    for stype in ("acceptor", "donor"):
        pm = np.array([s[3] == stype for s in sites])
        dm = pm[owner]
        if pm.sum() < MIN_POS:
            continue
        sub_owner = owner[dm]
        remap = -np.ones(len(sites), dtype=np.int64)
        remap[np.flatnonzero(pm)] = np.arange(pm.sum())
        sub_owner = remap[sub_owner]

        block = {"n_sites": int(pm.sum()), "n_decoys": int(dm.sum()), "bins": {}}
        for j, (blo, bhi) in enumerate(BINS):
            y = np.r_[np.ones(pm.sum()), np.zeros(dm.sum())]

            s_match = np.r_[Bp[pm, j, 0], Bd[dm, j, 0]]
            a_match = auc_or_nan(y, s_match)

            a_mis = [auc_or_nan(y, np.r_[Bp[pm, j, c], Bd[dm, j, c]])
                     for c in range(1, len(cols))]
            a_mis = np.array(a_mis, dtype=float)

            a_ug_run = auc_or_nan(y, np.r_[UGp[pm, j, 0], UGd[dm, j, 0]])
            a_ug_den = auc_or_nan(y, np.r_[UGp[pm, j, 1], UGd[dm, j, 1]])

            wp = within_site(Bp[pm, j, 0], Bd[dm, j, 0], sub_owner, int(pm.sum()))
            try:
                p_pair = float(wilcoxon(wp - 0.5, alternative="greater").pvalue) \
                    if len(wp) > 20 else float("nan")
            except ValueError:
                p_pair = float("nan")

            strat = {}
            for label, lo_d, hi_d in (("near_lt500", 0, 500),
                                      ("mid_500_1500", 500, 1500),
                                      ("far_gt1500", 1500, 10 ** 9)):
                km = dm & (dist >= lo_d) & (dist < hi_d)
                if km.sum() < MIN_POS:
                    continue
                yy = np.r_[np.ones(pm.sum()), np.zeros(km.sum())]
                strat[label] = {
                    "n_decoys": int(km.sum()),
                    "auc_matched": auc_or_nan(yy, np.r_[Bp[pm, j, 0], Bd[km, j, 0]]),
                }

            block["bins"][bin_name(blo, bhi)] = {
                "offset_range": [blo, bhi],
                "auc_matched": a_match,
                "auc_mismatched_mean": float(np.nanmean(a_mis)),
                "auc_mismatched_max": float(np.nanmax(a_mis)),
                "delta_vs_mismatched": (a_match - float(np.nanmean(a_mis))
                                        if a_match == a_match else float("nan")),
                "auc_ug_longest_run": a_ug_run,
                "auc_ug_density": a_ug_den,
                "beats_ug_baseline": bool(a_match == a_match
                                          and a_match > max(a_ug_run, a_ug_den)),
                "median_within_site_percentile": float(np.median(wp)) if len(wp) else float("nan"),
                "wilcoxon_p_paired": p_pair,
                "by_decoy_distance": strat,
            }

        # magnitude: among positives only, does binding track induction level?
        kdv = np.array([kd.get(s, np.nan) for s in sites])[pm]
        ok = np.isfinite(kdv)
        if ok.sum() > 20:
            block["magnitude"] = {}
            for j, b in enumerate(BINS):
                r = spearmanr(Bp[pm, j, 0][ok], kdv[ok])
                block["magnitude"][bin_name(*b)] = {
                    "spearman_r": float(r.statistic), "p": float(r.pvalue),
                    "n": int(ok.sum()),
                }
        results["by_site_type"][stype] = block

    # ---- outputs
    rows = []
    for arr, items_, lab in ((Bp, sites, 1), (Bd, dec_items, 0)):
        for i, (chrom, pos, strand, which) in enumerate(items_):
            rec = {"chrom": chrom, "pos": pos, "strand": strand, "site_type": which,
                   "label": lab,
                   "decoy_dist": int(dist[i]) if lab == 0 else 0,
                   "kd_mean": kd.get(items_[i], np.nan) if lab == 1 else np.nan}
            for j, b in enumerate(BINS):
                rec[f"{a.rbp}_{bin_name(*b)}"] = float(arr[i, j, 0])
                rec[f"ug_run_{bin_name(*b)}"] = float((UGp if lab else UGd)[i, j, 0])
            rows.append(rec)
    pd.DataFrame(rows).to_csv(os.path.join(a.out_dir, "cryptic_binding_positions.tsv"),
                             sep="\t", index=False)

    if offs is not None and np_pos and np_dec:
        pd.DataFrame({"offset": offs,
                      "mean_score_cryptic": prof_pos / np_pos,
                      "mean_score_decoy": prof_dec / np_dec}).to_csv(
            os.path.join(a.out_dir, "cryptic_binding_profile.tsv"), sep="\t", index=False)

    with open(os.path.join(a.out_dir, "cryptic_binding.json"), "w") as f:
        json.dump(results, f, indent=2)

    # ---- console summary
    for stype, block in results["by_site_type"].items():
        print(f"\n=== {stype}s: {block['n_sites']} cryptic vs {block['n_decoys']} decoys ===")
        print(f"  {'bin':>12} {'matched':>8} {'mismat':>8} {'delta':>7} "
              f"{'UGrun':>7} {'UGden':>7} {'within':>7}  beats UG")
        for name, b in block["bins"].items():
            print(f"  {name:>12} {b['auc_matched']:8.4f} {b['auc_mismatched_mean']:8.4f} "
                  f"{b['delta_vs_mismatched']:+7.4f} {b['auc_ug_longest_run']:7.4f} "
                  f"{b['auc_ug_density']:7.4f} {b['median_within_site_percentile']:7.4f}"
                  f"   {'yes' if b['beats_ug_baseline'] else 'no'}")
    print(f"\nwrote {a.out_dir}/cryptic_binding.json "
          f"(+ positions.tsv, profile.tsv)", flush=True)
    print("\nRead delta_vs_mismatched before auc_matched: a high matched AUC with "
          "delta near zero\nmeans generic bindability, not TDP-43. And an AUC that "
          "loses to UGrun/UGden means\nthe model added nothing over counting UG "
          "repeats.", flush=True)


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python
"""Train ExonNet: score an acceptor-donor pair as an exon.

Two stages, one architecture (see bajasplice.exons).

  exon          positives are annotated internal exons of canonical transcripts.
                Negatives come from the same window and are the pairs a scan
                would actually have to reject: the true acceptor with a wrong
                donor, a wrong acceptor with the true donor, and pairs with
                both ends wrong. Half are the strongest decoys by splice-site
                probability, half are random.
  exon_cryptic  the same network fine-tuned on released exons from a table
                (--cryptic), each against every candidate pair in its window.

The SpliceNet trunk is frozen. Only the small pair network is trained, so this
runs in minutes once the windows have been read.

The number to look at is not AUC. It is where the true pair ranks among all
candidate pairs in its own window, because that is the task: top-1 and top-5
recovery, next to the same ranking by the weaker of the two site probabilities.
A pair model that does not beat that baseline has added nothing.

Splits are by chromosome, the package convention: chr1/3/5/7/9 are never
trained on, chr2/4 pick the checkpoint.

    bajasplice train exon
    bajasplice train exon --cryptic ~/ml/cryptic_biology/consensus_events.tsv
    bajasplice train exon --cryptic-only --cryptic a.tsv --cryptic b.tsv
    bajasplice train exon --cryptic-only --cryptic a.tsv --bajaclip TARDBP --bajaclip-ckpt bajaclip_v3.pt
    bajasplice train exon --cryptic-only --cryptic a.tsv --cryptic-extra more.tsv

The cryptic stage is trained from scratch by default. Starting it from the
annotated-exon model was tried first and was worse than the baseline: on
annotated exons the strongest pair is the right one, on cryptic exons the
right pair is weak, so that starting point points the wrong way.
"""
import argparse, json, os, time

import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F

from bajasplice.config import paths, split_of
from bajasplice.exons import (ExonNet, FLANK, LEN_MAX, LEN_MIN, MIN_SITE, N_BIND, PairFeatures,
                              _softmax, annotation_mask, binding_track, enumerate_pairs, feature_dim,
                              load_clip, region_tracks, site_candidates)
from bajasplice.genome import GenomeReader
from bajasplice.scan import load_splicenet

WINDOW = 600            # intron kept on each side of the exon when building examples


def internal_exons(exons, max_exons, rng):
    """Internal exons (both sites are real splice sites) of canonical protein-coding transcripts."""
    from bajasplice.datasets import canonical_transcripts
    keep = set(canonical_transcripts(exons).transcript_id)
    ce = exons[exons.transcript_id.isin(keep)].sort_values(["transcript_id", "start"])
    first = ce.groupby("transcript_id").start.transform("min")
    last = ce.groupby("transcript_id").end.transform("max")
    L = ce.end - ce.start + 1
    ce = ce[(ce.start != first) & (ce.end != last) & (L >= LEN_MIN) & (L <= LEN_MAX)]
    ce = ce.drop_duplicates(["chrom", "strand", "start", "end"])
    if len(ce) > max_exons:
        ce = ce.iloc[rng.choice(len(ce), max_exons, replace=False)]
    return ce[["chrom", "strand", "start", "end"]].reset_index(drop=True)


class Annotation:
    """Annotated exons near a window, from every transcript, for masking decoys."""

    def __init__(self, exons):
        self.by = {}
        for (c, s), g in exons.groupby(["chrom", "strand"]):
            g = g.drop_duplicates(["start", "end"]).sort_values("start")
            self.by[(c, s)] = (g.start.to_numpy(), g.end.to_numpy(), int((g.end - g.start).max()) + 1)

    def near(self, chrom, strand, lo, hi):
        if (chrom, strand) not in self.by:
            return np.zeros(0, int), np.zeros(0, int)
        st, en, mx = self.by[(chrom, strand)]
        i, j = np.searchsorted(st, lo - mx), np.searchsorted(st, hi, "right")
        m = en[i:j] >= lo
        return st[i:j][m], en[i:j][m]


def read_cryptic(path, genome):
    """An exon table with chrom, strand, start, end. Decides 0- or 1-based start by the sequence.

    Tables in this project come in both conventions, and guessing wrong moves
    every acceptor by one base. So both are tried, and the one under which more
    exons are flanked by AG and GT is kept. The share is printed.
    """
    df = pd.read_csv(path, sep=None, engine="python")
    df = df.rename(columns={"chromosome": "chrom", "chr": "chrom"})
    if "kind" in df.columns:
        df = df[df.kind == "paired"]
    df = df[df.strand.isin(["+", "-"])].dropna(subset=["start", "end"])
    # junction tables carry unplaced scaffolds that the genome FASTA and the chromosome splits do not
    from bajasplice.config import MAIN_CHROMS
    n_all = len(df)
    df = df[df.chrom.isin(MAIN_CHROMS)]
    if len(df) < n_all:
        print(f"{path}: {n_all - len(df)} rows on contigs outside the main chromosomes left out", flush=True)
    df = df.astype({"start": int, "end": int}).drop_duplicates(["chrom", "strand", "start", "end"])

    def share(shift):
        ok = 0
        for r in df.itertuples():
            s, e = r.start + shift, r.end
            up = genome.codes(r.chrom, s - 2, s - 1, "+")
            dn = genome.codes(r.chrom, e + 1, e + 2, "+")
            if r.strand == "+":
                ok += (up[0] == 1 and up[1] == 3 and dn[0] == 3 and dn[1] == 4)      # AG ... GT
            else:
                ok += (up[0] == 1 and up[1] == 2 and dn[0] == 2 and dn[1] == 4)      # AC ... CT on the plus strand
        return ok / max(len(df), 1)

    s0, s1 = share(0), share(1)
    shift = 1 if s1 > s0 else 0
    print(f"{path}: {len(df)} exons; flanked by AG and GT {s0:.0%} read as 1-based, {s1:.0%} read as "
          f"0-based start -> using {'0-based start' if shift else '1-based'}", flush=True)
    df["start"] += shift
    L = df.end - df.start + 1
    return df[(L >= LEN_MIN) & (L <= LEN_MAX)][["chrom", "strand", "start", "end"]].reset_index(drop=True)


def collect(table, trunk, context, device, genome, ann, rng, mode, n_neg=8, cap=200,
            window=WINDOW, min_site=MIN_SITE, clip=None, bind_rbps=(), bind_step=8):
    """Feature rows for every exon in `table` and its decoy pairs.

    mode "sampled": n_neg decoys per exon, mixed kinds (stage 1).
    mode "all": every candidate pair in the window up to `cap`, strongest half
    and a random half (cryptic stage and all ranking metrics).
    `window` is the intron kept on each side. 600 nt is enough to learn from
    but far too little to test on: with a few candidates per window nearly any
    score ranks the true pair first. The cryptic stage therefore uses windows
    of several kb, which is closer to what a gene scan has to sort through.
    Returns X, y, group, site_min, recoverable. `recoverable` marks rows whose
    true pair has both sites at or above the candidate floor; a scan cannot
    return the others at all, so they are counted as misses, not dropped.
    """
    X, Y, G, B, R = [], [], [], [], []
    dropped = {"no AG/GT": 0, "edge": 0}
    for gi, r in enumerate(table.itertuples()):
        lo, hi = r.start - window - FLANK, r.end + window + FLANK
        if lo < 1:
            dropped["edge"] += 1
            continue
        feats, logit, codes = region_tracks(trunk, context, r.chrom, lo, hi, r.strand, device, genome)
        n = len(codes)
        a0, d0 = ((r.start - 1) - lo, (r.end + 1) - lo) if r.strand == "+" else (hi - (r.end + 1), hi - (r.start - 1))
        if not (codes[a0 - 1] == 1 and codes[a0] == 3 and codes[d0] == 3 and codes[d0 + 1] == 4):
            dropped["no AG/GT"] += 1
            continue
        p = _softmax(logit)
        es, ee = ann.near(r.chrom, r.strand, lo, hi)
        exonic, ann_a, ann_d = annotation_mask(es, ee, lo, hi, r.strand)
        # the exon under study is not annotation for this purpose: its own body and sites stay usable
        exonic[a0 + 1:d0] = False
        ok_a, ok_d = ~exonic & ~ann_a, ~exonic & ~ann_d
        ai, di = site_candidates(codes, p[:, 1], p[:, 2], ok_a, ok_d,
                                 min_site=0.0 if mode == "sampled" else min_site)
        ai, di = ai[ai != a0], di[di != d0]
        bind = binding_track(clip, codes, bind_rbps, bind_step) if clip is not None else None
        pf = PairFeatures(feats, logit, codes, bind=bind)
        if mode == "sampled":
            sets = []
            sw_d = di[(di - a0 - 1 >= LEN_MIN) & (di - a0 - 1 <= LEN_MAX)]       # true acceptor, wrong donor
            sw_a = ai[(d0 - ai - 1 >= LEN_MIN) & (d0 - ai - 1 <= LEN_MAX)]       # wrong acceptor, true donor
            sets.append((np.full(len(sw_d), a0), sw_d, n_neg // 4))
            sets.append((sw_a, np.full(len(sw_a), d0), n_neg // 4))
            pa, pd_ = enumerate_pairs(ai, di)
            sets.append((pa, pd_, n_neg - 2 * (n_neg // 4)))
            na, nd = [], []
            for a, d, k in sets:
                if not len(a):
                    continue
                sm = np.minimum(p[a, 1], p[d, 2])
                top = np.argsort(-sm)[:k - k // 2]
                rest = np.setdiff1d(np.arange(len(a)), top)
                pick = np.concatenate([top, rng.choice(rest, min(k // 2, len(rest)), replace=False)])
                na.append(a[pick]); nd.append(d[pick])
            na = np.concatenate(na) if na else np.zeros(0, np.int64)
            nd = np.concatenate(nd) if nd else np.zeros(0, np.int64)
        else:
            # the true sites compete too: a scan would pair them with every neighbour
            aa = np.sort(np.concatenate([ai, [a0]])); dd = np.sort(np.concatenate([di, [d0]]))
            na, nd = enumerate_pairs(aa, dd)
            keep = ~((na == a0) & (nd == d0))
            na, nd = na[keep], nd[keep]
            if len(na) > cap:
                sm = np.minimum(p[na, 1], p[nd, 2])
                top = np.argsort(-sm)[:cap // 2]
                rest = np.setdiff1d(np.arange(len(na)), top)
                pick = np.concatenate([top, rng.choice(rest, cap // 2, replace=False)])
                na, nd = na[pick], nd[pick]
        a = np.concatenate([[a0], na]).astype(np.int64)
        d = np.concatenate([[d0], nd]).astype(np.int64)
        X.append(pf(a, d).astype(np.float16))
        y = np.zeros(len(a), np.int8); y[0] = 1
        Y.append(y); G.append(np.full(len(a), gi, np.int32)); B.append(np.minimum(p[a, 1], p[d, 2]).astype(np.float32))
        R.append(np.full(len(a), bool(p[a0, 1] >= min_site and p[d0, 2] >= min_site)))
        if gi % 2000 == 0:
            print(f"   {gi:,}/{len(table):,} windows", flush=True)
    if not X:
        raise SystemExit("no usable exons")
    print(f"   kept {len(X):,} exons; dropped {dropped}", flush=True)
    return np.concatenate(X), np.concatenate(Y), np.concatenate(G), np.concatenate(B), np.concatenate(R)


def rank_metrics(y, g, score, recoverable=None):
    """Where the true pair ranks inside its own group.

    With `recoverable`, an exon whose own sites fall below the candidate floor
    is a miss at every k: recall is over all exons, not only the findable ones.
    """
    order = np.lexsort((-score, g))
    gs, ys = g[order], y[order]
    first = np.r_[True, gs[1:] != gs[:-1]]
    pos_in_group = np.arange(len(gs)) - np.maximum.accumulate(np.where(first, np.arange(len(gs)), 0))
    rank = (pos_in_group[ys == 1] + 1).astype(float)
    size = np.bincount(gs)[gs[ys == 1]]
    out = {"n_exons": int(len(rank))}
    if recoverable is not None:
        rec = recoverable[order][ys == 1]
        out["recoverable"] = float(rec.mean())
        rank[~rec] = np.inf
    for k in (1, 5, 10, 25):
        out[f"top{k}"] = float((rank <= k).mean())
    from sklearn.metrics import roc_auc_score
    out.update(median_rank=float(np.median(rank)), median_group_size=float(np.median(size)),
               auc=float(roc_auc_score(y, score)) if 0 < y.sum() < len(y) else float("nan"))
    return out


@torch.no_grad()
def predict(model, X, device, batch=65536):
    model.eval()
    out = np.zeros(len(X), np.float32)
    for i in range(0, len(X), batch):
        out[i:i + batch] = model(torch.from_numpy(X[i:i + batch].astype(np.float32)).to(device)).float().cpu().numpy()
    return out


def fit(model, tr, va, device, epochs, lr, batch=4096, seed=0):
    """Train on (X, y); keep the epoch with the best validation top-1. Returns history."""
    Xt, yt = torch.from_numpy(tr[0].astype(np.float32)), torch.from_numpy(tr[1].astype(np.float32))
    pw = torch.tensor(float((yt == 0).sum() / max((yt == 1).sum(), 1)), device=device)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    gen = torch.Generator().manual_seed(seed)
    best, state, hist = -1.0, None, []
    for ep in range(epochs):
        model.train()
        perm = torch.randperm(len(Xt), generator=gen)
        tot = 0.0
        for i in range(0, len(perm) - 1, batch):        # a batch of one would break BatchNorm
            j = perm[i:i + batch]
            if len(j) < 2:
                continue
            loss = F.binary_cross_entropy_with_logits(model(Xt[j].to(device)), yt[j].to(device), pos_weight=pw)
            opt.zero_grad(set_to_none=True); loss.backward(); opt.step()
            tot += loss.item() * len(j)
        m = rank_metrics(va[1], va[2], predict(model, va[0], device), va[4] if len(va) > 4 else None)
        m.update(epoch=ep, train_loss=tot / len(Xt))
        hist.append(m)
        print(f"   epoch {ep}: loss {m['train_loss']:.4f}  val top-1 {m['top1']:.3f}  top-5 {m['top5']:.3f}  top-25 {m['top25']:.3f}  AUC {m['auc']:.3f}", flush=True)
        key = m["top5"] + 0.5 * m["top1"] + 0.1 * m["top25"] + 1e-3 * m["auc"]      # top-1 alone is too coarse on a few dozen exons
        if key > best:
            best = key
            state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    model.load_state_dict(state)
    return hist


def by_split(table):
    sp = table.chrom.map(split_of)
    return {k: table[sp == k].reset_index(drop=True) for k in ("train", "val", "test")}


def save(model, args, name, extra):
    path = os.path.join(paths().models, f"{name}.pt")
    torch.save({"model": model.state_dict(), "args": args}, path)
    with open(os.path.join(paths().results, f"{name}_metrics.json"), "w") as f:
        json.dump(extra, f, indent=2)
    print(f"saved {path}", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--max-exons", type=int, default=40000, help="annotated exons sampled for stage 1")
    ap.add_argument("--neg", type=int, default=8, help="decoy pairs per annotated exon")
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--hidden", type=int, default=128)
    ap.add_argument("--cryptic", action="append", default=[], help="exon table(s): chrom, strand, start, end")
    ap.add_argument("--cryptic-extra", action="append", default=[],
                    help="more exon table(s) used for training and validation only. The test set stays "
                         "the --cryptic exons, so runs with and without the extra exons are comparable")
    ap.add_argument("--cryptic-only", action="store_true", help="skip stage 1 and start from models/exon.pt")
    ap.add_argument("--cryptic-epochs", type=int, default=30)
    ap.add_argument("--cryptic-lr", type=float, default=1e-3)
    ap.add_argument("--cryptic-window", type=int, default=10000,
                    help="intron searched on each side of a cryptic exon, for training and for the test")
    ap.add_argument("--cryptic-cap", type=int, default=400, help="decoy pairs kept per cryptic exon")
    ap.add_argument("--cryptic-from-exon", action="store_true",
                    help="start the cryptic model from models/exon.pt instead of from scratch")
    ap.add_argument("--min-site", type=float, default=MIN_SITE, help="candidate floor on site probability")
    ap.add_argument("--bajaclip", help="RBP(s) whose BajaCLIP predicted binding is added as input, e.g. TARDBP")
    ap.add_argument("--bajaclip-control", default="PTBP1,HNRNPC,FUS",
                    help="other RBPs' predicted binding, each tried in place of the target as the control")
    ap.add_argument("--bajaclip-ckpt", help="BajaCLIP checkpoint (default: BAJACLIP_CKPT or the bundled one)")
    ap.add_argument("--bajaclip-step", type=int, default=8)
    ap.add_argument("--splicenet-ckpt")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()

    rng = np.random.default_rng(a.seed)
    torch.manual_seed(a.seed)
    trunk, context, device = load_splicenet(a.splicenet_ckpt)
    ch = trunk.head.in_channels
    genome = GenomeReader()
    from bajasplice.prepare.gencode import load_exons
    exons = load_exons(usecols=["chrom", "start", "end", "strand", "gene_id", "transcript_id",
                                "gene_name", "gene_type", "mane", "basic"])
    ann = Annotation(exons)
    margs = {"in_dim": feature_dim(ch), "hidden": a.hidden, "dropout": 0.2, "flank": FLANK,
             "len_min": LEN_MIN, "len_max": LEN_MAX, "context": context, "channels": ch}
    model = ExonNet(margs["in_dim"], a.hidden).to(device)
    t0 = time.time()

    if a.cryptic_only:
        print("stage 1 skipped", flush=True)
    else:
        sp = by_split(internal_exons(exons, a.max_exons, rng))
        print(f"stage 1, annotated internal exons: {({k: len(v) for k, v in sp.items()})}", flush=True)
        tr = collect(sp["train"], trunk, context, device, genome, ann, rng, "sampled", a.neg)
        # validation and test use every candidate pair, the same task as a scan
        va = collect(sp["val"].head(3000), trunk, context, device, genome, ann, rng, "all")
        te = collect(sp["test"].head(5000), trunk, context, device, genome, ann, rng, "all")
        hist = fit(model, tr, va, device, a.epochs, a.lr, seed=a.seed)
        res = {"test": rank_metrics(te[1], te[2], predict(model, te[0], device), te[4]),
               "test_baseline_site_min": rank_metrics(te[1], te[2], te[3], te[4]),
               "val_history": hist, "args": vars(a), "minutes": (time.time() - t0) / 60}
        print("TEST exon model          ", json.dumps(res["test"]), flush=True)
        print("TEST baseline (site min) ", json.dumps(res["test_baseline_site_min"]), flush=True)
        save(model, margs, "exon", res)

    if not a.cryptic:
        return 0
    tab = pd.concat([read_cryptic(p, genome) for p in a.cryptic]).drop_duplicates().reset_index(drop=True)
    sp = by_split(tab)
    print(f"cryptic stage: {({k: len(v) for k, v in sp.items()})} exons by split", flush=True)
    if a.cryptic_extra:
        ext = pd.concat([read_cryptic(p, genome) for p in a.cryptic_extra]).drop_duplicates()
        have = set(map(tuple, tab.to_numpy()))
        ext = ext[[tuple(r) not in have for r in ext.to_numpy()]].reset_index(drop=True)
        es = by_split(ext)
        # an extra exon that overlaps a test exon would leak it into training under another pair of ends
        for k in ("train", "val"):
            sp[k] = pd.concat([sp[k], es[k]]).drop_duplicates().reset_index(drop=True)
        print(f"extra exons (train and validation only): {len(es['train'])} train, {len(es['val'])} val; "
              f"{len(es['test'])} on test chromosomes left out. Now {({k: len(v) for k, v in sp.items()})}", flush=True)
    kw = dict(window=a.cryptic_window, min_site=a.min_site)
    target = [r.strip().upper() for r in (a.bajaclip or "").split(",") if r.strip()]
    control = [r.strip().upper() for r in a.bajaclip_control.split(",") if r.strip() and r.strip().upper() not in target] if target else []
    if target:
        clip = load_clip(a.bajaclip_ckpt)
        control = [r for r in control if r in clip.idx]
        kw.update(clip=clip, bind_rbps=target + control, bind_step=a.bajaclip_step)
        print(f"BajaCLIP predicted binding: target {target}, controls {control}", flush=True)
    # decoys are capped for training only; validation and test rank against every candidate pair
    data = {k: collect(v, trunk, context, device, genome, ann, rng, "all",
                       cap=a.cryptic_cap if k == "train" else 10 ** 9, **kw)
            for k, v in sp.items() if len(v)}
    if not all(k in data for k in ("train", "val", "test")):
        raise SystemExit("need cryptic exons on train, val (chr2/4) and test (chr1/3/5/7/9) chromosomes")
    te = data["test"]
    res = {"n": {k: int(v[1].sum()) for k, v in data.items()},
           "window": a.cryptic_window, "min_site": a.min_site,
           "test_baseline_site_min": rank_metrics(te[1], te[2], te[3], te[4])}
    exon_pt = os.path.join(paths().models, "exon.pt")
    if os.path.exists(exon_pt):
        # the annotated-exon model, as trained, on the cryptic test: a zero-shot reference
        zs = ExonNet(margs["in_dim"], a.hidden).to(device)
        zs.load_state_dict(torch.load(exon_pt, map_location="cpu", weights_only=False)["model"])
        res["test_annotated_exon_model"] = rank_metrics(te[1], te[2], predict(zs, te[0][:, :margs["in_dim"]], device), te[4])
        if a.cryptic_from_exon:
            model.load_state_dict(zs.state_dict())
    elif a.cryptic_from_exon:
        raise SystemExit("--cryptic-from-exon needs models/exon.pt; run `bajasplice train exon` first")
    print(f"cryptic model starts from {'models/exon.pt' if a.cryptic_from_exon else 'scratch'}", flush=True)
    base = margs["in_dim"]

    def sub(d, cols):
        return (d[0][:, cols],) + tuple(d[1:])

    def run(cols, init=None, label=""):
        torch.manual_seed(a.seed)
        m = ExonNet(len(cols), a.hidden).to(device)
        if init is not None:
            m.load_state_dict(init)
        print(f"-- {label}", flush=True)
        h = fit(m, sub(data["train"], cols), sub(data["val"], cols), device, a.cryptic_epochs, a.cryptic_lr, batch=1024, seed=a.seed)
        return m, rank_metrics(te[1], te[2], predict(m, te[0][:, cols], device), te[4]), h

    seq_cols = np.arange(base)
    model, res["test_cryptic_model"], hist = run(seq_cols, model.state_dict() if a.cryptic_from_exon else None, "sequence features only")
    res.update(val_history=hist, args=vars(a), tables=a.cryptic)
    save(model, margs, "exon_cryptic", {k: v for k, v in res.items()})
    if target:
        # THE CONTROL THAT DECIDES IT. Predicted binding tracks of different RBPs are correlated, so a
        # gain from "TDP-43 binding" may be a gain from generic bindability or from UG content. The same
        # model is therefore refitted with another RBP's track in the target's place. Only the excess of
        # the target over those refits can be credited to the target.
        block = lambda i: base + N_BIND * i + np.arange(N_BIND)
        t_cols = np.concatenate([seq_cols] + [block(i) for i in range(len(target))])
        bmodel, res["test_with_binding"], bh = run(t_cols, None, f"sequence + predicted binding of {','.join(target)}")
        res["test_mismatched_binding"] = {}
        for j, r in enumerate(control):
            _, mm, _ = run(np.concatenate([seq_cols, block(len(target) + j)]), None, f"control: sequence + predicted binding of {r}")
            res["test_mismatched_binding"][r] = mm
        down = te[0][:, base + 2].astype(np.float32)          # mean predicted binding, 100 nt past the donor
        res["test_binding_alone_downstream"] = rank_metrics(te[1], te[2], down, te[4])
        res["test_ug_alone_downstream"] = rank_metrics(te[1], te[2], te[0][:, base - 1].astype(np.float32), te[4])
        bargs = dict(margs, in_dim=len(t_cols), bind_rbps=target, bind_step=a.bajaclip_step,
                     bajaclip_ckpt=str(a.bajaclip_ckpt) if a.bajaclip_ckpt else None)
        save(bmodel, bargs, "exon_cryptic_clip", dict(res, val_history_binding=bh))
    for k in ("test_baseline_site_min", "test_ug_alone_downstream", "test_binding_alone_downstream",
              "test_annotated_exon_model", "test_cryptic_model", "test_with_binding"):
        if k in res:
            print(f"CRYPTIC {k:<30}", json.dumps(res[k]), flush=True)
    for r, mm in res.get("test_mismatched_binding", {}).items():
        print(f"CRYPTIC {'control binding ' + r:<30}", json.dumps(mm), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

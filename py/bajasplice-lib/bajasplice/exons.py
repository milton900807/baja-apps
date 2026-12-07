"""Find exons de novo as acceptor-donor pairs.

The splice-site network scores one position at a time. That is the wrong unit
for a cryptic exon: its two sites are individually weak (median probability
0.02 at the acceptor and 0.09 at the donor in the TDP-43 set) and what makes it
an exon is the pair, the body between them and what sits just outside. So this
module scores the pair.

    1. run the SpliceNet trunk once over the region and keep its per-position
       features, not only the three output probabilities
    2. list candidate acceptors (AG) and donors (GT) above a low floor and pair
       every acceptor with every donor that would make an exon of plausible
       length
    3. score each pair with ExonNet, a small network over the trunk features
       at the acceptor, at the donor, averaged over the exon body and over
       both flanks, plus exon length and UG-repeat content

Each prediction is therefore an exon with both ends: an acceptor and a donor.

Coordinates. A splice site is named by its intron base, as everywhere else in
the package: the acceptor is the G of the AG (last intron base), the donor is
the G of the GT (first intron base). All arithmetic here is done in transcript
orientation, index t along the region as it is transcribed, so strand is
handled exactly twice: once when the tracks are built and once when results
are turned back into genomic coordinates. In transcript index the exon is
a+1 .. d-1 and its length is d - a - 1.

Two checkpoints, same architecture:

    exon          trained on annotated internal exons against decoy pairs
    exon_cryptic  the same network fine-tuned on TDP-43 repressed exons

`exon_cryptic` is what `bajasplice exons` uses when it exists. It answers
"which pair here looks like a TDP-43 repressed exon", which is narrower than
"cryptic exon" in general; the UG-repeat inputs are there for that reason.

    bajasplice exons --gene UNC13A --top 20
    bajasplice exons --region chr8:79611000-79620000:+ --model exon
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn as nn

from bajasplice.genome import GenomeReader, one_hot
from bajasplice.scan import chunk_offsets, load_splicenet, gene_span

__all__ = ["FLANK", "LEN_MIN", "LEN_MAX", "ExonNet", "feature_dim", "region_tracks", "load_clip", "binding_track",
           "PairFeatures", "site_candidates", "enumerate_pairs", "suppress_overlaps",
           "annotation_mask", "load_exonnet", "score_region", "find_exons"]

FLANK = 100                 # intron summarised on each side of the exon
LEN_MIN, LEN_MAX = 25, 500  # exon lengths considered; the TDP-43 set is 79-191 nt at its quartiles
MIN_SITE = 0.001            # floor on site probability for a candidate; cryptic sites sit near 0.02
MAX_SITES = 20000           # per region and site type, strongest first
SEGMENT = 400_000           # regions longer than this are scanned in overlapping pieces
N_SCALAR = 12               # 3 + 3 site logits, 3 length terms, 3 UG fractions
N_BIND = 4                  # per RBP: mean predicted binding upstream, in the exon, 100 nt and 30 nt past the donor


def feature_dim(ch: int, n_rbps: int = 0) -> int:
    """Length of one pair's feature vector for a trunk with `ch` channels and n_rbps binding tracks."""
    return 5 * ch + N_SCALAR + N_BIND * n_rbps


def load_clip(ckpt=None):
    """BajaCLIP, for predicted RBP binding as an input. Optional: only needed for models trained with it."""
    try:
        from bajaclip.scan import load_model
    except ImportError as e:
        raise SystemExit("predicted binding needs the bajaclip package: pip install -e <baja-apps>/py/bajaclip-lib") from e
    return load_model(ckpt)


def binding_track(clip, codes, rbps, step=8):
    """Per-position predicted binding, (n, len(rbps)), for a transcript-oriented sequence.

    BajaCLIP scores a window and reports it at the window center; the values
    are interpolated to every base. They are kept as log-odds because the
    probabilities sit near 0 or 1 over most of an intron and an average of
    saturated numbers says little.
    """
    from bajaclip.scan import scan_sequence
    from bajasplice.genome import codes_to_str
    miss = [r for r in rbps if r.upper() not in clip.idx]
    if miss:
        raise SystemExit(f"BajaCLIP checkpoint has no channel for: {', '.join(miss)}")
    cols = [clip.idx[r.upper()] for r in rbps]
    centers, sc = scan_sequence(clip, codes_to_str(codes), cols, step=step)
    sc = np.clip(np.asarray(sc, np.float64).reshape(len(centers), len(cols)), 1e-4, 1 - 1e-4)
    lo = np.log(sc / (1 - sc))
    x = np.arange(len(codes))
    order = np.argsort(centers)
    return np.stack([np.interp(x, centers[order], lo[order, k]) for k in range(len(cols))], 1).astype(np.float32)


class ExonNet(nn.Module):
    """Pair features -> one logit: is this acceptor-donor pair used as an exon."""

    def __init__(self, in_dim, hidden=128, dropout=0.2):
        super().__init__()
        self.norm = nn.BatchNorm1d(in_dim)      # trunk features are unscaled
        self.net = nn.Sequential(
            nn.Linear(in_dim, hidden), nn.ReLU(), nn.Dropout(dropout),
            nn.Linear(hidden, hidden // 2), nn.ReLU(), nn.Dropout(dropout),
            nn.Linear(hidden // 2, 1))

    def forward(self, x):
        return self.net(self.norm(x)).squeeze(-1)


@torch.no_grad()
def region_tracks(model, context, chrom, start, end, strand, device, genome=None, chunk=5000):
    """Trunk features, logits and sequence for a region, in transcript orientation.

    Returns (feats (n, ch), logit (n, 3), codes (n,)). Index t runs 5' to 3'
    along the transcript: genomic position start + t on the plus strand and
    end - t on the minus strand.

    Every chunk is read with context/2 of real sequence on both sides, so a
    position gets the same features whatever chunk it falls in. That is what
    lets training (short windows) and scanning (whole genes) share one head.
    """
    g = genome or GenomeReader()
    n = end - start + 1
    c = context // 2
    ch = model.head.in_channels
    feats = np.zeros((n, ch), np.float32)
    logit = np.zeros((n, 3), np.float32)
    for off in range(0, n, chunk):
        L = min(chunk, n - off)
        s = start + off
        codes = g.codes(chrom, s - c, s + L - 1 + c, strand)
        x = torch.from_numpy(one_hot(codes)[None]).to(device)
        with torch.autocast("cuda", dtype=torch.bfloat16, enabled=device.type == "cuda"):
            h = model.trunk(x)
            if c > 0:
                h = h[:, :, c:-c]
            lg = model.head(h)
        where = chunk_offsets(off, L, strand)       # genomic offsets, see scan.py
        feats[where] = h[0].float().T.cpu().numpy()[:L]
        logit[where] = lg[0].float().T.cpu().numpy()[:L]
    if strand == "-":
        feats, logit = feats[::-1], logit[::-1]
    return np.ascontiguousarray(feats), np.ascontiguousarray(logit), g.codes(chrom, start, end, strand)


def _softmax(logit):
    z = logit - logit.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


class PairFeatures:
    """Feature vectors for many (acceptor, donor) pairs over one region.

    Averages over the exon body and the flanks come from cumulative sums, so a
    million pairs cost a million subtractions and no loop.
    """

    def __init__(self, feats, logit, codes, flank=FLANK, bind=None):
        self.n, self.ch = feats.shape
        self.bcs = None
        if bind is not None:
            self.bcs = np.zeros((self.n + 1, bind.shape[1]), np.float64)
            np.cumsum(bind, 0, out=self.bcs[1:])
        self.flank = flank
        self.feats, self.logit = feats, logit
        self.cs = np.zeros((self.n + 1, self.ch), np.float64)
        np.cumsum(feats, 0, out=self.cs[1:])
        # a base counts as UG-repeat if it sits in a GT or TG dinucleotide
        step = ((codes[:-1] == 3) & (codes[1:] == 4)) | ((codes[:-1] == 4) & (codes[1:] == 3))
        ug = np.zeros(self.n, bool)
        ug[:-1] |= step
        ug[1:] |= step
        self.ug = np.concatenate([[0], np.cumsum(ug)]).astype(np.float64)

    def _span(self, lo, hi):
        """Clipped [lo, hi] inclusive -> (lo, hi + 1, count)."""
        lo = np.clip(lo, 0, self.n)
        hi1 = np.clip(hi + 1, 0, self.n)
        hi1 = np.maximum(hi1, lo)
        return lo, hi1, np.maximum(hi1 - lo, 1)

    def _mean(self, lo, hi):
        lo, hi1, cnt = self._span(lo, hi)
        return (self.cs[hi1] - self.cs[lo]) / cnt[:, None]

    def _ug(self, lo, hi):
        lo, hi1, cnt = self._span(lo, hi)
        return (self.ug[hi1] - self.ug[lo]) / cnt

    def __call__(self, a, d):
        a = np.asarray(a, np.int64)
        d = np.asarray(d, np.int64)
        L = (d - a - 1).astype(np.float64)
        f = self.flank
        extra = []
        if self.bcs is not None:
            def bmean(lo, hi):
                lo, hi1, cnt = self._span(lo, hi)
                return (self.bcs[hi1] - self.bcs[lo]) / cnt[:, None]
            # (pairs, rbps, 4) -> one block of N_BIND columns per RBP
            b = np.stack([bmean(a - f, a - 1), bmean(a + 1, d - 1), bmean(d + 1, d + f), bmean(d + 1, d + 30)], 2)
            extra = [b.reshape(len(a), -1)]
        return np.concatenate([
            self.feats[a], self.feats[d],
            self._mean(a + 1, d - 1),               # exon body
            self._mean(a - f, a - 1),               # upstream intron
            self._mean(d + 1, d + f),               # downstream intron
            self.logit[a], self.logit[d],
            np.stack([np.log10(np.maximum(L, 1)) / 3.0, L < 50, L > 300,
                      self._ug(a - f, a - 1), self._ug(a + 1, d - 1), self._ug(d + 1, d + f)], 1),
        ] + extra, 1).astype(np.float32)


def site_candidates(codes, acc_p, don_p, ok_acc=None, ok_don=None,
                    min_site=MIN_SITE, max_sites=MAX_SITES):
    """Transcript indices of candidate acceptors (the G of AG) and donors (the G of GT).

    GC donors, about 1% of real ones, are not considered.
    """
    ag = np.flatnonzero((codes[:-1] == 1) & (codes[1:] == 3)) + 1
    gt = np.flatnonzero((codes[:-1] == 3) & (codes[1:] == 4))
    out = []
    for idx, p, ok in ((ag, acc_p, ok_acc), (gt, don_p, ok_don)):
        keep = p[idx] >= min_site
        if ok is not None:
            keep &= ok[idx]
        idx = idx[keep]
        if len(idx) > max_sites:
            idx = np.sort(idx[np.argsort(-p[idx])[:max_sites]])
        out.append(idx)
    return out[0], out[1]


def enumerate_pairs(acc_idx, don_idx, len_min=LEN_MIN, len_max=LEN_MAX):
    """Every (acceptor, donor) with len_min <= d - a - 1 <= len_max. Inputs sorted."""
    lo = np.searchsorted(don_idx, acc_idx + len_min + 1, "left")
    hi = np.searchsorted(don_idx, acc_idx + len_max + 1, "right")
    cnt = hi - lo
    total = int(cnt.sum())
    if total == 0:
        return np.zeros(0, np.int64), np.zeros(0, np.int64)
    a = np.repeat(acc_idx, cnt)
    j = np.repeat(lo, cnt) + np.arange(total) - np.repeat(np.cumsum(cnt) - cnt, cnt)
    return a.astype(np.int64), don_idx[j].astype(np.int64)


def suppress_overlaps(a, d, score, max_iou=0.5, limit=5000):
    """Greedy: keep the best pair, drop lower-scoring pairs that mostly overlap it.

    Without this the top of the list is one exon repeated with neighbouring
    AGs and GTs. Variants that share an end but differ enough in the other
    (UNC13A 128 and 178 nt) survive at the default threshold.
    """
    order = np.argsort(-score)[:limit]
    keep = []
    for i in order:
        s, e = a[i] + 1, d[i] - 1
        ok = True
        for k in keep:
            ks, ke = a[k] + 1, d[k] - 1
            inter = min(e, ke) - max(s, ks) + 1
            if inter > 0 and inter / ((e - s + 1) + (ke - ks + 1) - inter) > max_iou:
                ok = False
                break
        if ok:
            keep.append(i)
    return np.array(keep, np.int64)


def annotation_mask(exon_starts, exon_ends, start, end, strand):
    """(exonic, annotated_acceptor, annotated_donor) boolean arrays in transcript index.

    exon_starts/exon_ends are genomic, 1-based inclusive. The annotated site of
    an exon lies one base outside it, so it is intronic and has to be masked
    separately from the exon body.
    """
    n = end - start + 1
    exonic = np.zeros(n, bool)
    ann_a = np.zeros(n, bool)
    ann_d = np.zeros(n, bool)

    def t(pos):
        return pos - start if strand == "+" else end - pos

    for s, e in zip(exon_starts, exon_ends):
        lo, hi = sorted((t(int(s)), t(int(e))))
        exonic[max(lo, 0):max(hi + 1, 0)] = True
        acc_g, don_g = (int(s) - 1, int(e) + 1) if strand == "+" else (int(e) + 1, int(s) - 1)
        for arr, g in ((ann_a, acc_g), (ann_d, don_g)):
            if start <= g <= end:
                arr[t(g)] = True
    return exonic, ann_a, ann_d


def load_exonnet(ckpt=None, name=None, device=None):
    """(model, args). With no name, exon_cryptic if present, else exon."""
    names = [name] if name else ["exon_cryptic", "exon"]
    path = None
    if ckpt:
        path = Path(ckpt)
    else:
        # not resolve_checkpoint: BAJASPLICE_CKPT names the splice-site model and must not be read as this one
        from bajasplice.config import paths
        from bajasplice.weights import bundled
        for nm in names:
            cand = [paths().models / f"{nm}.pt", bundled(nm)]
            path = next((c for c in cand if c is not None and Path(c).exists()), None)
            if path is not None:
                break
    if path is None:
        raise FileNotFoundError(
            f"no exon model ({' or '.join(names)}). Train one with `bajasplice train exon`, "
            f"pass --ckpt, or use --baseline to rank by splice-site probability alone.")
    device = device or torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ck = torch.load(str(path), map_location="cpu", weights_only=False)
    a = ck["args"]
    model = ExonNet(a["in_dim"], a.get("hidden", 128), a.get("dropout", 0.2)).to(device).eval()
    model.load_state_dict(ck["model"])
    return model, dict(a, path=str(path))


@torch.no_grad()
def _head_scores(head, X, device, batch=65536):
    out = np.zeros(len(X), np.float32)
    for i in range(0, len(X), batch):
        x = torch.from_numpy(X[i:i + batch]).to(device)
        out[i:i + batch] = torch.sigmoid(head(x)).float().cpu().numpy()
    return out


def score_region(trunk, context, head, chrom, start, end, strand, device, genome=None,
                 exons=None, allow_annotated_end=False, min_site=MIN_SITE,
                 len_min=LEN_MIN, len_max=LEN_MAX, flank=FLANK, clip=None, bind_rbps=(), bind_step=8):
    """All candidate pairs in one region, scored. Returns a DataFrame in genomic coordinates.

    `exons` is a frame with start/end of annotated exons; pairs inside them or
    reusing both of an exon's own sites are left out. With head=None the score
    is the weaker of the two site probabilities, the baseline a model must beat.
    """
    feats, logit, codes = region_tracks(trunk, context, chrom, start, end, strand, device, genome)
    p = _softmax(logit)
    acc_p, don_p = p[:, 1], p[:, 2]
    n = len(codes)
    ann_a = ann_d = np.zeros(n, bool)
    ok_a = ok_d = None
    if exons is not None and len(exons):
        exonic, ann_a, ann_d = annotation_mask(exons.start.to_numpy(), exons.end.to_numpy(),
                                               start, end, strand)
        ok_a, ok_d = ~exonic, ~exonic
        if not allow_annotated_end:
            ok_a, ok_d = ok_a & ~ann_a, ok_d & ~ann_d
    ai, di = site_candidates(codes, acc_p, don_p, ok_a, ok_d, min_site)
    a, d = enumerate_pairs(ai, di, len_min, len_max)
    if len(a):
        known = ann_a[a] & ann_d[d]                 # an annotated exon, not a discovery
        a, d = a[~known], d[~known]
    cols = ["chrom", "strand", "acceptor", "donor", "exon_start", "exon_end", "length", "score",
            "acc_prob", "don_prob", "site_min", "ug_down", "in_frame",
            "acceptor_annotated", "donor_annotated"]
    if not len(a):
        return pd.DataFrame(columns=cols + ["_a", "_d"])
    bind = binding_track(clip, codes, bind_rbps, bind_step) if clip is not None else None
    pf = PairFeatures(feats, logit, codes, flank, bind)
    site_min = np.minimum(acc_p[a], don_p[d])
    if head is None:
        score = site_min
    else:
        score = np.zeros(len(a), np.float32)
        for i in range(0, len(a), 200_000):         # features are built in slices to bound memory
            score[i:i + 200_000] = _head_scores(head, pf(a[i:i + 200_000], d[i:i + 200_000]), device)
    g = (lambda t: start + t) if strand == "+" else (lambda t: end - t)
    ga, gd = g(a), g(d)
    es, ee = (ga + 1, gd - 1) if strand == "+" else (gd + 1, ga - 1)
    df = pd.DataFrame({
        "chrom": chrom, "strand": strand, "acceptor": ga, "donor": gd,
        "exon_start": es, "exon_end": ee, "length": d - a - 1, "score": score,
        "acc_prob": acc_p[a], "don_prob": don_p[d], "site_min": site_min,
        "ug_down": pf._ug(d + 1, d + flank), "in_frame": (d - a - 1) % 3 == 0,
        "acceptor_annotated": ann_a[a], "donor_annotated": ann_d[d]})
    return df[cols].assign(_a=a, _d=d)


def find_exons(gene=None, region=None, top=20, model=None, ckpt=None, splicenet_ckpt=None,
               baseline=False, allow_annotated_end=False, all_pairs=False,
               min_site=MIN_SITE, len_min=LEN_MIN, len_max=LEN_MAX, device=None, genome=None,
               full_annotation=False, bajaclip_ckpt=None):
    """Ranked candidate exons in a gene or interval, each with its acceptor and donor.

    gene    a gene symbol; annotated exons are masked so the list is novel exons
    region  (chrom, start, end, strand); nothing is masked

    Returns a DataFrame, best first. df.attrs records which model produced it.
    """
    trunk, context, device = load_splicenet(splicenet_ckpt, device)
    head, hargs = (None, {"path": "baseline: weaker splice-site probability"})
    flank = FLANK
    bkw = {}
    if not baseline:
        head, hargs = load_exonnet(ckpt, model, device)
        bind_rbps = list(hargs.get("bind_rbps") or [])
        want = feature_dim(trunk.head.in_channels, len(bind_rbps))
        if hargs["in_dim"] != want:
            raise SystemExit(f"exon model expects {hargs['in_dim']} features, this splice-site model "
                             f"gives {want}; they were not trained together")
        flank = hargs.get("flank", FLANK)
        if bind_rbps:
            clip = load_clip(bajaclip_ckpt or hargs.get("bajaclip_ckpt"))
            bkw = dict(clip=clip, bind_rbps=bind_rbps, bind_step=hargs.get("bind_step", 8))
    if gene:
        chrom, gs, ge, strand, gex = gene_span(gene)
        if full_annotation:
            # the gene index may hold one transcript per gene; exons of the others would be
            # reported as novel. The flat table has every transcript and is slow to read.
            from bajasplice.prepare.gencode import load_exons
            ex = load_exons(usecols=["chrom", "start", "end", "strand"])
            gex = ex[(ex.chrom == chrom) & (ex.strand == strand) & (ex.end >= gs) & (ex.start <= ge)]
    else:
        chrom, gs, ge, strand = region
        gex = None
    over = len_max + 2 * flank + 2
    parts = []
    for s in range(gs, ge + 1, SEGMENT):
        e = min(ge, s + SEGMENT - 1 + over)
        parts.append(score_region(trunk, context, head, chrom, s, e, strand, device, genome, gex,
                                  allow_annotated_end, min_site, len_min, len_max, flank, **bkw))
        if e == ge:
            break
    parts = [p for p in parts if len(p)] or parts[:1]
    df = pd.concat(parts, ignore_index=True)
    n_pairs = len(df)
    if n_pairs:
        df = df.drop_duplicates(["acceptor", "donor"]).reset_index(drop=True)
        n_pairs = len(df)
        if not all_pairs:
            # transcript order along the whole region, so overlap is judged the same on both strands
            ta = (df.acceptor - gs if strand == "+" else ge - df.acceptor).to_numpy()
            td = (df.donor - gs if strand == "+" else ge - df.donor).to_numpy()
            df = df.iloc[suppress_overlaps(ta, td, df.score.to_numpy())]
        df = df.sort_values("score", ascending=False).head(top).reset_index(drop=True)
        df.insert(0, "rank", np.arange(1, len(df) + 1))
    df = df.drop(columns=["_a", "_d"], errors="ignore")
    df.attrs.update(model=hargs.get("path"), n_pairs=n_pairs, masked=gene is not None,
                    span=(chrom, gs, ge, strand))
    return df


def main():
    ap = argparse.ArgumentParser(description="find candidate exons (acceptor and donor together)")
    ap.add_argument("--gene")
    ap.add_argument("--region", help="chr:start-end:strand")
    ap.add_argument("--top", type=int, default=20)
    ap.add_argument("--model", choices=["exon", "exon_cryptic", "exon_cryptic_clip"],
                    help="default: exon_cryptic if trained, else exon. exon_cryptic_clip also "
                         "uses BajaCLIP predicted binding")
    ap.add_argument("--bajaclip-ckpt", help="BajaCLIP checkpoint, for exon_cryptic_clip")
    ap.add_argument("--ckpt", help="exon model checkpoint")
    ap.add_argument("--splicenet-ckpt")
    ap.add_argument("--baseline", action="store_true",
                    help="no exon model: rank by the weaker of the two site probabilities")
    ap.add_argument("--allow-annotated-end", action="store_true",
                    help="also report exons that reuse one annotated splice site")
    ap.add_argument("--all-pairs", action="store_true", help="do not merge overlapping candidates")
    ap.add_argument("--full-annotation", action="store_true",
                    help="mask exons of every annotated transcript, not only those in the gene index (slower)")
    ap.add_argument("--locate", help="START-END of a known exon (1-based): print where it ranks among all pairs")
    ap.add_argument("--min-site", type=float, default=MIN_SITE)
    ap.add_argument("--length", default=f"{LEN_MIN}-{LEN_MAX}", help="exon length range, nt")
    ap.add_argument("--out")
    a = ap.parse_args()
    if not (a.gene or a.region):
        raise SystemExit("give --gene or --region")
    region = None
    if a.region and not a.gene:
        loc, strand = a.region.rsplit(":", 1)
        chrom, rng = loc.split(":")
        s, e = (int(v.replace(",", "")) for v in rng.split("-"))
        region = (chrom, s, e, strand)
    lo, hi = (int(v) for v in a.length.split("-"))
    if a.locate:
        ls, le = (int(v.replace(",", "")) for v in a.locate.split("-"))
        full = find_exons(a.gene, region, 10 ** 9, a.model, a.ckpt, a.splicenet_ckpt, a.baseline,
                          a.allow_annotated_end, True, a.min_site, lo, hi, full_annotation=a.full_annotation,
                          bajaclip_ckpt=a.bajaclip_ckpt)
        hit = full[(full.exon_start == ls) & (full.exon_end == le)] if len(full) else full
        if len(hit):
            r = hit.iloc[0]
            by_site = int((full.site_min > r.site_min).sum()) + 1
            print(f"{a.locate}: rank {int(r['rank']):,} of {len(full):,} pairs by score ({r.score:.3f}); "
                  f"rank {by_site:,} by weaker site probability; acceptor {r.acc_prob:.4f}, donor {r.don_prob:.4f}")
        else:
            print(f"{a.locate}: not among the {len(full):,} candidate pairs. Either a site is below "
                  f"--min-site {a.min_site}, the exon is masked as annotated, or it is not AG...GT. "
                  f"Try --min-site 0.")
        return 0
    df = find_exons(a.gene, region, a.top, a.model, a.ckpt, a.splicenet_ckpt, a.baseline,
                    a.allow_annotated_end, a.all_pairs, a.min_site, lo, hi,
                    full_annotation=a.full_annotation, bajaclip_ckpt=a.bajaclip_ckpt)
    chrom, gs, ge, strand = df.attrs["span"]
    print(f"{a.gene or a.region}: {chrom}:{gs:,}-{ge:,} ({strand}); "
          f"{df.attrs['n_pairs']:,} candidate pairs; "
          f"{'annotated exons masked' if df.attrs['masked'] else 'no annotation mask'}")
    print(f"model: {df.attrs['model']}")
    if len(df):
        show = df[["rank", "acceptor", "donor", "length", "score", "acc_prob", "don_prob", "ug_down"]]
        print(show.to_string(index=False, float_format=lambda v: f"{v:.3f}"))
    if a.out:
        df.to_csv(a.out, sep="\t", index=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

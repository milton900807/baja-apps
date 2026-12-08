"""Identify TDP-43 repressor exons from RNA-seq, then annotate them from sequence.

`find` ranks what COULD be a repressor exon. It cannot say that one is: the
architecture is far too common. What defines a repressor exon is behaviour, not
sequence: it is spliced in when TDP-43 is lost and not when it is present. So
this module starts from junction reads in loss and control samples, and only
afterwards asks the sequence models about the exons it has called.

    1. read junction counts            recount3 study files, or STAR SJ.out.tab
    2. call released junctions         unannotated splice site, present across
                                       the loss samples, absent from controls
    3. assemble exons                  a junction that ends on a novel site and
                                       one that starts on a novel site, 25 to
                                       500 nt apart on one strand
    4. annotate                        gene name; and, when asked, UG occupancy
                                       and threshold band, the ExonNet pair
                                       score, known or new, bigWig coverage

One dataset is not a finding. `junction_table` writes the pooled reads of every
junction next to the calls, so that merge.py can ask of an exon called in one
dataset whether another dataset released it, saw it, or could not have seen it.

THE NULL IS THE SAME RULE RUN BACKWARDS. Every call is repeated with loss and
control swapped. Junctions "released" in controls cannot be TDP-43 biology, so
their count is the false-positive rate of the rule on this dataset, and it is
printed next to the forward count. On neuronal nuclei that lost nuclear TDP-43
the strict rule gives 33 forward and 0 reverse; on a FUS knockout it gives 43
forward and 112 reverse. A dataset where the two are similar has no directional
release, whatever the list looks like, and the summary says so.

Coordinates. A junction is its intron, first and last base, 1-based inclusive,
which is what both recount3 and STAR write. An exon is its first and last base,
1-based inclusive. So the junction upstream (genomically left) of an exon ends
at exon_start - 1 and the one on the right starts at exon_end + 1.

An event with only one released junction is reported too, as a single novel
splice site without exon coordinates: an exon that reuses an annotated site, or
one that ends in a polyadenylation site and has no donor (STMN2 exon 2a).
"""
from __future__ import annotations

import gzip
import re

import numpy as np
import pandas as pd

# Assembled chromosomes only. Junction files also carry unplaced scaffolds (chr9_KI270718v1_random),
# which a primary-assembly FASTA does not hold, so an exon called there cannot be read back or annotated.
MAIN_CHROM = re.compile(r"^(chr)?(\d+|X|Y)$")
LEN_MIN, LEN_MAX = 25, 500
MIN_READS = 2          # reads for a sample to count as supporting a junction
FOLD = 3.0             # loss over control, in reads per million junction reads
POOLED_STEPS = (6, 8, 10, 12, 16, 24)   # reads summed over the loss samples that the pooled tier may ask for
POOLED_FP = 0.10       # the pooled tier is used at the first step where swapped exons are at most this share
# A splice site counts as annotated when one of these recount3 sources carries it: GENCODE (gC) or RefSeq (rG).
# recount3 also flags sites known only to CHESS, AceView or the SIB set, which are assembled from RNA-seq and
# ESTs and include rare junctions. The acceptor of STMN2 exon 2a is annotated in CHESS alone, and with every
# source trusted the most reproducible TDP-43 junction there is was removed before its reads were looked at.
SOURCES = ("gC", "rG")

__all__ = ["choose_pooled", "Junctions", "read_recount3", "read_star", "call_released", "assemble",
           "identify", "annotate_known", "annotate_sequence", "annotate_coverage", "summarize",
           "load_genes", "annotate_genes", "junction_table"]


class Junctions:
    """Junction table plus a counts matrix for the loss and control samples.

    table columns: chrom, start, end, strand, left_novel, right_novel
    R: raw reads, X: reads per million junction reads; both (junctions, samples)
    loss, control: column index arrays into R and X
    """

    def __init__(self, table, R, loss, control, total=None, source=""):
        R = np.asarray(R, np.float32)
        tot = np.asarray(total if total is not None else R.sum(0), np.float64).copy()   # library size counts every junction
        main = table.chrom.astype(str).str.match(MAIN_CHROM).to_numpy()
        self.n_off_main = int((~main).sum())
        self.table = table[main].reset_index(drop=True)
        self.R = R[main]
        tot[tot == 0] = 1.0
        self.X = (self.R / tot * 1e6).astype(np.float32)
        self.loss, self.control = np.asarray(loss, int), np.asarray(control, int)
        self.source = source
        if len(self.loss) == 0 or len(self.control) == 0:
            raise ValueError("need at least one loss sample and one control sample")

    def swapped(self):
        j = Junctions.__new__(Junctions)
        j.table, j.R, j.X, j.source, j.n_off_main = self.table, self.R, self.X, self.source, self.n_off_main
        j.loss, j.control = self.control, self.loss
        return j


def _read_mm(path, n_rows, cols):
    """recount3 MatrixMarket counts, dense for the wanted sample columns only."""
    want = {int(c): i for i, c in enumerate(cols)}
    M = np.zeros((n_rows, len(cols)), np.float32)
    tot = np.zeros(len(cols), np.float64)
    opener = gzip.open if str(path).endswith(".gz") else open
    with opener(path, "rt") as fh:
        header_done = False
        for chunk in pd.read_csv(fh, sep=r"\s+", comment="%", header=None, chunksize=2_000_000,
                                 names=["r", "c", "v"]):
            if not header_done:
                chunk = chunk.iloc[1:]              # first data line is the matrix size
                header_done = True
            c = chunk.c.to_numpy()
            keep = np.isin(c, list(want))
            r, c, v = chunk.r.to_numpy()[keep], c[keep], chunk.v.to_numpy()[keep]
            ci = np.fromiter((want[int(x)] for x in c), int, len(c))
            M[r.astype(int) - 1, ci] = v
    tot[:] = M.sum(0)
    return M, tot


def _unannotated(col, sources):
    """True where a recount3 annotation string names none of the trusted sources. None trusts every source."""
    col = col.fillna("0").astype(str)
    if sources is None:
        return (col == "0").to_numpy()
    pat = r"(?:^|,)(?:" + "|".join(re.escape(x) for x in sources) + ")"
    return (~col.str.contains(pat, regex=True)).to_numpy()


def read_recount3(directory, study, loss, control, groups=None, sources=SOURCES):
    """Junctions for one recount3 study.

    loss / control are regular expressions matched against each sample's title
    and attributes in sra.sra.<study>.MD.gz. Or pass `groups`, a frame with
    columns sample and group ('loss' / 'control'), where sample is a run
    accession or a rail_id; then the metadata file is not needed.

    sources: which annotations make a splice site annotated, as recount3 source
    prefixes. The default is GENCODE and RefSeq; None trusts every source.
    """
    d = str(directory).rstrip("/")
    rr = pd.read_csv(f"{d}/sra.junctions.{study}.ALL.RR.gz", sep="\t",
                     dtype={"left_annotated": str, "right_annotated": str})
    ids = pd.read_csv(f"{d}/sra.junctions.{study}.ALL.ID.gz", sep="\t").rail_id.to_numpy()
    col_of = {int(r): i + 1 for i, r in enumerate(ids)}             # MatrixMarket columns are 1-based
    if groups is None:
        md = pd.read_csv(f"{d}/sra.sra.{study}.MD.gz", sep="\t").fillna("")
        text = (md.get("sample_title", "").astype(str) + " | " + md.get("sample_attributes", "").astype(str)
                + " | " + md.get("experiment_title", "").astype(str))
        is_loss = text.str.contains(loss, case=False, regex=True)
        is_ctl = text.str.contains(control, case=False, regex=True) & ~is_loss
        rails = {"loss": md.rail_id[is_loss].astype(int).tolist(), "control": md.rail_id[is_ctl].astype(int).tolist()}
    else:
        g = groups.copy()
        g["sample"] = g["sample"].astype(str)
        rails = {"loss": [], "control": []}
        run2rail = {}
        try:
            md = pd.read_csv(f"{d}/sra.sra.{study}.MD.gz", sep="\t")
            run2rail = dict(zip(md.external_id.astype(str), md.rail_id.astype(int)))
        except FileNotFoundError:
            pass
        for s, grp in zip(g["sample"], g["group"]):
            rail = run2rail.get(s, int(s) if s.isdigit() else None)
            if rail in col_of and grp in rails:
                rails[grp].append(rail)
    cols = [col_of[r] for r in rails["loss"] + rails["control"] if r in col_of]
    M, tot = _read_mm(f"{d}/sra.junctions.{study}.ALL.MM.gz", len(rr), cols)
    nl = sum(r in col_of for r in rails["loss"])
    mot = (rr.left_motif.astype(str) + rr.right_motif.astype(str)).isin(["GTAG", "CTAC"])
    keep = (mot & rr.strand.isin(["+", "-"])).to_numpy() & (M.sum(1) > 0)
    t = pd.DataFrame({"chrom": rr.chromosome, "start": rr.start, "end": rr.end, "strand": rr.strand,
                      "left_novel": _unannotated(rr.left_annotated, sources),
                      "right_novel": _unannotated(rr.right_annotated, sources)})[keep]
    return Junctions(t, M[keep], np.arange(nl), np.arange(nl, len(cols)), tot, source=f"recount3 {study}")


def read_star(loss_files, control_files, annotated_sites=None):
    """Junctions from STAR SJ.out.tab files, one per sample.

    STAR flags a junction as annotated, not a splice site. A site is taken as
    annotated when any annotated junction in any sample uses it, or when it is
    in `annotated_sites`, a set of (chrom, position) intron-end positions.
    Junctions with undefined strand or a non GT-AG motif are left out.
    """
    frames = []
    for k, f in enumerate(list(loss_files) + list(control_files)):
        d = pd.read_csv(f, sep="\t", header=None, usecols=[0, 1, 2, 3, 4, 5, 6],
                        names=["chrom", "start", "end", "strand", "motif", "annotated", "n"])
        d = d[(d.strand > 0) & (d.motif == 1)]
        d["sample"] = k
        frames.append(d)
    a = pd.concat(frames, ignore_index=True)
    a["strand"] = np.where(a.strand == 1, "+", "-")
    key = ["chrom", "start", "end", "strand"]
    t = a.groupby(key, sort=False).annotated.max().reset_index()
    idx = pd.Series(np.arange(len(t)), index=pd.MultiIndex.from_frame(t[key]))
    R = np.zeros((len(t), len(frames)), np.float32)
    R[idx.loc[pd.MultiIndex.from_frame(a[key])].to_numpy(), a["sample"].to_numpy()] = a.n.to_numpy()
    ann = t[t.annotated == 1]
    left = set(zip(ann.chrom, ann.start)) | set(annotated_sites or ())
    right = set(zip(ann.chrom, ann.end)) | set(annotated_sites or ())
    t["left_novel"] = [k not in left for k in zip(t.chrom, t.start)]
    t["right_novel"] = [k not in right for k in zip(t.chrom, t.end)]
    nl = len(list(loss_files))
    return Junctions(t.drop(columns="annotated"), R, np.arange(nl), np.arange(nl, len(frames)), source="STAR junction files")


def call_released(J, fold=FOLD, min_reads=MIN_READS, require_novel=True, min_pooled=0):
    """Per junction: the tier it reaches, and the numbers behind it.

    strict   reads in every loss sample, and the LOWEST loss level above
             `fold` times the highest control
    relaxed  an unannotated site; reads in every loss sample, or all but one
             when there are four or more; mean loss level at least `fold`
             times the highest control
    pooled   the same fold, with the reads counted over the loss group: at
             least `min_pooled` in all, from at least half of the samples.
             Only with min_pooled > 0, and only ever used to build exons

    The pooled tier exists because the other two ask for depth, not for
    evidence. A catalog exon typically has one read per sample on its weaker
    junction and none in any control: clean, and invisible to a per-sample
    rule. But a pooled junction alone is worth nothing. On neuronal nuclei 512
    junctions pass it on loss and 522 with the groups swapped. What survives
    the swap is the PAIR: two pooled junctions 25 to 500 nt apart on one
    strand, 50 exons against 15 there and 24 against 1 in motor neurons. So
    `assemble` pairs pooled junctions into exons and never reports one alone,
    and `choose_pooled` sets the read count per dataset from the swapped run.

    `released` is strict or relaxed; `pooled` also includes those.

    require_novel=False drops the unannotated-site condition. Some repressor
    exons have since been annotated in GENCODE, and the novelty rule cannot see
    those. Without it the rule also picks up ordinary alternative exons that
    differ between the groups, so the swapped-group count matters even more.
    """
    L, C = J.loss, J.control
    novel = (J.table.left_novel | J.table.right_novel).to_numpy() if require_novel else np.ones(len(J.table), bool)
    support = (J.R[:, L] >= min_reads).sum(1)
    need = len(L) if len(L) < 4 else len(L) - 1
    mean_l, max_c = J.X[:, L].mean(1), J.X[:, C].max(1)
    up = novel & (mean_l > fold * max_c) & (mean_l > 0)
    relaxed = up & (support >= need)
    strict = relaxed & (support == len(L)) & (J.X[:, L].min(1) > fold * max_c)
    pooled = relaxed.copy()
    if min_pooled:
        half = min(max(2, -(-len(L) // 2)), len(L))
        pooled |= up & (J.R[:, L].sum(1) >= min_pooled) & ((J.R[:, L] >= 1).sum(1) >= half)
    return pd.DataFrame({"released": relaxed, "strict": strict, "pooled": pooled, "n_support": support,
                         "cpm_loss": mean_l, "cpm_control": J.X[:, C].mean(1), "cpm_control_max": max_c})


def choose_pooled(J, fold=FOLD, min_reads=MIN_READS, len_min=LEN_MIN, len_max=LEN_MAX, require_novel=True,
                  steps=POOLED_STEPS, max_fp=POOLED_FP):
    """The lowest pooled read count at which this dataset's swapped run stays quiet; 0 when none does.

    At each step the pooled exons are counted on loss and with the groups
    swapped. The first step with at least five on loss and at most `max_fp`
    times as many swapped is used. A dataset that never gets there (two
    knockdown samples against four controls gives 2 forward and 69 swapped)
    has no pooled tier, and its calls are the strict and relaxed ones alone.
    """
    Js = J.swapped()
    for n in steps:
        count = []
        for jj in (J, Js):
            E, _ = assemble(jj, call_released(jj, fold, min_reads, require_novel, n), len_min, len_max, require_novel)
            count.append(int((E.tier == "pooled").sum()) if len(E) else 0)
        if count[0] >= 5 and count[1] <= max_fp * count[0]:
            return n
    return 0


TIER_RANK = {"strict": 0, "relaxed": 1, "pooled": 2}


def _tier(calls, *idx):
    if all(calls.strict[i] for i in idx):
        return "strict"
    return "relaxed" if all(calls.released[i] for i in idx) else "pooled"


def _usage(J, which):
    """Share of the reads at a junction's ANNOTATED end that this junction takes, loss and control.

    which: 'left' uses the start position as the shared site, 'right' the end.
    Pooled over samples in each group. A junction with no annotated end has no
    reference and gets NaN from the caller.
    """
    pos = J.table.start if which == "left" else J.table.end
    key = J.table.chrom.astype(str) + ":" + pos.astype(str) + J.table.strand
    out = []
    for cols in (J.loss, J.control):
        s = pd.Series(J.R[:, cols].sum(1))
        tot = s.groupby(key.to_numpy()).transform("sum").to_numpy()
        out.append(np.where(tot > 0, s.to_numpy() / np.maximum(tot, 1), np.nan))
    return out


def _lo(*v):
    v = [x for x in v if x is not None and np.isfinite(x)]
    return float(min(v)) if v else np.nan


def _hi(*v):
    v = [x for x in v if x is not None and np.isfinite(x)]
    return float(max(v)) if v else np.nan


def assemble(J, calls, len_min=LEN_MIN, len_max=LEN_MAX, require_novel=True):
    """Exons from pairs of released junctions, and the released junctions left unpaired."""
    t = J.table
    ul, uc = _usage(J, "left")       # for a junction whose RIGHT end is novel, the left end is the reference
    rl, rc = _usage(J, "right")
    rel = calls.pooled.to_numpy() if "pooled" in calls.columns else calls.released.to_numpy()   # for pairing only
    any_site = np.ones(len(t), bool)
    up = np.flatnonzero(rel & (t.right_novel.to_numpy() if require_novel else any_site))   # ends on the exon's left edge
    dn = np.flatnonzero(rel & (t.left_novel.to_numpy() if require_novel else any_site))    # starts on its right edge
    rows, used = [], set()
    dn_by = {}
    for j in dn:
        dn_by.setdefault((t.chrom[j], t.strand[j]), []).append(j)
    for k in dn_by:
        dn_by[k] = np.array(sorted(dn_by[k], key=lambda j: t.start[j]))
    for i in up:
        cand = dn_by.get((t.chrom[i], t.strand[i]))
        if cand is None:
            continue
        s = int(t.end[i]) + 1
        starts = t.start.to_numpy()[cand]
        lo, hi = np.searchsorted(starts, s + len_min), np.searchsorted(starts, s + len_max, "right")
        for j in cand[lo:hi]:
            e = int(t.start[j]) - 1
            plus = t.strand[i] == "+"
            a_j, d_j = (i, j) if plus else (j, i)            # which junction carries the acceptor
            a_use = (ul[i], uc[i]) if plus else (rl[j], rc[j])
            d_use = (rl[j], rc[j]) if plus else (ul[i], uc[i])
            a_ann = not (t.left_novel[i] if plus else t.right_novel[j])
            d_ann = not (t.right_novel[j] if plus else t.left_novel[i])
            rows.append(dict(
                chrom=t.chrom[i], strand=t.strand[i], exon_start=s, exon_end=e, length=e - s + 1,
                evidence="both junctions", tier=_tier(calls, i, j),
                n_support=int(min(calls.n_support[i], calls.n_support[j])),
                cpm_loss=float(min(calls.cpm_loss[i], calls.cpm_loss[j])),
                cpm_control=float(max(calls.cpm_control[i], calls.cpm_control[j])),
                usage_loss=_lo(a_use[0] if a_ann else None, d_use[0] if d_ann else None),
                usage_control=_hi(a_use[1] if a_ann else None, d_use[1] if d_ann else None),
                acceptor_novel=bool(t.right_novel[i] if plus else t.left_novel[j]),
                donor_novel=bool(t.left_novel[j] if plus else t.right_novel[i]),
                acceptor_junction=f"{t.chrom[a_j]}:{t.start[a_j]}-{t.end[a_j]}",
                donor_junction=f"{t.chrom[d_j]}:{t.start[d_j]}-{t.end[d_j]}"))
            used.update((int(i), int(j)))
    singles = []
    for i in np.flatnonzero(calls.released.to_numpy()):       # a pooled junction is never reported alone
        if int(i) in used:
            continue
        plus = t.strand[i] == "+"
        if not (t.right_novel[i] or t.left_novel[i]):
            # only reachable with require_novel=False: a released junction between two annotated sites
            singles.append(dict(chrom=t.chrom[i], strand=t.strand[i], site=int(t.end[i]), evidence="annotated junction",
                                tier=_tier(calls, i), n_support=int(calls.n_support[i]),
                                cpm_loss=float(calls.cpm_loss[i]), cpm_control=float(calls.cpm_control[i]),
                                usage_loss=float(ul[i]), usage_control=float(uc[i]),
                                acceptor_junction=f"{t.chrom[i]}:{t.start[i]}-{t.end[i]}", donor_junction=""))
            continue
        for novel_side, flag in (("right", t.right_novel[i]), ("left", t.left_novel[i])):
            if not flag:
                continue
            is_acc = (novel_side == "right") == plus
            site = int(t.end[i]) if novel_side == "right" else int(t.start[i])
            use = (ul[i], uc[i]) if novel_side == "right" else (rl[i], rc[i])
            other_ann = not (t.left_novel[i] if novel_side == "right" else t.right_novel[i])
            singles.append(dict(
                chrom=t.chrom[i], strand=t.strand[i], site=site,
                evidence="acceptor only" if is_acc else "donor only",
                tier=_tier(calls, i), n_support=int(calls.n_support[i]),
                cpm_loss=float(calls.cpm_loss[i]), cpm_control=float(calls.cpm_control[i]),
                usage_loss=float(use[0]) if other_ann else np.nan,
                usage_control=float(use[1]) if other_ann else np.nan,
                acceptor_junction=f"{t.chrom[i]}:{t.start[i]}-{t.end[i]}" if is_acc else "",
                donor_junction="" if is_acc else f"{t.chrom[i]}:{t.start[i]}-{t.end[i]}"))
    E = pd.DataFrame(rows)
    if len(E):
        E = E.assign(_t=E.tier.map(TIER_RANK)).sort_values(["_t", "cpm_loss"], ascending=[True, False]).drop(columns="_t").drop_duplicates(
            ["chrom", "strand", "exon_start", "exon_end"]).reset_index(drop=True)
        E["in_frame"] = E.length % 3 == 0
    return E, pd.DataFrame(singles)


def _directional(f, r):
    """Ten or more forward, and fewer than half as many with the groups swapped."""
    return bool(f >= 10 and r * 2 < f)


def summarize(J, fold=FOLD, min_reads=MIN_READS, len_min=LEN_MIN, len_max=LEN_MAX, require_novel=True,
              min_pooled=0):
    """Forward and reverse counts, the dataset's own false-positive estimate, tier by tier."""
    out = {"source": J.source, "annotated_sites_included": not require_novel,
           "junctions_on_unplaced_scaffolds_left_out": int(getattr(J, "n_off_main", 0)), "n_loss": int(len(J.loss)), "n_control": int(len(J.control)),
           "junctions": int(len(J.table)),
           "novel_junctions": int((J.table.left_novel | J.table.right_novel).sum())}
    for name, jj in (("forward", J), ("reverse", J.swapped())):
        c = call_released(jj, fold, min_reads, require_novel, min_pooled)
        E, S = assemble(jj, c, len_min, len_max, require_novel)
        tier = E.tier if len(E) else pd.Series([], dtype=str)
        out[name] = {"released_junctions": int(c.released.sum()), "strict_junctions": int(c.strict.sum()),
                     "pooled_junctions": int((c.pooled & ~c.released).sum()),
                     "exons": int((tier != "pooled").sum()), "strict_exons": int((tier == "strict").sum()),
                     "pooled_exons": int((tier == "pooled").sum()),
                     "single_site_events": int(len(S))}
    f, r = out["forward"], out["reverse"]
    out["false_positive_share"] = {k: (r[k] / f[k] if f[k] else float("nan"))
                                   for k in ("released_junctions", "strict_junctions", "exons", "pooled_exons")}
    out["directional"] = _directional(f["released_junctions"], r["released_junctions"])
    # the strict tier is judged on its own: with annotated sites included the relaxed rule picks up ordinary
    # alternative splicing in both directions, while complete separation of the groups can still be one-sided
    out["directional_strict"] = _directional(f["strict_junctions"], r["strict_junctions"])
    out["pooled_min_reads"] = int(min_pooled)          # 0: this dataset has no pooled tier
    return out


def annotate_known(E, known, zero_based=None):
    """Mark exons already in a catalog: 'exact', 'overlap' or 'new'.

    `known` has chrom, strand, start, end. Catalogs come with a 0-based or a
    1-based start; with zero_based=None both are tried and the one matching
    more exons exactly is used, and which one is recorded in E.attrs.
    """
    if not len(E):
        return E
    k = known[["chrom", "strand", "start", "end"]].dropna().astype({"start": int, "end": int})
    mine = set(zip(E.chrom, E.strand, E.exon_start, E.exon_end))
    if zero_based is None:
        hits = [len(mine & set(zip(k.chrom, k.strand, k.start + sh, k.end))) for sh in (0, 1)]
        zero_based = hits[1] > hits[0]
    k = k.assign(start=k.start + (1 if zero_based else 0))
    exact = set(zip(k.chrom, k.strand, k.start, k.end))
    by = {key: g[["start", "end"]].to_numpy() for key, g in k.groupby(["chrom", "strand"])}
    lab = []
    for r in E.itertuples():
        if (r.chrom, r.strand, r.exon_start, r.exon_end) in exact:
            lab.append("exact")
            continue
        iv = by.get((r.chrom, r.strand))
        lab.append("overlap" if iv is not None and ((iv[:, 0] <= r.exon_end) & (iv[:, 1] >= r.exon_start)).any() else "new")
    E = E.assign(known=lab)
    E.attrs["known_zero_based"] = bool(zero_based)
    E.attrs["known_total"] = len(exact)
    return E


def annotate_sequence(E, genome=None, pair_score=False):
    """UG occupancy and threshold band for each exon; optionally the ExonNet pair score.

    Needs bajasplice and a configured genome. Sequence cannot overrule the
    reads: these columns describe an exon that was called from data, they do
    not decide whether it is one.
    """
    if not len(E):
        return E
    from .find import score_sites
    E = score_sites(E, genome=genome)
    if not pair_score:
        return E
    from bajasplice.exons import load_exonnet, score_region
    from bajasplice.scan import load_splicenet
    trunk, context, device = load_splicenet()
    head, hargs = load_exonnet(device=device)
    scores = []
    for r in E.itertuples():
        try:
            d = score_region(trunk, context, head, r.chrom, r.exon_start - 600, r.exon_end + 600, r.strand,
                             device, genome, min_site=0.0, flank=hargs.get("flank", 100))
            m = d[(d.exon_start == r.exon_start) & (d.exon_end == r.exon_end)]
            scores.append(float(m.score.iloc[0]) if len(m) else np.nan)
        except Exception:
            scores.append(np.nan)
    E = E.assign(pair_score=scores)
    E.attrs["pair_model"] = hargs.get("path")
    return E


def annotate_coverage(E, loss_bw, control_bw, flank=100, opener=None):
    """Exon-body coverage against flanking intron, from bigWigs, in loss and control.

    cov_ratio = mean over the exon / mean over `flank` nt of intron on each
    side. Weaker than junctions: a ratio above 1 cannot tell a spliced-in exon
    from locally retained intron, so this is a supporting column and is never
    used to call an exon.
    """
    if not len(E) or not (loss_bw or control_bw):
        return E
    if opener is None:
        import pyBigWig
        opener = pyBigWig.open

    def ratio(files):
        hs = [opener(f) for f in files]
        out = []
        for r in E.itertuples():
            body, side = [], []
            for h in hs:
                try:
                    b = h.stats(r.chrom, int(r.exon_start) - 1, int(r.exon_end), type="mean")[0]
                    u = h.stats(r.chrom, max(int(r.exon_start) - 1 - flank, 0), int(r.exon_start) - 1, type="mean")[0]
                    d = h.stats(r.chrom, int(r.exon_end), int(r.exon_end) + flank, type="mean")[0]
                except Exception:
                    continue
                body.append(b or 0.0)
                side.append(((u or 0.0) + (d or 0.0)) / 2)
            out.append(np.mean(body) / np.mean(side) if side and np.mean(side) > 0 else np.nan)
        return out

    if loss_bw:
        E = E.assign(cov_ratio_loss=ratio(loss_bw))
    if control_bw:
        E = E.assign(cov_ratio_control=ratio(control_bw))
    return E


def load_genes(genes=None):
    """Gene spans as a frame with name, chrom, strand, start, end; None when there is no source.

    genes: a frame, a TSV with those columns (gene or gene_name is accepted for
    name), or a SQLite gene index. With None the BajaSplice gene index is used
    when bajasplice is installed. That index ships with the package and needs no
    genome, so gene names do not depend on --sequence.
    """
    if isinstance(genes, pd.DataFrame):
        g = genes
    else:
        if genes is None:
            try:
                from bajasplice.index import resolve_index
                genes = resolve_index()
            except Exception:
                return None
        path = str(genes)
        if path.endswith((".sqlite", ".db")):
            import sqlite3
            con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
            try:
                g = pd.read_sql_query("SELECT name, chrom, strand, start, end FROM genes", con)
            finally:
                con.close()
        else:
            g = pd.read_csv(path, sep="\t")
    g = g.rename(columns={"gene": "name", "gene_name": "name", "chr": "chrom", "chromosome": "chrom"})
    return g[["name", "chrom", "strand", "start", "end"]].dropna().astype({"start": int, "end": int})


def annotate_genes(T, genes=None):
    """Add `gene`: the gene on the same strand that contains the exon (or the single site).

    Where several do, a named gene is preferred to a bare Ensembl identifier,
    then the shortest span, which picks a nested gene over its host. Empty when
    no gene on that strand overlaps: the exon is intergenic in this annotation,
    or belongs to a transcript the annotation does not carry.
    """
    if not len(T):
        return T
    g = load_genes(genes)
    if g is None:
        return T
    lo = T.exon_start if "exon_start" in T.columns else T.site
    hi = T.exon_end if "exon_end" in T.columns else T.site
    by = {k: v.assign(span=v.end - v.start, anon=v.name.astype(str).str.match(r"^ENS[A-Z]*G\d+")).sort_values(["anon", "span"])
          for k, v in g.groupby(["chrom", "strand"])}
    names = []
    for chrom, strand, a, b in zip(T.chrom, T.strand, lo, hi):
        v = by.get((chrom, strand))
        if v is None:
            names.append("")
            continue
        hit = v[(v.start <= int(b)) & (v.end >= int(a))]
        names.append(str(hit.name.iloc[0]) if len(hit) else "")
    out = T.drop(columns="gene", errors="ignore")
    out.insert(0, "gene", names)
    return out


def junction_table(J, calls=None, fold=FOLD, min_reads=MIN_READS, require_novel=True, min_pooled=0):
    """One row per junction with reads pooled over each group: what a later comparison across datasets needs.

    An exon called elsewhere can be looked up here by its two junctions, and the
    reads of every junction that spans it say whether its gene was expressed at
    that place at all.
    """
    c = calls if calls is not None else call_released(J, fold, min_reads, require_novel, min_pooled)
    t = J.table
    return pd.DataFrame({"chrom": t.chrom.to_numpy(), "start": t.start.to_numpy(), "end": t.end.to_numpy(),
                         "strand": t.strand.to_numpy(),
                         "reads_loss": J.R[:, J.loss].sum(1).astype(np.int64),
                         "reads_control": J.R[:, J.control].sum(1).astype(np.int64),
                         "cpm_loss": np.round(c.cpm_loss.to_numpy(), 4),
                         "cpm_control": np.round(c.cpm_control.to_numpy(), 4),
                         "cpm_control_max": np.round(c.cpm_control_max.to_numpy(), 4),
                         "released": c.released.to_numpy().astype(np.int8),
                         "strict": c.strict.to_numpy().astype(np.int8),
                         "pooled": c.pooled.to_numpy().astype(np.int8)})


def identify(J, fold=FOLD, min_reads=MIN_READS, len_min=LEN_MIN, len_max=LEN_MAX, known=None,
             known_zero_based=None, sequence=False, pair_score=False, genome=None,
             loss_bw=None, control_bw=None, require_novel=True, genes=None, min_pooled="auto"):
    """(exons, single-site events, summary) for one dataset.

    min_pooled: 'auto' lets the swapped run set the pooled tier (choose_pooled), 0 turns it off, a number fixes it.
    """
    if min_pooled == "auto":
        min_pooled = choose_pooled(J, fold, min_reads, len_min, len_max, require_novel)
    calls = call_released(J, fold, min_reads, require_novel, min_pooled)
    E, S = assemble(J, calls, len_min, len_max, require_novel)
    summary = summarize(J, fold, min_reads, len_min, len_max, require_novel, min_pooled)
    gene_frame = load_genes(genes)
    summary["gene_names"] = gene_frame is not None
    if gene_frame is not None:
        E, S = annotate_genes(E, gene_frame), annotate_genes(S, gene_frame)
    if known is not None and len(E):
        E = annotate_known(E, known, known_zero_based)
        summary["known"] = {"catalog": int(E.attrs.get("known_total", 0)),
                            "exact": int((E.known == "exact").sum()), "overlap": int((E.known == "overlap").sum()),
                            "new": int((E.known == "new").sum())}
    if sequence and len(E):
        E = annotate_sequence(E, genome, pair_score)
    if (loss_bw or control_bw) and len(E):
        E = annotate_coverage(E, loss_bw or [], control_bw or [])
    return E, S, summary

"""Compare `find-repressor-exons` runs: which exons are released in more than one dataset.

One dataset cannot make a repressor exon. With two knockdown samples the strict
rule still lets through about one call in five by the dataset's own swapped-group
count. What holds up is an exon released in two independent datasets, and the
converse matters as much: an exon that is missing from a second dataset has
failed to replicate only if that dataset could have shown it.

So for every exon called in any run, each run gets one status:

    released        called here: strict tier, relaxed in a run whose relaxed
                    tier is itself directional, or pooled (a run only has
                    a pooled tier when its swapped count allowed one)
    relaxed only    called here at the relaxed tier, in a run where only the
                    strict tier is directional: not counted as a release
    up on loss      not called, but its junctions carry reads and their level
                    is at least twice as high on loss as in control: the same
                    direction, short of the rule
    not up          its junctions carry reads and are no higher on loss: the
                    exon exists here and TDP-43 loss does not release it
    few reads       two to four reads in all: says nothing
    absent          no reads, although junctions spanning the exon show the
                    gene is expressed here
    not testable    too few reads span the exon to have seen it: says nothing
    not directional the run's swapped-group null was as large as its forward
                    count, so nothing in it counts for or against
    no junctions    the run was made before junction tables were written; rerun
                    `find-repressor-exons --out` to fill it in

The verdict is `replicated` for two releases with nothing against, `supported`
for one release with the same direction in at least two other datasets and
nothing against, and `mixed` when datasets point both ways.

THRESHOLDS. Repressor exons differ in how much TDP-43 must be lost before they
appear, and a knockdown is not a loss. When the exons carry a predicted
threshold (`find-repressor-exons --sequence`), each run is asked how it treats the
low-threshold class, the exons predicted to need the deepest loss (T50_median
under 14): if nearly all of them are absent there while the other exons are
nearly all present, the run is too shallow for that class, and an absent
low-threshold exon gets

    below threshold absent, in a run where its whole class is absent: says
                    nothing about the exon

The class is judged without the exon in question, so no exon excuses itself.
In an shRNA knockdown of SH-SY5Y all eight low-threshold exons are absent and
23 of the other 24 are present; in nuclei that lost the protein all thirteen
are present.

`not up` and `absent` are failed replications, with one caveat that the reads
cannot settle: repressor exons differ in how much TDP-43 must be lost before
they appear, so an exon with a low threshold (T50_median) can be absent from a
partial knockdown and still be real.

"Expressed here" is measured without an annotation: the pooled loss-sample reads
of every same-strand junction whose intron contains the exon, per loss sample.
Those are the reads that skip it, so they are also the denominator an inclusion
event would have been competing against.

Single novel splice sites (an exon with no second junction, such as STMN2
exon 2a, which ends in a polyadenylation site) go through the same comparison
in `merge_sites`, matched on the site and on whether it is an acceptor or a
donor. A site that another run calls as one end of an exon counts as released
there.

Exons are matched on exact coordinates. A second dataset that uses one of the
two splice sites with a different partner shows up as `seen`, not as released.
"""
from __future__ import annotations

import json
import os

import numpy as np
import pandas as pd

MIN_HOST = 10.0        # spanning reads per loss sample for a dataset to count as able to show the exon
MIN_READS = 2          # pooled loss reads on the exon's junctions for it to count as seen at all
MIN_JUDGE = 5          # pooled reads, loss plus control, before the direction of a difference is read
UP = 2.0               # loss over control, mean reads per million, to count as the same direction
LOW_T50 = 14.0         # T50_median below this: the calibration's deepest band, exons that need the most loss
CLASS_MIN = 3          # exons of a class that a run must be able to test before the class is judged
CLASS_GONE, CLASS_KEPT = 0.75, 0.25    # share absent: at least this in the low class, at most this in the rest
PRESENT = ("released", "relaxed only", "up on loss")
KEY = ["chrom", "strand", "exon_start", "exon_end"]
CARRY = ["gene", "length", "in_frame", "known", "ug_occupancy", "T50_median", "pair_score"]

SITE_KEY = ["chrom", "strand", "site", "evidence"]

__all__ = ["Run", "load_run", "merge", "merge_sites", "status_in_run", "site_status_in_run"]


class Run:
    def __init__(self, label, exons, summary, junctions=None, sites=None):
        self.label, self.exons, self.summary, self.junctions = label, exons, summary, junctions
        self.sites = sites if sites is not None else pd.DataFrame(columns=SITE_KEY + ["tier"])
        self.directional = bool(summary.get("directional"))
        self.directional_strict = bool(summary.get("directional_strict"))
        self.pooled = bool(summary.get("pooled_min_reads"))
        self.n_loss = max(int(summary.get("n_loss", 1)), 1)
        self._by = None

    @property
    def counts(self):
        """True when this run's calls can count as support at all."""
        return self.directional or self.directional_strict or self.pooled

    def tier_counts(self, tier):
        """Whether a call at this tier is a release, by the run's own swapped-group counts."""
        if tier == "pooled":
            return self.pooled
        return self.directional or (tier == "strict" and self.directional_strict)

    def chrom_strand(self, chrom, strand):
        if self._by is None:
            self._by = {k: v for k, v in self.junctions.groupby(["chrom", "strand"])} if self.junctions is not None else {}
        return self._by.get((chrom, strand))


def _table(path, columns):
    try:
        return pd.read_csv(path, sep="\t")
    except (pd.errors.EmptyDataError, FileNotFoundError):
        return pd.DataFrame(columns=columns)


def load_run(prefix, label=None):
    """A run from the files `find-repressor-exons --out PREFIX` wrote."""
    with open(prefix + ".summary.json") as fh:
        summary = json.load(fh)
    E = _table(prefix + ".exons.tsv", KEY + ["tier"])
    S = _table(prefix + ".single_sites.tsv", SITE_KEY + ["tier"])
    jp = prefix + ".junctions.tsv.gz"
    J = pd.read_csv(jp, sep="\t") if os.path.exists(jp) else None
    if label is None:
        label = os.path.basename(prefix)
        label = label[len("identify_"):] if label.startswith("identify_") else label
    return Run(label, E, summary, J, S)


def _junction(text):
    chrom, span = text.rsplit(":", 1)
    a, b = span.split("-")
    return chrom, int(a), int(b)


def _called(run, m):
    tier = m.tier.iloc[0]
    cpm = f"{m.cpm_loss.iloc[0]:.3g} / {m.cpm_control.iloc[0]:.3g}" if "cpm_loss" in m.columns else ""
    if run.tier_counts(tier):
        return "released", cpm + (" (pooled tier)" if tier == "pooled" else "")
    return "relaxed only", cpm


def _from_reads(run, chrom, strand, lo, hi, mine_of, exact, min_host, min_reads):
    """Status from the junction table, for an event the run did not call. lo..hi is what a spanning intron must contain."""
    if run.junctions is None:
        return "no junctions", ""
    j = run.chrom_strand(chrom, strand)
    if j is None:
        return "not testable", "0.0 spanning reads per loss sample"
    mine = j[mine_of(j)]
    spans = (j.start.to_numpy() < lo) & (j.end.to_numpy() > hi)
    host = j.reads_loss.to_numpy()[spans].sum() / run.n_loss
    same = mine[[k in exact for k in zip(mine.start, mine.end)]]
    nl, nc = int(mine.reads_loss.sum()), int(mine.reads_control.sum())
    span = f"{host:.1f} spanning reads per loss sample"
    if nl + nc >= MIN_JUDGE or nl >= min_reads:
        seen = int((same.reads_loss + same.reads_control > 0).sum())
        what = ("both junctions" if seen == 2 else "one junction" if seen == 1 and len(exact) == 2 else
                "the same junction" if seen == 1 else "the splice site, other partner")
        cl, cc = float(mine.cpm_loss.sum()), float(mine.cpm_control.sum()) if "cpm_control" in mine.columns else np.nan
        detail = f"{what}: {nl} loss reads, {nc} control ({cl:.3g} / {cc:.3g} per million); {span}"
        if nl + nc < MIN_JUDGE or not np.isfinite(cc):
            return "few reads", detail
        return ("up on loss" if nl >= min_reads and cl >= UP * cc else "not up"), detail
    if host >= min_host:
        return "absent", span
    return "not testable", span


def status_in_run(run, exon, min_host=MIN_HOST, min_reads=MIN_READS):
    """(status, detail) for one exon, a row with KEY plus acceptor_junction and donor_junction."""
    if not run.counts:
        return "not directional", ""
    E = run.exons
    if len(E):
        m = E[(E.chrom == exon.chrom) & (E.strand == exon.strand) & (E.exon_start == exon.exon_start)
              & (E.exon_end == exon.exon_end)]
        if len(m):
            return _called(run, m)
    s, e = int(exon.exon_start), int(exon.exon_end)
    exact = {_junction(exon.acceptor_junction)[1:], _junction(exon.donor_junction)[1:]}
    return _from_reads(run, exon.chrom, exon.strand, s, e, lambda j: (j.end == s - 1) | (j.start == e + 1),
                       exact, min_host, min_reads)


def site_status_in_run(run, ev, min_host=MIN_HOST, min_reads=MIN_READS):
    """(status, detail) for one single-site event, a row with SITE_KEY and its junction."""
    if not run.counts:
        return "not directional", ""
    S, site = run.sites, int(ev.site)
    if len(S):
        m = S[(S.chrom == ev.chrom) & (S.strand == ev.strand) & (S.site == site) & (S.evidence == ev.evidence)]
        if len(m):
            return _called(run, m)
    E = run.exons
    if len(E):
        m = E[(E.chrom == ev.chrom) & (E.strand == ev.strand) & ((E.exon_start - 1 == site) | (E.exon_end + 1 == site))]
        m = m[[run.tier_counts(t) for t in m.tier]]
        if len(m):
            return "released", f"as one end of the exon {int(m.exon_start.iloc[0])}-{int(m.exon_end.iloc[0])}"
    text = ev.acceptor_junction if isinstance(ev.acceptor_junction, str) and ev.acceptor_junction else ev.donor_junction
    return _from_reads(run, ev.chrom, ev.strand, site, site, lambda j: (j.end == site) | (j.start == site),
                       {_junction(text)[1:]}, min_host, min_reads)


TESTED = ("released", "relaxed only", "up on loss", "not up", "absent")
ORDER = ["replicated", "supported", "replicated, against elsewhere", "one dataset, same direction elsewhere",
         "one dataset, untested elsewhere", "mixed", "not replicated", "relaxed tier only"]


def _verdict(st):
    """One line per exon from its statuses.

    replicated   released in two datasets, nothing against
    supported    released in one, the same direction in at least two others,
                 nothing against. This is where most catalog exons land: the
                 release rule is strict, and a real exon usually passes it in
                 one dataset and falls just short in the rest
    mixed        released in one, with datasets both for and against
    """
    rel = sum(s == "released" for s in st)
    against = sum(s in ("absent", "not up") for s in st)
    support = sum(s in ("up on loss", "relaxed only") for s in st)
    if rel >= 2:
        return "replicated" if not against else "replicated, against elsewhere"
    if rel == 1:
        if support and against:
            return "mixed"
        if support:
            return "supported" if support >= 2 else "one dataset, same direction elsewhere"
        return "not replicated" if against else "one dataset, untested elsewhere"
    return "relaxed tier only"


def _runs(runs):
    if isinstance(runs, dict):
        runs = [load_run(p, k) for k, p in runs.items()]
    if len({r.label for r in runs}) != len(runs):
        raise ValueError("two runs share a label; name them with LABEL=PREFIX")
    return runs


def _statuses(runs, tables, key, carry, status, min_host, min_reads):
    """One row per event with its status and the reads behind it in every run; no counts or verdict yet."""
    frames = [t.assign(_run=i) for i, (r, t) in enumerate(zip(runs, tables)) if r.counts and len(t)]
    if not frames:
        return pd.DataFrame()
    allx = pd.concat(frames, ignore_index=True)
    rows = []
    for k, g in allx.groupby(key, sort=False):
        first = g.iloc[0]
        row = dict(zip(key, k))
        for c in carry:
            if c in g.columns and g[c].notna().any():
                row[c] = g[c].dropna().iloc[0]
        for r in runs:
            row[r.label], row[r.label + "_detail"] = status(r, first, min_host, min_reads)
        rows.append(row)
    return pd.DataFrame(rows)


def _below_threshold(M, labels):
    """Relabel absent low-threshold exons in runs too shallow for their class. Returns (M, per-run class counts)."""
    report = {}
    if not len(M) or "T50_median" not in M.columns or M.T50_median.isna().all():
        return M, report
    M = M.copy()
    low = (M.T50_median < LOW_T50).to_numpy()
    locus = (M.chrom.astype(str) + M.strand.astype(str) + (M.exon_start // 2000).astype(str)).to_numpy()
    for lab in labels:
        st = M[lab].to_numpy()
        present, absent = np.isin(st, PRESENT), st == "absent"

        def count(mask, skip=None):
            keep = mask if skip is None else mask & (locus != skip)
            return len(set(locus[keep & present]) - set(locus[keep & absent])), len(set(locus[keep & absent]))

        (lp, la), (op, oa) = count(low), count(~low)
        shallow = False
        for i in np.flatnonzero(low & absent):
            p, a = count(low, locus[i])                      # the class without this exon
            if p + a >= CLASS_MIN and a >= CLASS_GONE * (p + a) and op + oa >= CLASS_MIN and oa <= CLASS_KEPT * (op + oa):
                M.loc[M.index[i], lab] = "below threshold"
                M.loc[M.index[i], lab + "_detail"] = (f"{M[lab + '_detail'].iloc[i]}; low-threshold exons here: "
                                                      f"{p} present, {a} absent, without this one")
                shallow = True
        report[lab] = {"low_present": lp, "low_absent": la, "other_present": op, "other_absent": oa, "shallow": shallow}
    return M, report


def _finish(M, runs, key):
    if not len(M):
        return M
    labels = [r.label for r in runs]
    st = M[labels]
    M = M.assign(n_released=(st == "released").sum(axis=1), n_same_direction=st.isin(("up on loss", "relaxed only")).sum(axis=1),
                 n_against=st.isin(("absent", "not up")).sum(axis=1), n_tested=st.isin(TESTED).sum(axis=1),
                 verdict=[_verdict(list(v)) for v in st.to_numpy()])
    if "gene" in M.columns:
        M["gene"] = M.gene.fillna("")
    order = {v: i for i, v in enumerate(ORDER)}
    lead = [c for c in ["gene"] + key + ["length", "verdict", "n_released", "n_same_direction", "n_against", "n_tested"]
            if c in M.columns]
    rest = [c for c in M.columns if c not in lead + labels and not c.endswith("_detail")]
    M = M.assign(_o=M.verdict.map(order)).sort_values(["_o", "n_released", "n_same_direction", "chrom", key[2]],
                                                      ascending=[True, False, False, True, True]).drop(columns="_o")
    return M[lead + labels + rest + [l + "_detail" for l in labels]].reset_index(drop=True)


def merge(runs, min_host=MIN_HOST, min_reads=MIN_READS, thresholds=True):
    """One row per exon called in any run, with its status in every run and a verdict.

    runs: Run objects, or {label: prefix}. Sorted with replicated exons first.
    thresholds=False leaves every absence as an absence. The per-run class
    counts behind `below threshold` are in the result's attrs["threshold_classes"].
    """
    runs = _runs(runs)
    M = _statuses(runs, [r.exons for r in runs], KEY, CARRY, status_in_run, min_host, min_reads)
    report = {}
    if thresholds:
        M, report = _below_threshold(M, [r.label for r in runs])
    M = _finish(M, runs, KEY)
    M.attrs["threshold_classes"] = report
    return M


def merge_sites(runs, min_host=MIN_HOST, min_reads=MIN_READS):
    """The same for single novel splice sites: one row per site and kind (acceptor only, donor only)."""
    runs = _runs(runs)
    return _finish(_statuses(runs, [r.sites for r in runs], SITE_KEY, ["gene"], site_status_in_run, min_host, min_reads),
                   runs, SITE_KEY)

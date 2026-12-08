"""Compare `identify` runs: which exons are released in more than one dataset.

One dataset cannot make a repressor exon. With two knockdown samples the strict
rule still lets through about one call in five by the dataset's own swapped-group
count. What holds up is an exon released in two independent datasets, and the
converse matters as much: an exon that is missing from a second dataset has
failed to replicate only if that dataset could have shown it.

So for every exon called in any run, each run gets one status:

    released        called here (strict tier, or relaxed in a run whose relaxed
                    tier is itself directional)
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
                    `identify --out` to fill this in

The verdict is `replicated` for two releases with nothing against, `supported`
for one release with the same direction in at least two other datasets and
nothing against, and `mixed` when datasets point both ways.

`not up` and `absent` are failed replications, with one caveat that the reads
cannot settle: repressor exons differ in how much TDP-43 must be lost before
they appear, so an exon with a low threshold (T50_median) can be absent from a
partial knockdown and still be real.

"Expressed here" is measured without an annotation: the pooled loss-sample reads
of every same-strand junction whose intron contains the exon, per loss sample.
Those are the reads that skip it, so they are also the denominator an inclusion
event would have been competing against.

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
KEY = ["chrom", "strand", "exon_start", "exon_end"]
CARRY = ["gene", "length", "in_frame", "known", "ug_occupancy", "T50_median", "pair_score"]

__all__ = ["Run", "load_run", "merge", "status_in_run"]


class Run:
    def __init__(self, label, exons, summary, junctions=None):
        self.label, self.exons, self.summary, self.junctions = label, exons, summary, junctions
        self.directional = bool(summary.get("directional"))
        self.directional_strict = bool(summary.get("directional_strict"))
        self.n_loss = max(int(summary.get("n_loss", 1)), 1)
        self._by = None

    @property
    def counts(self):
        """True when this run's calls can count as support at all."""
        return self.directional or self.directional_strict

    def chrom_strand(self, chrom, strand):
        if self._by is None:
            self._by = {k: v for k, v in self.junctions.groupby(["chrom", "strand"])} if self.junctions is not None else {}
        return self._by.get((chrom, strand))


def load_run(prefix, label=None):
    """A run from the files `identify --out PREFIX` wrote."""
    with open(prefix + ".summary.json") as fh:
        summary = json.load(fh)
    try:
        E = pd.read_csv(prefix + ".exons.tsv", sep="\t")
    except pd.errors.EmptyDataError:
        E = pd.DataFrame(columns=KEY + ["tier"])
    jp = prefix + ".junctions.tsv.gz"
    J = pd.read_csv(jp, sep="\t") if os.path.exists(jp) else None
    if label is None:
        label = os.path.basename(prefix)
        label = label[len("identify_"):] if label.startswith("identify_") else label
    return Run(label, E, summary, J)


def _junction(text):
    chrom, span = text.rsplit(":", 1)
    a, b = span.split("-")
    return chrom, int(a), int(b)


def status_in_run(run, exon, min_host=MIN_HOST, min_reads=MIN_READS):
    """(status, detail) for one exon, a row with KEY plus acceptor_junction and donor_junction."""
    if not run.counts:
        return "not directional", ""
    E = run.exons
    if len(E):
        m = E[(E.chrom == exon.chrom) & (E.strand == exon.strand) & (E.exon_start == exon.exon_start)
              & (E.exon_end == exon.exon_end)]
        if len(m):
            tier = m.tier.iloc[0]
            cpm = f"{m.cpm_loss.iloc[0]:.3g} / {m.cpm_control.iloc[0]:.3g}"
            if tier == "strict" or run.directional:
                return "released", cpm
            return "relaxed only", cpm
    if run.junctions is None:
        return "no junctions", ""
    j = run.chrom_strand(exon.chrom, exon.strand)
    if j is None:
        return "not testable", "0.0 spanning reads per loss sample"
    s, e = int(exon.exon_start), int(exon.exon_end)
    host = j.reads_loss.to_numpy()[(j.start.to_numpy() < s) & (j.end.to_numpy() > e)].sum() / run.n_loss
    mine = j[(j.end == s - 1) | (j.start == e + 1)]                 # any junction using either splice site of the exon
    exact = {_junction(exon.acceptor_junction)[1:], _junction(exon.donor_junction)[1:]}
    same = mine[[k in exact for k in zip(mine.start, mine.end)]]
    nl, nc = int(mine.reads_loss.sum()), int(mine.reads_control.sum())
    span = f"{host:.1f} spanning reads per loss sample"
    if nl + nc >= MIN_JUDGE or nl >= min_reads:
        both = len(same) == 2 and (same.reads_loss + same.reads_control > 0).all()
        what = "both junctions" if both else "one junction" if len(same) and (same.reads_loss + same.reads_control).max() > 0 else "one splice site, other partner"
        cl, cc = float(mine.cpm_loss.sum()), float(mine.cpm_control.sum()) if "cpm_control" in mine.columns else np.nan
        detail = f"{what}: {nl} loss reads, {nc} control ({cl:.3g} / {cc:.3g} per million); {span}"
        if nl + nc < MIN_JUDGE or not np.isfinite(cc):
            return "few reads", detail
        return ("up on loss" if nl >= min_reads and cl >= UP * cc else "not up"), detail
    if host >= min_host:
        return "absent", span
    return "not testable", span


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


def merge(runs, min_host=MIN_HOST, min_reads=MIN_READS):
    """One row per exon called in any run, with its status in every run and a verdict.

    runs: Run objects, or {label: prefix}. Sorted with replicated exons first.
    """
    if isinstance(runs, dict):
        runs = [load_run(p, k) for k, p in runs.items()]
    if len({r.label for r in runs}) != len(runs):
        raise ValueError("two runs share a label; name them with LABEL=PREFIX")
    frames = [r.exons.assign(_run=i) for i, r in enumerate(runs) if r.counts and len(r.exons)]
    if not frames:
        return pd.DataFrame()
    allx = pd.concat(frames, ignore_index=True)
    rows = []
    for key, g in allx.groupby(KEY, sort=False):
        first = g.iloc[0]
        row = dict(zip(KEY, key))
        for c in CARRY:
            if c in g.columns and g[c].notna().any():
                row[c] = g[c].dropna().iloc[0]
        st, detail = [], {}
        for r in runs:
            s, d = status_in_run(r, first, min_host, min_reads)
            st.append(s)
            row[r.label] = s
            detail[r.label + "_detail"] = d
        row["n_released"] = sum(s == "released" for s in st)
        row["n_same_direction"] = sum(s in ("up on loss", "relaxed only") for s in st)
        row["n_against"] = sum(s in ("absent", "not up") for s in st)
        row["n_tested"] = sum(s in TESTED for s in st)
        row["verdict"] = _verdict(st)
        row.update(detail)
        rows.append(row)
    M = pd.DataFrame(rows)
    if "gene" in M.columns:
        M["gene"] = M.gene.fillna("")
    order = {v: i for i, v in enumerate(ORDER)}
    lead = [c for c in ["gene"] + KEY + ["length", "verdict", "n_released", "n_same_direction", "n_against", "n_tested"] if c in M.columns]
    labels = [r.label for r in runs]
    rest = [c for c in M.columns if c not in lead + labels and not c.endswith("_detail")]
    M = M.assign(_o=M.verdict.map(order)).sort_values(["_o", "n_released", "chrom", "exon_start"],
                                                      ascending=[True, False, True, True]).drop(columns="_o")
    return M[lead + labels + rest + [l + "_detail" for l in labels]].reset_index(drop=True)

# bajacrypt-tdp-43

Cryptic exons repressed by TDP-43: find candidates, and predict the residual
TDP-43 level at which each would be released.

Two stages, chained rather than merged, because neither answers the other's
question:

| Stage | Question | Tool |
| --- | --- | --- |
| find | which candidate exons sit in this region | BajaSplice exon model |
| threshold | how much TDP-43 must be lost to release one | UG tract occupancy |

Splice-site strength does not predict thresholds (|rho| <= 0.12 against T50) and
predicted binding does not identify exons (adds 0.01 AUC, inside the spread of
control RBPs). Feature-level fusion of the two was tested and did not help.

## Install

    pip install -e py/bajacrypt-tdp-43-lib

## Use

    bajacrypt-tdp-43 find-exon-from-sequence-only --gene STMN2
    bajacrypt-tdp-43 find-exon-from-sequence-only --region chr19:17641000-17644000 --top 30
    bajacrypt-tdp-43 score candidates.tsv --zero-based --out scored.tsv
    bajacrypt-tdp-43 calibration
    bajacrypt-tdp-43 calibration --plot ladder.png      # measured T50 against occupancy and predicted band
    bajacrypt-tdp-43 find-repressor-exons --recount3 DIR --study SRP185789 --groups groups.tsv --out run1
    bajacrypt-tdp-43 merge nuclei=run1 knockdown=run2 --out merged.tsv

```python
import bajacrypt_tdp_43 as bcb
df = bcb.find(gene="UNC13A", top=20)
```

## find-repressor-exons: calling repressor exons from RNA-seq

`find-exon-from-sequence-only` ranks what could be an exon. (It was called `find`, which
still works and says so; the Python function is still `find`.) The name is the caveat: it
sees sequence, so it cannot tell a TDP-43 exon from any other, and it cannot see an exon
without a donor such as STMN2 exon 2a. `find-repressor-exons` (it was called `identify`, which also
still works; the Python module is still `identify`) calls the exons that behave like
repressor exons:
spliced in when TDP-43 is lost and not when it is present. It starts from junction reads,
and only afterwards asks the sequence models about the exons it has called.

    bajacrypt-tdp-43 find-repressor-exons --recount3 DIR --study SRPxxxxxx --loss "knockdown" --control "scramble"
    bajacrypt-tdp-43 find-repressor-exons --recount3 DIR --study SRP185789 --groups groups.tsv      # sample, group (loss / control)
    bajacrypt-tdp-43 find-repressor-exons --loss-sj kd1.SJ.out.tab kd2.SJ.out.tab --control-sj c1.SJ.out.tab c2.SJ.out.tab
    bajacrypt-tdp-43 find-repressor-exons ... --known consensus_events.tsv --sequence --pair-score --out run1

A junction is released when it uses an unannotated splice site, has reads in every loss
sample (all but one when there are four or more) and its mean level is at least three
times the highest control. The strict tier asks for complete separation of the groups.
An exon needs two released junctions, 25 to 500 nt apart on one strand. A released
junction with no partner is reported as a single novel site.

Every run repeats the same rule with loss and control swapped, and prints both counts.
The swapped count is the false-positive rate of the rule on that dataset.

**Pooled tier.** The two tiers above ask for depth. Most catalog exons have about one read
per sample on their weaker junction and none in any control, which a per-sample rule
cannot see. The pooled tier counts reads over the loss group: the same fold, at least N
reads in all, from at least half of the samples. A pooled junction alone is worthless (on
neuronal nuclei 512 pass on loss and 522 with the groups swapped), so pooled junctions are
only ever used in pairs, to build exons, and the pair is what survives the swap. N is set
per dataset: the lowest of 6, 8, 10, 12, 16, 24 at which swapped pooled exons are at most
10% of forward ones. A dataset that never gets there has no pooled tier. `--pooled off`
or `--pooled N` overrides this.

**Annotated means GENCODE or RefSeq.** recount3 also flags sites known only to CHESS,
AceView or the SIB set, which are assembled from RNA-seq and ESTs. The acceptor of STMN2
exon 2a is annotated in CHESS alone, and trusting every source removed it before its
reads were looked at. `--sources all` restores that behavior.

| Dataset | Loss, control | Strict junctions (swapped) | Exons, strict and relaxed (swapped) | Pooled exons (swapped) | Catalog exons matched |
| --- | --- | --- | --- | --- | --- |
| Neuronal nuclei, nuclear TDP-43 lost against kept (SRP185789) | 7, 7 | 34 (0) | 14 (0) | 40 (3), N = 8 | 25 |
| siRNA in stem-cell-derived motor neurons (SRP166282) | 6, 12 | 7 (0) | 5 (0) | 24 (1), N = 6 | 23 |
| siRNA in SH-SY5Y (SRP167447) | 3, 3 | 88 (14) | 11 (0) | 23 (1), N = 6 | 14 |
| shRNA in SH-SY5Y (SRP169127) | 2, 4 | 245 (44) | 14 (14) | none | 5 |
| FUS knockout SH-SY5Y against wild type (SRP062130), earlier rule | 8, 4 | 43 (112) | 23 (31) | | |

The FUS knockout is reported as having no directional release, which is the right answer.
The cost of the narrower annotation shows in the relaxed junction count on nuclei, which
goes from 74 against 4 swapped to 85 against 15; the strict tier stays at 0 swapped.

Recall against the 381-exon catalog, over the four TDP-43 datasets: 50 exons are called
in at least one, up from 19 before the pooled tier and the annotation change. Another 164
have no usable reads in any of the four (gene not expressed, or the exon not seen).

`--include-annotated` drops the unannotated-site condition, for repressor exons that
GENCODE itself now carries. It also admits ordinary alternative exons, so read the strict
tier in that mode; the summary says so.

`--sequence` adds UG occupancy and the threshold band, `--pair-score` the BajaSplice exon
model score, `--loss-bw` / `--control-bw` exon coverage against flanking intron. None of
these is used to call an exon. Coverage in particular cannot tell a spliced-in exon from
retained intron.

The `gene` column is the gene on the same strand that contains the exon, from the BajaSplice
gene index (or `--genes`, a TSV with name, chrom, strand, start, end). It is empty where that
annotation has no gene on the strand. `--out PREFIX` also writes `PREFIX.junctions.tsv.gz`,
the pooled reads of every junction, which `merge` reads.

Limits. Junction evidence needs expression: a repressor exon in a gene the sample does not
express cannot be called, and absence from the list is not evidence against it. recount3
keeps GT-AG junctions on a defined strand only.

## Merge: which events hold up across datasets

One dataset does not make a repressor exon. `merge` takes the outputs of several
`find-repressor-exons --out` runs and gives every exon, and every single novel site, one status per
dataset:

    bajacrypt-tdp-43 merge nuclei=identify_SRP185789 knockdown=identify_SRP169127 --out merged.tsv

| Status | Meaning | Counts |
| --- | --- | --- |
| released | called in that run, at a tier that passed the run's swapped-group count | for |
| relaxed only | called at the relaxed tier where only the strict tier is directional | same direction |
| up on loss | not called, but its junctions carry reads at twice the control level or more | same direction |
| not up | its junctions carry reads and are no higher on loss | against |
| absent | no reads, while junctions spanning the exon show the gene is expressed | against |
| few reads, not testable | too few reads on the exon, or spanning it, to say anything | nothing |
| below threshold | absent, in a run where the whole low-threshold class is absent | nothing |
| not directional | the run failed its swapped-group null | nothing |

The verdict is `replicated` when two runs release the event with nothing against,
`supported` when one releases it and at least two others show the same direction with
nothing against, and `mixed` when runs point both ways. Whether a dataset could have shown
an exon is measured without an annotation: the reads of every same-strand junction whose
intron contains it, per loss sample (`--min-host`, default 10). The exon table goes to
`--out`, the single sites to a `.single_sites.tsv` next to it, each with a `_detail` column
per run holding the reads behind each status. A single site that another run calls as one
end of an exon counts as released there.

Across the four TDP-43 datasets, 111 exons are called in at least one: 15 replicated, 17
supported, 22 mixed, 16 not replicated, the rest seen in one dataset with too little
elsewhere to judge. Thirteen of the 14 cleanly replicated exons are catalog exons (PFKP,
ATG4B, ELAVL3, PXDN, UNC13A, AGRN, CELF5, HDGFL2, CAMK2B and others). The exon 1 to exon
2a junction of STMN2 is a single site released in all four. New exons that hold up: one at
chr6:166,406,195-166,406,664 released in three datasets, and as supported three more at
chr6:166.40 to 166.41 Mb, ACOT11 chr1:54,600,963-54,601,072, PPP2R2D
chr10:131,956,087-131,956,211, SEMA4D chr9:89,474,539-89,474,623 and
chr1:161,133,446-161,133,586.

**Thresholds.** Repressor exons differ in how much TDP-43 must be lost before they appear,
and a knockdown is not a loss. When the runs carry predicted thresholds (`--sequence`),
`merge` asks of each run how it treats the low-threshold class, the exons predicted to
need the deepest loss (T50 under 14). If nearly all of them are absent there while the
other exons are nearly all present, the run is too shallow for that class, and an absent
low-threshold exon is labeled `below threshold` and not counted against. The class is
judged without the exon in question. `--no-thresholds` turns this off.

| Run | Low-threshold exons, present / absent | Other exons, present / absent |
| --- | --- | --- |
| Neuronal nuclei, nuclear TDP-43 lost | 13 / 0 | 51 / 4 |
| siRNA, motor neurons | 6 / 2 | 43 / 1 |
| siRNA, SH-SY5Y | 6 / 1 | 36 / 3 |
| shRNA, SH-SY5Y | 0 / 8 | 23 / 1 |

Only the last is called shallow (Fisher P = 9e-7). The eight absent exons include two that
are in neither the catalog nor the calibration set (LRP1B, NUP188); some of the others are
calibration exons, so this is support for the occupancy score from new datasets, not a
fully independent test of it. Knockdown depth is inferred from the exons here, not measured.

One caution. Events are matched on exact coordinates: the same acceptor with a different
donor shows as `up on loss`, not as released.

## The occupancy score

    S = sum_i  L_i^4 / (24^4 + L_i^4)  *  exp(-|d_i| / 100)

over UG tracts, with distances from the acceptor. K = 24 nt is twelve UG units.
Parameters were fitted by nested cross-validation against measured T50, with
selection inside the training folds and a null built by running the whole
procedure on shuffled thresholds.

- cross-validated Spearman +0.546 (events, n=80) and +0.574 (genes, n=67), P = 0.005
- full-data rho against T50: -0.573
- independent check: BajaCLIP TARDBP max-pooled over +-200 nt at the acceptor
  gives -0.463 and agrees with this score at +0.63

Higher occupancy means a lower threshold: more depletion before release.

How far this goes: the predicted T50 is off by 8.4 points on average, against 10.3 for a
constant guess, on a ladder that runs from 9 to 58. The top occupancy quartile is reliable
(18 of 20 exons have a measured T50 below the median). The two lowest quartiles cannot be
told apart and their medians are in the wrong order. `calibration --plot` draws this.

Earlier attempts failed on functional form, not biology. On the same exons the
longest tract alone gives -0.396, tract count +0.271, and total UG nucleotides
-0.001. Summing raw lengths across tracts cancels the signal.

## What this does not tell you

Whether a candidate is actually used. About 364,000 loci in expressed genes
score as high as the 381 known cryptic exons, so the output is "if this one is
repressed, here is its threshold", not "this one is repressed". The exon model
was trained on used exons against unlabeled negatives from the same introns,
some of which are presumably usable exons that happen not to be used.

## Registering as a bajasplice subcommand

In `bajasplice/cli.py`, alongside the existing `sub.add_parser` calls:

    sub.add_parser("cryptic", help="cryptic exons and their TDP-43 thresholds",
                   add_help=False)

and in the dispatch block:

    elif args.cmd == "cryptic":
        from bajacrypt_tdp_43 import cli as cryptic_cli
        return cryptic_cli.main(rest)

## Coordinate conventions

Two separate conventions meet here, and both were measured rather than assumed.

`find_exons` and `score_region` report a **1-based** `exon_start`; BED files and
`cryptic_coords.tsv` are **0-based**. `score_sites` takes
`exon_start_is_one_based` and defaults to True.

`GenomeReader.codes(chrom, lo, hi, strand)` is **1-based and inclusive of both
endpoints**: it returns `hi - lo + 1` bases, so the base at coordinate `c` sits
at index `c - lo` on the plus strand and `hi - c` on the minus strand. The first
version of `score_sites` treated that window as half-open, which put the
acceptor one base early and made 100% of candidates fail the AG check.
`diag_anchor.py` in the analysis repo established the convention by sweeping
offsets against real sequence and checking the returned span length; rerun it if
a future BajaSplice release changes the reader.

Every call checks that AG sits immediately before the exon and warns when under
80% pass, and `score_sites` now refuses to pick an index at all when the reader
returns a span of unexpected length. Four coordinate bugs during development
each produced plausible wrong numbers, which is why the check runs on every call
rather than in tests alone.

## Reproducibility

`verify_roundtrip.py` in the analysis repo recomputes all 80 calibration
occupancies from the 0-based coordinates in `cryptic_coords.tsv` through
`score_sites`, and `test_package_reproduces_the_calibration_occupancies_from_coordinates`
runs the same check in the test suite. As of 2026-12-07 it reproduces the
shipped column at Pearson r = 1.000000 and recovers rho = -0.573 against T50.

The window is `FLANK = 2000` to match `consensus_extract.py`. At 1000 the
correlation was unchanged (r = 1.000000 to six places) but two minus-strand
exons, DENND2B and UNC13A, lost their only UG tract and returned exactly 0.0
instead of ~1e-7, which costs exact reproducibility for no scientific gain.

AG sits immediately before the exon for 92.5% of the calibration set (97.8% on
the plus strand, 85.3% on the minus). That is a property of the source
annotation, not of this code: the same rate appeared in the original analysis.
The remainder are non-canonical or imprecisely annotated acceptors, and their
occupancy should be treated as unanchored.

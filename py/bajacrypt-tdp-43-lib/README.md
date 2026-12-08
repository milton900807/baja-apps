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

    bajacrypt-tdp-43 find --gene STMN2
    bajacrypt-tdp-43 find --region chr19:17641000-17644000 --top 30
    bajacrypt-tdp-43 score candidates.tsv --zero-based --out scored.tsv
    bajacrypt-tdp-43 calibration
    bajacrypt-tdp-43 identify --recount3 DIR --study SRP185789 --groups groups.tsv --out run1
    bajacrypt-tdp-43 merge nuclei=run1 knockdown=run2 --out merged.tsv

```python
import bajacrypt_tdp_43 as bcb
df = bcb.find(gene="UNC13A", top=20)
```

## Identify: calling repressor exons from RNA-seq

`find` ranks what could be a repressor exon. `identify` calls the ones that behave like one:
spliced in when TDP-43 is lost and not when it is present. It starts from junction reads,
and only afterwards asks the sequence models about the exons it has called.

    bajacrypt-tdp-43 identify --recount3 DIR --study SRPxxxxxx --loss "knockdown" --control "scramble"
    bajacrypt-tdp-43 identify --recount3 DIR --study SRP185789 --groups groups.tsv      # sample, group (loss / control)
    bajacrypt-tdp-43 identify --loss-sj kd1.SJ.out.tab kd2.SJ.out.tab --control-sj c1.SJ.out.tab c2.SJ.out.tab
    bajacrypt-tdp-43 identify ... --known consensus_events.tsv --sequence --pair-score --out run1

A junction is released when it uses an unannotated splice site, has reads in every loss
sample (all but one when there are four or more) and its mean level is at least three
times the highest control. The strict tier asks for complete separation of the groups.
An exon needs two released junctions, 25 to 500 nt apart on one strand. A released
junction with no partner is reported as a single novel site.

Every run repeats the same rule with loss and control swapped, and prints both counts.
The swapped count is the false-positive rate of the rule on that dataset.

| Dataset | Released junctions | Swapped | Exons | Swapped |
| --- | --- | --- | --- | --- |
| Neuronal nuclei, nuclear TDP-43 lost against kept (SRP185789, 7 and 7) | 74 (33 strict) | 4 (0 strict) | 13 | 0 |
| FUS knockout SH-SY5Y against wild type (SRP062130, 8 and 4) | 182 (43 strict) | 333 (112 strict) | 23 | 31 |

On the first, 9 of the 13 exons match the 381-exon catalog exactly and one overlaps it.
The second is reported as having no directional release, which is the right answer.

`--include-annotated` drops the unannotated-site condition, for repressor exons that have
since been annotated: STMN2 exon 2a is annotated in recount3 and is only found this way.
It also admits ordinary alternative exons, and on SRP185789 the relaxed rule then loses
its direction (162 against 253 swapped) while the strict tier keeps it (41 against 12).
Read the strict tier in that mode; the summary says so.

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

## Merge: which exons hold up across datasets

One dataset does not make a repressor exon. With two knockdown samples even the strict rule
lets through about one call in five by the dataset's own swapped-group count. `merge` takes
the outputs of several `identify --out` runs and gives every exon one status per dataset:

    bajacrypt-tdp-43 merge nuclei=identify_SRP185789 knockdown=identify_SRP169127 --out merged.tsv

| Status | Meaning | Counts |
| --- | --- | --- |
| released | called in that run | for |
| relaxed only | called at the relaxed tier where only the strict tier is directional | same direction |
| up on loss | not called, but its junctions carry reads at twice the control level or more | same direction |
| not up | its junctions carry reads and are no higher on loss | against |
| absent | no reads, while junctions spanning the exon show the gene is expressed | against |
| few reads, not testable | too few reads on the exon, or spanning it, to say anything | nothing |
| not directional | the run failed its swapped-group null | nothing |

The verdict is `replicated` when two runs release the exon with nothing against,
`supported` when one releases it and at least two others show the same direction with
nothing against, and `mixed` when runs point both ways. Whether a dataset could have shown
an exon is measured without an annotation: the reads of every same-strand junction whose
intron contains the exon, per loss sample (`--min-host`, default 10). A `_detail` column
per run in the output file holds the reads behind each status.

Across four TDP-43 datasets (neuronal nuclei SRP185789, shRNA and siRNA knockdown in
SH-SY5Y SRP169127 and SRP167447, siRNA in stem-cell-derived motor neurons SRP166282), 32
exons are called in at least one. The catalog exons calibrate the verdicts: only AGRN and
PXDN pass the release rule twice, while UNC13A, KALRN, CEP290, ELAVL3, ATG4B and MADD are
released once and up on loss wherever else they can be tested. Of the new exons, one in
ACOT11 (chr1:54,600,963-54,601,072) and two at chr6:166.41 Mb behave the same way and are
`supported`. Three variants of an exon in ZNF517 are used as much in controls in every
other dataset and drop out. An LRP1B exon released in nuclei is absent from one knockdown
and could not be tested in the other two.

Two cautions. An exon with a low threshold can be absent from a partial knockdown and
still be real, so `absent` weighs less in a shallow knockdown than in nuclei that lost the
protein. And exons are matched on exact coordinates: the same acceptor with a different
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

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

```python
import bajacrypt_tdp_43 as bcb
df = bcb.find(gene="UNC13A", top=20)
```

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

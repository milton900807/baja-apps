# Baja repressor finder

Takes RNA-seq evidence for an exon that is not in the annotation and answers three questions,
each with a confidence and each traceable to something measured.

```
baja-repressor-finder --junctions sample.junctions.tsv --out calls.tsv
baja-repressor-finder --coverage sample.bw --chrom chr16 --out calls.tsv
```

## What it reports

**Does it destroy the message or change the protein?** The reading frame decides it, so this
needs only sequence and annotation. One base of boundary error flips the answer, so the
consequence is summed over the boundaries BajaSplice scores, weighted by P(acceptor) x P(donor),
and reported as `consequence_probability` with the full distribution beside it. On one HEK
sample this moves the share of calls that are safe from 45%, by a naive "is another splice
dinucleotide nearby" rule, to 95%.

**How much of the gene runs through it?** Inclusion against skipping, from junction reads.
Junctions are the better input because a cassette built from a skipping junction and its two
inclusion junctions carries evidence on both sides of the ratio. A coverage bump does not, so
`usage_measurable` is false there rather than reporting an inclusion of 1.0 that rests on nothing.

**Which RBP holds it shut?** From the knockdown panel where the exon appears in it, from a
calibrated sequence signature where one exists, and otherwise not at all. `no call` is the usual
answer and is meant to be: a binding model asked to name one of 168 proteins reaches rank one for
about a tenth of exons, so a name without a basis is worse than silence.

## Where the probabilities come from

`calibration/` holds the likelihood ratios and what each was measured on. Nothing is hardcoded in
the source. At present TDP-43 is the only RBP with a calibrated signature: a UG tract of 8
repeats or more appears in 15.8% of catalogue exons against 0.8% of exons released by other RBPs,
a likelihood ratio of 19.8. Adding an RBP means adding a row and a test, not changing the code.

## Requirements

numpy, pandas and scipy are enough to run. `[splice]` adds torch and bajasplice, without which
boundaries fall back to proximity weighting, which is weaker and is reported as such. `[bigwig]`
adds pyBigWig, needed only for bigWig input.

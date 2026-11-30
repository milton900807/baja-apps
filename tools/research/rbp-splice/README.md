# RBPs and exon stability: the scripts behind the direction table

Research code, not part of the application. Nothing here is deployed. It is kept in the
repository because one of its outputs is: `py/bajaclip-lib/bajaclip/weights/direction_map.v3.tsv`,
the table the editor's "RBPs that hold this exon in or out" entry reads, was produced by
`direction_map.py` from the runs described below. If that table is ever questioned, this
is how to regenerate it.

The question was whether some RNA-binding proteins destabilize exons while others hold
them in, and whether BajaCLIP's predicted binding can say which.

## What was found

1. **Measured, without any binding model** (`rbp_exon_direction.py`). ENCODE knockdowns
   do split proteins by direction once headroom is corrected for (an exon at PSI 0.98
   can only go down). The split is only weakly reproducible: for the 95 proteins knocked
   down in both K562 and HepG2 the direction agrees in 68%.
2. **Baseline inclusion is not explained by binding** (`exon_rbp_stability.py`). Splice
   site strength explains about half the variance in baseline PSI. Predicted occupancy
   adds under 2%. Measured eCLIP peaks appear to add more, but nearly all of that is
   exon-region peaks from mRNA-binding proteins, which can only be detected when the
   exon is included: a consequence of inclusion, not a cause.
3. **Measured binding does mark the exons a protein controls** (`eclip_readout.py`).
   Ranking each protein's own eCLIP peaks against every other protein's peaks at its
   knockdown-responsive exons gives a median percentile of 0.77 to 0.79 (0.5 is chance).
4. **The original BajaCLIP training set could not teach protein identity**
   (`bajaclip_v2_prepare.py` documents each point). Windows were cut from the plus
   strand whatever the peak's strand, so about half the positives were the reverse
   complement of the bound RNA. Negatives were random genome positions. Other proteins'
   sites were masked, never used as negatives. And there were 17,686 positive windows
   in all, a median of 8 per protein per split.
5. **Retraining fixes specificity, not regulation** (`bajaclip_v2_train.py`,
   `predicted_readout.py`). Separating a protein's sites from other proteins' sites on
   held-out chromosomes: 0.68 for the original model, 0.79 at 64 nt on the rebuilt
   training set (v2), 0.84 at 200 nt (v3). On the knockdown-response test the three
   models are statistically indistinguishable, all modestly above chance and short of
   measured peaks.
6. **Longer context keeps helping binding prediction up to about 6,400 nt**
   (`context_sweep.py`): 0.67 at 10 nt, 0.78 at 64, 0.83 at 200, 0.87 at 1,600 to 3,200,
   0.89 at 6,400, 0.88 at 10,000 (three seeds each from 1,600 up). A 6,400 nt model did
   not improve the knockdown readout and was worse than v3 on direction, so long context
   reads as "where in the gene", which does not vary around one exon.
7. **Direction is where the models earn their place** (`direction_map.py`). With v3, 31
   of 708 protein and region tests pass 2.5 SD against the other proteins' channels,
   about 9 expected by chance. Fifteen proteins are called destabilizers, one a
   stabilizer. HNRNPC and MATR3 replicate across cell lines. PTBP1, QKI and RBFOX2 are
   called destabilizing from the upstream 300 nt; their textbook downstream enhancement
   shows as a raw lean that measured eCLIP shares, but it is not specific enough to
   those proteins to call.

## Order to run

Everything assumes `~/ml/rbp-splice` with the ENCODE knockdown rMATS matrix already in
`out_nmd/` (from the `rmats_*.py` scripts that live there), and `bajasplice` and
`bajaclip` importable. Outputs go to sibling `out_*` folders.

| Step | Script | Needs |
|---|---|---|
| Measured direction per protein | `rbp_exon_direction.py` | numpy, pandas |
| Tables for the stability model | `build_stability_inputs.py` | genome, GPU; imports `cryptic_binding.py` |
| Stability model | `exon_rbp_stability.py fit` | scikit-learn |
| eCLIP peaks and the measured readout | `eclip_readout.py` | network to encodeproject.org |
| Rebuilt training set | `bajaclip_v2_prepare.py` (`--context 200` for v3) | genome, eCLIP peaks |
| Train | `bajaclip_v2_train.py` | GPU |
| Readout on predicted occupancy | `predicted_readout.py --models ...` | GPU |
| Context sweep | `context_sweep.py` | GPU, several hours past 3,200 nt |
| Direction table and figure | `direction_map.py --source bajaclip_v3` | matplotlib for the figure |

`occupancy_response.py` is kept as a warning, not a tool: it is a quick version of the
readout that measured eCLIP itself only scores 0.52 on, so it cannot judge a model. Its
header says so.

## Shipping a new table

`direction_map.py` writes `out_direction_map/direction_map_<source>.tsv`. To replace the
one the editor reads, copy it over `py/bajaclip-lib/bajaclip/weights/direction_map.v3.tsv`,
run `python tools/test/rbp-direction.py`, and list the file in a `deploy-all.sh` group
with a marker from its new contents. The weights (`bajaclip_v3.pt`) are not in git and
are copied into `py/bajaclip-lib/bajaclip/weights/` by hand.

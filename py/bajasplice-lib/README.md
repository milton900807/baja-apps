# BajaSplice

Sequence models for splicing, with the controls that decide whether the numbers
mean anything.

Four supervised tasks plus de novo cryptic exon detection. Every task ships with
a baseline a model has to beat before its score is worth quoting, because on
this kind of data most impressive-looking metrics come from exon length, GC
content, or class imbalance rather than from regulatory sequence.

## Results

All on chromosome-disjoint held-out data (test = chr1, 3, 5, 7, 9).

**Splice sites** — 397,770,000 test positions

| model | acceptor PR-AUC | donor PR-AUC |
|---|---|---|
| PWM baseline (motif only) | 0.066 | 0.103 |
| SpliceNet ctx-2000 | **0.935** | **0.931** |

**Preferred exons / PSI** — 196,967 test events, 54 GTEx tissues

| model | Pearson | preferred AUC | alt-subset r |
|---|---|---|---|
| geometry only (length/GC/frame) | 0.211 | 0.670 | 0.201 |
| splice-site PWM only | 0.192 | 0.684 | 0.155 |
| geometry + PWM | 0.304 | 0.749 | 0.253 |
| PSINet | **0.764** | **0.965** | **0.697** |

87.9% of annotated internal exons are constitutive, so the alt-subset column —
computed only on the 25,792 exons that are actually skipped somewhere — is the
number that matters. Labels validate against VastDB (independent samples and
quantification method) at **r = 0.935** on those exons.

**Competing splice sites** — 26,345 groups

| model | top-1 accuracy | usage r |
|---|---|---|
| random / distal / proximal | 0.450 / 0.425 / 0.471 | — |
| strongest PWM site | 0.512 | 0.226 |
| AltSSNet | **0.766** | **0.709** |

**Cryptic exons** — 691 TDP-43-induced sites discovered de novo from recount3

AUC **0.866** against 13,816 AG/GT dinucleotide-matched decoys from the same
introns. These sites were labelled *negative* in training, so the model was
taught to suppress them and still ranks them above matched decoys. Absolute
scores stay low: only 26% exceed 0.5, so **use rank, not probability**.

## Negative results, kept on purpose

**RBP knockdown response is not predictable from local sequence.** Mean per-RBP
AUC 0.573 for the sequence CNN vs 0.512 for geometry alone, against a
leave-one-out exon-responsiveness reference of 0.851. The CNN beat that
reference on 0 of 475 RBPs. Adding predicted eCLIP binding moved it to 0.577.

**Predicted RBP binding does not identify which exons respond to that RBP's
knockdown.** Matched RBP binding scores AUC 0.549; *mismatched* RBP binding
scores 0.549 too. Remove the shared per-exon component and the matched signal
is chance. This is not a defect of the binding predictor — on held-out eCLIP
data the same model distinguishes RBPs genuinely (0.698 vs 0.516 mismatched).
Binding simply does not predict regulation, and knockdown effects are largely
indirect.

## Bundled models

All five trained checkpoints ship inside the package (13 MB total), so every
model works from a bare install with no data root. They are small because the
architectures are small — dilated CNNs of 0.36–0.82M parameters.

| checkpoint | params | what it does |
|---|---|---|
| `ss_ctx2000` | 0.36M | splice sites, per-nucleotide |
| `psi_ctx2000` | 0.71M | cassette-exon PSI across 54 tissues |
| `altss` | 0.39M | which competing splice site wins |
| `rbp` / `rbp_bind` | 0.82M | RBP knockdown response |

`rbp` and `rbp_bind` are shipped to make a **negative** result reproducible
(per-RBP AUC 0.573 / 0.577 against a 0.851 reference), not because they predict
well.

### Bundled gene index

A slim gene index ships too (`bajasplice/data/genes.slim.sqlite`, 10 MB): one
canonical transcript per gene for all 77,081 genes, with exon coordinates packed
as an int32 blob rather than a row each. That is 1/32 the size of the full
index and enough for gene-name lookup, scanning, ranking and plotting.

So a bare install needs **only a genome FASTA**. Everything else is in the
package.

Index resolution: `<root>/data/processed/genes.sqlite` if it exists, else the
bundled slim index. Build the full one with `bajasplice prepare geneindex`.

**The two are not equivalent, and the difference is not cosmetic.** The full
index knows every annotated transcript; the slim one knows only the canonical
one. Since `rank_candidates` excludes annotated splice sites, they exclude
different sets:

| | full index | slim index |
|---|---|---|
| UNC13A donor candidates | 4,115 | 4,186 |
| known UNC13A cryptic donor | rank 44 | rank 50 |
| STMN2 cryptic acceptor | **excluded** | **rank 2** |

STMN2 is the instructive case. GENCODE v50 annotates that cryptic exon in a
minor isoform, so the full index treats it as a known site and drops it from
the candidate list entirely. The slim index only knows the canonical
transcript, so it surfaces — which for cryptic exon discovery is usually what
you want. `rank_candidates` records which index it used in
`df.attrs["index"]`, and the CLI prints it, so results are never silently
scoped.

A genome FASTA is required either way — the models score sequence, so sequence
has to come from somewhere.

Checkpoint resolution, in order:

1. explicit `--ckpt` / `ckpt=` argument
2. `BAJASPLICE_CKPT`
3. `<root>/models/ss_ctx2000.pt`
4. the bundled copy

A retrained model in the data root therefore wins over the bundled one, so
shipping weights never silently overrides your own work.

The PSI, competing-site and RBP checkpoints are **not** bundled. They live in
`<root>/models/` because they are only used by the evaluation pipeline, which
needs the datasets anyway.

## Install

```bash
pip install -e .
bajasplice config \
  --root ~/ml/splicing \
  --genome-fasta /path/GRCh38.primary_assembly.genome.fa \
  --gencode-gtf /path/gencode.v50.annotation.gtf \
  --save
```

Optional, only needed for the ENCODE and eCLIP steps:
`--gencode-v29-gtf` (matches ENCODE kallisto quantifications),
`--bajaclip-bundle`, `--eclip-dataset`.

Paths resolve in the order: explicit argument, environment variable
(`BAJASPLICE_ROOT`, `BAJASPLICE_GENOME`, ...), `~/.config/bajasplice/config.json`,
then defaults. Nothing in the package hardcodes a path.

## Use

```bash
bajasplice prepare gencode            # GTF -> flat exon table
bajasplice prepare gtex               # 17,382 samples -> per-tissue junction counts
bajasplice prepare events             # introns, cassette events + PSI, competing sites

bajasplice train splicesite --context 2000 --epochs 8
bajasplice train psi --context 2000 --init-from models/ss_ctx2000.pt
bajasplice train altss --init-from models/ss_ctx2000.pt

bajasplice evaluate baseline-splicesite
bajasplice evaluate baseline-psi
bajasplice evaluate vastdb
bajasplice evaluate report            # one comparison table for everything

bajasplice scan --gene TARDBP --top 10
bajasplice scan --gene UNC13A --rank acceptor --top 20
```

### Plotting across a transcript

Emits a JSON payload shaped for a client `TrackLayer` / `AttributionLayer`, or
a static PNG.

```bash
# whole-transcript acceptor and donor score tracks
bajasplice plot --gene TARDBP --out tardbp.json --png tardbp.png

# add per-base attribution for the two top predicted acceptors
bajasplice plot --gene TARDBP --top-sites 2 --which acceptor --window 60 --out t.json

# attribute one specific site, gradient instead of in-silico mutagenesis
bajasplice plot --gene UNC13A --site 17642413 --which donor --method gradient --out u.json
```

`--transcript` selects what the track draws: `canonical` (default, MANE Select
where annotated), `all` (union of every annotated exon, which for a
well-annotated gene is dozens of overlapping blocks), or a transcript id.

The payload:

```jsonc
{
  "schema": "bajasplice.track/1",
  "gene": "TARDBP",
  "track": {
    "name": "TARDBP", "chrom": "chr1", "strand": "+",
    "transcript_id": "ENST00000240185.8",
    "xmin": 11012344, "xmax": 11037991,
    "exons":   [{"xi": 11012654, "xf": 11012743}, ...],   // xi/xf: getExons()
    "introns": [{"xi": ..., "xf": ...}, ...]
  },
  "layers": [{
    "name": "TARDBP acceptor@11020262 (ism)",
    "type": "AttributionLayer",
    "attribution_type": "acceptor_attribution",  // or acceptor_score / donor_score
    "attribution_site": 11020262,                // null for whole-gene score tracks
    "window": 60,                                // null for score tracks
    "xmin": ..., "xmax": ..., "ymin": ..., "ymax": ...,
    "site_score": 0.88839,
    "points": {"A": [{"x": ..., "y": ...}], "T": [...], "C": [...], "G": [...]}
  }]
}
```

Points are already split by the **reference base** at each position, matching
what the client's `addAttributionPoint(x, y, base)` does, so they load straight
into `apts` / `tpts` / `cpts` / `gpts`:

```js
const p = await (await fetch('tardbp.json')).json();
for (const L of p.layers) {
  const layer = new AttributionLayer(
      L.name, L.xmin, L.ymin, L.xmax, L.ymax,
      L.attribution_type, L.attribution_site, L.window, track);
  layer.apts = L.points.A;   // already {x, y}
  layer.tpts = L.points.T;
  layer.cpts = L.points.C;
  layer.gpts = L.points.G;
  track.addLayer(layer);
}
```

Two things worth knowing. `attribution_type` containing `acceptor_attribution`
switches the client to its purple/blue palette, so score tracks are named
`*_score` to stay on the other one. And base coloring is only informative on
attribution layers: on a score track nearly every point is a `G`, because an
acceptor is the G of `AG` and a donor the G of `GT`.

`--min-score` (default 1e-3) drops the noise floor from score tracks. A 25 kb
gene goes from ~25,000 points to ~50 without losing anything visible.

### Attribution

`ism` (default) mutates every position in the window to each of the three
alternatives and measures how far the site's score falls, so a positive value
means the reference base holds the site up. It costs `3 x 2 x window` forward
passes. `gradient` is one backward pass and scales to whole genes, but is a
local linearisation rather than a real perturbation.

On a strong TARDBP acceptor the top ISM attributions land on the `AG`
dinucleotide itself, which is the sanity check to run on a new model.

```python
import bajasplice
from bajasplice.scan import scan_gene, rank_candidates
from bajasplice.tracks import build_payload, render_png

acc, don, (chrom, start, end, strand) = scan_gene("STMN2")
cands = rank_candidates("UNC13A", "acceptor")   # annotated sites excluded

payload = build_payload("STMN2", sites=[79616821], which="acceptor", window=80)
render_png(payload, "stmn2.png")
```

## Mouse: BajaSpliceMM

The same package run as *Mus musculus* (GRCm39), under the `bajasplicemm`
command or `import bajasplicemm`. It is a species setting, not a fork: models,
scanning and the pinned coordinate conventions are shared, so a fix to one is a
fix to both.

```bash
bash scripts/bajasplicemm-setup.sh     # reference, datasets, controls, training
```

or step by step:

```bash
bajasplicemm config --root ~/ml/splicing-mm \
  --genome-fasta /path/GRCm39.primary_assembly.genome.fa \
  --gencode-gtf /path/gencode.vM<N>.annotation.gtf.gz --save
bajasplicemm prepare gencode           # GTF -> flat exon table
bajasplicemm prepare geneindex         # and `--slim` for the bundled one
bajasplicemm prepare splicesite        # canonical transcripts -> training windows
bajasplicemm evaluate baseline-splicesite
bajasplicemm evaluate zero-shot        # the human model on mouse test windows
bajasplicemm train splicesite --context 2000 --epochs 8
bajasplicemm evaluate splicesite-report
bajasplicemm scan --gene Tardbp --top 10
```

What differs from human, all of it in `config.py`:

| | human | mouse |
|---|---|---|
| assembly | GRCh38 | GRCm39 |
| main chromosomes | chr1-22, X, Y | chr1-19, X, Y |
| test / val | chr1,3,5,7,9 / chr2,4 | same names, mouse chromosomes |
| canonical transcript | `MANE_Select` | `Ensembl_canonical` (MANE is human-only) |
| root, config, env | `config.json`, `BAJASPLICE_*` | `config.mouse.json`, `BAJASPLICEMM_*` |
| bundled weight | `ss_ctx2000.pt` | `mm_ss_ctx2000.pt` |
| bundled gene index | `genes.slim.sqlite` | `genes.slim.mouse.sqlite` |

**No mouse results are quoted here yet because none exist.** The mouse model has
to be trained first; the table above the fold is human.

Things this build refuses, on purpose:

- **The human root, config or environment.** A mouse run never falls back to
  `BAJASPLICE_ROOT` or `config.json`. Mouse coordinates read from a human FASTA
  return real bases and plausible scores, so there is no fallback to get wrong.
- **The human weight under the mouse name.** With no mouse checkpoint,
  `bajasplicemm scan` says to train one. It does not quietly load
  `ss_ctx2000.pt`. Passing a human checkpoint with `--ckpt` works and warns.
- **The other species' genome.** A FASTA with chr20-22 is refused as mouse; one
  with chr19 and no chr20-22 is refused as human.
- **Human-only steps.** PSI, competing sites, RBP response, cryptic exons,
  VastDB, `cis`, `validate` and `--retention` depend on GTEx, ENCODE or BajaIR
  and are not available as mouse until there is mouse data behind them.

### The control a mouse model has to beat

Splice-site grammar is conserved enough that the human SpliceNet already works
on mouse without seeing a mouse base. `evaluate zero-shot` measures that on the
mouse test windows, and `splicesite-report` prints it above the mouse model:

```
PWM baseline (motif only)
human model, zero-shot              orthologs seen in training
SpliceNet ss_ctx2000                from scratch
```

The zero-shot row is biased **upward**. The human model trained on human
chromosomes that carry the orthologs of mouse test genes (mouse chr1 is
syntenic to parts of human chr1, 2, 6 and 8), so those windows are not held out
from it the way they are from a mouse model. The same applies to
`train splicesite --init-from <human ckpt>`: fine-tuning imports that exposure,
and the checkpoint and report record it. A from-scratch mouse model that beats
the zero-shot row has beaten an opponent with an advantage; one that only
matches it has not shown that training on mouse bought anything.

Gene symbols follow the annotation (`Tardbp`), and a symbol typed in another
case is accepted when it matches exactly one gene.

## Fly: BajaSpliceDM

*Drosophila melanogaster* (BDGP6), under `bajasplicedm` or `import bajasplicedm`,
with the same steps and the same refusals as mouse:

```bash
bash scripts/bajasplicedm-setup.sh     # reference, datasets, controls, training
bajasplicedm scan --gene TBPH --top 10
```

Three things are specific to fly.

**The reference is Ensembl's.** GENCODE has no fly release. Ensembl names the
arms `2L`, `2R`, `3L`, `3R`, `4`, `X`, `Y` with no `chr` prefix, and writes
`gene_biotype` where GENCODE writes `gene_type`; the GTF parser reads both. The
UCSC dm6 FASTA spells the arms `chr2L` and is refused, because it would not
match the annotation. Regions are given the same way: `--region 2L:1000-9000:+`.

**The split is by arm.** There are only five large arms, so `2L` is held out for
test and `X` for validation; `2R`, `3L`, `3R`, `4` and `Y` train. One arm of test
data is a smaller and less varied test set than five human chromosomes.

**Neighbouring genes' sites are labelled.** Training windows tile a gene in 5 kb
steps, so the last window overruns the gene's end and any gene nested in an
intron sits inside its host's windows. A same-strand splice site of another
gene in that stretch used to be labelled "not a site". In human and mouse that
is rare and their labels are unchanged; in fly, where genes are a few kb apart
and often nested, it is routine. For fly every window is labelled with all
canonical same-strand sites that fall in it (`datasets.with_neighbor_sites`),
and `prepare splicesite` prints how many labels that added. Only canonical
transcripts are used, so a site belonging solely to an alternative isoform is
still labelled negative, as it is for human and mouse.

**No fly results are quoted here yet because none exist.** The zero-shot rows
for fly use the human and mouse models; across that distance the ortholog
exposure that inflates the mouse control is small, and the more interesting
question is how far a mammalian model gets on short fly introns at all.

## Coordinate conventions

Getting these wrong is silent, so they are pinned in `tests/test_coordinates.py`.

- Introns are 1-based inclusive: `exon_end + 1 .. next_exon_start - 1`.
- GTEx junction ids are `chr_intronStart_intronEnd` in those coordinates.
- A donor is the **first** intronic base, an acceptor the **last**, both in
  transcript orientation.
- `GenomeReader.codes(..., strand="-")` returns reverse-complemented sequence,
  so callers pick coordinates and never handle strand themselves.

## Layout

```
bajasplice/
  config.py        paths and chromosome splits; the only place paths live
  genome.py        FASTA access, one-hot encoding
  models.py        SpliceNet, PSINet, AltSSNet, RBPBindingNet
  datasets.py      the four torch Datasets
  bajaclip.py      adapter for an external eCLIP binding predictor
  bajair.py        adapter for BajaIR, the intron-retention scorer
  scan.py          gene/interval scanning and cryptic candidate ranking
  attribution.py   in-silico mutagenesis and gradient x input
  tracks.py        client plot payloads and static PNG rendering
  prepare/         gencode, gtex, events, encode, binding, cryptic
  train/           splicesite, psi, altss, rbp
  evaluate/        baselines, metrics, vastdb, eclip, cryptic, report
```

## Retained introns

`bajasplice plot --gene UNC13A --retention` adds a BajaIR layer: intron
retention propensity from sequence, reported only for introns that clear a
calibrated tier, each with a written description of why. The layer is omitted
entirely when nothing clears it, so most genes draw nothing; `meta.bajair` in
the payload still records that the model ran.

BajaIR lives in `~/baja-apps/py/bajair-lib` and is free of torch — the five
splice-site features it needs come from `bajasplice/bajair.py`, the same adapter
shape BajaCLIP uses. Held out it reaches AUC 0.83 on well-annotated introns and
0.63 against VastDB; at the default tier about a quarter of reported introns
have measurable retention, six times background. It is a shortlist, not a
caller, and the descriptions say so.

## Pitfalls this package encodes

Each of these cost real debugging time and is now either tested or documented
in the module that hit it.

- **Minus-strand chunked scanning.** Reversing a scan track once at the end
  scrambles chunk order. Reverse within each chunk (`scan.chunk_offsets`,
  pinned in `tests/test_scan.py`).
- **Leaky responsiveness control.** Exon marginal responsiveness must be
  leave-one-RBP-out or it contains the label it is a control for.
- **Cross-batch nulls.** ENCODE reuses one control across ~8.6 knockdowns, so
  random control-vs-control pairs measure batch, not noise, and produce a null
  *larger* than the real effect.
- **Ranking cryptic candidates.** Annotated splice sites of alternative
  transcripts sit outside exon bodies, survive an exon mask, score ~1.0, and
  fill the whole top of the ranking. Exclude them explicitly.
- **Constitutive imbalance.** 88% of internal exons never skip; report the
  alternative subset separately.
- **Positive controls.** Of three TDP-43 knockdown studies, one showed no STMN2
  induction. Check a known event fires before trusting a dataset.
- **Donor and acceptor are transcript-oriented.** On the minus strand the donor
  is the genomic RIGHT end of the intron. Scoring both ends as if plus-strand
  mis-scores every minus-strand intron and still returns plausible numbers; the
  MANE positive control (both sites ~0.9997) is what catches it.

## Finding exons: acceptor and donor together

`bajasplice scan --rank` scores one splice site at a time. A cryptic exon is a
pair of weak sites, so `bajasplice exons` scores the pair: it keeps the trunk
features of the splice-site network, pairs every candidate acceptor with every
donor that would make an exon of 25 to 500 nt, and scores each pair with a small
network (ExonNet) over the features at both sites, across the exon body and
across 100 nt of intron on each side, plus length and UG-repeat content.

```bash
bajasplice train exon                                  # stage 1: annotated internal exons -> models/exon.pt
bajasplice train exon --cryptic-only --min-site 0.0001 --cryptic consensus_events.tsv   # -> models/exon_cryptic.pt
bajasplice exons --gene UNC13A --top 20 --min-site 0.0001 --full-annotation
bajasplice exons --region chr8:79611000-79620000:+ --model exon
bajasplice exons --gene STMN2 --baseline               # no exon model: weaker of the two site probabilities
```

Each row is one exon with its acceptor, its donor, the exon interval, the pair
score, both site probabilities and the UG-repeat share of the downstream 100 nt.

What to read in the training output: the rank of the true pair among all
candidate pairs in its own window (top-1, top-5), next to the same ranking by
the weaker site probability. If the pair model does not beat that line it has
added nothing. Test chromosomes are chr1/3/5/7/9 as everywhere else.

The cryptic model is trained from scratch on released exons, each against every
candidate pair within 10 kb, and scan with the same `--min-site` it was trained
at. Its checkpoints live in the data root (`models/exon.pt`, `models/exon_cryptic.pt`)
and are not bundled with the package.

Limits. `exon_cryptic` is fitted to TDP-43 repressed exons, so it answers "does
this look like one of those", not "is this cryptic" in general. Exons with one
annotated end need `--allow-annotated-end`. GC donors are not considered.
Terminal cryptic exons that end in a polyadenylation site (STMN2 exon 2a) have
no donor and cannot be found as a pair; `scan --rank acceptor` remains the tool
for those.

### Exon finder: results on held-out chromosomes (2026-12-07)

Test: 90 TDP-43 repressed exons on chr1/3/5/7/9, each ranked against every candidate
pair within 10 kb (median 74 pairs), candidate floor 0.0001. 82% of the exons have both
sites above the floor; the rest count as misses for every method.

| Recall | Weaker-site baseline | `exon_cryptic` |
|---|---|---|
| Top 1 | 21.1% | 30.0% |
| Top 5 | 45.6% | 54.4% |
| Top 10 | 53.3% | 67.8% |
| Top 25 | 71.1% | 75.6% |

Two additions were tried and did not help, so neither is the default:

- BajaCLIP v3 predicted TARDBP binding (`--bajaclip TARDBP`): 30.0 / 56.7 / 64.4 / 75.6.
  PTBP1, HNRNPC and FUS binding in its place land in the same range, so nothing is
  specific to TDP-43.
- 65 more training exons from two curated tables and the knockdown compendium
  (`--cryptic-extra`): 28.9 / 53.3 / 62.2 / 75.6.

Not yet measured: ranking across a whole gene, which is a harder search than a 10 kb
window. The exon checkpoints are written to the data root and are not bundled.

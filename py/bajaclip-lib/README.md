# bajaclip

RNA-binding-protein footprint prediction from sequence, packaged like
`bajasplice` so the same track-layer / sashimi visualisation can be driven from
an RBP model instead of a splicing model.

A sphere-CNN scores a 64-nt window for 170 RBPs (sigmoid probability per RBP).
Sliding the window across a sequence yields a per-position binding profile for a
chosen RBP (e.g. TARDBP / TDP-43). Trained on ENCODE eCLIP + POSTAR3 — it's
sequence-intrinsic binding potential (where to look), best at the region level,
strongest for the ~48 "reliable" RBPs (held-out AUROC >= 0.90).

Bundled weights (`bajaclip/weights/bajaclip_predict.v1.pt`, ~7.6 MB) — no
download, no reference genome needed.

## Use

```python
from bajaclip.scan import load_model, scan_sequence, resolve_rbps
m = load_model()                       # bundled checkpoint
names, cols = resolve_rbps(m, "TARDBP")   # 'all' | 'reliable' | comma list
centers, scores = scan_sequence(m, "ACGUACGU...", cols, step=8)
# centers: window-center positions (0-based); scores: (n_windows, len(cols))
```

Override the checkpoint with the `BAJACLIP_CKPT` env var. The list of reliable
RBPs is in `bajaclip/weights/reliable_rbps.tsv` (or `BAJACLIP_RELIABLE`).

Model provenance: `bajaclip_predict.v1` from the BajaCLIP Predict bundle
(`~/ml/beta/rbp_gene_scan_bundle_*`). Research use only.

## bajaclip_v3 and the direction table

`load_model(name="bajaclip_v3")` loads a retrained checkpoint: the same network, 200 nt
of sequence around a 64-nt core, 168 RBPs. It was trained on ENCODE eCLIP peaks read in
transcript orientation, with other proteins' sites and unbound flanking sequence as
negatives, so that a head has to tell its protein from the others and not just bound
sequence from unbound. On held-out chromosomes it separates a protein's sites from other
proteins' sites at AUROC 0.84, against 0.68 for the earlier 64-nt model on the same
windows.

Its weights are not in git (`*.pt` is ignored). Copy `bajaclip_v3.pt` into
`bajaclip/weights/`; until then `load_model(name="bajaclip_v3")` raises
`FileNotFoundError` and nothing else changes.

`bajaclip.direction` answers a different question from the scan: for one exon, which
proteins are predicted to sit where the ENCODE knockdowns say they hold an exon in or
push it out. The table behind it, `weights/direction_map.v3.tsv`, and the scripts that
produced it are described in `tools/research/rbp-splice/README.md`.

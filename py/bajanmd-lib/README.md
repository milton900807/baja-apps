# BajaNMD

What happens to a transcript when a cassette exon goes in or out, and the
steric-block ASOs that switch it.

    from bajanmd import gene_exons
    from bajanmd.design import design
    from bajanmd.offtarget import screen

    rows = gene_exons("SCN1A")                     # every exon + NMD class
    d = design("chr2", 166007230, 166007293, "-")  # oligos to skip one
    screen(d["candidates"], gene="SCN1A")          # pre-mRNA specificity

`NMD_in` is a poison exon: including it causes decay, so skipping it RAISES
protein (the TANGO-class strategy, as in STK-001 on SCN1A exon 20N).
`NMD_ex` is an essential exon: skipping it breaks frame and causes decay, so
skipping it LOWERS protein. Same kind of oligo, opposite consequence, and the
NMD call is what distinguishes them.

Entry points for the app are `py/bio/nmd/bajanmd-exons.py` and
`py/bio/nmd/bajanmd-aso.py`.

## BajaNMD-variant: NMD efficiency of a premature stop

    from bajanmd.variant.predict import load, predict
    m = load()
    predict(m, n_exons=12, exon_index=4, exon_len=180, to_end=95, dist_start=120,
            seq=mutant_mrna, stop=stop_offset)
    # {'efficiency': 0.62, 'regime': 'start_proximal', 'parts': {...}}

A different question from the cassette-exon call above, and a different kind of
answer: this one is LEARNED. Three additive models fitted to the deep mutational
scans of Veiner et al. 2026 (github.com/Vejni/NMDetectiveAI, MIT), one per way a
premature stop escapes decay, give NMD efficiency as a fraction of full decay,
0 to 1. A stop in the last exon is 0 by rule, since no experiment there covers it.

    python -m bajanmd.variant.train_dms --dms <NMDetectiveAI checkout>/data/raw/DMS
    python -m bajanmd.variant.export_js      # the browser's copy of the tables

`train_dms.py` holds out whole genes (or the other gene, or an exon length) and
writes the scores into `model.json` beside the tables, next to the rule each
model replaces. Read those before quoting an accuracy: the penultimate-exon
model is no better than the 50-nt rule, and the long-exon curve is one gene.
The variant NMD layer in the editor evaluates the same tables in the browser
(baja/bio/variants/nmd-variant-model.js), checked against `model.json`'s test
vectors by tools/test/nmd-variant-layer.js.

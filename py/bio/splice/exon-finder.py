"""The BajaSplice exon finder: candidate exons scored as acceptor-donor PAIRS.

Wraps bajasplice.exons.find_exons for the editor. The reason it is that module
and not the per-site scan is written at the top of bajasplice/exons.py and is
worth repeating, because it is the whole point:

    The splice-site network scores one position at a time. That is the wrong
    unit for a cryptic exon: its two sites are individually weak -- median
    probability 0.02 at the acceptor and 0.09 at the donor across the TDP-43
    set -- and what makes it an exon is the pair.

So anything that picks strong sites first and pairs them afterwards throws the
real cryptic exons away before it starts. find_exons enumerates pairs from a
floor of 0.001 and scores each PAIR with ExonNet, over the SpliceNet trunk
features at both ends, across the exon body, across both flanks, plus length and
UG-repeat content. On held-out data that reaches AUC 0.866 against 13,816
dinucleotide-matched decoys; the README records the numbers and the baselines
they have to beat.

Params (after the EngineMonitor at param(0)):
    param(1) : gene symbol, or empty to use the region
    param(2) : chromosome ('chr8' or '8'), for region mode
    param(3) : start, 1-based inclusive
    param(4) : end, 1-based inclusive
    param(5) : strand ('1' | '-1')
    param(6) : how many to return, default 20
    param(7) : which checkpoint ('exon_cryptic' | 'exon'), default the module's
               own choice, which prefers exon_cryptic when it is installed
    param(8) : minimum and maximum exon length, JSON [min, max]; the defaults are
               the module's

Thinner than py/bio/cryptic/bajacrypt-finder.py on purpose. That script calls
bajacrypt_tdp_43.find, which calls this same find_exons and then adds UG-tract
occupancy and a TDP-43 threshold band per candidate; it answers by gene, into a
table. This returns the candidates themselves, for a track layer. If the layer
ever needs the occupancy or the threshold, the answer is to call that script
rather than to grow a second copy of it here.

GENE MODE MASKS THE ANNOTATION, so the list is novel exons, which is what
cryptic exon discovery means. REGION MODE MASKS NOTHING and will return
annotated exons alongside novel ones; each row says which, in
acceptorAnnotated / donorAnnotated, rather than leaving a caller to assume.
"""
import os
import sys
import json

from ion import works


def _reexec_under_venv():
    try:
        import numpy      # noqa: F401
        import torch      # noqa: F401
        import bajasplice  # noqa: F401
        return
    except Exception:
        pass
    if os.environ.get("BAJASPLICE_REEXEC") == "1":
        return
    for py in (os.environ.get("BAJASPLICE_PYTHON"),
               os.path.expanduser("~/.venv/bin/python"),
               os.path.expanduser("~/.venv/bin/python3"),
               "/opt/venv/bin/python3"):
        if not py or not os.path.exists(py):
            continue
        prefix = os.path.dirname(os.path.dirname(os.path.abspath(py)))
        if os.path.abspath(prefix) == os.path.abspath(sys.prefix):
            continue
        os.environ["BAJASPLICE_REEXEC"] = "1"
        os.execv(py, [py, "-u", os.path.abspath(__file__)] + sys.argv[1:])


_reexec_under_venv()

_LIB = os.path.expanduser("~/baja-apps/py/bajasplice-lib")
if os.path.isdir(_LIB) and _LIB not in sys.path:
    sys.path.insert(0, _LIB)

gene = str(works.param(1) or "").strip()
chrom = str(works.param(2) or "").strip()
try:
    start = int(float(works.param(3) or 0))
except Exception:
    start = 0
try:
    end = int(float(works.param(4) or 0))
except Exception:
    end = 0
strand = "-" if str(works.param(5) or "1").strip() in ("-1", "-") else "+"
try:
    top = int(float(works.param(6) or 20))
except Exception:
    top = 20
model = str(works.param(7) or "").strip() or None
len_min = len_max = None
try:
    if str(works.param(8) or "").strip():
        lo, hi = json.loads(str(works.param(8)))[:2]
        len_min, len_max = int(lo), int(hi)
except Exception:
    pass

rows = []
err = None
used_model = None
masked = None
n_pairs = None
span = None

if not gene and not (chrom and end > start):
    err = "no gene and no region to search"
else:
    try:
        from bajasplice.exons import find_exons

        kw = {"top": top}
        if model:
            kw["model"] = model
        if len_min is not None:
            kw["len_min"] = len_min
        if len_max is not None:
            kw["len_max"] = len_max

        if gene:
            works.msg("Scoring candidate exon pairs in " + gene + "…")
            df = find_exons(gene=gene, **kw)
        else:
            works.msg("Scoring candidate exon pairs across "
                      + chrom + ":" + str(start) + "-" + str(end) + "…")
            df = find_exons(region=(chrom, start, end, strand), **kw)

        # WHICH MODEL AND WHETHER THE ANNOTATION WAS MASKED, reported rather than
        # assumed. The same gene answers differently under exon and exon_cryptic,
        # and a region search returns annotated exons that a gene search hides, so
        # a list without these two facts beside it cannot be read.
        a = dict(getattr(df, "attrs", {}) or {})
        used_model = a.get("model")
        masked = a.get("masked")
        n_pairs = a.get("n_pairs")
        sp = a.get("span")
        if sp:
            span = {"chrom": sp[0], "start": int(sp[1]), "end": int(sp[2]), "strand": sp[3]}

        for _, r in df.iterrows():
            rows.append({
                "rank": int(r.get("rank", 0) or 0),
                "chrom": str(r["chrom"]),
                "strand": str(r["strand"]),
                "acceptor": int(r["acceptor"]),
                "donor": int(r["donor"]),
                "exonStart": int(r["exon_start"]),
                "exonEnd": int(r["exon_end"]),
                "length": int(r["length"]),
                "score": round(float(r["score"]), 4),
                "acceptorProb": round(float(r["acc_prob"]), 4),
                "donorProb": round(float(r["don_prob"]), 4),
                "siteMin": round(float(r["site_min"]), 4),
                "ugDown": round(float(r["ug_down"]), 4),
                "inFrame": bool(r["in_frame"]),
                "acceptorAnnotated": bool(r["acceptor_annotated"]),
                "donorAnnotated": bool(r["donor_annotated"]),
            })
    except Exception as e:
        err = str(e)

works.resolve({
    "exons": json.dumps(rows),
    "model": used_model,
    "annotationMasked": masked,
    "pairsConsidered": n_pairs,
    "span": json.dumps(span) if span else None,
    "gene": gene or None,
    "error": err,
})

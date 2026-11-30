"""Which RBPs are predicted to hold this exon in or push it out, via bajaclip-lib.

rbp-competition.py answers "what binds this stretch". This answers a question about
one exon: of the proteins whose knockdown moves exons in a measured direction, which
are predicted to sit on this exon in the place where they act.

THE DIRECTION IS MEASURED AND THE BINDING IS PREDICTED, AND THE ANSWER KEEPS THEM APART.
The directions come from the ENCODE knockdowns (bajaclip/weights/direction_map.v3.tsv,
described in bajaclip/direction.py). The model contributes one thing: whether each of
those proteins is predicted to be in the region where its direction was measured. A row
therefore says "predicted to bind upstream, where it destabilizes exons", and never
"this exon will be skipped". No binding model, measured peaks included, predicts which
exons move in a knockdown much better than chance, and saying otherwise here would be
the tool claiming the one thing the work behind it showed it cannot do.

WHICH MODEL, SAID OUT LOUD. The table was measured with bajaclip_v3, so that is the
model asked for. Its weights are not in git; on a machine where they have not been
copied in, this scores with the bundled v1 model instead and says so in `model_note`,
because v1 reads 64 nt where v3 reads 200 and the directions were not measured on it. A
silent substitution would put v1's opinion under v3's table with nothing to show it.

Params (after the EngineMonitor at param(0)):
    param(1) : sequence in TRACK order (index i is track x = xi + i)
    param(2) : xi -- the track x of the first base
    param(3) : gene strand ('1' | '-1')
    param(4) : how a minus-strand track stores its string ('plus' | 'coding'), as
               baja/bio/track-strand.js reports it
    param(5) : exon low x     (inclusive)
    param(6) : exon high x    (inclusive)
    param(7) : length of the intron upstream of the exon in the transcript, or ''
    param(8) : length of the intron downstream, or ''

Resolves { rows, n_bound, n_tested, n_called, model, model_note, regions, exon_len,
           strand, error }
where rows is a JSON array, bound rows first, of
    {rbp, region, direction, call, core, eclip, tested, bound, raw, specificity,
     vs_shuffle, at}
    direction : 'stabilizes' | 'destabilizes'
    call      : 'replicated' (both cell lines) | 'single'
    core      : true for the general splicing machinery, whose "destabilizes" means
                the exons that survive its knockdown, not repression
    at        : track x of the window the protein scores best on
and regions is a JSON object of how many nt of each region there were to read.
"""
import os
import sys
import json

from ion import works


def _reexec_under_venv():
    try:
        import torch      # noqa: F401
        import bajaclip   # noqa: F401
        return
    except Exception:
        pass
    for py in (os.environ.get("BAJACLIP_PYTHON"),
               os.environ.get("BAJASPLICE_PYTHON"),
               os.path.expanduser("~/.venv/bin/python"),
               os.path.expanduser("~/.venv/bin/python3")):
        if py and os.path.exists(py) and \
                os.path.realpath(py) != os.path.realpath(sys.executable):
            os.execv(py, [py, "-u", os.path.abspath(__file__)] + sys.argv[1:])


_reexec_under_venv()

# THE LIBRARY BESIDE THIS FILE COMES FIRST. ~/baja-apps is where the server keeps it, but
# a checkout anywhere else has its own copy three directories up, and that is the one
# this script was written against.
_HERE = os.path.dirname(os.path.abspath(__file__))
for _lib in (os.path.normpath(os.path.join(_HERE, "..", "..", "bajaclip-lib")),
             os.path.expanduser("~/baja-apps/py/bajaclip-lib")):
    if os.path.isdir(_lib) and _lib not in sys.path:
        sys.path.insert(0, _lib)
        break

_COMP = {"A": "T", "C": "G", "G": "C", "T": "A", "N": "N"}


def _int(v, d=None):
    try:
        return int(float(v))
    except Exception:
        return d


seq_x = "".join(c if c in "ACGTN" else "N"
                for c in str(works.param(1) or "").strip().upper().replace("U", "T"))
xi = _int(works.param(2), 0)
strand = str(works.param(3) or "1").strip()
orientation = str(works.param(4) or "plus").strip().lower() or "plus"
exon_lo = _int(works.param(5))
exon_hi = _int(works.param(6))
up_limit = _int(works.param(7))
down_limit = _int(works.param(8))

minus = strand in ("-1", "-")
n = len(seq_x)

rows = []
regions = {}
model_name = ""
model_note = ""
err = None

if not seq_x:
    err = "no sequence provided"
elif exon_lo is None or exon_hi is None or exon_hi < exon_lo:
    err = "no exon was given to read around"
elif exon_lo < xi or exon_hi > xi + n - 1:
    # Said rather than padded: an exon that runs off the sequence would be scored on N
    # and come back as "nothing binds here".
    err = ("the exon (%d to %d) is not inside the sequence that was sent (%d to %d)"
           % (exon_lo, exon_hi, xi, xi + n - 1))
else:
    try:
        from bajaclip.scan import load_model
        from bajaclip.direction import load_table, exon_direction, region_spans, REGIONS

        table = load_table("bajaclip_v3")
        if not table:
            raise RuntimeError("the direction table is not installed beside the model")

        works.msg("Loading RBP model…")
        try:
            model = load_model(name="bajaclip_v3")
            model_name = "bajaclip_v3"
        except FileNotFoundError:
            model = load_model()
            model_name = "bajaclip_predict.v1"
            model_note = ("The bajaclip_v3 weights are not installed on this server, so "
                          "binding was scored with the v1 model. The directions were "
                          "measured with v3; v1 reads a narrower window and the two do "
                          "not always agree about where a protein binds.")

        # Track order to transcript order. A minus-strand track holds either the
        # plus-strand genomic slice ('plus': reverse AND complement) or the coding
        # strand laid out by ascending x ('coding': reverse only). The same two cases
        # cis-profile.py handles, decided by the caller from the exon boundaries.
        if minus:
            seq = seq_x[::-1]
            if orientation == "plus":
                seq = "".join(_COMP[c] for c in seq)
        else:
            seq = seq_x

        def tx2x(j):
            return int(xi + (n - 1 - j)) if minus else int(xi + j)

        exon_len = exon_hi - exon_lo + 1
        exon_start = (n - 1 - (exon_hi - xi)) if minus else (exon_lo - xi)

        spans = region_spans(exon_start, exon_len, n, up_limit, down_limit)
        regions = {r: int(max(0, spans[r][1] - spans[r][0])) for r in REGIONS}

        works.msg("Scoring %d proteins around the exon…" % len({r["rbp"] for r in table}))
        found = exon_direction(model, seq, exon_start, exon_len, table, up_limit, down_limit)
        for r in found:
            rows.append({
                "rbp": r["rbp"], "region": r["region"], "direction": r["direction"],
                "call": r["call"], "core": bool(r["core"]), "eclip": r["eclip"],
                "tested": bool(r["tested"]), "bound": bool(r["bound"]),
                "raw": r["raw"], "specificity": r["specificity"],
                "vs_shuffle": r["vs_shuffle"],
                "at": tx2x(r["at"]) if r["at"] is not None else None,
            })
        # What a reader wants first: the proteins predicted to be there, the calls that
        # held in both cell lines ahead of the ones that held in one, then by how
        # clearly the head stands out.
        rows.sort(key=lambda d: (not d["bound"], d["call"] != "replicated",
                                 -(d["specificity"] or 0), -(d["raw"] or 0), d["rbp"]))
        works.progress(100)
    except Exception as e:
        err = str(e)

works.resolve({
    "rows": json.dumps(rows),
    "n_bound": sum(1 for r in rows if r["bound"]),
    "n_tested": sum(1 for r in rows if r["tested"]),
    "n_called": len(rows),
    "model": model_name,
    "model_note": model_note,
    "regions": json.dumps(regions),
    "exon_len": (exon_hi - exon_lo + 1) if (exon_lo is not None and exon_hi is not None) else 0,
    "strand": strand,
    "error": err,
})

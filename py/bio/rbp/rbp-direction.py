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

AND WHICH OF THEM IS A SITE AN OLIGO COULD SIT ON. That is the question behind asking at
all: an oligo over a protein's site keeps the protein off it, so the exon loses what the
protein was doing. Block one that holds exons in and the exon is skipped; block one that
pushes them out and the exon is kept, which is how nusinersen's oligo over the ISS-N1
silencer restores SMN2 exon 7. Each row therefore carries `block_gives` ('skip' or 'keep'), the
span of the window the protein scores best on, and `blockable`, which is false for the
general splicing machinery: its sites are not a selective place to put an oligo and its
direction reads backwards anyway.

THE TWO DIRECTIONS ARE NOT EQUALLY STOCKED, and the answer says so rather than looking
even-handed. Nearly every called row is a protein that pushes exons out, so "block
something to keep this exon" is well supplied and "block something to skip it" rests on
four rows, three of them `leans`: no RBP-specific call, but the measured eCLIP peaks lean
the same way. `n_block_skip` and `n_block_keep` are counted separately so a caller cannot
report one as though it were the other.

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

AND THE ROWS WITH NO MEASURED DIRECTION ARE SENT TOO, which is the point of
`include_uncalled`. Every protein the model has a head for is scored in every region,
and one that is predicted to be there but has no called direction comes back tier
'uncalled' with its direction empty. Dropping those made the answer read as "nothing is
here" when what was true was "nothing was measured here", and for this table that is not
a corner case: HNRNPA1 is called only in the two upstream regions, so SMN2 exon 7 --
the example three paragraphs above, the one nusinersen is built on -- came back empty,
because the silencer the oligo covers is HNRNPA1 in down_prox and that row was never
called. `n_no_direction` counts them and `no_head` names the proteins the running model
could not score at all, which is not nothing when v1 stands in for v3. An uncalled row
that nothing bound is counted in `n_uncalled_scored` and not sent, because there are 474
of them and the only use for one is not drawing it.

Resolves { rows, n_bound, n_tested, n_called, n_no_direction, no_head, n_block_skip,
           n_block_keep, model, model_note, regions, exon_len, strand, error }
where rows is a JSON array, blockable bound rows first and uncalled rows last, of
    {rbp, region, direction, tier, block_gives, blockable, core, eclip, tested, bound,
     raw, specificity, vs_shuffle, at, site_lo, site_hi, auroc, lean}
    direction   : 'stabilizes' | 'destabilizes', or '' on an uncalled row
    tier        : 'replicated' (both cell lines) | 'single' | 'leans' (no call; the
                  raw direction and the measured eCLIP peaks lean the same way) |
                  'uncalled' (no direction was measured for this protein in this
                  region; scored and reported anyway, with no direction)
    auroc       : how well the knockdown separated the protein's predicted targets,
                  as the table measured it. 0.5 is no separation
    lean        : which way that auroc leans, or '' when it barely leans. NOT a call,
                  and on an uncalled row not gated by eCLIP either
    block_gives : 'skip' | 'keep' -- what an oligo over this site would do to the exon
    blockable   : false for the general splicing machinery, whose "destabilizes" means
                  the exons that survive its knockdown, not repression
    at          : track x of the centre of the window the protein scores best on
    site_lo/hi  : that window's span in track x, inclusive, which is what an oligo
                  would have to cover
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
no_head = []
n_uncalled_scored = 0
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
        from bajaclip.direction import (load_table, exon_direction, region_spans, REGIONS,
                                        CORE)

        table = load_table("bajaclip_v3", include_leans=True, include_uncalled=True)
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
        # A protein the running model has no head for is dropped by exon_direction, and
        # dropped silently it is indistinguishable from one that was scored and not found.
        # It matters because the model that scores is not always the one the table was
        # measured on: v1 and v3 do not carry the same proteins.
        no_head = sorted({r["rbp"] for r in table} - {r["rbp"] for r in found})
        for r in found:
            # The span an oligo would have to cover is the scoring window itself, not its
            # centre, and on a minus-strand track its two ends arrive in the other order.
            site_lo = site_hi = None
            if r["at"] is not None:
                a, b = tx2x(r["at"] - CORE // 2), tx2x(r["at"] + CORE // 2 - 1)
                site_lo, site_hi = min(a, b), max(a, b)
            rows.append({
                "rbp": r["rbp"], "region": r["region"], "direction": r["direction"],
                "call": r["call"], "tier": r["tier"], "block_gives": r["block_gives"],
                "auroc": r["auroc"], "lean": r["lean"],
                "blockable": bool(r["blockable"]), "core": bool(r["core"]),
                "eclip": r["eclip"],
                "tested": bool(r["tested"]), "bound": bool(r["bound"]),
                "raw": r["raw"], "specificity": r["specificity"],
                "vs_shuffle": r["vs_shuffle"],
                "at": tx2x(r["at"]) if r["at"] is not None else None,
                "site_lo": site_lo, "site_hi": site_hi,
            })
        # What a reader wants first: a site they could act on. Predicted to be there and
        # worth blocking, then the directions that held in both cell lines ahead of one
        # cell line ahead of a bare lean, then how clearly the head stands out.
        # AND AN UNCALLED ROW NOTHING BOUND IS NOT SENT. There are 474 of them against 28
        # called pairs, and the only thing a caller does with one is not draw it, so sending
        # them all would be a tenfold payload for nothing. The COUNT is sent instead, so the
        # trim is visible rather than a quiet disappearance: n_uncalled_scored says how many
        # were scored here, and n_no_direction how many of those had a protein on them.
        n_uncalled_scored = sum(1 for r in rows if r["tier"] == "uncalled" and r["tested"])
        rows = [r for r in rows if r["tier"] != "uncalled" or r["bound"]]
        # Uncalled rows sort last whatever they scored. They are not candidates and must
        # not sit among them; they are shown so a reader can see the table had no answer
        # there, which is a different thing and belongs under its own heading.
        tier_rank = {"replicated": 0, "single": 1, "leans": 2}
        rows.sort(key=lambda d: (d["tier"] == "uncalled",
                                 not (d["bound"] and d["blockable"]), not d["bound"],
                                 tier_rank.get(d["tier"], 3),
                                 -(d["specificity"] or 0), -(d["raw"] or 0), d["rbp"]))
        works.progress(100)
    except Exception as e:
        err = str(e)

works.resolve({
    "rows": json.dumps(rows),
    # Counted over CALLED rows only, so the headline keeps meaning what it meant: how
    # many protein and region pairs with a measured direction were scored here.
    "n_bound": sum(1 for r in rows if r["bound"] and r["tier"] != "uncalled"),
    "n_tested": sum(1 for r in rows if r["tested"] and r["tier"] != "uncalled"),
    "n_called": sum(1 for r in rows if r["tier"] != "uncalled"),
    "n_no_direction": sum(1 for r in rows if r["bound"] and r["tier"] == "uncalled"),
    "n_uncalled_scored": n_uncalled_scored,
    "no_head": json.dumps(no_head),
    "n_block_skip": sum(1 for r in rows if r["bound"] and r["blockable"]
                        and r["block_gives"] == "skip"),
    "n_block_keep": sum(1 for r in rows if r["bound"] and r["blockable"]
                        and r["block_gives"] == "keep"),
    "model": model_name,
    "model_note": model_note,
    "regions": json.dumps(regions),
    "exon_len": (exon_hi - exon_lo + 1) if (exon_lo is not None and exon_hi is not None) else 0,
    "strand": strand,
    "error": err,
})

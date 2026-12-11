"""Which sequence holds this exon in, and which keeps it out.

Walks a dinucleotide-shuffling window along the sequence and watches ExonNet's score for
the exon change. The rules, the null and what the numbers do not mean are in
bajasplice/exon_cis.py; this is the bridge the editor calls.

    delta > 0   destroying that sequence LOWERED the exon score: it was holding the
                exon in. An enhancer.
    delta < 0   destroying it RAISED the score: it was keeping the exon out. A silencer.

Params (after the EngineMonitor at param(0)):
    param(1) : sequence, A/C/G/T/N, in TRANSCRIPT orientation 5' to 3'
    param(2) : acceptor index, the exon's first base
    param(3) : donor index, the exon's last base
    param(4) : window size in nucleotides, default 50
    param(5) : step, default 25 (smaller than the window, so a motif cannot fall on a
               boundary and be half-destroyed twice)
    param(6) : shuffles per window, default 8
    param(7) : how far either side of the exon to walk; clipped to what the model can
               actually see, and the result says when it was clipped
    param(8) : RBPs for BajaCLIP, comma separated, e.g. "TDP43,HNRNPA1". Optional: the
               binding is recomputed per shuffle so a destroyed window is not credited
               with the binding of sequence that is no longer there.
"""
import os
import sys
import json

from ion import works


def _reexec_under_venv():
    try:
        import numpy, torch, bajasplice  # noqa: F401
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


def _int(v, d):
    try:
        return int(float(v))
    except Exception:
        return d


seq = str(works.param(1) or "").strip().upper()
acceptor = _int(works.param(2), -1)
donor = _int(works.param(3), -1)
window = _int(works.param(4), 50)
step = _int(works.param(5), 25)
repeats = _int(works.param(6), 8)
reach_arg = str(works.param(7) or "").strip()
reach = _int(reach_arg, None) if reach_arg else None
rbps = [r.strip() for r in str(works.param(8) or "").split(",") if r.strip()]

out = None
err = None

if not seq:
    err = "no sequence"
elif not (0 <= acceptor < donor < len(seq)):
    err = ("the exon must lie inside the sequence and run 5' to 3': acceptor=%s donor=%s "
           "length=%s" % (acceptor, donor, len(seq)))
else:
    try:
        from bajasplice.exon_cis import exon_inclusion_map

        works.msg("Scoring the exon…")
        out = exon_inclusion_map(
            seq, acceptor, donor, window=window, step=step, repeats=repeats,
            reach=reach, rbps=rbps,
            progress=lambda p: works.progress(p))
    except Exception as e:
        err = str(e)

records = (out or {}).get("records", [])
inclusion = [r for r in records if r["delta"] > 0]
exclusion = [r for r in records if r["delta"] < 0]
sep = [r for r in records if r.get("separable")]

works.resolve({
    "records": json.dumps(records),
    "referenceScore": (out or {}).get("reference_score"),
    "exon": json.dumps((out or {}).get("exon")),
    "scoredWith": (out or {}).get("scored_with"),
    "window": window,
    "step": step,
    "repeats": repeats,
    "reach": (out or {}).get("reach"),
    "receptiveField": (out or {}).get("receptive_field"),
    # Said rather than left to be noticed: a profile that stops at the receptive field
    # looks like sequence with nothing in it, and is not.
    "reachClipped": (out or {}).get("reach_clipped"),
    "windowsSearched": len(records),
    "inclusionWindows": len(inclusion),
    "exclusionWindows": len(exclusion),
    "separableWindows": len(sep),
    "rbps": ",".join(rbps),
    "error": err,
})

"""BajaCrypticFinder: candidate TDP-43 cryptic exons in a gene, and the residual
TDP-43 level at which each would be released.

Two stages, and they are not equally strong. Stage one enumerates candidate
exons with the BajaSplice exon model (acceptor and donor together). Stage two
scores each candidate's UG-tract occupancy and reports the threshold band that
occupancy implies, calibrated on 80 exons in 67 genes with a measured T50.

    S = sum_i  L_i^4 / (24^4 + L_i^4)  *  exp(-|d_i| / 100)

summed over UG tracts, distances measured from the ACCEPTOR. Higher occupancy
means a LOWER threshold: more TDP-43 must be lost before the exon is released.

WHAT THIS DOES NOT TELL YOU, and the client must say so on the face of the
result rather than in a footnote:

  * A high rank is a candidate, not a finding. About 364,000 loci in expressed
    genes score as high as the 381 known cryptic exons, so the architecture is
    far too common to be what selects them.
  * The enumeration recovers roughly a third of known cryptic exons, and which
    third shifts with min_site: the candidate set is not monotone in that
    threshold. Absence from this list is not evidence against a locus.
  * The threshold is a band, not a point. 80 calibration exons support four
    quantile bands; T50_q25 and T50_q75 are the measured spread inside the
    matching band and are the honest width of the answer.

What stage two does support: within a gene, occupancy ranks real cryptic exons
near the top (66 genes, median 3.3 percentile, 62/66 above their gene's median),
and it predicts the measured threshold (rho -0.573, cross-validated +0.546).
UNC13A and TRAPPC12 are known exceptions: low occupancy, mid-range thresholds.

Params (after the EngineMonitor at param(0)):
    param(1) : gene symbol (e.g. 'STMN2')
    param(2) : region 'chrom:start-end', used only when no gene is given
    param(3) : how many candidates to return, default 50
    param(4) : min_site, the weaker of the two splice-site probabilities,
               default 1e-5. BajaSplice defaults to 1e-3, which drops about
               half of the known cryptic exons before ranking begins.

Resolves to:
    { "candidates": "<json list>", "n": "<int>", "gene": "...",
      "min_site": "...", "ag_rate": "<0..1>", "caution": "...", "error": null }

An empty list is a normal answer. So is a gene with no high-occupancy
candidate: most genes have none.
"""
import os
import sys
import json

from ion import works


# The server spawns the system python3, which has neither torch nor bajasplice.
# Re-exec under the project virtualenv if this interpreter cannot import them.
# Same shape as py/bio/nmd/bajanmd-exons.py.
def _reexec_under_venv():
    try:
        import torch        # noqa: F401
        import bajasplice   # noqa: F401
        return
    except Exception:
        pass
    for py in (os.environ.get("BAJASPLICE_PYTHON"),
               "/opt/venv/bin/python3",
               os.path.expanduser("~/.venv/bin/python"),
               os.path.expanduser("~/.venv/bin/python3")):
        if py and os.path.exists(py) and \
                os.path.realpath(py) != os.path.realpath(sys.executable):
            os.execv(py, [py, "-u", os.path.abspath(__file__)] + sys.argv[1:])


_reexec_under_venv()

# WHERE THE LIBRARIES ARE. Resolve them from THIS file's own location first.
# deploy-all.sh installs to $APPS_DIR, which is /opt/baja-apps on the server,
# while ~/baja-apps is a checkout the deploy never writes to. This file sits at
# <apps>/py/bio/cryptic/, so the libraries are two levels up. The occupancy
# library's folder is py/bajacrypt-tdp-43-lib and its import name is
# bajacrypt_tdp_43: hyphens are not valid in a module name.
_HERE = os.path.dirname(os.path.abspath(__file__))
_APPS_PY = os.path.abspath(os.path.join(_HERE, "..", ".."))
for _lib in (os.path.join(_APPS_PY, "bajasplice-lib"),
             os.path.join(_APPS_PY, "bajacrypt-tdp-43-lib"),
             os.path.expanduser("~/baja-apps/py/bajasplice-lib"),
             os.path.expanduser("~/baja-apps/py/bajacrypt-tdp-43-lib")):
    if os.path.isdir(_lib) and _lib not in sys.path:
        sys.path.insert(0, _lib)


CAUTION = ("A high rank is a candidate, not a finding: about 364,000 loci in "
           "expressed genes score as high as the 381 known cryptic exons. The "
           "enumeration also recovers only about a third of known cryptic exons "
           "and its candidate set is not monotone in min_site, so absence from "
           "this list is not evidence against a locus.")

gene = str(works.param(1) or "").strip()
region = str(works.param(2) or "").strip()
try:
    top = max(1, int(float(works.param(3) or 50)))
except Exception:
    top = 50
try:
    min_site = float(works.param(4) or 1e-5)
except Exception:
    min_site = 1e-5

_EMPTY = {"candidates": json.dumps([]), "n": "0", "gene": gene,
          "min_site": repr(min_site), "ag_rate": "0", "caution": CAUTION}

if not gene and not region:
    works.resolve(dict(_EMPTY, error="no gene or region given"))
else:
    try:
        from bajacrypt_tdp_43.find import find

        df = find(gene=(gene or None), region=(region or None),
                  top=top, min_site=min_site)
        if df is None or not len(df):
            works.resolve(dict(_EMPTY, error=None))
        else:
            # acceptor_ok is the coordinate guard: AG immediately before the
            # exon. Four coordinate-convention bugs during development each
            # produced plausible wrong numbers, so the rate travels with the
            # result instead of being checked only in tests. A low rate means
            # the occupancy column is mis-anchored and must not be read.
            ag = float(df["acceptor_ok"].mean()) if "acceptor_ok" in df else 0.0
            cols = [c for c in ("rank", "chrom", "strand", "acceptor", "donor",
                                "exon_start", "exon_end", "length", "score",
                                "acc_prob", "don_prob", "site_min", "in_frame",
                                "acceptor_annotated", "donor_annotated",
                                "ug_occupancy", "T50_band", "T50_median",
                                "T50_q25", "T50_q75", "acceptor_ok")
                    if c in df.columns]
            rows = json.loads(df[cols].to_json(orient="records"))
            caution = CAUTION
            if ag < 0.8:
                caution = ("Only %.0f%% of candidates have AG immediately before "
                           "the exon, so the occupancy column is probably "
                           "mis-anchored: do not read the threshold bands. " % (100 * ag)) + CAUTION
            works.resolve({
                "candidates": json.dumps(rows),
                "n": str(len(rows)),
                "gene": gene,
                "region": region,
                "min_site": repr(min_site),
                "ag_rate": "%.4f" % ag,
                "caution": caution,
                "error": None,
            })
    except Exception as e:
        works.resolve(dict(_EMPTY, error=str(e)))

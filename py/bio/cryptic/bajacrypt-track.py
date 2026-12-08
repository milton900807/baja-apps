"""BajaCrypticFinder track: candidate cryptic exons scored against a loaded bigWig.

Two independent quantities, reported side by side and never combined:

    occupancy   a SEQUENCE PRIOR. UG-tract geometry at the acceptor, calibrated
                against measured T50. It says what the threshold would be if
                this locus were a TDP-43 repressor exon. It cannot say whether
                it is one: about 364,000 loci in expressed genes score as high
                as the 381 known cryptic exons.
    bump        EVIDENCE FROM THIS SAMPLE. (E - I) / (X - I) over the exon body
                against its flanking intron and its neighbouring annotated
                exons, read from the bigWig the caller loaded. Same definition
                as gtex_bumps.py, so values compare with that reference run.

They are kept apart because the disagreements are the informative output: a
high-occupancy candidate with no coverage here, or coverage at a candidate the
sequence model rates as nothing. A blended score erases both.

Ranked by bump_over_decoy, the bump minus a decoy window of equal length
deeper in the same intron. A bump cannot tell a spliced-in exon from locally
retained intron, and the decoy is the per-locus, per-library null for exactly
that. A candidate that does not beat its own decoy is not evidence. For
inclusion as such, junction counts are the right measurement; a bump is not a
substitute, and this tool does not pretend otherwise.

Params (after the EngineMonitor at param(0)):
    param(1) : gene symbol (e.g. 'STMN2')
    param(2) : bigWig, as '/bd/<path>' from the RNASeq library, or an absolute
               path. Required: without it there is no evidence to add and
               bajacrypt-finder.py is the tool to call instead.
    param(3) : region 'chrom:start-end', used only when no gene is given
    param(4) : how many candidates, default 50
    param(5) : min_site, default 1e-5

Resolves to:
    { "candidates": "<json list>", "n": "<int>", "n_measurable": "<int>",
      "gene": "...", "bigwig": "...", "ag_rate": "<0..1>",
      "caution": "...", "error": null }
"""
import os
import sys
import json

from ion import works


def _reexec_under_venv():
    try:
        import torch        # noqa: F401
        import bajasplice   # noqa: F401
        import pyBigWig     # noqa: F401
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

# Libraries from THIS file's own location first: the deploy installs to
# $APPS_DIR (/opt/baja-apps), while ~/baja-apps is a checkout it never writes.
# This file sits at <apps>/py/bio/cryptic/, so the libraries are two levels up.
_HERE = os.path.dirname(os.path.abspath(__file__))
_APPS_PY = os.path.abspath(os.path.join(_HERE, "..", ".."))
for _lib in (os.path.join(_APPS_PY, "bajasplice-lib"),
             os.path.join(_APPS_PY, "bajacrypt-tdp-43-lib"),
             os.path.expanduser("~/baja-apps/py/bajasplice-lib"),
             os.path.expanduser("~/baja-apps/py/bajacrypt-tdp-43-lib")):
    if os.path.isdir(_lib) and _lib not in sys.path:
        sys.path.insert(0, _lib)
sys.path.insert(0, _HERE)          # bajacrypt_cov.py sits beside this file


CAUTION = ("Occupancy is a sequence prior, not a detection: about 364,000 loci "
           "in expressed genes score as high as the 381 known cryptic exons. The "
           "bump is evidence from this one sample and cannot separate a spliced-in "
           "exon from retained intron, which is what the decoy column is for. "
           "The enumeration also recovers only about a third of known cryptic "
           "exons, so absence from this list is not evidence against a locus.")

gene = str(works.param(1) or "").strip()
bwspec = str(works.param(2) or "").strip()
region = str(works.param(3) or "").strip()
try:
    top = max(1, int(float(works.param(4) or 50)))
except Exception:
    top = 50
try:
    min_site = float(works.param(5) or 1e-5)
except Exception:
    min_site = 1e-5

_EMPTY = {"candidates": json.dumps([]), "n": "0", "n_measurable": "0",
          "gene": gene, "bigwig": bwspec, "ag_rate": "0", "caution": CAUTION}


def _resolve_bw(spec):
    """'/bd/<rel>' resolves against BIGDATA, the way view-bigwig.py does."""
    if spec.startswith("/bd/"):
        bd = (os.environ.get("BIGDATA") or os.environ.get("BIG_DATA")
              or os.path.expanduser("~/baja-bd"))
        return os.path.normpath(os.path.join(bd, spec[4:]))
    return os.path.expanduser(spec)


if not bwspec:
    works.resolve(dict(_EMPTY, error="no bigWig given; use bajacrypt-finder.py "
                                     "for candidates without coverage evidence"))
elif not gene and not region:
    works.resolve(dict(_EMPTY, error="no gene or region given"))
else:
    bwpath = _resolve_bw(bwspec)
    if not os.path.exists(bwpath):
        works.resolve(dict(_EMPTY, error="bigWig not found: " + bwpath))
    else:
        try:
            import pyBigWig
            import numpy as np
            import pandas as pd
            from bajacrypt_tdp_43.find import find
            import bajacrypt_cov as cov

            works.progress(5)
            df = find(gene=(gene or None), region=(region or None),
                      top=top, min_site=min_site)
            if df is None or not len(df):
                works.resolve(dict(_EMPTY, error=None))
                raise SystemExit(0)
            works.progress(40)

            # Neighbouring annotated exons, for the X term of the bump.
            from bajasplice.prepare.gencode import load_exons
            try:
                EX = load_exons(usecols=["chrom", "start", "end", "gene_name"])
            except Exception:
                EX = load_exons()
            EX = EX.dropna(subset=["start", "end"]).astype({"start": int, "end": int})
            EX["chrom"] = EX.chrom.astype(str)

            def merged(ivs):
                out = []
                for s, e in sorted(ivs):
                    if out and s <= out[-1][1]:
                        out[-1][1] = max(out[-1][1], e)
                    else:
                        out.append([s, e])
                return [tuple(x) for x in out]

            bw = pyBigWig.open(bwpath)
            chroms = bw.chroms()
            has_chr = (list(chroms.keys())[0].startswith("chr")) if chroms else True

            def read_mean(chrom, start, end):
                c = str(chrom) if has_chr else str(chrom).replace("chr", "")
                if c not in chroms or end <= start:
                    return None
                end = min(end, chroms[c])
                if end <= start:
                    return None
                try:
                    v = bw.stats(c, int(start), int(end), type="mean", nBins=1)[0]
                except Exception:
                    return None
                if v is None:
                    return None
                try:
                    return None if np.isnan(v) else float(v)
                except Exception:
                    return float(v)

            rows = json.loads(df.to_json(orient="records"))
            n_meas = 0
            for i, r in enumerate(rows):
                c = str(r.get("chrom"))
                # exon_start from find() is 1-based inclusive; the bump windows
                # are 0-based half-open, so the first exon base is exon_start-1.
                s0 = int(r["exon_start"]) - 1
                e0 = int(r["exon_end"])
                g = r.get("gene") or gene
                sub = EX[(EX.chrom == c) & (EX.gene_name == g)] if "gene_name" in EX else EX.iloc[:0]
                m = [x for x in merged(list(zip(sub.start, sub.end)))
                     if x[1] <= s0 or x[0] >= e0]
                up = max((x for x in m if x[1] <= s0), key=lambda x: x[1], default=None)
                dn = min((x for x in m if x[0] >= e0), key=lambda x: x[0], default=None)
                out = cov.score_candidate(read_mean, c, s0, e0, up, dn)
                r.update(out)
                n_meas += 1 if out["measurable"] else 0
                if i % 10 == 0:
                    works.progress(40 + int(55 * (i + 1) / len(rows)))
            bw.close()

            # Rank by evidence over the per-locus null, keeping the unmeasurable
            # at the end rather than dropping them: "not sequenced here" is a
            # different answer from "not included here".
            rows.sort(key=lambda r: (r.get("bump_over_decoy") is None,
                                     -(r.get("bump_over_decoy") or 0.0)))
            ag = float(df["acceptor_ok"].mean()) if "acceptor_ok" in df else 0.0
            caution = CAUTION
            if ag < 0.8:
                caution = ("Only %.0f%% of candidates have AG immediately before the "
                           "exon, so the occupancy column is mis-anchored and must not "
                           "be read. " % (100 * ag)) + CAUTION
            works.resolve({
                "candidates": json.dumps(rows),
                "n": str(len(rows)),
                "n_measurable": str(n_meas),
                "gene": gene,
                "region": region,
                "bigwig": bwspec,
                "min_site": repr(min_site),
                "ag_rate": "%.4f" % ag,
                "caution": caution,
                "error": None,
            })
        except SystemExit:
            pass
        except Exception as e:
            works.resolve(dict(_EMPTY, error="%s: %s" % (type(e).__name__, e)))

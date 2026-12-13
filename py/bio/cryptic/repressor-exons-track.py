"""REPRESSOR EXONS ON A TRACK, FROM THE COVERAGE ALREADY LOADED.

    params: (1) gene symbol, (2) bigWig spec, (3) region 'chrN:start-end', (4) top, (5) min usage

Answers, for each unannotated exon the coverage supports, whether including it DESTROYS the
message or CHANGES the protein, with a probability on that answer, and names the RBP holding it
where that can be justified. baja_repressor_finder does the work; this adapts it to a track.

WHY THE CONSEQUENCE IS A PROBABILITY AND NOT A LABEL. The reading frame decides repressor
against switch, and the frame moves with the splice boundary. Several boundaries are usually
plausible within a few bases of a coverage edge, and one base changes the frame. Choosing the
nearest AG and GT leaves the verdict unsafe on 55% of candidates in a HEK sample; weighting the
boundary pairs by the splice model's P(acceptor) x P(donor) and summing the verdict over them
leaves 5% genuinely split. So the answer carries consequenceProbability, and the split ones say
so rather than picking a side.

A THIRD ANSWER THAT IS NOT A HEDGE. An exon landing in a UTR, or past the stop codon, changes
no protein at all, and saying so is not the same as being unsure between the other two. Such an
exon comes back as no_change and is drawn flat on the sequence line, because hanging it below
would claim the message is destroyed.

WHY COVERAGE GIVES NO INCLUSION LEVEL. A bump is reads over the exon; inclusion is the exon
against the transcripts that skipped it, and a bigWig holds no junction reads. An inclusion of
1.0 computed with no skipping evidence is not a measurement, so usage comes back null and
usageMeasurable says false. Junctions are the better input and the library takes them; this
entry point exists because a track usually has coverage loaded and not a junction table.

WHY MOST ROWS NAME NO RBP. A binding model asked which of 168 proteins holds an exon reaches
rank one for about a tenth of them, so a name without a basis is worse than silence. A name
comes from the knockdown panel where the exon is in it, or from a calibrated sequence signature
where one exists, and TDP-43 is the only RBP calibrated so far. 'no call' is the usual answer.
"""
import json
import os
import sys

from ion import works


def _reexec_under_venv():
    """The server spawns the system python3, which has neither torch nor the finder."""
    try:
        import numpy        # noqa: F401
        import pandas       # noqa: F401
        import baja_repressor_finder   # noqa: F401
        return
    except Exception:
        pass
    if os.environ.get("BAJA_REPRESSOR_REEXEC") == "1":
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
        os.environ["BAJA_REPRESSOR_REEXEC"] = "1"
        os.execv(py, [py, "-u", os.path.abspath(__file__)] + sys.argv[1:])


_reexec_under_venv()

for _lib in (os.path.expanduser("~/baja-apps/py/baja-repressor-finder-lib"),
             "/opt/baja-apps/py/baja-repressor-finder-lib"):
    if os.path.isdir(_lib) and _lib not in sys.path:
        sys.path.insert(0, _lib)

EMPTY = {"exons": json.dumps([]), "n": "0", "nRepressor": "0", "nSwitch": "0",
         "nSplit": "0", "nNoChange": "0", "boundaryModel": "", "error": None}

gene = str(works.param(1) or "").strip()
bwspec = str(works.param(2) or "").strip()
region = str(works.param(3) or "").strip()
try:
    top = max(1, int(float(works.param(4) or 200)))
except Exception:
    top = 200

if not bwspec:
    works.resolve(dict(EMPTY, error="no coverage given; load a bigWig onto the track first"))
elif not gene and not region:
    works.resolve(dict(EMPTY, error="no gene or region given"))
else:
    try:
        import numpy as np
        import pandas as pd
        from baja_repressor_finder import boundaries, io as brio
        from baja_repressor_finder.attribute import attribute, load_calibration, load_lookup
        from baja_repressor_finder.config import find
        from baja_repressor_finder.consequence import classify
        from baja_repressor_finder.genome import Genome, transcripts

        bwpath = bwspec
        if not os.path.exists(bwpath):
            for base in (os.environ.get("BIG_DATA", ""), "/mnt/BIG_DATA", os.path.expanduser("~/BIG_DATA")):
                if base and os.path.exists(os.path.join(base, "RNASeq", bwspec)):
                    bwpath = os.path.join(base, "RNASeq", bwspec)
                    break
        if not os.path.exists(bwpath):
            works.resolve(dict(EMPTY, error="coverage not found: " + bwspec))
            raise SystemExit

        gtf = os.environ.get("BAJA_GTF") or find("sorted_nuclei/ref/gencode.v44.basic.annotation.gtf.gz") \
            or find("data/ref/gencode.v44.annotation.gtf.gz")
        fasta = os.environ.get("BAJA_FASTA") or find("hg38.fa.gz")
        if not gtf or not fasta:
            works.resolve(dict(EMPTY, error="the annotation or the genome is not on this server; "
                                            "set BAJA_GTF and BAJA_FASTA"))
            raise SystemExit

        works.msg("Reading the annotation…")
        T, introns = transcripts(gtf)

        # ONE CHROMOSOME, NOT THE GENOME. A track is one locus, and holding every chromosome
        # for a gene-sized question is minutes of IO for nothing.
        chrom = None
        if region and ":" in region:
            chrom = region.split(":")[0]
        if chrom is None and gene:
            chrom = next((d["chrom"] for d in T.values() if d["gene"] == gene), None)
        if chrom is None:
            works.resolve(dict(EMPTY, error="could not place " + (gene or region) + " on a chromosome"))
            raise SystemExit
        sub = {chrom: introns.get(chrom, [])}
        if gene:
            keep = {t for t, d in T.items() if d["gene"] == gene}
            sub[chrom] = [(lo, hi, t) for lo, hi, t in sub[chrom] if t in keep] or sub[chrom]

        works.msg("Finding coverage above the intron background…")
        B = brio.from_coverage(bwpath, sub, chrom)
        if not len(B):
            works.resolve(dict(EMPTY, error=None))
            raise SystemExit
        B = B.head(top).reset_index(drop=True)

        works.msg("Scoring splice boundaries…")
        G = Genome(fasta, {chrom})
        model_note = "BajaSplice" if boundaries.available() else "proximity (BajaSplice unavailable)"
        lookup = load_lookup()
        cal = load_calibration()

        by_chrom = [d for d in T.values() if d["chrom"] == chrom and d["CDS"] and len(d["exon"]) >= 2]
        rows, n_split = [], 0
        for r in B.itertuples():
            strand = T[r.tx]["strand"] if r.tx in T else "+"
            plus = strand == "+"
            try:
                ctx = G.window(r.chrom, r.start, r.end, 250, "+" if plus else "-")
            except Exception:
                continue
            pairs = boundaries.candidates(ctx, 250, len(ctx) - 250)
            da, dd = (pairs[0][0], pairs[0][1]) if pairs else (0, 0)
            start = r.start + (da if plus else -dd)
            end = r.end + (dd if plus else -da)
            hosts = [d for d in by_chrom
                     if any(a[1] < start and end < b[0]
                            for a, b in zip(sorted(d["exon"]), sorted(d["exon"])[1:]))]
            verdict, prob, dist = classify(r.chrom, start, end, hosts, G, pairs)
            if prob < 0.9:
                n_split += 1
            cands = attribute(r.chrom, start, end, ctx, lookup, cal)
            rows.append({
                "chrom": r.chrom, "exonStart": int(start), "exonEnd": int(end),
                "length": int(end - start + 1), "strand": strand,
                "gene": T[r.tx]["gene"] if r.tx in T else (gene or ""),
                "consequence": verdict, "consequenceProbability": round(float(prob), 3),
                "consequenceDistribution": "; ".join(
                    "%s %.2f" % (k, v) for k, v in sorted(dist.items(), key=lambda kv: -kv[1])),
                "boundaryConfidence": (round(float(pairs[0][2]), 3) if pairs else None),
                "nBoundaryPairs": len(pairs), "spliceSites": bool(pairs),
                "usage": None, "usageMeasurable": False,
                "coverageBackground": (float(r.intron_background) if r.intron_background == r.intron_background else None),
                "rbp": cands[0][0], "rbpProbability": cands[0][1], "rbpBasis": cands[0][2]})

        rows.sort(key=lambda d: (d["consequence"] != "repressor", -d["consequenceProbability"]))
        works.resolve({
            "exons": json.dumps(rows), "n": str(len(rows)),
            "nRepressor": str(sum(1 for d in rows if d["consequence"] == "repressor")),
            "nSwitch": str(sum(1 for d in rows if d["consequence"] == "switch")),
            "nNoChange": str(sum(1 for d in rows if d["consequence"] == "no_change")),
            "nSplit": str(n_split), "boundaryModel": model_note, "error": None})
    except SystemExit:
        pass
    except Exception as e:
        works.resolve(dict(EMPTY, error=str(e)))

"""baja-repressor-finder: cryptic exons from RNA-seq, with their consequence and their regulator."""
from __future__ import annotations
import argparse, os, sys
from collections import defaultdict
import numpy as np
import pandas as pd

from . import boundaries, io as brio
from .attribute import attribute, load_calibration, load_lookup
from .config import find
from .consequence import classify
from .genome import Genome, rc, transcripts

PAD = 250

def build(a):
    gtf = a.gtf or find("sorted_nuclei/ref/gencode.v44.basic.annotation.gtf.gz") \
                or find("data/ref/gencode.v44.annotation.gtf.gz")
    fasta = a.fasta or find("hg38.fa.gz")
    if not gtf or not fasta:
        sys.exit("could not find the annotation or the genome; pass --gtf and --fasta")
    print(f"annotation {gtf}\ngenome     {fasta}", flush=True)
    T, introns = transcripts(gtf)
    print(f"protein-coding transcripts {len(T):,}; coding introns {sum(len(v) for v in introns.values()):,}",
          flush=True)

    if a.junctions:
        B = brio.from_junctions(a.junctions, a.min_inclusion, a.min_skipping)
        print(f"cassette candidates from junctions: {len(B):,}", flush=True)
        B = brio.assign_host(B, introns)
    else:
        B = brio.from_coverage(a.coverage, introns, a.chrom, a.min_coverage, a.min_fold)
        print(f"coverage bumps above local background: {len(B):,}", flush=True)
    if a.chrom:
        B = B[B.chrom == a.chrom].reset_index(drop=True)
    print(f"inside a coding intron: {len(B):,}", flush=True)
    if not len(B):
        return None, None, None, None

    G = Genome(fasta, set(B.chrom))
    if boundaries.available():
        print("BajaSplice loaded; boundaries scored by the splice model", flush=True)
    else:
        print(f"BajaSplice unavailable ({boundaries.why_unavailable()}); boundaries weighted by "
              f"proximity, which is weaker", flush=True)
    return B, T, introns, G

def run(a):
    B, T, introns, G = build(a)
    if B is None:
        print("nothing to call")
        return
    strands = {t: d["strand"] for t, d in T.items()}
    by_chrom = defaultdict(list)
    for t, d in T.items():
        if d["CDS"] and len(d["exon"]) >= 2:
            by_chrom[d["chrom"]].append(d)

    lookup = load_lookup(a.lookup)
    cal = load_calibration()
    print(f"knockdown panel: {len(lookup):,} exons; calibrated signatures: "
          f"{cal.rbp.nunique() if len(cal) else 0} RBP(s)", flush=True)

    rows = []
    for i, r in enumerate(B.itertuples()):
        plus = strands.get(r.tx, "+") == "+"
        try:
            ctx = G.window(r.chrom, r.start, r.end, PAD, "+" if plus else "-")
        except Exception:
            continue
        lo, hi = PAD, len(ctx) - PAD
        pairs = boundaries.candidates(ctx, lo, hi, a.window)
        if pairs:
            da, dd = pairs[0][0], pairs[0][1]
            conf = round(pairs[0][2], 3)
        else:
            da = dd = 0
            conf = np.nan
        start = r.start + (da if plus else -dd)
        end = r.end + (dd if plus else -da)
        hosts = [d for d in by_chrom.get(r.chrom, [])
                 if any(x[1] < start and end < y[0] for x, y in zip(sorted(d["exon"]), sorted(d["exon"])[1:]))]
        verdict, prob, dist = classify(r.chrom, start, end, hosts, G, pairs)
        cands = attribute(r.chrom, start, end, ctx, lookup, cal, a.prior)
        rows.append({
            "chrom": r.chrom, "start": start, "end": end, "length": end - start + 1,
            "gene": T[r.tx]["gene"], "strand": "+" if plus else "-", "host_tx": r.tx,
            "consequence": verdict, "consequence_probability": round(prob, 3),
            "consequence_distribution": "; ".join(f"{k} {v:.2f}" for k, v in sorted(dist.items(), key=lambda kv: -kv[1])),
            "n_host_tx": len(hosts),
            "boundary_confidence": conf, "n_boundary_pairs": len(pairs),
            "splice_sites": bool(pairs),
            "inclusion_left": getattr(r, "inc_left", np.nan), "inclusion_right": getattr(r, "inc_right", np.nan),
            "skipping": getattr(r, "skip", np.nan), "usage": getattr(r, "usage", np.nan),
            "usage_measurable": bool(getattr(r, "usage_measurable", False)),
            "rbp": cands[0][0], "rbp_probability": cands[0][1], "rbp_basis": cands[0][2],
            "rbp_candidates": "; ".join(f"{n} {p}" for n, p, _ in cands[:5])})
        if a.progress and i % 1000 == 0:
            print(f"  {i:,}/{len(B):,}", flush=True)

    R = pd.DataFrame(rows)
    R.to_csv(a.out, sep="\t", index=False)
    print()
    print("consequence: " + ", ".join(f"{k} {v:,}" for k, v in R.consequence.value_counts().items()))
    cp = R.consequence_probability
    print(f"  probability 0.9 or better for {int((cp >= 0.9).sum()):,} of {len(R):,}; "
          f"genuinely split for {int((cp < 0.9).sum()):,}")
    print(f"splice sites at both ends: {int(R.splice_sites.sum()):,} of {len(R):,}")
    if R.usage_measurable.any():
        print(f"usage measurable: {int(R.usage_measurable.sum()):,}")
    named = R[R.rbp != "no call"]
    print(f"RBP named for {len(named):,} of {len(R):,}: " +
          ", ".join(f"{k} {v:,}" for k, v in named.rbp.value_counts().head(8).items()))
    print(f"\nwritten to {a.out}")

def main(argv=None):
    ap = argparse.ArgumentParser(prog="baja-repressor-finder", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--junctions", help="junction table: chrom, start, end, count. The better input")
    src.add_argument("--coverage", help="bigWig or bedGraph, when junctions are not available")
    ap.add_argument("--out", default="repressor_calls.tsv")
    ap.add_argument("--gtf"); ap.add_argument("--fasta")
    ap.add_argument("--chrom", help="one chromosome, for a quick run")
    ap.add_argument("--lookup", help="the de novo knockdown panel; found automatically if not given")
    ap.add_argument("--window", type=int, default=12, help="how far to look for a splice dinucleotide")
    ap.add_argument("--prior", type=float, default=0.02, help="prior that any one RBP is the regulator")
    ap.add_argument("--min-inclusion", type=int, default=5)
    ap.add_argument("--min-skipping", type=int, default=3)
    ap.add_argument("--min-coverage", type=float, default=3.0)
    ap.add_argument("--min-fold", type=float, default=4.0)
    ap.add_argument("--progress", action="store_true")
    ap.add_argument("--version", action="version", version="baja-repressor-finder 1.0")
    run(ap.parse_args(argv))

if __name__ == "__main__":
    main()

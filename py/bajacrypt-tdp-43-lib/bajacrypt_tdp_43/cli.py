"""Command line. Also registrable as a bajasplice subcommand; see README."""
from __future__ import annotations
import argparse
import sys


def main(argv=None, prog="bajacrypt-tdp-43"):
    """`prog` lets bajasplice present this as `bajasplice cryptic` in help text."""
    p = argparse.ArgumentParser(prog=prog,
                                description="Cryptic exons repressed by TDP-43: candidates and their thresholds")
    sub = p.add_subparsers(dest="cmd", required=True)

    f = sub.add_parser("find", help="candidate cryptic exons in a gene or region, with predicted thresholds")
    f.add_argument("--gene")
    f.add_argument("--region", help="chrom:start-end")
    f.add_argument("--top", type=int, default=20)
    f.add_argument("--min-site", type=float, default=1e-5)
    f.add_argument("--out")

    s = sub.add_parser("score", help="add occupancy and threshold to a TSV of exon coordinates")
    s.add_argument("table", help="TSV with chrom, strand, exon_start, exon_end")
    s.add_argument("--zero-based", action="store_true", help="exon_start is 0-based (BED), not 1-based")
    s.add_argument("--out")

    sub.add_parser("calibration", help="show the calibration set and its validation figures")
    a = p.parse_args(argv)

    if a.cmd == "calibration":
        from .occupancy import calibration, K_SAT, HILL, LAMBDA
        c = calibration()
        print(f"K = {K_SAT:.0f} nt, Hill = {HILL}, lambda = {LAMBDA:.0f} nt")
        print(f"{len(c)} exons in {c.gene.nunique()} genes with a measured T50")
        r = c.occupancy.rank().corr(c.T50.rank())
        print(f"rho(occupancy, T50) on the calibration set: {r:+.3f}")
        print(c.describe()[["occupancy", "T50"]].to_string())
        return 0

    import pandas as pd
    if a.cmd == "find":
        if not (a.gene or a.region):
            sys.exit("give --gene or --region")
        from .find import find
        df = find(gene=a.gene, region=a.region, top=a.top, min_site=a.min_site)
    else:
        from .find import score_sites
        df = score_sites(pd.read_csv(a.table, sep="\t"), exon_start_is_one_based=not a.zero_based)
    if not len(df):
        print("no candidates"); return 0
    print(df.to_string(index=False))
    if a.out:
        df.to_csv(a.out, sep="\t", index=False); print(f"\nwrote {a.out}")
    print("\nA high score is a candidate, not a finding: about 364,000 loci in expressed genes")
    print("score as high as the 381 known cryptic exons.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

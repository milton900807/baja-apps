"""Command line. Also registrable as a bajasplice subcommand; see README."""
from __future__ import annotations
import argparse
import sys


FIND = "find-exon-from-sequence-only"      # was `find`; the name now says what the command can and cannot know
CALL = "find-repressor-exons"              # was `identify`: the command that calls repressor exons from RNA-seq
OLD_NAMES = {"find": FIND, "identify": CALL}


def main(argv=None, prog="bajacrypt-tdp-43"):
    """`prog` lets bajasplice present this as `bajasplice cryptic` in help text."""
    p = argparse.ArgumentParser(prog=prog,
                                description="Cryptic exons repressed by TDP-43: candidates and their thresholds")
    sub = p.add_subparsers(dest="cmd", required=True)
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] in OLD_NAMES:
        print(f"`{argv[0]}` is now `{OLD_NAMES[argv[0]]}`; running that", file=sys.stderr)
        argv[0] = OLD_NAMES[argv[0]]

    f = sub.add_parser(FIND, help="candidate exons in a gene or region from sequence alone: where an exon could be, "
                                  "not whether TDP-43 represses one. `find-repressor-exons` calls repressor exons from RNA-seq")
    f.add_argument("--gene")
    f.add_argument("--region", help="chrom:start-end")
    f.add_argument("--top", type=int, default=20)
    f.add_argument("--min-site", type=float, default=1e-5)
    f.add_argument("--out")

    s = sub.add_parser("score", help="add occupancy and threshold to a TSV of exon coordinates")
    s.add_argument("table", help="TSV with chrom, strand, exon_start, exon_end")
    s.add_argument("--zero-based", action="store_true", help="exon_start is 0-based (BED), not 1-based")
    s.add_argument("--out")

    cal = sub.add_parser("calibration", help="show the calibration set and its validation figures")
    cal.add_argument("--plot", metavar="FILE", help="also draw measured T50 against occupancy and against the predicted "
                                                    "band (png, pdf or svg; needs matplotlib)")

    i = sub.add_parser(CALL, help="call repressor exons from RNA-seq junctions (TDP-43 loss against control), "
                                        "then annotate them from sequence")
    i.add_argument("--recount3", help="folder holding sra.junctions.<study>.ALL.{RR,MM,ID}.gz and sra.sra.<study>.MD.gz")
    i.add_argument("--study", help="recount3 study accession, e.g. SRP185789")
    i.add_argument("--loss", help="regular expression naming the TDP-43 loss samples in the study metadata")
    i.add_argument("--control", help="regular expression naming the control samples")
    i.add_argument("--groups", help="TSV with columns sample (run accession or rail_id) and group (loss/control); "
                                    "use in place of --loss/--control")
    i.add_argument("--loss-sj", nargs="+", default=[], help="STAR SJ.out.tab files, TDP-43 loss samples")
    i.add_argument("--control-sj", nargs="+", default=[], help="STAR SJ.out.tab files, control samples")
    i.add_argument("--known", help="catalog of known exons (chrom, strand, start, end) to mark known against new")
    i.add_argument("--fold", type=float, default=3.0, help="loss over control, reads per million junction reads")
    i.add_argument("--min-reads", type=int, default=2)
    i.add_argument("--length", default="25-500")
    i.add_argument("--include-annotated", action="store_true",
                   help="also call junctions between annotated sites (finds repressor exons that have since been "
                        "annotated, such as STMN2 exon 2a, along with ordinary alternative exons)")
    i.add_argument("--sequence", action="store_true", help="add UG occupancy and the threshold band (needs bajasplice)")
    i.add_argument("--pair-score", action="store_true", help="also add the BajaSplice exon-model score of each exon")
    i.add_argument("--loss-bw", nargs="+", default=[], help="bigWig coverage, loss samples (supporting column only)")
    i.add_argument("--control-bw", nargs="+", default=[], help="bigWig coverage, control samples")
    i.add_argument("--pooled", default="auto",
                   help="pooled tier, for exons whose junctions have reads across the loss group but too few per sample: "
                        "'auto' (the swapped-group count sets the read threshold, or switches the tier off), 'off', "
                        "or a read count")
    i.add_argument("--sources", default="gC,rG",
                   help="recount3 annotation sources that make a splice site annotated (default GENCODE and RefSeq; "
                        "'all' also trusts CHESS, AceView and the rest, which hides STMN2 exon 2a)")
    i.add_argument("--genes", help="gene spans for the gene column: TSV with name, chrom, strand, start, end, or a "
                                   "SQLite gene index. Default: the BajaSplice gene index when bajasplice is installed")
    i.add_argument("--out", help="prefix: writes <out>.exons.tsv, <out>.single_sites.tsv, <out>.summary.json and "
                                 "<out>.junctions.tsv.gz (pooled reads per junction, read by `merge`)")

    m = sub.add_parser("merge", help="compare find-repressor-exons runs: which exons are released in more than one dataset, "
                                     "and which datasets could not have shown them")
    m.add_argument("runs", nargs="+", help="find-repressor-exons --out prefixes, each optionally as LABEL=PREFIX")
    m.add_argument("--min-host", type=float, default=10.0,
                   help="reads per loss sample spanning an exon for a dataset to count as able to show it")
    m.add_argument("--no-thresholds", action="store_true",
                   help="count every absence against an exon, even a low-threshold exon in a run too shallow for its class")
    m.add_argument("--out")
    a = p.parse_args(argv)

    if a.cmd == "calibration":
        from .occupancy import calibration, K_SAT, HILL, LAMBDA
        c = calibration()
        print(f"K = {K_SAT:.0f} nt, Hill = {HILL}, lambda = {LAMBDA:.0f} nt")
        print(f"{len(c)} exons in {c.gene.nunique()} genes with a measured T50")
        r = c.occupancy.rank().corr(c.T50.rank())
        print(f"rho(occupancy, T50) on the calibration set: {r:+.3f}")
        print(c.describe()[["occupancy", "T50"]].to_string())
        if a.plot:
            try:
                from .plot import plot_calibration
                m = plot_calibration(a.plot)
            except ImportError:
                sys.exit("--plot needs matplotlib:  pip install matplotlib")
            print(f"\nwrote {a.plot}: mean error {m['mae']:.1f} points against {m['mae_constant']:.1f} for a constant guess")
        return 0

    import pandas as pd
    if a.cmd == CALL:
        return _identify(a, pd)
    if a.cmd == "merge":
        return _merge(a, pd)
    if a.cmd == FIND:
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


def _identify(a, pd):
    import json
    from . import identify as idn
    if a.loss_sj or a.control_sj:
        if not (a.loss_sj and a.control_sj):
            sys.exit("give both --loss-sj and --control-sj")
        J = idn.read_star(a.loss_sj, a.control_sj)
    elif a.recount3 and a.study:
        groups = pd.read_csv(a.groups, sep="\t") if a.groups else None
        if groups is None and not (a.loss and a.control):
            sys.exit("name the samples with --loss and --control, or pass --groups")
        J = idn.read_recount3(a.recount3, a.study, a.loss, a.control, groups,
                              None if a.sources == "all" else tuple(x for x in a.sources.split(",") if x))
    else:
        sys.exit("give --recount3 DIR --study ID, or --loss-sj / --control-sj files")
    lo, hi = (int(v) for v in a.length.split("-"))
    known = pd.read_csv(a.known, sep=None, engine="python").rename(columns={"chr": "chrom", "chromosome": "chrom"}) if a.known else None
    E, S, summ = idn.identify(J, a.fold, a.min_reads, lo, hi, known, None, a.sequence or a.pair_score,
                              a.pair_score, None, a.loss_bw, a.control_bw, not a.include_annotated, a.genes,
                              "auto" if a.pooled == "auto" else 0 if a.pooled == "off" else int(a.pooled))
    f, r = summ["forward"], summ["reverse"]
    print(f"{summ['source']}: {summ['n_loss']} loss samples, {summ['n_control']} control; "
          f"{summ['junctions']:,} junctions, {summ['novel_junctions']:,} with an unannotated site")
    print(f"                              on TDP-43 loss    same rule, groups swapped")
    for k, lab in (("released_junctions", "released junctions"), ("strict_junctions", "  of them strict"),
                   ("exons", "exons (both junctions)"), ("strict_exons", "  of them strict"),
                   ("pooled_exons", "exons, pooled tier"), ("single_site_events", "single novel sites")):
        print(f"   {lab:<26}{f[k]:>12,}{r[k]:>24,}")
    fp = summ["false_positive_share"]
    if summ["pooled_min_reads"]:
        print(f"pooled tier: {summ['pooled_min_reads']} reads over the loss group, from half the samples or more")
    elif a.pooled == "auto":
        print("pooled tier: off, the swapped groups gave too many pooled exons at every read count tried")
    if summ["directional"]:
        print(f"release is directional; the swapped run puts the false-positive share near "
              f"{fp['released_junctions']:.0%} for the relaxed rule and {fp['strict_junctions']:.0%} for the strict one")
    elif summ["directional_strict"]:
        print(f"ONLY THE STRICT TIER IS DIRECTIONAL (false-positive share near {fp['strict_junctions']:.0%}). The relaxed "
              f"rows are as common with the groups swapped, so read tier == strict and set the rest aside")
    else:
        print("NO DIRECTIONAL RELEASE: the swapped groups give a comparable count, so this list is not evidence of "
              "TDP-43 repressor exons in this dataset")
    if "known" in summ:
        k = summ["known"]
        print(f"against the catalog of {k['catalog']}: {k['exact']} exact, {k['overlap']} overlapping, {k['new']} new")
    if len(E):
        cols = [c for c in ("gene", "chrom", "strand", "exon_start", "exon_end", "length", "tier", "cpm_loss", "cpm_control",
                            "usage_loss", "usage_control", "acceptor_novel", "donor_novel", "known", "ug_occupancy", "T50_median", "pair_score") if c in E.columns]
        print(E[cols].head(25).to_string(index=False, float_format=lambda v: f"{v:.3g}"))
    if a.out:
        E.to_csv(a.out + ".exons.tsv", sep="\t", index=False)
        S.to_csv(a.out + ".single_sites.tsv", sep="\t", index=False)
        with open(a.out + ".summary.json", "w") as fh:
            json.dump(summ, fh, indent=2)
        idn.junction_table(J, None, a.fold, a.min_reads, not a.include_annotated, summ["pooled_min_reads"]).to_csv(
            a.out + ".junctions.tsv.gz", sep="\t", index=False)
        print(f"wrote {a.out}.exons.tsv ({len(E)}), {a.out}.single_sites.tsv ({len(S)}), {a.out}.summary.json, "
              f"{a.out}.junctions.tsv.gz")
    if not summ.get("gene_names"):
        print("no gene names: bajasplice is not installed here and --genes was not given")
    return 0


def _merge(a, pd):
    from . import merge as mg
    runs = []
    for r in a.runs:
        label, prefix = r.split("=", 1) if "=" in r else (None, r)
        for ext in (".exons.tsv", ".summary.json", ".junctions.tsv.gz"):
            prefix = prefix[:-len(ext)] if prefix.endswith(ext) else prefix
        runs.append(mg.load_run(prefix, label))
    for r in runs:
        f, v = r.summary.get("forward", {}), r.summary.get("reverse", {})
        how = ("relaxed and strict tiers count" if r.directional else "strict tier only" if r.directional_strict
               else "") + (", pooled tier" if r.pooled else "")
        how = how.lstrip(", ") or "NOT DIRECTIONAL, counts for nothing"
        note = "" if r.junctions is not None else "; no junction table, rerun find-repressor-exons --out to test absence"
        print(f"{r.label:<22}{r.summary.get('n_loss', '?')} loss, {r.summary.get('n_control', '?')} control; "
              f"strict junctions {f.get('strict_junctions', '?')} against {v.get('strict_junctions', '?')} swapped; {how}{note}")
    hide = ("in_frame", "pair_score", "n_tested", "n_released", "n_same_direction", "n_against", "length", "strand")
    fmt = lambda v: f"{v:.3g}"
    M = mg.merge(runs, a.min_host, thresholds=not a.no_thresholds)
    if not len(M):
        print("no exons in any directional run")
    else:
        tc = M.attrs.get("threshold_classes", {})
        if tc:
            print(f"\nLOW-THRESHOLD EXONS (predicted T50 under {mg.LOW_T50:g}) against the rest, present / absent per run")
            for lab, c in tc.items():
                note = "  <- too shallow for the low-threshold class; their absence is not counted" if c["shallow"] else ""
                print(f"{lab:<22}low {c['low_present']:>3} / {c['low_absent']:<3} rest {c['other_present']:>3} / {c['other_absent']:<3}{note}")
        elif not a.no_thresholds:
            print("\nno predicted thresholds in these runs (find-repressor-exons --sequence adds them), so every absence counts")
        print("\nEXONS")
        print(M.verdict.value_counts().to_string())
        print()
        print(M[[c for c in M.columns if not c.endswith("_detail") and c not in hide]].to_string(index=False, float_format=fmt))
    S = mg.merge_sites(runs, a.min_host)
    if len(S):
        good = S[S.verdict.isin(["replicated", "supported"])]
        print(f"\nSINGLE NOVEL SITES: {len(S)} in all; shown are the {len(good)} replicated or supported")
        print(S.verdict.value_counts().to_string())
        if len(good):
            print()
            print(good[[c for c in good.columns if not c.endswith("_detail") and c not in hide]].head(60).to_string(
                index=False, float_format=fmt))
    if a.out:
        stem = a.out[:-4] if a.out.endswith(".tsv") else a.out
        M.to_csv(a.out, sep="\t", index=False)
        S.to_csv(stem + ".single_sites.tsv", sep="\t", index=False)
        print(f"\nwrote {a.out} and {stem}.single_sites.tsv (with a _detail column per run: reads behind each status)")
    print("\nabsent and not up count against an event; not testable, few reads and below threshold say nothing.")
    print("Events are matched on exact coordinates.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

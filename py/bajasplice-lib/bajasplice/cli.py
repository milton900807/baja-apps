"""Command line interface.

    bajasplice config --root ~/ml/splicing --genome-fasta GRCh38.fa --gencode-gtf v50.gtf --save
    bajasplice prepare gencode
    bajasplice train splicesite --context 2000 --epochs 8
    bajasplice evaluate report
    bajasplice scan --gene TARDBP --top 10
    bajasplice plot --gene TARDBP --top-sites 2 --out tardbp.json --png tardbp.png

Mouse is the same CLI under another name, with its own root and config file:

    bajasplicemm config --root ~/ml/splicing-mm --genome-fasta GRCm39.fa --gencode-gtf vM.gtf --save
    bajasplicemm prepare gencode && bajasplicemm prepare splicesite
    bajasplicemm evaluate zero-shot          # the human model, as the control to beat
    bajasplicemm train splicesite --context 2000 --epochs 8
    bajasplicemm scan --gene Tardbp --top 10

Fly is `bajasplicedm`, on Ensembl's BDGP6 (chromosomes named 2L, 3R, X):

    bajasplicedm config --root ~/ml/splicing-dm --genome-fasta BDGP6.fa --gencode-gtf BDGP6.gtf.gz --save
    bajasplicedm scan --gene TBPH --top 10
"""
from __future__ import annotations

import argparse
import importlib
import json
import sys

from bajasplice.config import configure, paths, species

# subcommand -> module providing main()
PREPARE = {
    "gencode": "bajasplice.prepare.gencode",
    "geneindex": "bajasplice.index",
    "splicesite": "bajasplice.prepare.splicesite",
    "gtex": "bajasplice.prepare.gtex",
    "events": "bajasplice.prepare.events",
    "encode-download": "bajasplice.prepare.encode_download",
    "encode-psi": "bajasplice.prepare.encode_psi",
    "encode-dpsi": "bajasplice.prepare.encode_dpsi",
    "binding": "bajasplice.prepare.binding",
    "cryptic": "bajasplice.prepare.cryptic",
}
TRAIN = {
    "cryptic": "bajasplice.train.cryptic",
    "splicesite": "bajasplice.train.splicesite",
    "exon": "bajasplice.train.exon",
    "psi": "bajasplice.train.psi",
    "altss": "bajasplice.train.altss",
    "rbp": "bajasplice.train.rbp",
}
EVALUATE = {
    "cryptic-cost": "bajasplice.evaluate.cryptic_cost",
    "cryptic-fate": "bajasplice.evaluate.cryptic_fate",
    "buffer-test": "bajasplice.evaluate.buffer_test",
    "localization-test": "bajasplice.evaluate.localization_test",
    "motif-background": "bajasplice.evaluate.motif_background",
    "threshold-drivers": "bajasplice.evaluate.threshold_drivers",
    "ug-background": "bajasplice.evaluate.ug_background",
    "coding-constraint": "bajasplice.evaluate.coding_constraint",
    "exon-age": "bajasplice.evaluate.exon_age",
    "exon-age-decoys": "bajasplice.evaluate.exon_age_decoys",
    "tdp43-sensitivity": "bajasplice.evaluate.tdp43_sensitivity",
    "cryptic-features": "bajasplice.evaluate.cryptic_features",
    "cryptic-vs-annotated": "bajasplice.evaluate.cryptic_vs_annotated",
    "constraint-axis": "bajasplice.evaluate.constraint_axis",
    "baseline-splicesite": "bajasplice.evaluate.baselines_splicesite",
    "zero-shot": "bajasplice.evaluate.zero_shot",
    "splicesite-report": "bajasplice.evaluate.splicesite_report",
    "baseline-psi": "bajasplice.evaluate.baselines_psi",
    "baseline-altss": "bajasplice.evaluate.baselines_altss",
    "vastdb": "bajasplice.evaluate.vastdb",
    "eclip": "bajasplice.evaluate.eclip",
    "binding-vs-response": "bajasplice.evaluate.binding_vs_response",
    "rbp": "bajasplice.evaluate.rbp",
    "cryptic-known": "bajasplice.evaluate.cryptic_known",
    "cryptic-benchmark": "bajasplice.evaluate.cryptic_benchmark",
    "gene-rank": "bajasplice.evaluate.gene_rank",
    "report": "bajasplice.evaluate.report",
}


def _dispatch(table, name, rest):
    if name not in table:
        raise SystemExit(f"unknown step '{name}'. choose from: {', '.join(sorted(table))}")
    mod = importlib.import_module(table[name])
    if not hasattr(mod, "main"):
        raise SystemExit(f"{table[name]} has no main()")
    sys.argv = [f"{species().command} {name}"] + rest
    return mod.main()


def _require_supported(cmd, step=None):
    """Refuse a step that has no data behind it for the active species.

    A HUMAN-ONLY STEP MUST NOT RUN AS MOUSE. GTEx, ENCODE knockdowns, VastDB
    hg38 and BajaIR are human resources; run under mouse they would either
    crash far from the cause or, worse, complete against the wrong organism.
    """
    sp = species()
    if sp.supported is None:
        return
    if cmd not in sp.supported:
        raise SystemExit(f"`{cmd}` is not available for {sp.label} yet. "
                         f"{sp.command} supports: {', '.join(sorted(sp.supported))}.")
    steps = sp.supported[cmd]
    if step is not None and steps is not None and step not in steps:
        raise SystemExit(f"`{cmd} {step}` is not available for {sp.label} yet. "
                         f"{sp.command} {cmd} supports: {', '.join(sorted(steps))}.")


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    p = argparse.ArgumentParser(prog=species().command, description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)

    c = sub.add_parser("config", help="show or set data paths")
    for f in ("root", "genome-fasta", "gencode-gtf", "gencode-v29-gtf",
              "bajaclip-bundle", "eclip-dataset", "untrusted-bed",
              "measured-psi"):
        c.add_argument(f"--{f}")
    c.add_argument("--save", action="store_true", help="persist to ~/.config/bajasplice/config.json")

    for name, table, helptext in (("prepare", PREPARE, "build datasets"),
                                  ("train", TRAIN, "train a model"),
                                  ("evaluate", EVALUATE, "evaluate / run controls")):
        s = sub.add_parser(name, help=helptext, add_help=False)
        s.add_argument("step", choices=sorted(table))

    sub.add_parser("scan", help="score a gene or interval for splice sites",
                   add_help=False)
    sub.add_parser("plot", help="build a gene track payload (JSON) or a PNG",
                   add_help=False)
    sub.add_parser("validate", help="check agreement with external published datasets",
                   add_help=False)
    sub.add_parser("cis", help="cis-regulatory impact of sequence around a splice site",
                   add_help=False)
    sub.add_parser("untrusted", help="export / check the low-mappability exon intervals",
                   add_help=False)

    # options after the step belong to the step's own parser, so collect them
    # here rather than letting the top-level parser reject them
    sub.add_parser("exons", help="find candidate exons, acceptor and donor together",
                   add_help=False)
    sub.add_parser("cryptic", help="cryptic exons repressed by TDP-43, with predicted thresholds",
                   add_help=False)
    args, extra = p.parse_known_args(argv)

    if args.cmd == "config":
        pp = configure(root=args.root, genome_fasta=args.genome_fasta,
                       gencode_gtf=args.gencode_gtf, gencode_v29_gtf=args.gencode_v29_gtf,
                       bajaclip_bundle=args.bajaclip_bundle, eclip_dataset=args.eclip_dataset,
                       untrusted_bed=args.untrusted_bed,
                       measured_psi=args.measured_psi, save=args.save)
        pp.ensure()
        sp = species()
        print(json.dumps({"species": sp.key, "assembly": sp.assembly, **pp.to_dict()},
                         indent=2))
        return 0

    _require_supported(args.cmd, getattr(args, "step", None))
    paths().ensure()
    if args.cmd == "prepare":
        return _dispatch(PREPARE, args.step, extra)
    if args.cmd == "train":
        return _dispatch(TRAIN, args.step, extra)
    if args.cmd == "evaluate":
        return _dispatch(EVALUATE, args.step, extra)
    if args.cmd == "scan":
        from bajasplice import scan
        sys.argv = [f"{species().command} scan"] + extra
        return scan.main()
    if args.cmd == "plot":
        from bajasplice import tracks
        sys.argv = [f"{species().command} plot"] + extra
        return tracks.main()
    if args.cmd == "validate":
        from bajasplice.validate import suite
        sys.argv = ["bajasplice validate"] + extra
        return suite.main()
    if args.cmd == "untrusted":
        from bajasplice import untrusted
        sys.argv = ["bajasplice untrusted"] + extra
        return untrusted.main()
    if args.cmd == "exons":
        from bajasplice import exons
        sys.argv = ["bajasplice exons"] + extra
        return exons.main()
    if args.cmd == "cis":
        from bajasplice import cis
        sys.argv = ["bajasplice cis"] + extra
        return cis.main()
    if args.cmd == "cryptic":
        # bajacrypt_tdp_43.cli.main takes argv directly, so no sys.argv rewrite
        from bajacrypt_tdp_43 import cli as cryptic_cli
        return cryptic_cli.main(extra, prog=f"{species().command} cryptic")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

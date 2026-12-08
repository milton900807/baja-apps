"""Stage one: candidate exons. Stage two: the threshold each would have.

Candidates come from BajaSplice's own enumeration (bajasplice.exons.find_exons),
so inference matches how the exon model was trained. Thresholds come from
occupancy.py.

A caution that belongs with every result this returns: roughly 364,000 loci in
expressed genes score as high as the 381 known cryptic exons. A high rank is a
candidate, not a finding. The exon model was trained on used exons against
unlabeled negatives drawn from the same introns, so its score is not the
probability that an exon is real.
"""
from __future__ import annotations
import numpy as np
import pandas as pd
from .occupancy import score_sequence, predicted_threshold, predicted_band

MIN_SITE = 1e-5     # bajasplice defaults to 1e-3, which drops ~half of known cryptic exons before ranking
FLANK = 2000        # sequence either side of the exon used for the occupancy sum.
                    # Matches consensus_extract.py's FLANK, so score_sites reproduces the
                    # calibration occupancies exactly. The distance kernel makes anything
                    # past ~500 nt negligible (a minimum-length tract at 1000 nt contributes
                    # 2e-7), but at 1000 two calibration exons lost their only tract and
                    # came back 0.0, which breaks exact reproducibility for no gain.


def _reader(genome=None):
    from bajasplice.exons import GenomeReader
    return genome or GenomeReader()


def _seq(reader, chrom, start, end, strand):
    codes = reader.codes(str(chrom), int(start), int(end), str(strand))
    return "".join("NACGT"[i] for i in codes)


def score_sites(df: pd.DataFrame, genome=None, flank: int = FLANK,
                exon_start_is_one_based: bool = True) -> pd.DataFrame:
    """Add `ug_occupancy`, the T50 band columns and `acceptor_ok` to a candidate frame.

    `df` needs chrom, strand, exon_start, exon_end. find_exons and score_region
    report a 1-based inclusive start; a frame built from 0-based BED coordinates
    (cryptic_coords.tsv) should pass exon_start_is_one_based=False.

    Coordinate convention, verified empirically rather than assumed
    (diag_anchor.py, 2026-12-07): GenomeReader.codes(chrom, lo, hi, strand) is
    1-based and inclusive of BOTH endpoints, returning hi - lo + 1 bases. So the
    base at 1-based coordinate c sits at index c - lo on the plus strand and at
    index hi - c on the minus strand. Treating the window as half-open put the
    acceptor one base early and made every candidate fail the AG check.
    """
    reader = _reader(genome)
    occ, ok = [], []
    for r in df.itertuples():
        # first and last exon base, both 1-based inclusive
        start1 = int(r.exon_start) + (0 if exon_start_is_one_based else 1)
        end1 = int(r.exon_end)
        lo = max(start1 - flank, 1)
        hi = end1 + flank
        s = _seq(reader, r.chrom, lo, hi, r.strand)
        if len(s) != hi - lo + 1:
            # the reader did not return the span we asked for; do not guess an index
            occ.append(np.nan); ok.append(False); continue
        # index of the first exon base, on whichever strand the sequence is in
        acc = (start1 - lo) if r.strand == "+" else (hi - end1)
        if acc < 2 or acc >= len(s):
            occ.append(np.nan); ok.append(False); continue
        occ.append(score_sequence(s, acc))
        ok.append(s[acc - 2:acc] == "AG")
    out = df.copy()
    out["ug_occupancy"] = occ
    b = predicted_band(np.asarray(occ, float))
    for c in ("T50_band", "T50_median", "T50_q25", "T50_q75"):
        out[c] = b[c].to_numpy()
    out["acceptor_ok"] = ok
    return out


def find(gene: str = None, region: str = None, top: int = 20, min_site: float = MIN_SITE,
         genome=None, **kw) -> pd.DataFrame:
    """Candidate cryptic exons in a gene or region, each with a predicted threshold."""
    from bajasplice.exons import find_exons
    df = find_exons(gene=gene, region=region, top=top, min_site=min_site, genome=genome, **kw)
    if df is None or not len(df):
        return pd.DataFrame()
    out = score_sites(df, genome=genome)
    bad = (~out.acceptor_ok).mean()
    if bad > 0.2:
        import warnings
        warnings.warn(f"{bad:.0%} of candidates lack AG before the exon; the occupancy column may be "
                      f"mis-anchored. Check the coordinate convention before using the T50 columns.",
                      stacklevel=2)
    return out

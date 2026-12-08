"""Regression tests.

The coordinate tests are not ceremony. Three separate coordinate-convention bugs
cost about an hour each during development: a donor one base off on the plus
strand only, a reverse-complement that put minus-strand sites at index PAD-1
instead of PAD, and a 1-based start from score_region matched against 0-based
BED coordinates. Each produced plausible, wrong, publishable-looking numbers.
"""
import numpy as np
import pandas as pd
import pytest

from bajacrypt_tdp_43.occupancy import (affinity, tracts, score_sequence,
                                      calibration, predicted_threshold,
                                      K_SAT, HILL, LAMBDA)


def _coords_path():
    """Locate cryptic_coords.tsv: $CRYPTIC_COORDS, else search upward from this file."""
    import os
    from pathlib import Path
    env = os.environ.get("CRYPTIC_COORDS")
    if env and Path(env).exists():
        return Path(env)
    here = Path(__file__).resolve()
    for d in [Path.cwd(), *here.parents]:
        c = d / "cryptic_coords.tsv"
        if c.exists():
            return c
    return None


def test_affinity_saturates_at_K():
    assert affinity(K_SAT) == pytest.approx(0.5, abs=1e-6)
    assert affinity(0) == 0.0
    assert affinity(1000) > 0.99
    L = np.arange(1, 200)
    assert np.all(np.diff(affinity(L)) > 0), "affinity must be monotone in tract length"


def test_long_tract_beats_many_short_ones():
    """The point of the saturating form: summing raw length cancels the signal."""
    one_long = "A" * 50 + "TG" * 20 + "A" * 50
    many_short = ("A" * 10 + "TG" * 4) * 10
    acc = len(one_long) // 2
    assert score_sequence(one_long, acc) > score_sequence(many_short, len(many_short) // 2)


def test_distance_kernel_decays():
    tract = "TG" * 20
    near = "A" * 100 + tract + "A" * 400
    far = "A" * 400 + tract + "A" * 100
    assert score_sequence(near, 100) > score_sequence(far, 100)


def test_tracts_finds_ug_both_phases():
    assert tracts("TGTGTGTG")[0][2] >= 8
    assert tracts("GTGTGTGT")[0][2] >= 8
    assert tracts("ACACACAC") == [], "CA is the antisense repeat and must not score"


def test_calibration_reproduces_the_published_correlation():
    c = calibration()
    assert len(c) == 80 and c.gene.nunique() == 67
    rho = c.occupancy.rank().corr(c.T50.rank())
    assert rho == pytest.approx(-0.573, abs=0.02), f"calibration drifted: rho = {rho:.3f}"


def test_threshold_is_monotone_decreasing_in_occupancy():
    lo, hi = predicted_threshold(0.0), predicted_threshold(10.0)
    assert hi < lo, "more occupancy must mean a lower threshold"


def test_predicted_threshold_handles_nan():
    assert np.isnan(predicted_threshold(float("nan")))


@pytest.mark.skipif(pytest.importorskip("bajasplice", reason="needs bajasplice") is None, reason="")
def test_known_exons_have_AG_before_them():
    """The guard that would have caught all three coordinate bugs."""
    from bajacrypt_tdp_43.find import score_sites
    coords = _coords_path()
    if coords is None:
        pytest.skip("cryptic_coords.tsv not found; set CRYPTIC_COORDS to run this guard")
    k = pd.read_csv(coords, sep="\t").head(40)
    df = pd.DataFrame(dict(chrom=k.chrom, strand=k.strand, exon_start=k.start, exon_end=k.end))
    out = score_sites(df, exon_start_is_one_based=False)
    assert out.acceptor_ok.mean() > 0.8, f"only {out.acceptor_ok.mean():.0%} have AG before the exon"


def _coords_frame():
    """calibration.tsv joined to cryptic_coords.tsv, or None if coords are absent."""
    coords = _coords_path()
    if coords is None:
        return None
    from bajacrypt_tdp_43.occupancy import calibration
    cal = calibration()
    co = pd.read_csv(coords, sep="\t")
    co["key"] = co.chrom + ":" + co.start.astype(str) + "-" + co.end.astype(str)
    m = cal.merge(co[["key", "chrom", "strand", "start", "end"]], on="key", how="left")
    assert len(m) == len(cal), "merge duplicated rows"
    return m[m.chrom.notna()].reset_index(drop=True)


@pytest.mark.skipif(pytest.importorskip("bajasplice", reason="needs bajasplice") is None, reason="")
def test_package_reproduces_the_calibration_occupancies_from_coordinates():
    """End-to-end: coordinates in, the shipped occupancy column out.

    This is the test that would catch the scoring or coordinate path drifting
    from the analysis scripts that produced rho = -0.573. The isolated function
    tests cannot: they never touch the genome reader, and the STMN2 smoke test
    is all plus strand while two of the four development coordinate bugs were
    minus-strand only.
    """
    from bajacrypt_tdp_43.find import score_sites
    m = _coords_frame()
    if m is None:
        pytest.skip("cryptic_coords.tsv not found; set CRYPTIC_COORDS to run this")
    df = pd.DataFrame(dict(chrom=m.chrom, strand=m.strand, exon_start=m.start, exon_end=m.end))
    out = score_sites(df, exon_start_is_one_based=False)

    # both strands are exercised, and AG sits before the exon at the rate the analysis found
    assert (m.strand == "-").sum() > 10, "no minus-strand coverage in the calibration set"
    assert out.acceptor_ok.mean() > 0.9, f"AG rate fell to {out.acceptor_ok.mean():.1%}"

    rec = out.ug_occupancy.to_numpy()
    assert np.allclose(rec, m.occupancy.to_numpy(), rtol=1e-6, atol=1e-12), (
        "recomputed occupancy no longer matches the shipped calibration column")
    rho = pd.Series(rec).corr(pd.Series(m.T50), method="spearman")
    assert rho == pytest.approx(-0.573, abs=0.002), f"rho recomputed from coordinates is {rho:.3f}"

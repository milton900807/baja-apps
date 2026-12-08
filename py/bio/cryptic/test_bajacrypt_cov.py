"""Arithmetic tests for the coverage scorer. No bigWig, no network."""
import importlib.util, pathlib, sys
spec = importlib.util.spec_from_file_location(
    "cov", pathlib.Path(__file__).with_name("bajacrypt_cov.py"))
cov = importlib.util.module_from_spec(spec); spec.loader.exec_module(cov)


def reader(depths):
    """A coverage reader that returns a constant per named region."""
    def read_mean(chrom, start, end):
        for (a, b), v in depths.items():
            if start >= a and end <= b:
                return v
        return 0.0
    return read_mean


def test_bump_is_zero_when_exon_matches_intron():
    assert cov.bump(5.0, 5.0, 50.0) == 0.0


def test_bump_is_one_when_exon_matches_neighbours():
    assert cov.bump(50.0, 5.0, 50.0) == 1.0


def test_unmeasurable_when_neighbours_are_shallow():
    assert cov.bump(50.0, 5.0, 9.0) is None          # X below MIN_COV
    assert cov.bump(50.0, 30.0, 50.0) is None        # X not clear of the intron


def test_regions_place_flanks_off_the_splice_sites():
    r = cov.regions(10_000, 10_120, (5_000, 5_200), (20_000, 20_300))
    assert r["E"] == [(10_000, 10_120)]
    for a, b in r["I"]:
        assert b <= 10_000 - cov.GAP or a >= 10_120 + cov.GAP
    assert r["X"] == [(5_000, 5_200), (20_000, 20_300)]


def test_decoy_is_the_same_length_as_the_exon_and_inside_the_intron():
    r = cov.regions(10_000, 10_120, (5_000, 5_200), (20_000, 20_300))
    assert r["dE"], "there is room for a decoy in this intron"
    (ds, de), = r["dE"]
    assert de - ds == 120
    assert ds > 5_200 and de < 20_000
    assert not (ds < 10_120 and de > 10_000), "decoy must not overlap the exon"


def test_no_decoy_when_the_intron_is_too_small():
    r = cov.regions(10_000, 10_120, (9_800, 9_900), (10_200, 10_300))
    assert r["dE"] == [] and r["dI"] == []


def test_score_reports_unmeasurable_rather_than_zero():
    out = cov.score_candidate(lambda c, s, e: 1.0, "chr1", 10_000, 10_120,
                              (5_000, 5_200), (20_000, 20_300))
    assert out["measurable"] is False      # X == 1.0, below MIN_COV
    assert out["bump"] is None


if __name__ == "__main__":
    import sys
    tests = [n for n in sorted(dir()) if n.startswith("test_")]
    tests = [n for n in sorted(globals()) if n.startswith("test_")]
    bad = 0
    for n in tests:
        try:
            globals()[n]()
            print("  pass", n)
        except AssertionError as e:
            bad += 1
            print("  FAIL", n, e)
    print(f"{len(tests) - bad}/{len(tests)} coverage tests pass")
    sys.exit(1 if bad else 0)

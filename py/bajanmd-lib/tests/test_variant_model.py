"""BajaNMD-variant: the committed model answers the way its own record says it does."""
from bajanmd.variant.predict import load, predict, regime


def test_vectors_reproduce():
    m = load()
    assert len(m["test_vectors"]) >= 20
    for v in m["test_vectors"]:
        assert predict(m, **v["in"]) == v["out"]


def test_last_exon_and_single_exon_are_zero():
    m = load()
    kw = dict(exon_len=300, to_end=100, dist_start=900, stop_type="UGA")
    assert predict(m, n_exons=8, exon_index=7, **kw)["efficiency"] == 0
    assert predict(m, n_exons=1, exon_index=0, **kw)["efficiency"] == 0


def test_curves_run_the_way_the_mechanism_says():
    m = load()
    sp = [regime(m, "start_proximal", {"dist_start": d}) for d in range(0, 247, 6)]
    assert sp == sorted(sp) and sp[0] < 0.1 and sp[-1] > 0.9
    pe = [regime(m, "penultimate_exon", {"dist_junction": d}) for d in range(1, 240, 5)]
    assert pe == sorted(pe) and pe[0] < 0.4 and pe[-1] > 0.9
    le = [regime(m, "long_exon", {"to_end": d, "exon_len": 3000}) for d in range(60, 2900, 100)]
    assert le == sorted(le, reverse=True) and le[-1] < 0.5


def test_validation_is_recorded_with_the_tables():
    v = load()["validation"]
    for k in ("start_proximal", "penultimate_exon", "long_exon"):
        assert "model" in v[k] and v[k]["table_check_max_abs_error"] < 1e-4

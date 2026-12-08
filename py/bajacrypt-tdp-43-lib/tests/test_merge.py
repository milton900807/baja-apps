"""merge: an exon missing from a second dataset has failed to replicate only if that dataset could have shown it."""
import json

import numpy as np
import pandas as pd
import pytest

from bajacrypt_tdp_43.identify import Junctions, identify, junction_table
from bajacrypt_tdp_43.merge import Run, load_run, merge

COLS = ["chrom", "start", "end", "strand", "left_novel", "right_novel"]


def dataset(cryptic=(20, 25, 22), skip=(50, 60, 55), donor=None):
    """Cryptic exon 1201-1300 inside intron 1001-2000.

    `cryptic` are loss-sample reads on the junction into the exon, `donor` those on the junction out of it
    (the same unless given), `skip` those on the junction that skips it.
    """
    rows = [("chr1", 1001, 2000, "+", False, False), ("chr1", 1001, 1200, "+", False, True),
            ("chr1", 1301, 2000, "+", True, False)]
    R = np.array([list(skip) + [100, 110, 105], list(cryptic) + [0, 0, 0],
                  list(cryptic if donor is None else donor) + [0, 0, 0]], float)
    return Junctions(pd.DataFrame(rows, columns=COLS), R, [0, 1, 2], [3, 4, 5], total=np.full(6, 1e6))


def run(label, J, directional=True, strict=True, junctions=True):
    E, S, summ = identify(J)
    summ["directional"], summ["directional_strict"] = directional, strict      # toy data is too small to earn these
    return Run(label, E, summ, junction_table(J) if junctions else None)


def one(M):
    assert len(M) == 1
    return M.iloc[0]


def test_released_in_two_datasets_is_replicated():
    r = one(merge([run("a", dataset()), run("b", dataset())]))
    assert (r.a, r.b, r.verdict, r.n_released) == ("released", "released", "replicated", 2)


def test_expressed_without_the_exon_is_a_failed_replication():
    r = one(merge([run("a", dataset()), run("b", dataset(cryptic=(0, 0, 0)))]))
    assert r.b == "absent" and r.verdict == "not replicated" and r.n_tested == 2
    assert "spanning" in r.b_detail


def test_a_dataset_that_does_not_express_the_gene_says_nothing():
    r = one(merge([run("a", dataset()), run("b", dataset(cryptic=(0, 0, 0), skip=(1, 0, 2)))]))
    assert r.b == "not testable" and r.verdict == "one dataset, untested elsewhere" and r.n_tested == 1


def test_reads_short_of_the_rule_are_read_for_their_direction():
    weak = dataset(cryptic=(6, 0, 0))                       # reads in one loss sample of three: not released
    r = one(merge([run("a", dataset()), run("b", weak)]))
    assert r.b == "up on loss" and r.verdict == "one dataset, same direction elsewhere"
    assert r.b_detail.startswith("both junctions")
    # the acceptor in use without the donor: one junction, still not a released exon
    r = one(merge([run("a", dataset()), run("b", dataset(cryptic=(20, 25, 22), donor=(0, 0, 0)))]))
    assert r.b == "up on loss" and r.b_detail.startswith("one junction")
    r = one(merge([run("a", dataset()), run("b", dataset(cryptic=(2, 0, 0)))]))
    assert r.b == "few reads" and r.verdict == "one dataset, untested elsewhere"


def test_an_exon_used_as_much_in_controls_counts_against():
    b = dataset(cryptic=(0, 0, 0))
    b.R[1:3] = [[8, 9, 7, 9, 8, 10]] * 2                    # the exon is spliced in, with or without TDP-43
    b.X = b.R.copy()
    r = one(merge([run("a", dataset()), run("b", b)]))
    assert r.b == "not up" and r.verdict == "not replicated"


def test_a_run_without_direction_counts_for_nothing():
    M = merge([run("a", dataset()), run("fus", dataset(), directional=False, strict=False)])
    r = one(M)
    assert r.fus == "not directional" and r.n_released == 1 and r.verdict == "one dataset, untested elsewhere"
    assert merge([run("fus", dataset(), directional=False, strict=False)]).empty


def test_relaxed_calls_do_not_count_where_only_the_strict_tier_is_directional():
    b = run("b", dataset(), directional=False, strict=True)
    b.exons["tier"] = "relaxed"
    r = one(merge([run("a", dataset()), b]))
    assert r.b == "relaxed only" and r.n_released == 1 and r.verdict == "one dataset, same direction elsewhere"


def test_runs_written_before_junction_tables_are_flagged(tmp_path):
    E, S, summ = identify(dataset())
    summ["directional"] = summ["directional_strict"] = True
    for name, J in (("x", dataset()), ("y", dataset(cryptic=(0, 0, 0)))):
        e, s, sm = identify(J)
        sm["directional"] = sm["directional_strict"] = True
        e.to_csv(tmp_path / f"identify_{name}.exons.tsv", sep="\t", index=False)
        json.dump(sm, open(tmp_path / f"identify_{name}.summary.json", "w"))
    junction_table(dataset()).to_csv(tmp_path / "identify_x.junctions.tsv.gz", sep="\t", index=False)
    runs = [load_run(str(tmp_path / "identify_x")), load_run(str(tmp_path / "identify_y"))]
    assert [r.label for r in runs] == ["x", "y"] and runs[1].junctions is None and not len(runs[1].exons)
    r = one(merge(runs))
    assert r.y == "no junctions"
    with pytest.raises(ValueError):
        merge([runs[0], runs[0]])


def test_supported_needs_two_datasets_in_the_same_direction_and_none_against():
    up = lambda: dataset(cryptic=(6, 0, 0))
    gone = lambda: dataset(cryptic=(0, 0, 0))
    r = one(merge([run("a", dataset()), run("b", up()), run("c", up())]))
    assert r.verdict == "supported" and (r.n_same_direction, r.n_against) == (2, 0)
    r = one(merge([run("a", dataset()), run("b", up()), run("c", gone())]))
    assert r.verdict == "mixed" and (r.n_same_direction, r.n_against) == (1, 1)
    r = one(merge([run("a", dataset()), run("b", up()), run("c", up()), run("d", gone())]))
    assert r.verdict == "mixed"
    M = merge([run("a", dataset()), run("b", dataset()), run("c", up())])
    assert one(M).verdict == "replicated"


def sites_run(label, J, **kw):
    E, S, summ = identify(J)
    summ["directional"] = summ["directional_strict"] = True
    return Run(label, E, summ, junction_table(J), S)


def test_single_sites_are_compared_like_exons():
    from bajacrypt_tdp_43.merge import merge_sites
    lone = lambda: dataset(cryptic=(20, 25, 22), donor=(0, 0, 0))          # the acceptor is used, nothing leaves the exon
    a, b = sites_run("a", lone()), sites_run("b", lone())
    assert len(a.exons) == 0 and a.sites.evidence.tolist() == ["acceptor only"]
    r = one(merge_sites([a, b]))
    assert (r.site, r.a, r.b, r.verdict) == (1200, "released", "released", "replicated")
    # a run that calls the whole exon has released that site too
    r = one(merge_sites([a, sites_run("b", dataset())]))
    assert r.b == "released" and "one end of the exon 1201-1300" in r.b_detail
    r = one(merge_sites([a, sites_run("b", dataset(cryptic=(6, 0, 0), donor=(0, 0, 0)))]))
    assert r.b == "up on loss" and r.b_detail.startswith("the same junction")
    r = one(merge_sites([a, sites_run("b", dataset(cryptic=(0, 0, 0)))]))
    assert r.b == "absent" and r.verdict == "not replicated"


def test_pooled_exons_count_as_released_only_in_a_run_with_a_pooled_tier():
    a = run("a", dataset())
    b = run("b", dataset(), directional=False, strict=False)
    b.exons["tier"] = "pooled"
    assert not b.counts
    b.pooled = True
    r = one(merge([a, b]))
    assert r.b == "released" and "pooled tier" in r.b_detail and r.verdict == "replicated"


def many(spec):
    """One dataset holding several exons. spec: list of (loss reads on the exon's junctions, T50_median)."""
    rows, R = [], []
    for k, (reads, _) in enumerate(spec):
        o = 10000 * (k + 1)
        rows += [("chr1", o + 1, o + 2000, "+", False, False), ("chr1", o + 1, o + 1200, "+", False, True),
                 ("chr1", o + 1301, o + 2000, "+", True, False)]
        R += [[50, 60, 55, 100, 110, 105], [reads] * 3 + [0] * 3, [reads] * 3 + [0] * 3]
    J = Junctions(pd.DataFrame(rows, columns=COLS), np.array(R, float), [0, 1, 2], [3, 4, 5], total=np.full(6, 1e6))
    return J


def with_t50(r, spec):
    t50 = {10000 * (k + 1) + 1201: t for k, (_, t) in enumerate(spec)}
    r.exons["T50_median"] = r.exons.exon_start.map(t50)
    return r


def test_absence_of_a_low_threshold_exon_is_not_counted_in_a_run_too_shallow_for_its_class():
    t = [13.1] * 4 + [26.0] * 4
    deep = [(20, x) for x in t]                              # nuclei: everything released
    shallow = [(0, x) for x in t[:4]] + [(20, x) for x in t[4:]]     # knockdown: the low-threshold class is gone
    a, b = with_t50(run("a", many(deep)), deep), with_t50(run("b", many(shallow)), shallow)
    M = merge([a, b])
    low = M[M.T50_median < 14]
    assert set(low.b) == {"below threshold"} and set(low.verdict) == {"one dataset, untested elsewhere"}
    assert set(M[M.T50_median > 14].verdict) == {"replicated"}
    c = M.attrs["threshold_classes"]["b"]
    assert (c["low_present"], c["low_absent"], c["other_present"], c["other_absent"], c["shallow"]) == (0, 4, 4, 0, True)
    assert not M.attrs["threshold_classes"]["a"]["shallow"]
    assert set(merge([a, b], thresholds=False)[lambda d: d.T50_median < 14].verdict) == {"not replicated"}


def test_one_absent_low_threshold_exon_among_present_ones_still_counts_against():
    t = [13.1] * 4 + [26.0] * 4
    deep = [(20, x) for x in t]
    one_gone = [(0, 13.1)] + [(20, 13.1)] * 3 + [(20, 26.0)] * 4
    a, b = with_t50(run("a", many(deep)), deep), with_t50(run("b", many(one_gone)), one_gone)
    M = merge([a, b])
    assert (M.b == "absent").sum() == 1 and (M.b == "below threshold").sum() == 0
    assert (M.verdict == "not replicated").sum() == 1


def test_a_run_that_loses_exons_of_every_class_is_not_called_shallow():
    t = [13.1] * 4 + [26.0] * 4
    deep = [(20, x) for x in t]
    poor = [(0, 13.1)] * 4 + [(0, 26.0)] * 3 + [(20, 26.0)]
    a, b = with_t50(run("a", many(deep)), deep), with_t50(run("b", many(poor)), poor)
    M = merge([a, b])
    assert (M.b == "below threshold").sum() == 0 and (M.b == "absent").sum() == 7

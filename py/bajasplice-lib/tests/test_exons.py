"""Tests for the exon-pair finder. No genome or trained weights needed: a random
sequence and a randomly initialised trunk exercise every coordinate path."""
import numpy as np
import pandas as pd
import pytest
import torch

from bajasplice.exons import (ExonNet, PairFeatures, annotation_mask, enumerate_pairs,
                              feature_dim, region_tracks, score_region, site_candidates,
                              suppress_overlaps)
from bajasplice.genome import str_to_codes
from bajasplice.models import SpliceNet


class FakeGenome:
    """One chromosome held in memory, same interface as GenomeReader.codes."""

    def __init__(self, n=6000, seed=0):
        rng = np.random.default_rng(seed)
        self.seq = "".join(rng.choice(list("ACGT"), n))

    def codes(self, chrom, start, end, strand="+"):
        n = end - start + 1
        out = np.zeros(n, np.int8)
        s, e = max(1, start), min(len(self.seq), end)
        if e >= s:
            out[s - start:s - start + (e - s + 1)] = str_to_codes(self.seq[s - 1:e])
        if strand == "-":
            out = np.array([0, 4, 3, 2, 1], np.int8)[out[::-1]]
        return out


@pytest.fixture(scope="module")
def setup():
    torch.manual_seed(0)
    trunk = SpliceNet(context=80, ch=8).eval()
    head = ExonNet(feature_dim(8), hidden=16).eval()
    return trunk, head, FakeGenome(), torch.device("cpu")


def test_tracks_do_not_depend_on_chunking(setup):
    trunk, _, g, dev = setup
    for strand in "+-":
        f1, l1, c1 = region_tracks(trunk, 80, "chrT", 500, 3499, strand, dev, g, chunk=5000)
        f2, l2, c2 = region_tracks(trunk, 80, "chrT", 500, 3499, strand, dev, g, chunk=137)
        assert np.allclose(f1, f2, atol=1e-4) and np.allclose(l1, l2, atol=1e-4)
        assert (c1 == c2).all()


def test_tracks_are_in_transcript_orientation(setup):
    """Index t must be genomic start + t on plus and end - t on minus, for the
    features as well as for the sequence. A sub-window read on its own has to
    reproduce the matching slice of the larger read."""
    trunk, _, g, dev = setup
    F, _, C = region_tracks(trunk, 80, "chrT", 1000, 2999, "-", dev, g)
    f, _, c = region_tracks(trunk, 80, "chrT", 1500, 1999, "-", dev, g)
    lo = 2999 - 1999                                 # t of genomic 1999 in the big window
    assert (C[lo:lo + 500] == c).all()
    assert np.allclose(F[lo:lo + 500], f, atol=1e-4)


def test_pair_features_match_brute_force(setup):
    trunk, _, g, dev = setup
    F, L, C = region_tracks(trunk, 80, "chrT", 1000, 2999, "+", dev, g)
    pf = PairFeatures(F, L, C, flank=50)
    a, d = np.array([300, 5]), np.array([420, 90])
    X = pf(a, d)
    assert X.shape == (2, feature_dim(8))
    for i in range(2):
        assert np.allclose(X[i, :8], F[a[i]]) and np.allclose(X[i, 8:16], F[d[i]])
        assert np.allclose(X[i, 16:24], F[a[i] + 1:d[i]].mean(0), atol=1e-4)
        assert np.allclose(X[i, 24:32], F[max(a[i] - 50, 0):a[i]].mean(0), atol=1e-4)   # clipped at the edge
        assert np.allclose(X[i, 32:40], F[d[i] + 1:d[i] + 51].mean(0), atol=1e-4)


def test_enumerate_pairs_length_bounds():
    acc = np.array([10, 100, 1000])
    don = np.array([20, 40, 140, 700, 1100, 1600])
    a, d = enumerate_pairs(acc, don, 25, 500)
    L = d - a - 1
    assert L.min() >= 25 and L.max() <= 500
    assert set(zip(a.tolist(), d.tolist())) == {(10, 40), (10, 140), (100, 140), (1000, 1100)}


def test_candidates_carry_the_right_dinucleotide(setup):
    trunk, head, g, dev = setup
    for strand in "+-":
        df = score_region(trunk, 80, head, "chrT", 1000, 3999, strand, dev, g, min_site=0.0)
        assert len(df) > 100
        for r in df.sample(50, random_state=0).itertuples():
            assert r.exon_end - r.exon_start + 1 == r.length
            if strand == "+":
                assert g.seq[r.exon_start - 3:r.exon_start - 1] == "AG"
                assert g.seq[r.exon_end:r.exon_end + 2] == "GT"
                assert (r.acceptor, r.donor) == (r.exon_start - 1, r.exon_end + 1)
            else:                                   # read on the plus strand: AC ... CT
                assert g.seq[r.exon_start - 3:r.exon_start - 1] == "AC"
                assert g.seq[r.exon_end:r.exon_end + 2] == "CT"
                assert (r.acceptor, r.donor) == (r.exon_end + 1, r.exon_start - 1)


def test_minus_strand_equals_plus_strand_of_the_reverse_complement(setup):
    """The same RNA must get the same exons whichever strand it is written on."""
    trunk, head, g, dev = setup
    n = len(g.seq)
    rc = FakeGenome()
    rc.seq = g.seq[::-1].translate(str.maketrans("ACGT", "TGCA"))
    m = score_region(trunk, 80, head, "chrT", 1000, 3999, "-", dev, g, min_site=0.0)
    p = score_region(trunk, 80, head, "chrT", n + 1 - 3999, n + 1 - 1000, "+", dev, rc, min_site=0.0)
    assert len(m) == len(p)
    key_m = dict(zip(zip(n + 1 - m.acceptor, n + 1 - m.donor), m.score))
    key_p = dict(zip(zip(p.acceptor, p.donor), p.score))
    assert key_m.keys() == key_p.keys()
    assert max(abs(key_m[k] - key_p[k]) for k in key_m) < 1e-4


def test_annotation_mask_marks_sites_outside_the_exon():
    exonic, a, d = annotation_mask([110], [150], 100, 200, "+")
    assert exonic[10:51].all() and not exonic[9] and not exonic[51]
    assert a[9] and d[51]                            # acceptor at 109, donor at 151
    exonic, a, d = annotation_mask([110], [150], 100, 200, "-")
    assert a[200 - 151] and d[200 - 109]             # minus: acceptor at end + 1, donor at start - 1


def test_annotated_exons_are_not_reported(setup):
    trunk, head, g, dev = setup
    df = score_region(trunk, 80, head, "chrT", 1000, 3999, "+", dev, g, min_site=0.0)
    r = df.iloc[0]
    ex = pd.DataFrame({"start": [r.exon_start], "end": [r.exon_end]})
    masked = score_region(trunk, 80, head, "chrT", 1000, 3999, "+", dev, g, exons=ex, min_site=0.0)
    assert not ((masked.acceptor == r.acceptor) | (masked.donor == r.donor)).any()
    inside = (masked.acceptor >= r.exon_start) & (masked.acceptor <= r.exon_end)
    assert not inside.any()
    one_end = score_region(trunk, 80, head, "chrT", 1000, 3999, "+", dev, g, exons=ex,
                           allow_annotated_end=True, min_site=0.0)
    assert (one_end.acceptor_annotated | one_end.donor_annotated).any()
    assert not (one_end.acceptor_annotated & one_end.donor_annotated).any()


def test_suppress_overlaps_keeps_distinct_exons():
    a = np.array([100, 102, 100, 400])
    d = np.array([200, 205, 300, 500])
    s = np.array([0.9, 0.8, 0.7, 0.6])
    keep = suppress_overlaps(a, d, s)
    assert keep.tolist() == [0, 2, 3]                # 1 is the same exon as 0; 2 is twice as long


def test_site_candidates_respect_floor_and_cap():
    codes = str_to_codes("AGGTAGGTAGGT")
    acc = np.linspace(0.1, 0.9, 12).astype(np.float32)
    ai, di = site_candidates(codes, acc, acc, min_site=0.0, max_sites=2)
    assert len(ai) == 2 and len(di) == 2
    assert (codes[ai - 1] == 1).all() and (codes[ai] == 3).all()
    assert (codes[di] == 3).all() and (codes[di + 1] == 4).all()


def test_training_recovers_a_planted_signal():
    """rank_metrics and fit end to end: one feature separates the true pair."""
    from bajasplice.train.exon import fit, rank_metrics, predict
    rng = np.random.default_rng(0)
    n_groups, per = 300, 6
    X = rng.normal(size=(n_groups * per, feature_dim(8))).astype(np.float32)
    y = np.zeros(n_groups * per, np.int8); y[::per] = 1
    g = np.repeat(np.arange(n_groups), per).astype(np.int32)
    X[y == 1, 3] += 3.0
    base = rank_metrics(y, g, rng.normal(size=len(y)))
    assert base["top1"] < 0.4
    model = ExonNet(feature_dim(8), hidden=16)
    half = (g < 200)
    fit(model, (X[half], y[half]), (X[~half], y[~half], g[~half] - 200), torch.device("cpu"), 15, 5e-3, batch=256)
    m = rank_metrics(y[~half], g[~half] - 200, predict(model, X[~half], torch.device("cpu")))
    assert m["top1"] > 0.8 and m["median_group_size"] == per


def test_binding_features_are_window_means(setup):
    """Optional predicted-binding inputs: four columns per RBP, appended after the sequence features."""
    trunk, _, g, dev = setup
    F, L, C = region_tracks(trunk, 80, "chrT", 1000, 2999, "+", dev, g)
    rng = np.random.default_rng(1)
    bind = rng.normal(size=(len(C), 2)).astype(np.float32)
    pf = PairFeatures(F, L, C, flank=50, bind=bind)
    a, d = np.array([300]), np.array([420])
    X = pf(a, d)
    base = feature_dim(8)
    assert X.shape == (1, feature_dim(8, 2))
    assert np.allclose(X[0, :base], PairFeatures(F, L, C, flank=50)(a, d)[0])      # sequence part unchanged
    for k in range(2):
        blk = X[0, base + 4 * k: base + 4 * k + 4]
        want = [bind[250:300, k].mean(), bind[301:420, k].mean(), bind[421:471, k].mean(), bind[421:451, k].mean()]
        assert np.allclose(blk, want, atol=1e-4)

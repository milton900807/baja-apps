"""The inclusion/exclusion walk: window bounds, signs, error on the mean, placement.

The walk is run here with a stub scorer, not with the model. What can be wrong about it
is arithmetic and bookkeeping, and a neural network in the loop would hide that behind
numbers nobody can predict. The scorer is injected for exactly this reason.

THE SIGN IS THE WHOLE POINT and is the easiest thing to get backwards:

    delta = reference - shuffled

so destroying an ENHANCER lowers the score and gives a POSITIVE delta, and destroying a
SILENCER raises it and gives a NEGATIVE one. Backwards, every enhancer in every output
would be labelled a silencer, the map would look entirely plausible, and an ASO designed
from it would be aimed at the wrong half of the exon.
"""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

import numpy as np
from bajasplice.exon_cis import walk_windows

# A sequence with one region that holds the exon in and one that keeps it out.
N = 600
ACC, DON = 250, 349          # a 100 nt exon
ENHANCER = (120, 169)        # upstream
SILENCER = (420, 469)        # downstream


def shuffle_stub(sub, rng):
    """Destroys the region by marking it, which is all the scorer looks at."""
    return np.full(len(sub), -1, dtype=sub.dtype)


def make_scorer(base=0.60):
    """Score falls while the enhancer is intact-destroyed, rises while the silencer is."""
    def score(codes):
        s = base
        if (codes[ENHANCER[0]:ENHANCER[1] + 1] == -1).any():
            s -= 0.20                      # the enhancer was destroyed
        if (codes[SILENCER[0]:SILENCER[1] + 1] == -1).any():
            s += 0.15                      # the silencer was destroyed
        return s
    return score


def base_codes():
    return np.tile(np.array([0, 1, 2, 3]), N // 4).astype(np.int64)


def run(**kw):
    kw.setdefault('window', 50)
    kw.setdefault('step', 50)
    kw.setdefault('repeats', 3)
    kw.setdefault('reach', 200)
    return walk_windows(base_codes(), ACC, DON, score_fn=make_scorer(),
                        shuffle_fn=shuffle_stub, **kw)


def test_reference_is_the_unperturbed_score():
    ref, _ = run()
    assert ref == 0.60


def test_destroying_an_enhancer_gives_a_positive_delta():
    _, recs = run()
    hit = [r for r in recs if r['start'] <= ENHANCER[0] <= r['end']]
    assert hit, 'the enhancer is inside the walked range'
    assert hit[0]['delta'] > 0
    assert hit[0]['direction'] == 'inclusion'


def test_destroying_a_silencer_gives_a_negative_delta():
    _, recs = run()
    hit = [r for r in recs if r['start'] <= SILENCER[0] <= r['end']]
    assert hit, 'the silencer is inside the walked range'
    assert hit[0]['delta'] < 0
    assert hit[0]['direction'] == 'exclusion'


def test_sequence_that_does_nothing_reads_as_nothing():
    _, recs = run()
    quiet = [r for r in recs
             if not (r['start'] <= ENHANCER[1] and ENHANCER[0] <= r['end'])
             and not (r['start'] <= SILENCER[1] and SILENCER[0] <= r['end'])]
    assert quiet, 'there is sequence away from both'
    assert all(r['delta'] == 0 and r['direction'] == 'neither' for r in quiet)


def test_windows_stay_inside_the_reach():
    _, recs = run(reach=100)
    assert min(r['start'] for r in recs) >= ACC - 100
    assert max(r['end'] for r in recs) <= DON + 100


def test_the_reach_is_measured_from_the_exon_not_the_sequence():
    _, recs = run(reach=50)
    assert min(r['start'] for r in recs) == ACC - 50
    assert max(r['end'] for r in recs) == DON + 50


def test_where_each_window_sits():
    _, recs = run(window=10, step=10, reach=60)
    where = {r['where'] for r in recs}
    assert 'body' in where and 'upstream' in where and 'downstream' in where
    body = [r for r in recs if r['where'] == 'body']
    assert all(ACC <= r['start'] and r['end'] <= DON for r in body)
    up = [r for r in recs if r['where'] == 'upstream']
    assert all(r['end'] < ACC for r in up)


def test_a_window_straddling_a_splice_site_says_so():
    # A window that covers the acceptor is measuring the site and its surroundings at
    # once, which is not the same claim as a window inside the body.
    _, recs = run(window=40, step=20, reach=60)
    straddle = [r for r in recs if r['start'] < ACC <= r['end']]
    assert straddle and all(r['where'] == 'spanning a splice site' for r in straddle)


def test_overlapping_windows_are_allowed():
    _, recs = run(window=50, step=25, reach=100)
    starts = [r['start'] for r in recs]
    assert starts == sorted(starts)
    assert any(b - a < 50 for a, b in zip(starts, starts[1:])), 'the windows overlap'


def test_the_error_on_the_mean_is_reported():
    _, recs = run(repeats=4)
    assert all('sem' in r for r in recs)
    # This stub is deterministic, so every repeat agrees and the error is zero. A real
    # shuffler would not, which is the case `separable` exists for.
    assert all(r['sem'] == 0 for r in recs)


def test_one_repeat_cannot_have_an_error_and_says_so():
    _, recs = run(repeats=1)
    assert all(np.isnan(r['sem']) for r in recs)
    # and nothing is called separable on the strength of a single sample
    assert all(r['separable'] is False for r in recs)


def test_separable_means_bigger_than_its_own_noise():
    noisy = [0.10, -0.09, 0.11, -0.08]      # mean near zero, spread large
    seq = iter(noisy)
    def score(codes):
        if (codes == -1).any():
            return 0.60 - next(seq)
        return 0.60
    _, recs = walk_windows(base_codes(), ACC, DON, score_fn=score,
                           shuffle_fn=shuffle_stub, window=50, step=1000,
                           repeats=4, reach=50)
    assert recs[0]['separable'] is False, 'a mean inside its own error bar is not a finding'


def test_an_exon_outside_the_sequence_is_refused():
    import pytest
    with pytest.raises(ValueError):
        walk_windows(base_codes(), 10, 5, score_fn=make_scorer(), shuffle_fn=shuffle_stub)
    with pytest.raises(ValueError):
        walk_windows(base_codes(), 10, N + 5, score_fn=make_scorer(), shuffle_fn=shuffle_stub)


def test_a_zero_window_is_refused_rather_than_measuring_nothing():
    import pytest
    with pytest.raises(ValueError):
        run(window=0)
    with pytest.raises(ValueError):
        run(step=0)


def test_progress_runs_to_a_hundred():
    seen = []
    run(progress=seen.append)
    assert seen and seen[-1] == 100 and seen == sorted(seen)

"""Which sequence holds a cassette exon IN, and which keeps it OUT.

Given a sequence and one exon in it (an acceptor and a donor, in transcript
orientation), this walks a window along the sequence, destroys the motif
structure inside that window, and re-scores the EXON. The change in the exon's
score is what the sequence under the window was contributing.

    delta > 0   destroying it LOWERED the exon score, so that sequence was
                holding the exon in: an enhancer
    delta < 0   destroying it RAISED the exon score, so that sequence was
                keeping the exon out: a silencer

WHY THE EXON AND NOT THE SITE. bajasplice/cis.py already answers this for a
single splice site, and bajasplice/attribution.py per base. Neither answers
inclusion. An exon's two sites can both look strong while the exon is skipped
in every tissue, because what decides inclusion is the pair together with the
body and the flanks the regulators sit on. ExonNet scores that pair, so it is
the thing perturbed here.

THE NULL PRESERVES COMPOSITION. Replacing a window with N, or with random
bases, changes GC content and base composition as well as destroying motifs,
and the measured change then conflates the two. The window is dinucleotide
shuffled instead (Altschul-Erikson, the same dinuc_shuffle cis.py uses), so
composition is held and only the arrangement of bases is destroyed.

ONE SHUFFLE IS ONE SAMPLE. A single shuffle of a 50 nt window is one draw from
a large space, and its delta is partly luck. Each window is shuffled `repeats`
times and the mean is reported with the standard error of that mean, so a
reader can see which deltas are separable from the shuffling itself. A window
whose |delta| is inside its own error bar is not a finding.

THE RECEPTIVE FIELD IS A HARD WALL. The model cannot see beyond its context,
and a profile drawn past it would show a flat line that reads as "nothing
regulatory here" when it means "not measurable". Windows outside it are not
reported.

WHAT THIS IS NOT. It is one model's opinion about one exon in one sequence,
with no cell type and no expressed RBP concentrations in it. It says a region
carries information the model uses, not that a protein binds there, and not
that an ASO against it will work.
"""
from __future__ import annotations

import numpy as np

# Only numpy at module level. The walk below is arithmetic over a sequence and does not
# need torch to be correct or to be tested; the model is imported where it is used.
__all__ = ["exon_score", "exon_inclusion_map", "walk_windows"]


def walk_windows(codes, acceptor, donor, *, score_fn, shuffle_fn, window=50, step=25,
                 repeats=8, reach=300, seed=0, progress=None):
    """The measurement itself: destroy a window, re-score the exon, record the change.

    Takes the scorer and the shuffler rather than building them, because what can be
    wrong here is the arithmetic and the bookkeeping -- the window bounds, the sign, the
    error on a mean of repeats, where a window sits relative to the exon -- and none of
    that needs a neural network to be exercised. It also lets a caller score the same
    walk with a different model.

    score_fn(codes) -> float. shuffle_fn(sub_codes, rng) -> shuffled sub_codes.
    """
    codes = np.asarray(codes)
    n = len(codes)
    acceptor, donor = int(acceptor), int(donor)
    if not (0 <= acceptor < donor < n):
        raise ValueError(f"the exon must lie inside the sequence and run 5' to 3': "
                         f"got acceptor={acceptor}, donor={donor}, length={n}")
    if window < 1 or step < 1:
        raise ValueError("window and step are in nucleotides and must be at least 1")

    ref = float(score_fn(codes))
    lo = max(0, acceptor - reach)
    hi = min(n - 1, donor + reach)
    rng = np.random.default_rng(seed)

    records = []
    # The last window is included even when it is short: dropping it would leave the far
    # edge of the reach unmeasured and looking like sequence with nothing in it.
    starts = list(range(lo, hi + 1, step))
    starts = [s for s in starts if s <= hi]
    for k, s in enumerate(starts):
        e = min(s + window - 1, hi)
        if e <= s:
            continue
        idx = np.arange(s, e + 1)
        deltas = []
        for _ in range(repeats):
            c2 = codes.copy()
            c2[idx] = shuffle_fn(codes[idx], rng)
            deltas.append(ref - float(score_fn(c2)))
        d = np.asarray(deltas, float)
        mean = float(d.mean())
        sem = float(d.std(ddof=1) / np.sqrt(len(d))) if len(d) > 1 else float("nan")
        records.append({
            "start": int(s), "end": int(e), "center": int((s + e) // 2),
            "delta": mean, "sem": sem,
            # "contributes to inclusion" and "is bigger than the noise in the
            # measurement" are different claims, so both are reported.
            "separable": bool(np.isfinite(sem) and abs(mean) > 2 * sem),
            "direction": "inclusion" if mean > 0 else ("exclusion" if mean < 0 else "neither"),
            "where": ("body" if s >= acceptor and e <= donor
                      else "upstream" if e < acceptor
                      else "downstream" if s > donor
                      else "spanning a splice site"),
        })
        if progress:
            progress(int(100 * (k + 1) / max(1, len(starts))))
    return ref, records


def _trunk_tracks(splicenet, context, codes, device):
    """Trunk features and logits for a whole sequence, in one padded pass.

    The sequence here is one exon and its flanks, not a gene, so it fits in a
    single pass and needs none of region_tracks' chunking. The padding is what
    makes the edges comparable to the middle: without it the first and last
    context/2 bases would be scored against zeros and look different for a
    reason that has nothing to do with their sequence.
    """
    c = context // 2
    pad = np.concatenate([np.zeros(c, np.int64), codes, np.zeros(c, np.int64)])
    x = torch.from_numpy(one_hot(pad)[None]).to(device)
    with torch.no_grad():
        with torch.autocast("cuda", dtype=torch.bfloat16, enabled=device.type == "cuda"):
            h = splicenet.trunk(x)
            if c > 0:
                h = h[:, :, c:-c]
            lg = splicenet.head(h)
    feats = h[0].float().T.cpu().numpy().astype(np.float32)
    logit = lg[0].float().T.cpu().numpy().astype(np.float32)
    n = len(codes)
    return np.ascontiguousarray(feats[:n]), np.ascontiguousarray(logit[:n])


def exon_score(splicenet, context, head, codes, acceptor, donor, device,
               flank=None, bind=None):
    """ExonNet's score for one (acceptor, donor) pair on this sequence.

    `splicenet` is the site model, whose trunk supplies the features; `head` is
    the ExonNet that scores the pair from them. Two models, the same pair that
    exons.score_region uses.
    """
    # The flank is exons.FLANK, taken from there rather than restated: the pair features
    # must be built over the same span the head was trained on, and a second copy of that
    # number would drift.
    from bajasplice.exons import PairFeatures, _head_scores, _softmax, FLANK
    if flank is None:
        flank = FLANK
    feats, logit = _trunk_tracks(splicenet, context, codes, device)
    pf = PairFeatures(feats, logit, codes, flank=flank, bind=bind)
    X = pf(np.array([acceptor]), np.array([donor]))
    if head is None:
        # The baseline a model has to beat: the weaker of the two site
        # probabilities. Reported as such rather than silently substituted.
        p = _softmax(logit)
        return float(min(p[acceptor, 1], p[donor, 2]))
    return float(_head_scores(head, X, device)[0])


def exon_inclusion_map(sequence, acceptor, donor, *, window=50, step=25,
                       repeats=8, reach=None, seed=0, model=None, ckpt=None,
                       device=None, rbps=(), clip=None, progress=None):
    """Walk a shuffling window over the sequence and watch the exon's score.

    sequence  : A/C/G/T/N, already in TRANSCRIPT orientation 5' to 3'. A
                minus-strand exon is given as the reverse complement, because
                that is the strand the spliceosome reads and the only one on
                which "upstream" means anything.
    acceptor  : index of the exon's first base.
    donor     : index of the exon's last base.
    window    : nucleotides destroyed at a time.
    step      : how far the window moves. Smaller than `window` means
                overlapping windows, which blurs the map but finds a motif that
                would otherwise straddle a boundary and be half-destroyed twice.
    repeats   : shuffles per window.
    reach     : how far either side of the exon to walk. Defaults to the
                model's receptive field, and is clipped to it.

    Returns a dict with the reference score, one record per window, and the
    exon's frame. Records carry delta, its standard error, and whether the
    window sits in the exon body or which flank, since the same delta means
    different things in those places.
    """
    import torch  # noqa: F401  (the models need it; the walk above does not)
    from bajasplice.cis import dinuc_shuffle, receptive_field
    from bajasplice.genome import str_to_codes, codes_to_str

    seq = ("" + sequence).strip().upper()
    if not seq:
        raise ValueError("no sequence")
    codes = str_to_codes(seq)
    n = len(codes)
    acceptor, donor = int(acceptor), int(donor)

    # load_exonnet returns (model, args) and is the HEAD; the trunk is the site model.
    # Getting that pair the wrong way round is the one mistake here that still produces
    # numbers, so they are loaded explicitly rather than unpacked out of one object.
    splicenet, context, dev = load_splicenet(device=device)
    head = model
    if head is None:
        try:
            head, _ = load_exonnet(ckpt)
        except (FileNotFoundError, SystemExit):
            # No exon checkpoint: fall back to the baseline the exon model has to beat,
            # and NAME it in the result, rather than passing site probabilities off as
            # ExonNet.
            head = None

    rf = receptive_field(context)
    want = rf if reach is None else int(reach)
    reach = min(want, rf)
    clipped = want > rf

    rbp_names = list(rbps or [])
    clip_model = clip
    if rbp_names and clip_model is None:
        from bajasplice.exons import load_clip
        clip_model = load_clip()

    def bind_for(c):
        if not rbp_names:
            return None
        # Recomputed per shuffled sequence, because BajaCLIP reads the same bases:
        # holding it at the reference would credit a shuffled window with the binding of
        # sequence that is no longer there.
        from bajasplice.exons import binding_track
        return binding_track(clip_model, c, rbp_names)

    def score_fn(c):
        return exon_score(splicenet, context, head, c, acceptor, donor, dev, bind=bind_for(c))

    ref, records = walk_windows(codes, acceptor, donor, score_fn=score_fn,
                                shuffle_fn=dinuc_shuffle, window=window, step=step,
                                repeats=repeats, reach=reach, seed=seed, progress=progress)
    for r in records:
        r["sequence"] = codes_to_str(codes[r["start"]:r["end"] + 1])

    length = donor - acceptor + 1
    return {
        "reference_score": ref,
        "exon": {"acceptor": acceptor, "donor": donor, "length": length,
                 "frame": length % 3, "in_frame": (length % 3) == 0},
        "window": window, "step": step, "repeats": repeats,
        "reach": reach, "receptive_field": rf, "reach_clipped": clipped,
        "scored_with": ("ExonNet" if head is not None else "weaker site probability"),
        "rbps": rbp_names,
        "records": records,
    }

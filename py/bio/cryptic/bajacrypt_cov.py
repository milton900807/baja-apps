"""Coverage evidence for candidate cryptic exons, read from a loaded bigWig.

The sequence model gives a prior and nothing more: about 364,000 loci in
expressed genes score as high as the 381 known cryptic exons, so occupancy
alone cannot select. This module supplies the other half, measured in the
sample the user actually loaded.

For each candidate exon it reads mean coverage over

    E   the exon body
    I   the flanking intron, W nt each side, GAP nt off the splice sites
    X   the two neighbouring annotated exons

and reports the bump

    (E - I) / (X - I)

which is 0 when the exon is no higher than the intron around it and 1 when it
is as high as its neighbours. Same definition as gtex_bumps.py, so numbers are
comparable with the GTEx reference run.

WHAT A BUMP IS NOT. It cannot tell a spliced-in exon from locally retained
intron: both raise coverage over the same window. The guards are the flank
subtraction and a DECOY window of equal length placed deeper in the same
intron, which gives a per-locus null from the same sample and the same library.
A candidate whose bump does not exceed its own decoy is not evidence of
anything. For inclusion as such, junction counts are the right measurement and
a bump is not a substitute.

This module is pure: it takes a coverage reader and returns numbers, so the
arithmetic is testable without a bigWig. See bajacrypt-track.py for the ion
entry point.
"""
from __future__ import annotations

W, GAP, MIN_COV = 200, 50, 10.0


def regions(exon_start, exon_end, up_exon, dn_exon, w=W, gap=GAP):
    """The four region sets for one candidate, as lists of (start, end).

    exon_start/exon_end are 0-based half-open. up_exon/dn_exon are the nearest
    annotated exons not overlapping the candidate, or None. The decoy goes in
    the roomier side of the intron and needs its own flanks, so it is only
    placed when there is room for decoy plus 2*(gap+w).
    """
    s, e = int(exon_start), int(exon_end)
    lo = (up_exon[1] + 20) if up_exon else s - 5000
    hi = (dn_exon[0] - 20) if dn_exon else e + 5000
    r = {"E": [(s, e)], "I": [], "X": [tuple(x) for x in (up_exon, dn_exon) if x],
         "dE": [], "dI": []}
    for a, b in ((max(lo, s - gap - w), s - gap), (e + gap, min(hi, e + gap + w))):
        if b - a >= 50:
            r["I"].append((a, b))
    L = e - s
    need = L + 2 * (gap + w)
    room_up, room_dn = s - gap - w - lo, hi - (e + gap + w)
    if max(room_up, room_dn) >= need:
        if room_dn >= room_up:
            ds = e + gap + w + (room_dn - need) // 2 + gap + w
        else:
            ds = lo + (room_up - need) // 2 + gap + w
        de = ds + L
        r["dE"] = [(ds, de)]
        for a, b in ((ds - gap - w, ds - gap), (de + gap, de + gap + w)):
            if b - a >= 50:
                r["dI"].append((a, b))
    return r


def bump(E, I, X):
    """(E - I) / (X - I), or None when the locus is not measurable.

    Requires the neighbouring exons to average at least MIN_COV and to stand
    clear of the intron (X > 2*I). Those are the same conditions gtex_bumps.py
    applies, and they are the difference between a bump and a ratio of two
    numbers that are both noise.
    """
    if E is None or I is None or X is None:
        return None
    if X < MIN_COV or X <= 2 * I:
        return None
    return (E - I) / (X - I)


def score_candidate(read_mean, chrom, exon_start, exon_end, up_exon, dn_exon):
    """Measure one candidate. `read_mean(chrom, start, end) -> float or None`.

    Returns the bump, the decoy bump, their difference, and the raw depths, so
    a caller can see whether a zero bump means "not included" or "nothing was
    sequenced here".
    """
    r = regions(exon_start, exon_end, up_exon, dn_exon)

    def mean_of(ivs):
        vals, widths = [], []
        for a, b in ivs:
            v = read_mean(chrom, int(a), int(b))
            if v is not None:
                vals.append(float(v) * (b - a))
                widths.append(b - a)
        if not widths:
            return None
        return sum(vals) / sum(widths)

    E, I, X = mean_of(r["E"]), mean_of(r["I"]), mean_of(r["X"])
    dE, dI = mean_of(r["dE"]), mean_of(r["dI"])
    b = bump(E, I, X)
    db = bump(dE, dI, X) if (dE is not None and dI is not None) else None
    return {
        "bump": b,
        "decoy_bump": db,
        "bump_over_decoy": (None if (b is None or db is None) else b - db),
        "E": E, "I": I, "X": X, "dE": dE, "dI": dI,
        "measurable": b is not None,
        "has_decoy": db is not None,
    }

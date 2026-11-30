"""Which proteins are predicted to hold an exon in, or push it out, and from where.

The scan answers "where does this protein bind". This answers a question about one
exon: of the proteins whose knockdown moves exons in a known direction, which are
predicted to sit on THIS exon in the place where they act.

WHERE THE DIRECTIONS COME FROM. Not from the model. They are measured: ENCODE knocked
down each protein in K562 and HepG2 and rMATS scored every cassette exon before and
after. For each protein and each of five regions around an exon, the table records
whether exons that the protein is predicted to occupy there are the ones LOST when it is
removed (it was holding them in: stabilizes) or the ones GAINED (it was keeping them
out: destabilizes). A direction is only called when the protein's own head separates the
two better than the other proteins' heads do in the same knockdown, by 2.5 standard
deviations, because predicted occupancy in general also tracks direction and that is not
a fact about this protein. The model's part is only the second half: saying whether the
protein is predicted to be there on the exon in front of you.

WHAT A ROW IS NOT. It is not a prediction that this exon will move if the protein is
removed. Across the knockdowns, an exon's response is predicted barely better than
chance by any binding model, measured peaks included; most exons that move in a
knockdown are not direct targets. What the table supports is narrower: when this
protein does act on an exon from this region, this is the direction. So a row reads
"predicted to bind where it destabilizes", and the tier says how far to trust the
direction itself.

    replicated   called with the same sign in both cell lines
    single       called in one cell line, not contradicted by the other

About one test in a hundred passes the threshold by chance, and 31 of 708 did, so the
single-cell-line rows include some that are not real.

THE GENERAL SPLICING MACHINERY READS BACKWARDS. U2AF1 and U2AF2 are called
"destabilizes" upstream, and they are not repressors. Exons with weak sites are the
ones lost when the machinery is short, so high occupancy marks the exons that survive
its knockdown. Rows for those proteins carry core=True so a caller can say so.

    from bajaclip.scan import load_model
    from bajaclip.direction import load_table, exon_direction
    m = load_model(name="bajaclip_v3")
    rows = exon_direction(m, seq, exon_start, exon_len, load_table())
"""
from __future__ import annotations

import csv

import numpy as np

__all__ = ["REGIONS", "load_table", "region_spans", "exon_direction",
           "CORE", "STRIDE", "RAW_FLOOR", "BOUND_RANK", "N_SHUFFLE", "BEATS_SHUFFLES"]

# In transcript order. The same five the table was measured on, with the same widths.
REGIONS = ("up_distal", "up_prox", "exon", "down_prox", "down_distal")
PROX, DIST = 300, 1000
# Occupancy is read on 64-nt cores 32 nt apart, each scored with whatever context the
# model takes (64 nt for v1, 200 nt for v3) centred on the core. This is how the table
# was measured, so a region's score here means what it meant there.
CORE, STRIDE = 64, 32
# "Predicted to bind": the head has scored at all, and it out-ranks most of the other
# heads on the same window. The rank is what carries the claim. The heads inflate
# together on GC-rich sequence, so a raw score read alone says everything binds
# everywhere; compared with the other heads at the SAME window that inflation cancels.
# rbp-competition.py makes the same comparison and calls a window won at 0.99, which is
# beating all but one. This is a looser question -- is it among the proteins with a
# claim here, not is it THE one -- so the bar is the top tenth.
RAW_FLOOR = 0.5
BOUND_RANK = 0.90
# AND IT HAS TO BE THE ARRANGEMENT, NOT THE COMPOSITION. Rank and floor alone are not
# enough, and the model said so when it was asked: on random sequence with no site in it
# at all, the UCHL5 head cleared both in the upstream region 33 times in 60 and HNRNPM
# downstream 17 in 60. Those heads answer to almost any sequence, so "predicted to bind"
# from them was a fact about the head. Each region is therefore also scored with its own
# bases shuffled, N_SHUFFLE times, and the head has to beat nearly all of those. A head
# that fires on anything fires on the shuffles too and is not called; a head reading a
# motif loses it when the bases move. Twenty shuffles resolve a twentieth, which is the
# level being asked for and what a few seconds of a person's wait will buy.
N_SHUFFLE = 20
BEATS_SHUFFLES = 0.95


def load_table(name: str = "bajaclip_v3"):
    """The called rows of the direction table: [{rbp, region, direction, call, ...}].

    Only called rows are returned. The file also holds every tested protein and region
    with its scores, which is what a reader checking a call wants and what a caller
    asking "what acts here" does not.
    """
    from bajaclip.weights import direction_path
    path = direction_path(name)
    if path is None:
        return []
    out = []
    with open(path) as fh:
        for r in csv.DictReader(fh, delimiter="\t"):
            if r.get("call") not in ("replicated", "single"):
                continue
            if r.get("direction") not in ("stabilizes", "destabilizes"):
                continue
            out.append({
                "rbp": r["rbp"], "region": r["region"], "direction": r["direction"],
                "call": r["call"],
                "auroc": float(r["auroc"]) if r.get("auroc") else None,
                "responders": int(float(r["responders_in_band"]))
                              if r.get("responders_in_band") else 0,
                "eclip": r.get("eclip") or "",
                "core": str(r.get("core_splicing_factor", "")).strip().lower() == "true",
            })
    return out


def region_spans(exon_start, exon_len, n, up_limit=None, down_limit=None):
    """Half-open (start, end) per region, as indices into a transcript-ordered string.

    up_limit / down_limit are the lengths of the introns on either side, when the
    caller knows them. A region stops at the neighbouring exon: the table was measured
    on intronic sequence, and reading a protein's occupancy off the next exon and
    calling it "upstream of this one" would be reading the wrong thing. It also stops
    at the ends of the string, so what is returned can be shorter than asked, or empty.
    """
    exon_start, exon_len, n = int(exon_start), int(exon_len), int(n)
    exon_end = exon_start + exon_len
    up = exon_start if up_limit is None else min(exon_start, max(0, int(up_limit)))
    down = (n - exon_end) if down_limit is None else min(n - exon_end, max(0, int(down_limit)))
    up, down = max(0, up), max(0, down)
    return {
        "up_distal": (exon_start - min(DIST, up), exon_start - min(PROX, up)),
        "up_prox": (exon_start - min(PROX, up), exon_start),
        "exon": (exon_start, exon_end),
        "down_prox": (exon_end, exon_end + min(PROX, down)),
        "down_distal": (exon_end + min(PROX, down), exon_end + min(DIST, down)),
    }


def _core_starts(start, end):
    """Where the 64-nt cores sit in a region. One centred core if it is shorter."""
    if end - start < 20:
        return []
    if end - start < CORE:
        return [(start + end) // 2 - CORE // 2]
    return list(range(start, end - CORE + 1, STRIDE))


def _window(seq, core_start, width):
    """`width` nt centred on the core, padded with N where the string runs out."""
    lo = core_start - (width - CORE) // 2
    hi = lo + width
    left = "N" * max(0, -lo)
    right = "N" * max(0, hi - len(seq))
    return left + seq[max(0, lo):min(len(seq), hi)] + right


def exon_direction(model, seq, exon_start, exon_len, table, up_limit=None, down_limit=None,
                   n_shuffle=N_SHUFFLE, seed=0):
    """For each called (protein, region), is the protein predicted to be there.

    seq is transcript order, 5'->3', and must reach as far either side of the exon as
    the caller wants read (1000 nt covers every region). Returns one dict per table row
    whose protein the model has a head for:

        rbp, region, direction, call, core, eclip, auroc, responders   from the table
        tested       False when the region had no sequence to score here
        raw          the head's best sigmoid in the region
        specificity  fraction of the other heads it beats at that window
        at           index into seq of that window's centre
        vs_shuffle   fraction of the shuffled copies of the region it out-scores
        bound        raw >= RAW_FLOOR, specificity >= BOUND_RANK and
                     vs_shuffle >= BEATS_SHUFFLES

    The shuffles are seeded, so the same exon gives the same answer twice.

    Rows the model has no head for are left out; the caller can tell from the count.
    """
    seq = str(seq).upper().replace("U", "T")
    spans = region_spans(exon_start, exon_len, len(seq), up_limit, down_limit)
    width = int(model.max_len)
    nheads = len(model.proteins)

    import random
    rng = random.Random(seed)
    per_region = {}
    for reg in sorted({r["region"] for r in table}):
        starts = _core_starts(*spans.get(reg, (0, 0)))
        if not starts:
            per_region[reg] = None
            continue
        wins = [_window(seq, s, width) for s in starts]
        # The same windows with the region's own bases rearranged. Everything the cores
        # and their context can see is shuffled together, so composition is kept and
        # only the order is lost.
        lo = max(0, starts[0] - (width - CORE) // 2)
        hi = min(len(seq), starts[-1] + CORE + (width - CORE) // 2)
        for k in range(int(n_shuffle)):
            chunk = list(seq[lo:hi])
            rng.shuffle(chunk)
            alt = seq[:lo] + "".join(chunk) + seq[hi:]
            wins += [_window(alt, s, width) for s in starts]
        allP = model.score_windows(wins)
        P = allP[:len(starts)]
        null = (allP[len(starts):].reshape(int(n_shuffle), len(starts), nheads).max(axis=1)
                if n_shuffle else None)             # (n_shuffle, heads): best per copy
        # Rank of every head among the heads, per window. Sorted once per row instead
        # of compared pairwise: the same answer for a 168th of the work.
        order = np.argsort(P, axis=1, kind="stable")
        rank = np.empty_like(order)
        rank[np.arange(len(starts))[:, None], order] = np.arange(nheads)[None, :]
        per_region[reg] = (np.asarray(starts), P, rank / float(max(1, nheads - 1)), null)

    out = []
    for r in table:
        col = model.idx.get(r["rbp"].upper())
        if col is None:
            continue
        row = dict(r)
        got = per_region.get(r["region"])
        if got is None:
            row.update(tested=False, raw=None, specificity=None, at=None, vs_shuffle=None,
                       bound=False)
        else:
            starts, P, spec, null = got
            i = int(np.argmax(P[:, col]))
            raw, sp = float(P[i, col]), float(spec[i, col])
            beats = float((null[:, col] < raw).mean()) if null is not None else 1.0
            row.update(tested=True, raw=round(raw, 4), specificity=round(sp, 4),
                       at=int(starts[i]) + CORE // 2, vs_shuffle=round(beats, 3),
                       bound=bool(raw >= RAW_FLOOR and sp >= BOUND_RANK
                                  and beats >= BEATS_SHUFFLES))
        out.append(row)
    return out

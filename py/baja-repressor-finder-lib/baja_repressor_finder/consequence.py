"""Does the exon destroy the message or change the protein?

The reading frame decides it, so this needs sequence and annotation and no perturbation data.
An exon whose length is not a multiple of three, or which puts a stop inside itself, sends the
message to decay; one that inserts in frame changes the protein; one that lands in a UTR or past
the stop codon changes no protein, and says so rather than being forced into either answer. Because one base of boundary
error flips that, the verdict is summed over the boundaries BajaSplice scores, weighted, and
reported as a probability rather than a label.
"""
from __future__ import annotations
import os
from collections import defaultdict

from .genome import CODON, rc

__all__ = ["classify", "one_transcript"]

def one_transcript(d, chrom, start, end, G):
    """The verdict in one host transcript, or None if the exon does not sit in one of its introns."""
    ex = sorted(d["exon"])
    plus = d["strand"] == "+"
    k = next((i for i in range(len(ex) - 1) if ex[i][1] < start and end < ex[i + 1][0]), None)
    if k is None:
        return None
    order = ex if plus else ex[::-1]
    try:
        parts = [G(chrom, a, b) if plus else rc(G(chrom, a, b)) for a, b in order]
        new = G(chrom, start, end) if plus else rc(G(chrom, start, end))
    except Exception:
        return None
    if not new or any(not q for q in parts):
        return None
    at = k + 1 if plus else len(ex) - 1 - k
    cds0 = d["CDS"][0][0] if plus else d["CDS"][-1][1]
    offset, found = 0, False
    for (a, b), q in zip(order, parts):
        if a <= cds0 <= b:
            offset += (cds0 - a) if plus else (b - cds0)
            found = True
            break
        offset += len(q)
    if not found:
        return None

    def protein(m, off):
        out = []
        for j in range(off, len(m) - 2, 3):
            aa = CODON.get(m[j:j + 3].decode(), "X")
            if aa == "*":
                return "".join(out)
            out.append(aa)
        return "".join(out)

    # THE START CODON MOVES WITH A 5'UTR INSERTION. The offset above is where the start codon
    # sits in the transcript WITHOUT the cassette. An exon landing ahead of the start codon
    # pushes that codon downstream by its own length, so translating the included transcript
    # from the unshifted offset reads the wrong frame and reports a frameshift that is not
    # there. Such an exon is in the 5'UTR and changes no protein at all.
    seam = sum(len(q) for q in parts[:at])
    with_ = protein(b"".join(parts[:at] + [new] + parts[at:]),
                    offset + (len(new) if seam <= offset else 0))
    without = protein(b"".join(parts), offset)
    if not without:
        return None
    # THE PLAIN TEST FIRST, BECAUSE IT NEEDS NO ARITHMETIC. If the included protein IS the
    # reference protein, the exon changed nothing, whatever the bookkeeping says: it sits in a
    # UTR, or past the stop codon, where GENCODE's CDS bounds are a codon or two from where the
    # translation actually ends. This has to precede the length test below, since an exon of
    # non-multiple-of-three length shifts no frame when it lands outside the coding sequence.
    if with_ == without:
        return "no_change"
    if len(new) % 3:
        return "repressor"                      # frameshift, stop downstream
    pre = os.path.commonprefix([with_, without])
    if len(with_) < 0.9 * len(without) and len(pre) < 0.9 * len(without):
        return "repressor"                      # stop inside the exon
    if len(with_) >= len(without):
        return "switch"                         # in-frame insertion
    return "repressor"

def classify(chrom, start, end, hosts, G, pairs=None, max_tx=12):
    """Verdict, its probability, and the whole distribution.

    hosts: transcript records that contain the exon in one of their introns.
    pairs: (acceptor shift, donor shift, weight) from boundaries.candidates, or None to take the
    coordinates as given.
    """
    pairs = pairs or [(0, 0, 1.0)]
    base_a, base_d = pairs[0][0], pairs[0][1]
    weight = defaultdict(float)
    for dx, dy, w in pairs:
        s_adj, e_adj = start + (dx - base_a), end + (dy - base_d)
        seen = [v for d in hosts[:max_tx]
                if (v := one_transcript(d, chrom, s_adj, e_adj, G)) is not None]
        if not seen:
            continue
        for v in set(seen):
            weight[v] += w * seen.count(v) / len(seen)
    if not weight:
        return "unclassifiable", 0.0, {}
    tot = sum(weight.values())
    dist = {k: v / tot for k, v in weight.items()}
    best = max(dist.items(), key=lambda kv: kv[1])
    return best[0], best[1], dist

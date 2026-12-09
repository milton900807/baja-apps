"""Features of a premature stop, shared by training and prediction.

Everything is read from the message around the stop, so the same function serves
a reporter construct in the training data and a patient variant on a track.
"""
from __future__ import annotations

STOPS = {"TAA": "UAA", "TAG": "UAG", "TGA": "UGA"}
CODON = {
    "TTT": "F", "TTC": "F", "TTA": "L", "TTG": "L", "CTT": "L", "CTC": "L", "CTA": "L", "CTG": "L",
    "ATT": "I", "ATC": "I", "ATA": "I", "ATG": "M", "GTT": "V", "GTC": "V", "GTA": "V", "GTG": "V",
    "TCT": "S", "TCC": "S", "TCA": "S", "TCG": "S", "CCT": "P", "CCC": "P", "CCA": "P", "CCG": "P",
    "ACT": "T", "ACC": "T", "ACA": "T", "ACG": "T", "GCT": "A", "GCC": "A", "GCA": "A", "GCG": "A",
    "TAT": "Y", "TAC": "Y", "CAT": "H", "CAC": "H", "CAA": "Q", "CAG": "Q", "AAT": "N", "AAC": "N",
    "AAA": "K", "AAG": "K", "GAT": "D", "GAC": "D", "GAA": "E", "GAG": "E", "TGT": "C", "TGC": "C",
    "TGG": "W", "CGT": "R", "CGC": "R", "CGA": "R", "CGG": "R", "AGT": "S", "AGC": "S", "AGA": "R",
    "AGG": "R", "GGT": "G", "GGC": "G", "GGA": "G", "GGG": "G",
}
AAS = "ACDEFGHIKLMNPQRSTVWY"
ATG_CAP = 150          # a downstream start further than this is scored as "none in reach"


def first_stop(seq: str, start: int = 0) -> int:
    """Offset of the first in-frame stop codon at or after `start`, or -1."""
    for i in range(start, len(seq) - 2, 3):
        if seq[i:i + 3] in STOPS:
            return i
    return -1


def context(seq: str, stop: int) -> dict:
    """Sequence context of the stop codon at `stop` in `seq` (DNA letters, upper case).

    stop_*      which of the three stop codons it is
    plus4_*     the base straight after it, which sets how well termination is read
    m1_*        the amino acid before it, which sets how fast the peptide is released
    next_atg    distance to the next ATG downstream in any frame, where a ribosome
                that terminated early could start again; capped, and the cap means none
    next_kozak  how good a start that ATG is: purine at -3 and G at +4, 0 to 2
    """
    seq = seq.upper().replace("U", "T")
    f = {}
    kind = STOPS.get(seq[stop:stop + 3], "")
    for s in ("UAA", "UAG", "UGA"):
        f["stop_" + s] = int(kind == s)
    p4 = seq[stop + 3:stop + 4]
    for b in "ACGT":
        f["plus4_" + b] = int(p4 == b)
    aa = CODON.get(seq[stop - 3:stop], "") if stop >= 3 else ""
    for a in AAS:
        f["m1_" + a] = int(aa == a)
    j = seq.find("ATG", stop + 3)
    if j < 0 or j - stop > ATG_CAP:
        f["next_atg"], f["next_kozak"] = ATG_CAP, 0
    else:
        f["next_atg"] = j - stop
        f["next_kozak"] = int(seq[j - 3:j - 2] in ("A", "G")) + int(seq[j + 3:j + 4] == "G")
    return f


CONTEXT_FEATS = (["stop_UAA", "stop_UAG", "stop_UGA"] + ["plus4_" + b for b in "ACGT"]
                 + ["m1_" + a for a in AAS] + ["next_atg", "next_kozak"])
STOP_FEATS = ["stop_UAA", "stop_UAG", "stop_UGA"]

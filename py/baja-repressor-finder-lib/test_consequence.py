"""Verdicts on hand-built transcripts, so the cases can be checked without a genome.

The 5'UTR case is the one that was wrong: the start codon moves with an exon inserted ahead of
it, and translating the included transcript from the unshifted offset read the wrong frame and
called a frameshift that was not there.

    python3 test_consequence.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from baja_repressor_finder.consequence import one_transcript

# A plus-strand gene on a toy chromosome. Exon 1 is pure 5'UTR; the CDS opens in exon 2.
#   exon1 1-30     intron 31-60     exon2 61-150    intron 151-200    exon3 201-290
SEQ = {}

def put(lo, hi, s):
    assert len(s) == hi - lo + 1, (lo, hi, len(s))
    SEQ[(lo, hi)] = s.encode()

put(1, 30,    'ACGTACGTACGTACGTACGTACGTACGTAC')                     # 5'UTR
put(61, 150,  'ATG' + 'GCT'*28 + 'AAA')                              # start codon + 28 Ala
put(201, 290, 'GCT'*29 + 'TAA')                                      # more Ala, then the stop
# cassettes, each in an intron
put(35, 55,   'GCAGCAGCAGCAGCAGCAGCA')          # 21 nt, in frame, into the 5'UTR
put(35, 54,   'GCAGCAGCAGCAGCAGCAGC')           # 20 nt, NOT a multiple of 3, into the 5'UTR
put(170, 190, 'GCAGCAGCAGCAGCAGCAGCA')          # 21 nt, in frame, into the CDS
put(170, 189, 'GCAGCAGCAGCAGCAGCAGC')           # 20 nt, frameshift, into the CDS
put(170, 181, 'GCAGCATAAGCA')               # 12 nt, in frame but carries a stop, into the CDS

def G(chrom, a, b):
    if (a, b) in SEQ:
        return SEQ[(a, b)]
    raise KeyError((chrom, a, b))

TX = {'gene': 'TOY', 'chrom': 'chrT', 'strand': '+',
      'exon': [(1, 30), (61, 150), (201, 290)],
      'CDS':  [(61, 150), (201, 290)]}

CASES = [
    ((35, 55),  'no_change', "in-frame exon in the 5'UTR: no protein change"),
    ((35, 54),  'no_change', "non-multiple-of-three exon in the 5'UTR: still no protein change, "
                             "because the start codon moves with it"),
    ((170, 190), 'switch',    'in-frame exon inside the CDS: a peptide goes in'),
    ((170, 189), 'repressor', 'frameshifting exon inside the CDS'),
    ((170, 181), 'repressor', 'exon carrying a stop inside the CDS'),
]

def main():
    bad = 0
    for (s, e), want, why in CASES:
        got = one_transcript(TX, 'chrT', s, e, G)
        ok = got == want
        bad += not ok
        print(f"  {'ok  ' if ok else 'FAIL'}  {s}-{e} ({e-s+1:>2} nt)  want {want:<10} got {got!s:<12} {why}")
    print(('all verdicts correct' if not bad else f'{bad} verdict(s) wrong'))
    return 1 if bad else 0

if __name__ == '__main__':
    sys.exit(main())

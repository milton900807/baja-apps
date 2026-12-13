"""Reading the genome and the annotation, once per run."""
from __future__ import annotations
import gzip, re, subprocess
from collections import defaultdict

__all__ = ["CODON", "rc", "transcripts", "Genome"]

COMP = bytes.maketrans(b"ACGTN", b"TGCAN")
rc = lambda s: s.translate(COMP)[::-1]
CODON = {a + b + c: aa for (a, b, c), aa in
         zip([(x, y, z) for x in "TCAG" for y in "TCAG" for z in "TCAG"],
             "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG")}

def transcripts(gtf):
    """Protein-coding transcripts with their exons and CDS, plus intron spans per chromosome."""
    T = {}
    with gzip.open(gtf, "rt") as fh:
        for ln in fh:
            if ln[0] == "#":
                continue
            f = ln.split("\t", 9)
            if f[2] not in ("exon", "CDS") or 'transcript_type "protein_coding"' not in f[8]:
                continue
            t = f[8][f[8].index('transcript_id "') + 15:]
            t = t[:t.index('"')]
            d = T.setdefault(t, {"gene": re.search(r'gene_name "([^"]+)"', f[8]).group(1),
                                 "chrom": f[0], "strand": f[6], "exon": [], "CDS": []})
            d[f[2]].append((int(f[3]), int(f[4])))
    introns = defaultdict(list)
    for t, d in T.items():
        if not d["CDS"] or len(d["exon"]) < 2:
            continue
        d["exon"].sort(); d["CDS"].sort()
        for a, b in zip(d["exon"], d["exon"][1:]):
            introns[d["chrom"]].append((a[1] + 1, b[0] - 1, t))
    return T, introns

class Genome:
    """Whole chromosomes held for the ones a run touches, read in one pass over the FASTA."""

    def __init__(self, fasta, chroms):
        self.seq = {}
        want = set(chroms)
        parts, name, keep = [], None, False
        p = subprocess.Popen(["zcat", fasta], stdout=subprocess.PIPE, bufsize=1 << 24)
        for ln in p.stdout:
            if ln[:1] == b">":
                if keep and name in want:
                    self.seq[name] = b"".join(parts).upper()
                    want.discard(name)
                    if not want:
                        break
                name = ln[1:].split()[0].decode()
                parts, keep = [], name in want
            elif keep:
                parts.append(ln[:-1])
        if keep and name in want and parts:
            self.seq[name] = b"".join(parts).upper()
        p.kill()

    def __call__(self, chrom, start, end):
        g = self.seq.get(chrom)
        if g is None:
            raise KeyError(chrom)
        return g[start - 1:end]

    def window(self, chrom, start, end, pad, strand="+"):
        q = self(chrom, start - pad, end + pad)
        return (q if strand == "+" else rc(q)).decode()

"""A VCF THAT IS NOT TAB-SEPARATED LOADED NOTHING AND SAID NOTHING.

    python3 tools/test/vcf-line-separator.py

py/bio/lj-phased-vcf.py split every data line on "\\t" and dropped anything with fewer than
8 columns. A file whose columns are separated by spaces therefore produced one field per
line, every line was dropped, and the caller got an empty list: the layer did not appear and
nothing was printed or raised, which is indistinguishable from a file with no variants in
range. A CRLF file is NOT a second fault: the script reads in text mode, so universal
newlines has already turned CRLF into \\n before the parser sees a line. The assertions
below pin that down rather than claiming a fix, because the reported file is CRLF and
the obvious guess about it is wrong.

The functions are loaded out of the real script, with the works harness and its params cut
off, so these assertions run the shipped code rather than a copy of it.
"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', '..', 'py', 'bio', 'lj-phased-vcf.py')

text = open(SRC, encoding='utf-8').read()
cut = text.index('# Main logic: try tabix')
head = '\n'.join(l for l in text[:cut].split('\n')
                 if not l.startswith('from ion') and 'works.param' not in l)
head = ("original_file='/x'\nchrom='chr1'\nstartIndex=0\nendIndex=0\nstrand_param='1'\n" + head)
G = {}
_stdout = sys.stdout
sys.stdout = open(os.devnull, 'w')
exec(compile(head, 'lj-phased-vcf', 'exec'), G)
sys.stdout = _stdout

fails = 0


def ok(cond, msg):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + msg)
    if not cond:
        fails += 1


HEADER = ['##fileformat=VCFv4.2', '#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT s1']
ROWS = [['chr1', '100', '.', 'C', 'T', '.', 'PASS', 'DP=10', 'GT:DP', '0|1:10'],
        ['chr1', '200', '.', 'G', 'A', '.', 'PASS', 'DP=20', 'GT:DP', '1|1:20']]


def write(sep, eol):
    fd, p = tempfile.mkstemp(suffix='.vcf')
    os.close(fd)
    lines = [HEADER[0], HEADER[1].replace(' ', sep)] + [sep.join(r) for r in ROWS]
    with open(p, 'w', newline='', encoding='utf-8') as fh:
        fh.write(eol.join(lines) + eol)
    return p


def parse(path, chrom='chr1', lo=1, hi=1000):
    out = sys.stdout
    sys.stdout = open(os.devnull, 'w')
    try:
        rows = G['stream_parse_vcf'](path, chrom, lo, hi, 0)
    finally:
        sys.stdout.close()
        sys.stdout = out
    return rows, dict(G['PARSE_NOTES'])


print('a proper tab-separated file is read, and nothing about it is called odd')
rows, notes = parse(write('\t', '\n'))
ok(len(rows) == 2, 'both records kept: %d' % len(rows))
ok(notes['separatedBy'] == 'tab', 'reported as tab-separated: %s' % notes['separatedBy'])
ok(notes['whitespaceSeparatedLines'] == 0,
   'and no line is treated as the malformed kind, so a good file is never rewritten')

print('a space-separated file is read, and IS called odd')
# The reported file: 32 data lines, every one of them space-separated.
rows, notes = parse(write(' ', '\n'))
ok(len(rows) == 2, 'both records kept rather than silently dropped: %d' % len(rows))
ok(notes['whitespaceSeparatedLines'] == 2 and notes['separatedBy'] == 'whitespace',
   'and the file is reported as malformed, not quietly accepted: %s' % notes['separatedBy'])

print('CRLF is already handled by text-mode reading, and this pins that down')
rows, notes = parse(write('\t', '\r\n'))
ok(len(rows) == 2, 'both records kept: %d' % len(rows))
# THE WHOLE RECORD, NOT THE GENOTYPE. A stray \r rides on the last column, which is the
# sample, and within it on the LAST FORMAT field -- DP here, AD in the file that was
# reported. Checking the genotype passed whether or not the \r was stripped, because GT is
# first in FORMAT and never the field that carries it.
def every_string(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, dict):
        for x in v.values():
            yield from every_string(x)
    elif isinstance(v, (list, tuple)):
        for x in v:
            yield from every_string(x)

dirty = [s for r in rows for s in every_string(r) if '\r' in s]
ok(not dirty, 'no carriage return anywhere in either record: %r' % dirty)
gts = [str((r.get('phase') or {}).get('gt', '')) for r in rows]
ok(gts and gts[0] == '0|1', 'and the genotype is still what the file says: %r' % gts[0])

print('an empty answer always says why it is empty')
rows, notes = parse(write('\t', '\n'), chrom='chr9')
ok(len(rows) == 0 and notes['skippedWrongChromosome'] == 2,
   'wrong chromosome is counted, not just absent: %r' % notes['skippedWrongChromosome'])
rows, notes = parse(write('\t', '\n'), lo=900, hi=1000)
ok(len(rows) == 0 and notes['skippedOutOfRange'] == 2,
   'and so is out of range: %r' % notes['skippedOutOfRange'])
ok(notes['dataLines'] == 2,
   'with the number of data lines the file actually had: %r' % notes['dataLines'])

print('the chromosomes the file holds are reported, not just the ones that matched')
# The half a reader acts on: "nothing is on chr11" is not actionable, "the file has chr16,
# chr3, chrX" is. Asserted here because this is the only place that collects them.
fd, p2 = tempfile.mkstemp(suffix='.vcf')
os.close(p2 and fd or fd)
with open(p2, 'w', newline='', encoding='utf-8') as fh:
    fh.write(HEADER[0] + '\n' + HEADER[1].replace(' ', '\t') + '\n')
    for c in ('chr16', 'chr3', 'chrX', 'chr16'):
        fh.write('\t'.join([c, '100', '.', 'C', 'T', '.', 'PASS', 'DP=10', 'GT:DP', '0|1:10']) + '\n')
rows, notes = parse(p2, chrom='chr11')
ok(notes['chromosomes'] == ['chr16', 'chr3', 'chrX'],
   'every chromosome in the file, once each, in the order seen: %r' % (notes['chromosomes'],))
ok(len(rows) == 0 and notes['skippedWrongChromosome'] == 4,
   'while none of them matched the track asked for: %r' % notes['skippedWrongChromosome'])

print('a line too short to be a record is counted, not ignored')
fd, p = tempfile.mkstemp(suffix='.vcf')
os.close(fd)
open(p, 'w').write(HEADER[0] + '\n' + HEADER[1] + '\nchr1\t100\t.\n')
rows, notes = parse(p)
ok(notes['unparseableLines'] == 1, 'counted: %r' % notes['unparseableLines'])

print(('\n%d FAILED' % fails) if fails else '\nall assertions passed')
sys.exit(1 if fails else 0)

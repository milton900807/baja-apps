function (notes, chrAsked, count) {

    // WHY A VCF LOAD CAME BACK WITH THE NUMBER IT DID, IN ONE SENTENCE, IN ONE PLACE.
    //
    //   const why = await exec('baja/data/vcf-load-note.js', r && r.notes, chr, count);
    //   graph.setMessage(' Loaded ' + count + (why ? '. ' + why + '. ' : ''));
    //
    // "Loaded 0" was the whole report. Zero has several causes that look identical from
    // there: no variant on this track's chromosome, none inside the range in view, a file
    // that is not tab-separated so no line parsed at all, or no records in the file. The
    // first of those is what actually happened in the case this was written for, and the
    // half a reader acts on is not that nothing matched chr11, it is that the file holds
    // chr16, chr3 and chrX.
    //
    // py/bio/lj-phased-vcf.py counts all of this as it parses and resolves it alongside the
    // results. Everything here is a reading of those counts; nothing is recounted, because a
    // second count is a second answer waiting to disagree with the first.
    //
    // Returns '' when there is nothing worth saying, so a caller can append it blind.

    const n = notes && typeof notes === 'object' ? notes : null;
    if (!n) return '';

    const num = (v) => { const x = Number(v); return isFinite(x) ? x : 0; };
    const plural = (k, one, many) => num(k) + ' ' + (num(k) === 1 ? one : (many || (one + 's')));

    const bits = [];

    // Said whether or not anything loaded: the file is malformed either way, and a reader
    // who is told only when it fails will keep making files like it.
    if (num(n.whitespaceSeparatedLines)) {
        bits.push('the columns are separated by spaces, not tabs, so this is not a valid VCF '
            + '(read anyway, but other tools will reject it)');
    }
    if (num(n.unparseableLines)) {
        bits.push(plural(n.unparseableLines, 'line') + ' had too few columns to be a record');
    }

    if (!num(count)) {
        const have = Array.isArray(n.chromosomes) ? n.chromosomes.filter(Boolean) : [];
        if (!num(n.dataLines)) {
            bits.push('the file has no records at all');
        } else if (num(n.skippedWrongChromosome) && !num(n.skippedOutOfRange)) {
            bits.push('none of ' + plural(n.dataLines, 'record') + ' is on ' + (chrAsked || 'this chromosome')
                + (have.length ? '; the file has ' + have.join(', ') : ''));
        } else if (num(n.skippedOutOfRange)) {
            bits.push(plural(n.skippedOutOfRange, 'record') + ' on ' + (chrAsked || 'this chromosome')
                + ' fell outside the range in view, so widen it or clear the selection');
        }
    }

    return bits.join('; ');
}

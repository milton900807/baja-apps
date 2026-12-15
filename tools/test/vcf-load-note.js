// "LOADED 0" WAS THE WHOLE REPORT.
//
//     node tools/test/vcf-load-note.js
//
// A VCF loaded onto a chr11 track reported "Loaded 0" and nothing else. The file was fine
// and tab-separation was not the problem that time: it held chr16, chr3 and chrX, and the
// track was chr11. Finding that out meant reading a browser console log. Zero has several
// causes that look identical from the message, and the half a reader acts on is not that
// nothing matched chr11, it is what the file does hold.
//
// baja/data/vcf-load-note.js turns the parser's own counts into that sentence, in one place,
// for both the track-first flow (my-data.js) and the file-first flow (fb.js).
const fs = require('fs');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const core = fs.readFileSync('lib/core.js', 'utf8');

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

// core.js runs at module scope and reads window.env, so the globals it expects are stubbed
// before it does. Nothing below touches them; this module is pure arithmetic over the
// parser's counts.
global.window = global.window || { env: { apiUrl: 'http://x' }, location: { href: 'http://x' } };
global.document = global.document || { addEventListener: () => { }, getElementById: () => null };

const load = (f) => new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(f, 'utf8') + ')');

(async () => {
    const note = await load('baja/data/vcf-load-note.js')(null, null);

    // The counts the parser actually resolved for the reported file, copied from its output.
    const REPORTED = {
        dataLines: 32, separatedBy: 'whitespace', whitespaceSeparatedLines: 32,
        unparseableLines: 0, chromosomes: ['chr16', 'chr3', 'chrX'],
        skippedWrongChromosome: 32, skippedOutOfRange: 0, kept: 0
    };

    console.log('the case that was reported');
    let s = await note(REPORTED, 'chr11', 0);
    ok(/none of 32 records is on chr11/.test(s), 'says nothing matched the track: ' + s);
    ok(/the file has chr16, chr3, chrX/.test(s),
        'and says what the file DOES hold, which is the part a reader acts on');

    console.log('a file that is not tab separated says so whether or not anything loaded');
    s = await note(REPORTED, 'chr11', 0);
    ok(/separated by spaces, not tabs/.test(s), 'when nothing loaded');
    s = await note(Object.assign({}, REPORTED, { kept: 11, skippedWrongChromosome: 21 }), 'chr16', 11);
    ok(/separated by spaces, not tabs/.test(s),
        'and when plenty did, because a reader told only on failure keeps making such files');
    ok(!/none of/.test(s), 'but a successful load is not told that nothing matched');

    console.log('the other reasons a load can be empty are told apart');
    s = await note({ dataLines: 32, chromosomes: ['chr11'], skippedWrongChromosome: 0, skippedOutOfRange: 32 }, 'chr11', 0);
    ok(/fell outside the range in view/.test(s) && !/none of/.test(s),
        'right chromosome, wrong window: ' + s);
    s = await note({ dataLines: 0, chromosomes: [], skippedWrongChromosome: 0, skippedOutOfRange: 0 }, 'chr11', 0);
    ok(/no records at all/.test(s), 'an empty file: ' + s);

    console.log('and it says nothing when there is nothing to say');
    s = await note({ dataLines: 5, separatedBy: 'tab', whitespaceSeparatedLines: 0, unparseableLines: 0,
                     chromosomes: ['chr11'], skippedWrongChromosome: 0, skippedOutOfRange: 0, kept: 5 }, 'chr11', 5);
    ok(s === '', 'a clean full load adds no noise: ' + JSON.stringify(s));
    ok((await note(null, 'chr11', 0)) === '', 'and no notes at all is not an error');

    console.log('both flows ask for it, rather than one of them keeping its own wording');
    const md = fs.readFileSync('baja/data/my-data.js', 'utf8');
    const fb = fs.readFileSync('manchester/fb.js', 'utf8');
    const av = fs.readFileSync('baja/data/apply-vcf-to-track.js', 'utf8');
    ok(/vcf-load-note\.js/.test(md), 'my-data.js (track-first, the reported path) asks for it');
    ok(/vcf-load-note\.js/.test(av), 'apply-vcf-to-track.js asks for it');
    // Not the word onNote, which fb.js never writes: that it passes a 7th argument to the
    // apply module AND puts what comes back into the message it shows.
    const call = fb.slice(fb.indexOf("apply-vcf-to-track.js'"));
    ok(/t\.strand,\s*\n\s*\(why\)\s*=>/.test(call),
        'fb.js (file-first) hands apply-vcf-to-track.js somewhere to report to');
    ok(/whys\.join/.test(fb), 'and puts what comes back into the message it shows');
    ok(!/Loaded " \+ \(r\?\.results\?\.length \?\? 0\)\)/.test(md),
        'and the bare "Loaded N" message is gone from my-data.js');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall assertions passed');
    process.exit(fails ? 1 : 0);
})();

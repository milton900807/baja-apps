// A MAPPED SEQUENCE IS WORTH LOOKING AT.
//
//     node tools/test/paste-sequence-zoom.js
//
// Mapping reported where the sequence landed, in genomic coordinates, and left the finding
// of it to whoever read the number. On a 64 kb track at a zoom that fits the gene, an
// 18-mer is a fraction of a pixel: the message said "@77534413" and the screen showed
// nothing new. The point of mapping a sequence is to look at where it mapped.
//
// One hit goes straight there. More than one is a choice nobody can make from a sentence,
// so it is offered -- and the thing that must not happen is picking the first silently,
// which moves the view somewhere unexplained and hides the other hits entirely.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const src = fs.readFileSync('baja/manchester/menu/paste-sequence-map.js', 'utf8');

// ---- IT GOES THERE AT ALL ----------------------------------------------------------------
ok(/await zoomToPlaced\(placed\)/.test(src),
    'a successful map moves the view rather than only reporting a coordinate');
const iReport = src.indexOf("graph.setResultMessage(' Mapped '");
const iZoom = src.indexOf('await zoomToPlaced(placed)');
ok(iReport > 0 && iZoom > iReport,
    'after the message, so what happened is on screen before the view moves');

// ---- ONE HIT, NO QUESTION ------------------------------------------------------------------
ok(/if \(hits\.length === 1\) \{ await goToPlaced\(hits\[0\]\); return; \}/.test(src),
    'a single hit goes straight there with nothing to answer');

// ---- MORE THAN ONE IS OFFERED, NOT GUESSED ---------------------------------------------------
ok(/showSideMenu\(\[/.test(src.slice(src.indexOf('const zoomToPlaced'))),
    'several hits raise a list to pick from');
const zoomFn = src.slice(src.indexOf('const zoomToPlaced'), src.indexOf('const ED_LADDER'));
ok(/hits\.map\(\(p, i\) =>/.test(zoomFn), 'with a row per hit, not a summary');
// What separates two hits is what the row has to carry, or the choice cannot be made.
ok(/mismatch/.test(zoomFn) && /orientation/.test(zoomFn) && /matchStart/.test(zoomFn),
    'each row says the track, the mismatches, the orientation and the position');

// ---- THE FALLBACK IS THE HONEST ONE ----------------------------------------------------------
// With no menu to offer, going to the best hit beats going nowhere, because the message
// already named every place it landed.
ok(/await goToPlaced\(hits\[0\]\);[\s\S]{0,80}\}/.test(zoomFn.slice(zoomFn.indexOf('catch (e) {'))),
    'and with no menu available it still goes somewhere rather than nowhere');

// ---- FRAMED BY THE EDITOR'S OWN FRAMING --------------------------------------------------------
// frameRange waits out a running animation, frames a readable number of bases however short
// the target, and keeps the track's y range. A second implementation lands somewhere subtly
// different, which is the kind of difference nobody reports and everybody notices.
const goFn = src.slice(src.indexOf('const goToPlaced'), src.indexOf('const zoomToPlaced'));
ok(/editor-capabilities\.js/.test(goFn) && /CAP\.frameRange\(p\.track, lo, hi\)/.test(goFn),
    'the view is moved by frameRange, not by arithmetic worked out here');
ok(!/zoomRect\(/.test(goFn), 'and nothing here calls zoomRect directly');
ok(/Math\.min\(\+c\.xi/.test(goFn) && /Math\.max\(\+c\.xi/.test(goFn),
    'the span is ordered before framing, so a hit stored high-to-low still frames');
ok(/graph\.selectedTrack = p\.track/.test(goFn),
    'and the track it landed on is selected, so the next operation means that one');

// ---- A HIT WITH NO COORDINATES IS NOT A PLACE ----------------------------------------------------
ok(/if \(!isFinite\(lo\) \|\| !isFinite\(hi\)\) return false;/.test(goFn),
    'a hit without coordinates moves nothing rather than framing NaN');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);

// WHEN A TRACK IS PRUNED, THE MESSAGE SAYS WHICH CHECK FAILED AND ON WHAT.
//
//     node tools/test/invalid-track-report.js
//
// Production printed this twice while a file loaded:
//
//     [track] removing invalid track (NaN/zero coordinates or dimensions): undefined_
//     [track] removing invalid track (NaN/zero coordinates or dimensions): undefined
//
// Two tracks went away and the message said nothing about which ones or why. A track whose
// name is undefined is reported by its undefined name, and the parenthesis lists three
// possible causes without saying which it was: a half-built track pruned before its grid is
// attached reads exactly like a real track with broken coordinates, and those want opposite
// fixes.
//
// whyTrackInvalid is run here rather than described, because the thing that can be wrong
// about it is which branch it takes.
const fs = require('fs');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const core = fs.readFileSync('lib/core.js', 'utf8');

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

// The two methods, lifted out of the class body so they can be run without a canvas.
const src = fs.readFileSync('flexigraph/gene.js', 'utf8');
const a = src.indexOf('            whyTrackInvalid(t) {');
const b = src.indexOf('\n            }\n', a) + '\n            }\n'.length;
const body = src.slice(a, b).replace(/^\s*whyTrackInvalid\(t\) \{/, 'function whyTrackInvalid(t) {');
// A plain Function, not an async one: an AsyncFunction returns a promise, and the
// method itself is synchronous.
const whyTrackInvalid = new Function('return (' + body.trim() + ')')();

const grid = (over) => Object.assign({ xi: 0, width: 800, height: 120 }, over || {});
const track = (over) => Object.assign({ name: 'T', xi: 100, xf: 900, tgraph: grid() }, over || {});

(async () => {
    ok(whyTrackInvalid(track()) === null, 'a good track is valid');

    // ---- each branch names itself -------------------------------------------------------
    const why = (t) => '' + whyTrackInvalid(t);
    ok((why(null)).indexOf('no track object') >= 0, 'no object says so');
    ok((why(track({ xi: NaN }))).indexOf('xi/xf are not finite') >= 0,
       'NaN coordinates say which, and print them');
    ok((why(track({ xi: NaN }))).indexOf('xi=NaN') >= 0, 'with the values in the message');
    ok((why(track({ xi: 900, xf: 900 }))).indexOf('width is 0') >= 0,
       'a zero width says it is zero rather than listing three causes');

    // THE ONE THAT MATTERS: no grid yet is not the same as broken coordinates. A track
    // pruned before it is built wants the pruning moved, not the track repaired.
    ok((why(track({ tgraph: null }))).indexOf('no tgraph yet') >= 0,
       'a track with no grid is reported as possibly not built yet, not as broken');
    ok((why(track({ tgraph: null }))).indexOf('may simply not be built') >= 0,
       'and says so in as many words');

    ok((why(track({ tgraph: grid({ width: 0 }) }))).indexOf('grid xi/width') >= 0,
       'a zero-width grid is told apart from a zero-width track');
    ok((why(track({ tgraph: grid({ height: 0 }) }))).indexOf('grid height is 0') >= 0,
       'and a flat grid from both');

    // ---- isValidTrack still answers yes or no, through the same rule ----------------------
    ok(/isValidTrack\(t\) \{\s*return this\.whyTrackInvalid\(t\) === null;/.test(src),
       'isValidTrack asks whyTrackInvalid rather than keeping a second copy of the checks');

    // ---- and the pruning prints what the object HOLDS, since the name is the problem -------
    ok(/removing invalid track "' \+ \(t && t\.name\)/.test(src),
       'the message quotes the name, so an empty one is visible as empty');
    ok(/'sequence', 'annotations', 'track_layers', 'oligos'/.test(src),
       'and lists what the object holds, which is what identifies it when it has no name');

    // ---- the responseType that warned on every load ----------------------------------------
    //
    // 'text/plain; charset=UTF-8' is a content type, not a responseType. The browser rejected
    // it, warned, and fell back to '', which returns text: it worked by accident and printed
    // a warning every time.
    ok(!/responseType = 'text\/plain/.test(core), 'GETXT no longer sets a content type as its responseType');
    ok(/xhr\.responseType = 'text';/.test(core), 'and asks for text, which is what it reads');

    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    process.exit(fails ? 1 : 0);
})();

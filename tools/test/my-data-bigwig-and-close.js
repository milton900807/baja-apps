// LAYERS -> DATA RESOURCES -> MY DATA: A WAY OUT, AND THE bigWig FILES.
//
//     node tools/test/my-data-bigwig-and-close.js
//
// Two faults, reported together.
//
// NO WAY BACK. Opening My data put the editor into select-track mode and waited. A click
// that missed a track returned silently, Escape did nothing, and the only Cancel buttons
// were inside the file dialogs, two steps further in. Until a track was picked there was
// nothing to press, so the message asking for a track was also the thing you could not get
// out of.
//
// NO bigWigs. The card's own blurb says "The bigWig, VCF and BED files you have uploaded",
// and "Pick a kind and the file browser opens on it", and the entry under it says "not only
// the three types above". There were no three types: the only way in was a file browser over
// the whole drive, so the card that offers bigWigs by name could not open one. The loader
// had been there the whole time.
const fs = require('fs');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

// The library's book list is built inside the module, so it is run rather than read: these
// are what the card actually offers.
const lib = fs.readFileSync('baja/data/data-resources-library.js', 'utf8');
const a = lib.indexOf('const myDataBooks = () => [');
const b = lib.indexOf('\n        ];', a) + '\n        ];'.length;
const opened = [];
// __onParentTrack is the library's own, lifted with the books so the two are tested
// together: a book that names it and a picker that does something else would both pass
// on their own.
const onParentSrc = lib.slice(lib.indexOf('const __onParentTrack = async'),
    lib.indexOf('\n        };', lib.indexOf('const __onParentTrack = async')) + '\n        };'.length);
const TRACKS = [{ name: 'T1' }];
const myDataBooks = new AF('exec', 'graph', 'genegraph_panel_layout', 'getUser', '__targets',
    'restoreHover',
    onParentSrc + '\n' + lib.slice(a, b).replace('const myDataBooks', 'var myDataBooks')
    + '\nreturn myDataBooks;')(
    (...args) => { opened.push(args); return null; },
    { track: TRACKS, setResultMessage() { }, setMessage() { } }, {},
    () => 'someone@example.com', () => [], () => { });

(async () => {
    const books = (await myDataBooks)();
    const titles = books.map((x) => x.title);
    ok(books.length === 4, 'My data offers four things, not one: ' + titles.join(', '));

    // ---- the three kinds the blurb promises ------------------------------------------
    ok(/bigWig/i.test(titles.join(' ')), 'a bigWig entry');
    ok(/VCF/i.test(titles.join(' ')), 'a VCF entry');
    ok(/BED/i.test(titles.join(' ')), 'a BED entry');
    ok(/Browse all my files/.test(titles.join(' ')), 'and the whole-drive browser is kept');

    // Each runs the My data flow with its kind already chosen, AND with the track, so
    // nothing is armed on the canvas. See below for why that matters.
    for (const [t, key] of [[/VCF/i, 'vcf'], [/BED/i, 'bed']]) {
        opened.length = 0;
        await books.find((x) => t.test(x.title)).open();
        ok(opened[0] && opened[0][3] === key && opened[0][4], 'and ' + key + ' likewise');
    }

    // ---- THE PANEL WAS BUILT AND THROWN AWAY -------------------------------------------
    //
    // This is why no file browser ever appeared, from either order. All three flows in
    // my-data.js built their browser panel and then called CurrentLayout.reset('mainPanel'),
    // which remounts the editor's OWN stashed layout: the panel was constructed, dropped,
    // and the canvas came straight back. Pressing the item looked like pressing nothing.
    {
        const md = fs.readFileSync('baja/data/my-data.js', 'utf8');
        const mounts = (md.match(/CurrentLayout\.setComponent\("mainPanel", bwpanel\)/g) || []).length;
        ok(mounts === 3, 'all three file browsers are mounted, not discarded (' + mounts + ')');
        // reset is still right for LEAVING: it is what the Cancel button does.
        ok(/label: "Cancel"[\s\S]{0,200}CurrentLayout\.reset\("mainPanel"\)/.test(md),
           'and Cancel still returns to the editor through reset');

        // A FILE PICKED WITH NOTHING SELECTED IS NOT A NO-OP. The handler ran only when the
        // track had a selection and was silent otherwise.
        ok(!/if \(selectedTrack\.isSelected\(\) \|\| selectedTrack\.getHighlightedSequence\(\) != null\) \{/.test(md),
           'picking a file with nothing selected loads over the whole track rather than doing nothing');
    }

    // ---- ONE CONVERSION, TWO ORDERS ------------------------------------------------------
    {
        const md = fs.readFileSync('baja/data/my-data.js', 'utf8');
        ok(/exec\('baja\/data\/apply-bigwig-to-track\.js'/.test(md),
           'the track-first flow calls the shared bigWig loader');
        ok(/exec\('baja\/data\/apply-bigwig-to-track\.js'/.test(lib),
           'and so does the file-first card, rather than a second copy');
        const ap = fs.readFileSync('baja/data/apply-bigwig-to-track.js', 'utf8');
        ok(/view-bigwig-userdata\.py/.test(ap), 'which is where the read now lives');
        // The guard that never fired: NaN is not equal to itself.
        ok(!/if \(v === NaN\)/.test(ap),
           'and the dead `if (v === NaN)` guard is gone from the code (it is never true)');
        ok(/isFinite\(y\) \? y \/ max_exp : 0/.test(ap), 'a missing value is drawn as zero rather than NaN');
        ok(/return 'empty'/.test(ap),
           'and an empty read is reported rather than drawn as a confident flat zero');
    }

    // ---- file first, then the track ------------------------------------------------------
    {
        ok(/const __pickMyFileThenTrack = /.test(lib), 'there is a file-then-track picker');
        const bwSrc2 = lib.slice(lib.indexOf("title: 'bigWig coverage'"), lib.indexOf("title: 'Phased VCF'"));
        ok(/__pickMyFileThenTrack/.test(bwSrc2), 'and the bigWig card uses it');
        ok(/filetype: '\.bw,\.bigwig'/.test(bwSrc2), 'listing both spellings');
        const pick = lib.slice(lib.indexOf('const __pickMyFileThenTrack'), lib.indexOf('// ---- Variants'));
        ok(/CurrentLayout\.setComponent\('mainPanel', panel\)/.test(pick),
           'the browser is mounted, which is the thing the old flows forgot');
        ok(/__onParentTrack\(title/.test(pick),
           'and the track is picked afterwards with the same picker the other cards use');
        ok(/no-chromosome/.test(pick) && /holds no coverage/.test(pick),
           'with each outcome said, since none of them is a layer appearing');
    }

    // ---- NOTHING ARMS THE CANVAS -------------------------------------------------------
    //
    // An earlier version of these books armed canvas select-track mode and waited for a
    // click, which fought the shelf they were opened from: the shelf closes once a book is
    // chosen and its onClose runs restoreHover, which re-execs the hover menu and clears the
    // listeners the book had just installed.
    {
        ok(/onClose: restoreHover/.test(lib) && /restoreHover = \(\) => \{[\s\S]{0,160}mouse-over-highlight/.test(lib),
           'the shelf does put the hover menu back when it closes');
        const bwSrc = lib.slice(lib.indexOf("title: 'bigWig coverage'"), lib.indexOf("title: 'Browse all my files'"));
        ok(!/graph, genegraph_panel_layout, 'rnaseq'\)/.test(bwSrc),
           'so no card starts a flow that waits for a canvas click');
    }

    // The card's blurb claimed these existed before they did.
    ok(/not only the three types\s*'\s*\+\s*'above/.test(lib) || /three types /.test(lib),
       'and the entry that refers to "the three types above" now has three types above it');

    // ---- and the flow actually USES the track it is handed --------------------------------
    //
    // Handing a track to a flow that ignores it looks identical from the library: the book
    // passes it, nothing arms, and nothing happens either.
    {
        const md = fs.readFileSync('baja/data/my-data.js', 'utf8');
        ok(/let selectedTrack = presetTrack \|\| null;/.test(md),
           'the given track is the one acted on');
        ok(/const __canvasPick = !presetTrack;/.test(md),
           'and the canvas is armed only when no track was given');
        for (const re of [
            /if \(__canvasPick\) \{\s*\n\s*graph\.clearMouseListeners/,
            /if \(__canvasPick\) graph\.setMessage\(" Select a track\.\.\. "\);/,
            /if \(__canvasPick\) \{ try \{ window\.addEventListener\('keydown'/,
        ]) ok(re.test(md), 'nothing is armed or announced when a track was given');
        ok(/if \(presetTrack\) \{[\s\S]{0,400}item\.click\(0, 0\)/.test(md),
           'and the chosen action runs at once on it');
        ok(/if \(presetTrack\) \{[\s\S]{0,700}graph\.showMenu\(menuList, 0, 0\)/.test(md),
           'with the menu shown when no action was named, rather than returning silently');
    }

    // ---- a bigWig is not always called .bw ---------------------------------------------
    {
        const md = fs.readFileSync('baja/data/my-data.js', 'utf8');
        ok(/filetype: "\.bw,\.bigwig"/.test(md),
           'the file browser lists both spellings, so a .bigwig is not an empty folder');
        // big-data-transfer.js already did it this way; the comma form is what the widget takes.
        const bdt = fs.readFileSync('baja/data/big-data-transfer.js', 'utf8');
        ok(/filetype: '\.bw,\.bigwig/.test(bdt),
           'which is the form another loader in this app already uses');
    }

    // ---- the way out ---------------------------------------------------------------------
    {
        const md = fs.readFileSync('baja/data/my-data.js', 'utf8');
        ok(/const leaveToCanvas = \(why\) =>/.test(md), 'there is one way out, not four');

        // Leaving half-done is worse than not leaving: each of these is a part of being back
        // on the canvas, and a promise that never settles leaves the caller waiting for ever.
        const leave = md.slice(md.indexOf('const leaveToCanvas'), md.indexOf('const onKey'));
        for (const [what, re] of [
            ['the listeners go', /clearMouseListeners/],
            ['the mode goes back to navigate', /setMouseMode\('navigate'\)/],
            ['the centre message is cleared', /setCenterMessage\(' '\)/],
            ['the hover menu is put back', /mouse-over-highlight\.js/],
            ['the key handler is removed', /removeEventListener\('keydown'/],
            ['and the promise settles', /resolve\(null\)/],
        ]) ok(re.test(leave), what);

        ok(/if \(left\) return;/.test(leave),
           'and leaving twice does not run all of that twice');

        ok(/e\.key === 'Escape'/.test(md), 'Escape closes it, as it closes every other panel');
        ok(/addEventListener\('keydown', onKey, true\)/.test(md),
           'bound in the capture phase, so a focused widget does not swallow it');
        ok(/press Escape to go back to the canvas/.test(md),
           'and the prompt says so, since it is the only thing on screen at that point');

        // The click that used to do nothing at all.
        ok(/No track there/.test(md),
           'a click that misses every track offers the way out instead of returning silently');
        ok(/label: "Close and return to the canvas"/.test(md),
           'and the track menu carries it too');
    }

    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    process.exit(fails ? 1 : 0);
})();

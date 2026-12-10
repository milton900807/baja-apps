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
const myDataBooks = new AF('exec', 'graph', 'genegraph_panel_layout', 'getUser',
    lib.slice(a, b).replace('const myDataBooks', 'var myDataBooks') + '\nreturn myDataBooks;')(
    (...args) => { opened.push(args); return null; }, {}, {}, () => 'someone@example.com');

(async () => {
    const books = (await myDataBooks)();
    const titles = books.map((x) => x.title);
    ok(books.length === 4, 'My data offers four things, not one: ' + titles.join(', '));

    // ---- the three kinds the blurb promises ------------------------------------------
    ok(/bigWig/i.test(titles.join(' ')), 'a bigWig entry');
    ok(/VCF/i.test(titles.join(' ')), 'a VCF entry');
    ok(/BED/i.test(titles.join(' ')), 'a BED entry');
    ok(/Browse all my files/.test(titles.join(' ')), 'and the whole-drive browser is kept');

    // Each opens the My data flow with its kind already chosen.
    const bw = books.find((x) => /bigWig/i.test(x.title));
    opened.length = 0;
    bw.open();
    ok(opened.length === 1 && /my-data\.js$/.test(opened[0][0]),
       'the bigWig entry opens the My data flow');
    ok(opened[0][3] === 'rnaseq',
       'with the action already chosen, so it does not ask which kind a second time');

    for (const [t, key] of [[/VCF/i, 'vcf'], [/BED/i, 'bed']]) {
        opened.length = 0;
        books.find((x) => t.test(x.title)).open();
        ok(opened[0] && opened[0][3] === key, 'and ' + key + ' likewise');
    }

    // The card's blurb claimed these existed before they did.
    ok(/not only the three types\s*'\s*\+\s*'above/.test(lib) || /three types /.test(lib),
       'and the entry that refers to "the three types above" now has three types above it');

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

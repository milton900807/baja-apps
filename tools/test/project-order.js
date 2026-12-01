// THE ORDER THE PROJECTS PAGE PUTS PROJECTS IN.
//
//     node tools/test/project-order.js
//
// Most recently saved first was the only order there was. It is the right default -- the project
// somebody is coming back to is almost always the one they left -- but a list of twenty is read
// for different reasons, and the save date answers none of them.
//
// WHAT THIS PINS.
//
//   THE STATES ARE ONE LIST. The console's dropdown had them written out and the projects page
//   showed whatever string it found, so sorting by state first meant deciding what the states
//   are. Both now read project/states.js.
//
//   OLD WORDS STILL READ. Planning and Stopped were the words before Potential and Deprecated and
//   are on disk in saved projects. They map on the way in, so an old project sorts and reads
//   correctly with nothing having to migrate.
//
//   LIVE WORK FIRST. Alphabetically Active, Complete and Deprecated are the first three, so the
//   alphabet would put finished and abandoned work at the top of the page.
//
//   A HAND-MADE ORDER SURVIVES A REFRESH, and is a list of paths rather than numbers: a position
//   stored per project is wrong for every project the moment one is deleted.
//
//   A PROJECT THE ORDER HAS NEVER SEEN GOES TO THE TOP, not the bottom. One made a minute ago is
//   the one most likely to be wanted, and last place is under years of finished work.
//
//   MOVING A ROW SWITCHES TO THAT ORDER. A row moved up in a list sorted by date springs back on
//   the next render, which reads as a fault rather than a sort.
//
//   AND A FAILED SAVE IS SAID. The rows have already moved on screen; silence means finding them
//   back where they were after a refresh with nothing to look at.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const load = (p, globals) => new Function(...Object.keys(globals || {}),
    'return (' + fs.readFileSync(p, 'utf8') + ')')(...Object.values(globals || {}));

(async () => {
    const ST = await load('project/states.js', {})();

    // ---- the states ---------------------------------------------------------------------
    ok(ST.LIST.join(',') === 'Active,Potential,On hold,Complete,Deprecated',
        'the states, live work first: ' + ST.LIST.join(', '));
    ok(ST.rank('Active') < ST.rank('Complete') && ST.rank('Complete') < ST.rank('Deprecated'),
        'and that is the sort order, not the alphabet');
    ok(ST.read('Planning') === 'Potential' && ST.read('Stopped') === 'Deprecated',
        'a project saved under the old words reads as the new ones');
    ok(ST.read('active') === 'Active', 'and case does not matter');
    ok(ST.read('') === '' && ST.read('Whatever') === '',
        'while a state nobody chose stays empty rather than being guessed into one');
    ok(ST.rank('') === ST.LIST.length && ST.rank('Whatever') === ST.LIST.length,
        'and sorts under the ones that have a state, not above Active');
    ok(ST.tone('Active').ink !== ST.tone('Deprecated').ink,
        'Active and Deprecated do not look the same on a page being scanned for live work');

    // ---- the saved order ----------------------------------------------------------------
    let saved = null;
    let refuse = false;
    const OR = await load('project/order.js', {
        window: { env: {}, location: { origin: '' } },
        POSTJSON: async (body, url) => {
            if (/load-file/.test(url)) {
                // A missing file answers refusal-shaped, which is the ordinary first run.
                return saved || { msg: 'You do not have access to this resource.' };
            }
            if (refuse) return { error: 'no' };
            saved = JSON.parse(body.value);
            // THE PATH A CLIENT IS ALLOWED TO NAME. The account's own folder is an AES-encoded
            // address a client cannot compute; '/myfiles/' is what /load-file substitutes. Naming
            // the folder any other way is what made a group vanish the moment it was saved.
            ok(body.spath === 'projects' && body.key === 'user',
                'the order is written to the account folder the server resolves');
            return { status: 'saved' };
        }
    })();
    ok(/^\/myfiles\//.test(OR.path()), 'and read back from the same place: ' + OR.path());

    const rows = [{ path: '/a' }, { path: '/b' }, { path: '/c' }];
    let o = await OR.load('jeff@x.com');
    ok(o.paths.length === 0, 'no order yet is not an error, it is a first run');
    ok(OR.apply(o, rows).map((r) => r.path).join('') === '/a/b/c',
        'and leaves the list as it found it');

    o = OR.moved(o, rows, 2, -1);
    ok(o.paths.join(',') === '/a,/c,/b', 'a row moves one place: ' + o.paths.join(','));
    o = OR.moved(o, OR.apply(o, rows), 0, -1);
    ok(o.paths.join(',') === '/a,/c,/b', 'and the top row cannot move off the top');
    o = OR.moved(o, OR.apply(o, rows), 2, 1);
    ok(o.paths.join(',') === '/a,/c,/b', 'nor the bottom one off the bottom');

    await OR.save('jeff@x.com', o);
    const back = await OR.load('jeff@x.com');
    ok(OR.apply(back, rows).map((r) => r.path).join('') === '/a/c/b',
        'the order comes back after a reload: ' + OR.apply(back, rows).map((r) => r.path).join(''));

    // A PROJECT THE ORDER HAS NEVER SEEN. Made on another machine, or a minute ago.
    const plus = rows.concat([{ path: '/new' }]);
    ok(OR.apply(back, plus)[0].path === '/new',
        'a project the order does not know goes to the top, where it will be seen');

    // A PROJECT THE ORDER STILL HOLDS BUT THE WALK NO LONGER FINDS: deleted, or moved.
    ok(OR.apply(back, [{ path: '/c' }, { path: '/a' }]).map((r) => r.path).join('') === '/a/c',
        'and one that is gone is simply skipped');

    refuse = true;
    let threw = '';
    try { await OR.save('jeff@x.com', o); } catch (e) { threw = '' + e.message; }
    ok(threw, 'a refused save throws rather than reporting success: ' + threw);

    // ---- the screen ---------------------------------------------------------------------
    const src = fs.readFileSync('project/projects-screen.js', 'utf8');
    const code = codeOf(src);
    ok(/exec\('project\/states\.js'\)/.test(code) && /exec\('project\/order\.js'\)/.test(code),
        'the page reads both from where they live');
    ok(/ST\.rank\(a\.status\) - ST\.rank\(b\.status\)/.test(code),
        'sorting by status goes through the one rank');
    ok(/\(ST\.rank\(a\.status\) - ST\.rank\(b\.status\)\)\s*\|\|\s*\('' \+ b\.updated\)\.localeCompare/.test(code),
        'and within a status the most recent first, so a refresh does not reshuffle the five '
        + 'Active ones into whatever order the folder walk found them');
    ok(/order\.sort = sortBy = 'mine'/.test(code),
        'moving a row switches to the hand-made order rather than springing back');
    ok(/the order was not saved/.test(src),
        'and a failed save is said, because the rows have already moved on screen');
    // TWO QUESTIONS, NOT ONE NUMBER. Which project a choice is about is its place in `rows`,
    // which is its identity; where it sits on screen is its place in the current view, and that
    // is all the arrows can mean. The menu carries the identity and the arrows look the position
    // up when picked, so a sort cannot move what Delete points at.
    ok(/rows\.indexOf\(r\)/.test(code), 'the row prints its identity, not its screen position');
    ok(/const v = view\.indexOf\(r\)/.test(code),
        'and an arrow resolves where the row currently sits at the moment it is picked');
    // ONE MENU PER ROW, NOT SIX BUTTONS. Open, Groups, Share, Delete and two arrows were six
    // controls on every row, when what somebody reads is the name, the state and the sentence
    // underneath; on a phone they wrapped onto a line of their own and took more height than the
    // project did.
    ok(/S\.rowMenu\('ps', i, \[/.test(code) && /S\.wireRowMenus\(wrap, 'ps'/.test(code),
        'the row carries one menu, wired in one place');
    ok(!/class="ps-up"/.test(code) && !/class="ps-del"/.test(code)
        && !/class="ps-share"/.test(code) && !/class="ps-group"/.test(code),
        'and none of the six buttons is left behind');
    ok(/key: 'up', label: 'Move up', off: v === 0/.test(code)
        && /off: v >= n - 1/.test(code),
        'the arrow a row at the end cannot use is disabled rather than missing, so the items do '
        + 'not move about as the menu opens on different rows');
    ok(/bad: true/.test(code), 'and Delete is set apart rather than flush against Share');
    // The row stacked into a column under 760px because six buttons needed the width. With one
    // button that put it on a line of its own and anchored right:0 off the left of the screen.
    ok(!/class="ps-row cs-stack"/.test(code),
        'the row stays a row at every width, so the menu stays at the top right');
    // Still on the broken row and the confirm row, which are drawn INSTEAD of a normal one and
    // carry real buttons that should stack on a phone. Only the ordinary row lost it.
    ok(!/class="ps-row" data-i[\s\S]{0,4000}?class="cs-rowacts"[\s\S]{0,200}?S\.rowMenu/.test(code),
        'and the ordinary row no longer wraps its menu in the band that stacks');
    ok((code.match(/class="cs-rowacts"/g) || []).length === 2,
        'which leaves it on exactly the two rows that still have buttons: '
        + (code.match(/class="cs-rowacts"/g) || []).length);
    ok(/const so = \$\('ps-sort'\)/.test(code), 'and so is the control');
    // THE MENU IS DRAWN INLINE, NOT THROUGH THE WIDGET LAYER. These screens are fixed overlays
    // at z-index 2147483000 and the Angular widget layer renders UNDERNEATH them, so a menu
    // opened the usual way is invisible from in here. Learned three times already.
    const shell = codeOf(fs.readFileSync('baja/ui/console-shell.js', 'utf8'));
    ok(/const rowMenu = \(ns, i, items\)/.test(shell) && /const wireRowMenus = /.test(shell),
        'the menu lives in the shell, so the next screen that wants one does not write a second');
    ok(/position:absolute/.test(shell) && !/showModal/.test(shell),
        'drawn against its own button rather than through the widget layer');
    ok(/if \(e && e\.key === 'Escape'\) shut\(\)/.test(shell),
        'and Escape closes it, so nobody is trapped in a menu');
    // Wired inside paint(), which runs after every render including the one with no rows: an
    // early return there is what left the Groups button dead.
    ok(code.indexOf("const so = $('ps-sort')") > code.indexOf('const paint = () =>'),
        'all of it inside paint(), where every render reaches it');
    ok(!/drag/i.test(code), 'and no dragging: this screen is used on a phone');
    // NOTHING AROUND THE CONTROL EXPLAINING IT. Every option in it names an order, so the control
    // says what it is by what it is showing; a caption above it and a sentence beside it saying
    // what the arrows do were both read once by everybody who ever saw them and then were width.
    ok(!/Order by/.test(src) && !/switch to your own order/.test(src),
        'no caption and no hint beside the control');
    ok(/aria-label="Order the projects by"/.test(code),
        'but the name stays for a screen reader, which is handed the current value and nothing '
        + 'else: "Recently saved" alone is not a question anybody can answer');

    // The console's dropdown is the same list, so the two cannot drift apart.
    const con = codeOf(fs.readFileSync('project/console.js', 'utf8'));
    ok(/ST\.LIST/.test(con) && !/'Active', 'Planning', 'On hold'/.test(con),
        'the console dropdown is that list and no longer a copy of it');
    ok(/ST\.read\(doc\.status\)/.test(con),
        'and a project saved under an old word shows the new one in it');

    // AND THE DASHBOARD, which is the third screen showing this one field. It printed the raw
    // string, so a project saved as Planning said Planning there while the console dropdown
    // beside it said Potential.
    const dash = codeOf(fs.readFileSync('project/dashboard.js', 'utf8'));
    ok(/ST\.read\(doc\.status\)/.test(dash) && !/esc\(doc\.status \|\| ''\)/.test(dash),
        'the dashboard reads the state through the same list as the other two screens');

    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();

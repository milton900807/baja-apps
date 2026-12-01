// THE CONSOLES ON A PHONE.
//
//     node tools/test/console-on-a-phone.js
//
// These screens are built as HTML strings with inline styles, and an inline style cannot be
// overridden by a rule in a sheet. That is fine until a phone: a media query is the only way to
// say "below this width, differently", and an inline style has nowhere to put one. So the few
// things that must change on a narrow screen are driven from classes defined once in the shell.
//
// WHAT THIS PINS, in the order of how much it matters:
//
//   16px FIELDS. Mobile Safari zooms the whole page in when a field with text smaller than 16px
//   takes focus, and it does not zoom back out. Every form here used 14px, so every tap on every
//   box left the page zoomed and scrolled sideways. One rule, more effect than all the rest.
//
//   A FLEX ITEM WILL NOT SHRINK BELOW ITS CONTENT unless told it may. Each console puts one
//   column in the body with a basis of 460px or so; min-width defaults to min-content, so the
//   column refused to come down to a phone's width and took the screen sideways with it.
//
//   SIX COLUMNS BECOME A STACK OF NAMED FIELDS. The schedule's stage row needs about 740px, so
//   on a phone it ran off the right edge and took % done and the move and remove buttons with
//   it: a stage could be typed but not moved or removed, and nothing said why.
//
//   NOTHING MEASURES THE WINDOW. A phone turned on its side is a wide screen again the moment it
//   is turned, which a width read once at draw time would miss.
//
//   A DATE WITHOUT A TIME IS A DAY. "2026-09-29" parses as midnight UTC, so formatted in the
//   reader's own zone it came out as 28 September everywhere west of London: a project typed as
//   started on the 29th said the 28th back to the person who typed it.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const shellSrc = fs.readFileSync('baja/ui/console-shell.js', 'utf8');
const screens = {
    'project/console.js': fs.readFileSync('project/console.js', 'utf8'),
    'project/dashboard.js': fs.readFileSync('project/dashboard.js', 'utf8'),
    'project/projects-screen.js': fs.readFileSync('project/projects-screen.js', 'utf8'),
    'project/pick-from-files.js': fs.readFileSync('project/pick-from-files.js', 'utf8'),
    'project/gantt.js': fs.readFileSync('project/gantt.js', 'utf8')
};

(async () => {
    const S = await new Function('return (' + shellSrc + ')();')();

    // ---- the sheet says the things that matter --------------------------------------
    // Read off the shell by running ensureCss against a stand-in document, so this tests what
    // the sheet actually contains rather than what the file looks like.
    let css = '';
    const realDoc = global.document;
    global.document = {
        getElementById: () => null,
        createElement: () => ({ set textContent(v) { css = v; }, get textContent() { return css; } }),
        head: { appendChild: () => { } }
    };
    try { S.ensureCss(); } finally { if (realDoc === undefined) delete global.document; else global.document = realDoc; }

    ok(/@media \(max-width:760px\)/.test(css), 'there is a breakpoint, so a narrow screen is a case at all');
    ok(/font-size:16px !important/.test(css),
        'fields are 16px on a phone, so focusing one does not zoom the page in and leave it there');
    ok(/\.cs-body>\*\{min-width:0;\}/.test(css.replace(/\s+/g, '')),
        'the body column may shrink below its content, or it takes the screen sideways');
    ok(/overflow-x:hidden/.test(css), 'and the overlay itself does not scroll sideways');
    ok(/\.cs-cols\{display:block !important;\}/.test(css.replace(/\n\s*/g, '')) || /cs-cols\{display:block/.test(css.replace(/\s+/g, '')),
        'a row of columns becomes a stack');
    ok(/cs-cols-head\{display:none/.test(css.replace(/\s+/g, '')), 'and its column headings go with it');
    ok(/cs-cell-label\{display:none/.test(css.replace(/\s+/g, '')), 'a cell label is hidden while the heading says it');
    ok(/min-height:42px/.test(css) && /min-height:38px/.test(css), 'buttons are thumb-sized');
    ok(/cs-blurb\{display:none/.test(css.replace(/\s+/g, '')),
        'and the head bar drops the blurb rather than pushing Save off the edge');

    // ---- every screen is inside the shell, so every screen gets the sheet ----------------
    for (const [name, src] of Object.entries(screens)) {
        const code = codeOf(src);
        ok(/S\.frame\(/.test(code) || /S\.signInFirst\(/.test(code),
            name + ' is drawn in the shell, which is what carries the stylesheet');
    }
    ok(/wrap\.className = 'baja-console-shell'/.test(shellSrc), 'the frame wears the class the sheet selects on');
    ok(/no\.className = 'baja-console-shell'/.test(shellSrc), 'and so does the sign-in screen');

    // ---- nothing reads the window width to decide a layout ------------------------------
    // plan-view is the one exception and says so: it switches to its stacked chart below 600px,
    // and it re-runs on every redraw rather than once.
    for (const [name, src] of Object.entries(screens)) {
        ok(!/innerWidth|matchMedia|clientWidth/.test(codeOf(src)),
            name + ' decides no layout from a measured width, so turning the phone is enough');
    }

    // ---- the schedule's stage row --------------------------------------------------------
    const g = codeOf(screens['project/gantt.js']);
    ok(/class="g-row cs-cols"/.test(g), 'the stage row is a collapsible row of columns');
    ok(/class="cs-cols-head"/.test(g), 'with a heading row that goes away with the columns');
    ok((g.match(/S\.cell\(/g) || []).length >= 8,
        'and every field in it and in the milestone row names itself for the stacked form');
    ok(/const COLS = /.test(g), 'the column widths are written once, so the row and its heading cannot disagree');

    // ---- a bare date keeps its day ---------------------------------------------------------
    ok(S.when('2026-09-29').indexOf('29') >= 0,
        'a date with no time is read as that day, not as midnight somewhere else');
    ok(S.when('2025-03-01').indexOf('1') >= 0 && /2025/.test(S.when('2025-03-01')),
        'and an older one carries its year');
    ok(S.when('') === '' && S.when('not a date') === '', 'an unreadable date says nothing rather than something false');
    // A real moment is still read in the reader's own zone: it is a time, not a day.
    ok(/\d/.test(S.when('2026-11-30T23:30:00Z')), 'a full timestamp still formats');

    // ---- a section may have no title at all -------------------------------------------------
    //
    // Some sections earn a heading and a line explaining themselves; others are a control and
    // the rows it produces, where a heading says nothing the control does not and a paragraph
    // above it says that at length.
    ok(/<div style="font:700 13px system-ui/.test(S.sec('Status')), 'a titled section draws its title');
    ok(S.sec('').indexOf('letter-spacing:.09em') < 0, 'and an untitled one draws no empty heading');
    ok(/border-top:2px dotted/.test(S.sec('')), 'but still the rule that separates it');
    ok(/border-top/.test(S.sec('x')) && !/border-top/.test(S.sec('x', { first: true })),
        'except the first on a page, which has nothing above it to be separated from');

    console.log(fails ? '\n' + fails + ' failed' : '\nall good');
    process.exit(fails ? 1 : 0);
})();

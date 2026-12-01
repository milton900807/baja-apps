function () {

    // THE CONSOLE SHELL: the look every full-screen console in this application wears.
    //
    //   const S = await exec('baja/ui/console-shell.js');
    //   S.sec('The project', { first: true })      a section heading with its dotted rule
    //   S.part('Cost', 'What it will take')        a banner over several sections
    //   S.btn('pc-save', 'Save', 'go')             a button
    //   S.lbl  S.inp  S.reqInp  S.field            the field styles, as style strings
    //   S.tag('required')                          the badge beside a heading
    //   S.frame({ id, title, blurb, user, menu })  the overlay and its head, as an element
    //   S.signInFirst({ id, title, line, note })   the screen for someone with no account
    //
    // WHY THIS IS ONE FILE. The fundraising console grew a vocabulary while it was the only
    // console: a dotted rule between sections, "optional" said once beside the heading rather
    // than on every label, an amber frame on the one field that must be filled, the account
    // named in a pill that is also the way out. That vocabulary is not about fundraising. The
    // project manager wants all of it, and a second copy would drift from the first by the
    // first time either was touched -- two consoles in the same product that look nearly but
    // not quite alike, which reads as carelessness rather than as two things.
    //
    // WHAT IS NOT HERE: anything a particular console does. No publishing, no payments, no
    // documents, no saving. This file knows how a console looks and nothing about what any of
    // them is for, which is why it can be shared without either console having to care what
    // the other one does.
    return (async () => {
        const esc = (t) => ('' + (t == null ? '' : t))
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

        // The palette, once. Every console reads from the same dark navy, so a value typed
        // again somewhere else is a value that will one day be slightly different.
        const C = {
            bg: '#071a30', head: '#0b2545', ink: '#eaf6f9', dim: '#9fb3c8', quiet: '#6f93a6',
            field: '#0a1e3a', fieldInk: '#e8f0fb', line: 'rgba(255,255,255,0.16)',
            accent: '#a9d3e3', go: '#22c55e', goInk: '#04210f', warn: '#fbbf24',
            warnInk: '#fde68a', bad: '#fca5a5'
        };
        const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';

        const lbl = 'display:block;font:600 12px system-ui;color:' + C.dim + ';margin:14px 0 5px;';
        const inp = 'width:100%;box-sizing:border-box;background:' + C.field + ';color:' + C.fieldInk
            + ';border:1px solid ' + C.line + ';border-radius:8px;padding:9px 11px;font:14px system-ui;';
        // THE REQUIRED FIELD LOOKS REQUIRED while it is empty. A form of fourteen identical
        // boxes reads as fourteen obligations, so the one that is actually an obligation is
        // the one that is marked.
        const reqInp = inp + 'border:1.5px solid ' + C.warn + ';box-shadow:0 0 0 3px rgba(251,191,36,0.16);';

        const tag = (kind) => kind === 'required'
            ? '<span style="margin-left:8px;padding:2px 8px;border-radius:999px;background:' + C.warn
                + ';color:#3a2600;font:800 10px system-ui;letter-spacing:.08em;text-transform:uppercase;'
                + 'vertical-align:1px;">Required</span>'
            : (kind === 'optional'
                ? '<span style="margin-left:8px;font:600 10.5px system-ui;letter-spacing:.06em;'
                    + 'text-transform:uppercase;color:#5f8599;vertical-align:1px;">optional</span>'
                : '');

        // SECTIONS. A long form with every field the same label over the same box runs
        // together into one column nobody can find their place in. Each group opens with a
        // dotted rule, room above it, and a heading that says what it is for.
        // A TITLE IS OPTIONAL. Some sections earn a heading and a line explaining themselves;
        // others are a control and the rows it produces, where a heading says nothing the
        // controls do not and a paragraph above them says it at length. Passing no title leaves
        // the rule that separates the section and nothing else.
        const sec = (title, o) => {
            const O = o || {};
            const t = '' + (title == null ? '' : title);
            return '<div style="' + (O.first ? 'margin-top:4px;'
                : 'margin-top:34px;padding-top:24px;border-top:2px dotted rgba(159,195,214,0.28);') + '">'
                + (t ? ('<div style="font:700 13px system-ui;letter-spacing:.09em;text-transform:uppercase;color:'
                    + C.accent + ';">' + t + tag(O.tag) + '</div>') : '')
                + (O.sub ? '<div style="margin-top:6px;font:12.5px/1.55 system-ui;color:' + C.dim
                    + ';max-width:60ch;">' + O.sub + '</div>' : '')
                + '</div>';
        };

        // A part of a form that holds several sections: a banner rather than a rule.
        const part = (title, sub) => '<div style="margin-top:40px;padding:14px 16px;border-radius:10px;'
            + 'background:rgba(79,208,230,0.07);border:1px solid rgba(79,208,230,0.22);">'
            + '<div style="font:800 14px system-ui;letter-spacing:.06em;text-transform:uppercase;color:#cfeef6;">'
            + title + '</div>'
            + (sub ? '<div style="margin-top:4px;font:12.5px/1.5 system-ui;color:#9fc4d4;">' + sub + '</div>' : '')
            + '</div>';

        const btn = (id, label, kind) => '<button id="' + id + '" type="button" style="cursor:pointer;'
            + 'border-radius:8px;padding:9px 16px;font:700 12.5px system-ui;white-space:nowrap;'
            + (kind === 'go' ? 'border:1px solid ' + C.go + ';background:' + C.go + ';color:' + C.goInk + ';'
                : (kind === 'bad' ? 'border:1px solid rgba(252,165,165,0.5);background:transparent;color:' + C.bad + ';'
                    : 'border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;'))
            + '">' + label + '</button>';

        // NOT A SCREEN FOR A STRANGER. A console writes into somebody's own folder and under
        // their own name, so without an account there is nothing it could usefully do. Saying
        // that plainly beats an empty form that fails on the first button.
        const signInFirst = (o) => {
            const O = o || {};
            try {
                const old = document.getElementById(O.id);
                if (old && old.parentNode) old.parentNode.removeChild(old);
            } catch (e) { }
            ensureCss();
            const no = document.createElement('div');
            no.id = O.id || 'baja-console';
            no.className = 'baja-console-shell';
            no.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:' + C.bg + ';color:' + C.ink
                + ';display:flex;align-items:center;justify-content:center;padding:6vmin;box-sizing:border-box;'
                + 'text-align:center;font-family:' + FONT + ';';
            no.innerHTML = '<div style="max-width:44ch;">'
                + '<div style="font:700 22px system-ui;">' + esc(O.title || 'Sign in') + '</div>'
                + '<div style="margin-top:10px;font:15px/1.55 system-ui;color:' + C.dim + ';">'
                + esc(O.line || '') + '</div>'
                + (O.note ? ('<div style="margin-top:16px;font:13px system-ui;color:' + C.quiet + ';">'
                    + esc(O.note) + '</div>') : '')
                + '</div>';
            document.body.appendChild(no);
            try { document.title = O.title || document.title; } catch (e) { }
            return no;
        };

        // ---- the one stylesheet ----------------------------------------------------------
        //
        // THESE SCREENS ARE WRITTEN IN INLINE STYLES, because they are built as HTML strings and
        // an inline style cannot be overridden by a rule in a sheet. That is fine until a phone:
        // a media query is the only way to say "below this width, differently", and an inline
        // style has nowhere to put one.
        //
        // So the handful of things that MUST change on a narrow screen are driven from classes
        // instead, defined here once and used by every console. Everything else stays inline.
        // The rules say !important for exactly that reason: each one is undoing an inline style.
        //
        // WHAT A PHONE ACTUALLY NEEDS HERE, in the order of how much it matters:
        //
        //   16px fields. Mobile Safari zooms the whole page in when a field with text smaller
        //   than 16px takes focus, and it does not zoom back out. Every form in this application
        //   used 14px, so every tap on every box left the page zoomed and scrolled sideways.
        //   That one rule fixes more than the rest of this sheet put together.
        //
        //   A head bar that stacks. A title, an account pill and four buttons on one row needs
        //   about 700px; on a phone the buttons ran off the right edge, and Save was one of them.
        //
        //   Tap targets. A 28px button is hard to hit, and the misses land on whatever is beside
        //   it, which in these screens is often Remove.
        //
        //   No sideways scroll. A fixed overlay wider than the screen scrolls both ways, and a
        //   page that slides under the thumb reads as broken rather than as wide.
        const CSS_ID = 'baja-console-shell-css';
        const ensureCss = () => {
            try {
                if (document.getElementById(CSS_ID)) return;
                const st = document.createElement('style');
                st.id = CSS_ID;
                st.textContent = [
                    '.baja-console-shell{overflow-x:hidden;}',
                    '.baja-console-shell input,.baja-console-shell select,',
                    '.baja-console-shell textarea{box-sizing:border-box;max-width:100%;}',
                    // A cell in a row of columns names itself only once the row is a stack; on a
                    // wide screen the column heading says it and twice is once too many.
                    '.cs-cell-label{display:none;}',
                    // A FLEX ITEM WILL NOT SHRINK BELOW ITS CONTENT unless it is told it may.
                    // The body is a flex row and each console puts one column in it with a
                    // basis of 460px or so; min-width defaults to auto, which means min-content,
                    // so a column holding anything wide refused to come down to the width of a
                    // phone and took the whole screen sideways with it. Everywhere, not only on
                    // a phone: at any width this is what the basis was already asking for.
                    '.baja-console-shell .cs-body>*{min-width:0;}',
                    '@media (max-width:760px){',
                    '  .baja-console-shell .cs-head{flex-wrap:wrap;gap:10px;padding:12px 14px;}',
                    '  .baja-console-shell .cs-head>div:first-child{flex:1 1 100%;}',
                    '  .baja-console-shell .cs-head>div:first-child>div:first-child{font-size:18px;}',
                    '  .baja-console-shell .cs-blurb{display:none;}',
                    '  .baja-console-shell [id$="-who-wrap"]{margin-left:0 !important;}',
                    '  .baja-console-shell [id$="-who"]{max-width:62vw;overflow:hidden;}',
                    '  .baja-console-shell [id$="-who"]>div{overflow:hidden;text-overflow:ellipsis;',
                    '    white-space:nowrap;}',
                    '  .baja-console-shell .cs-actions{margin-left:0 !important;flex:1 1 100%;gap:8px;}',
                    '  .baja-console-shell .cs-actions>button{flex:1 1 auto;min-height:42px;}',
                    '  .baja-console-shell .cs-body{padding:14px;gap:14px;}',
                    '  .baja-console-shell [id$="-alarm"]{margin:12px 14px 0;}',
                    '  .baja-console-shell button{min-height:38px;}',
                    // THE ONE THAT MATTERS, as above.
                    '  .baja-console-shell input,.baja-console-shell select,',
                    '  .baja-console-shell textarea{font-size:16px !important;}',
                    // A row of columns becomes a stack of named fields.
                    '  .baja-console-shell .cs-cols{display:block !important;}',
                    '  .baja-console-shell .cs-cols-head{display:none !important;}',
                    '  .baja-console-shell .cs-cell{display:block;margin-top:9px;}',
                    '  .baja-console-shell .cs-cell input,.baja-console-shell .cs-cell select{',
                    '    text-align:left !important;}',
                    '  .cs-cell-label{display:block;font:600 10.5px system-ui;letter-spacing:.07em;',
                    '    text-transform:uppercase;color:#5f8599;margin-bottom:3px;}',
                    // A row of controls keeps its size and sits left. Stretching them to the
                    // full width was worse than cramped: a lone remove cross became a
                    // full-width bar that reads as the main action on the card.
                    // THE CONTROLS GO UNDER THE TEXT, on their own line. Left on the same row
                    // they won, and the text beside them was squeezed into a column three words
                    // wide: "14 hours ago" came out as three lines. Full width here means the
                    // line, not the buttons -- those keep their size and sit left.
                    '  .baja-console-shell .cs-rowacts{flex:1 1 100% !important;margin-top:10px;',
                    '    justify-content:flex-start;}',
                    '  .baja-console-shell .cs-rowacts>button{flex:0 0 auto;min-width:52px;}',
                    // A row that laid its parts side by side stacks them.
                    '  .baja-console-shell .cs-stack{flex-wrap:wrap !important;}',
                    '  .baja-console-shell .cs-stack>*{min-width:0;}',
                    '}'
                ].join('\n');
                (document.head || document.documentElement).appendChild(st);
            } catch (e) { /* no sheet is the desktop layout, which is not a broken one */ }
        };

        // The overlay and its head bar, returned as an element with the body left empty for
        // the console to fill. `menu` is the account pill's list: [{key, label, danger}].
        //
        // THE PILL IS ALSO THE WAY OUT. It is the one thing on the screen that names the
        // account, so it is where someone looks to leave it, and the places anyone goes from a
        // console are the same few menu items.
        const frame = (o) => {
            const O = o || {};
            const id = O.id || 'baja-console';
            try {
                const old = document.getElementById(id);
                if (old && old.parentNode) old.parentNode.removeChild(old);
            } catch (e) { }
            ensureCss();
            const wrap = document.createElement('div');
            wrap.id = id;
            wrap.className = 'baja-console-shell';
            wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483000;overflow:auto;background:' + C.bg
                + ';color:' + C.ink + ';font-family:' + FONT + ';';
            const items = (O.menu || []).map((m) => '<button type="button" data-go="' + esc(m.key)
                + '" style="display:block;width:100%;text-align:left;cursor:pointer;border:0;background:none;'
                + 'color:' + (m.danger ? C.bad : C.ink) + ';padding:11px 14px;font:600 13px system-ui;'
                + (m.danger ? 'border-top:1px solid rgba(255,255,255,0.12);' : '') + '">'
                + esc(m.label) + '</button>').join('');
            wrap.innerHTML = '<div class="cs-head" style="display:flex;align-items:center;gap:16px;'
                + 'padding:16px 22px 14px;background:' + C.head + ';border-bottom:1px solid rgba(255,255,255,0.12);'
                + 'box-shadow:0 6px 20px rgba(0,0,0,0.35);">'
                + '<div><div style="font:700 20px system-ui;">' + esc(O.title || '') + '</div>'
                + '<div class="cs-blurb" style="font:12.5px system-ui;color:' + C.dim + ';margin-top:3px;">'
                + (O.blurb || '') + '</div></div>'
                + (O.user ? ('<div id="' + id + '-who-wrap" style="margin-left:18px;position:relative;">'
                    + '<button id="' + id + '-who" type="button" style="display:block;text-align:left;cursor:pointer;'
                    + 'padding:6px 30px 6px 12px;border:1px solid ' + C.line + ';border-radius:999px;'
                    + 'background:rgba(255,255,255,0.04);color:inherit;font:inherit;">'
                    + '<div style="font:600 10.5px system-ui;letter-spacing:.1em;text-transform:uppercase;'
                    + 'color:#7fb0c4;">Signed in as</div>'
                    + '<div style="font:600 13px system-ui;margin-top:2px;">' + esc(O.user) + '</div>'
                    + '<span style="position:absolute;right:12px;top:50%;transform:translateY(-50%);'
                    + 'font:10px system-ui;color:#7fb0c4;">▾</span></button>'
                    + '<div id="' + id + '-who-menu" style="display:none;position:absolute;right:0;'
                    + 'top:calc(100% + 6px);z-index:30;min-width:210px;background:' + C.head + ';'
                    + 'border:1px solid rgba(255,255,255,0.18);border-radius:12px;'
                    + 'box-shadow:0 18px 40px rgba(0,0,0,0.45);overflow:hidden;">' + items + '</div></div>') : '')
                + '<div class="cs-actions" style="margin-left:auto;display:flex;gap:10px;align-items:center;'
                + 'flex-wrap:wrap;justify-content:flex-end;">' + (O.actions || '') + '</div></div>'
                + '<div id="' + id + '-alarm" style="display:none;margin:14px 22px 0;padding:12px 15px;'
                + 'border-radius:10px;border:1px solid rgba(252,165,165,0.5);background:rgba(127,29,29,0.35);'
                + 'font:13px/1.6 system-ui;color:#fecaca;"></div>'
                + '<div class="cs-body" style="padding:22px;display:flex;gap:22px;flex-wrap:wrap;'
                + 'align-items:flex-start;"></div>';
            return wrap;
        };

        // Wire the account pill: opens on click, closes on anything else, and hands each
        // choice back by key. Nothing here decides what a key means.
        const wireMenu = (wrap, id, onPick) => {
            const who = wrap.querySelector('#' + id + '-who');
            const menu = wrap.querySelector('#' + id + '-who-menu');
            if (!who || !menu) return;
            const shut = () => { menu.style.display = 'none'; who.setAttribute('aria-expanded', 'false'); };
            who.onclick = (e) => {
                try { e.stopPropagation(); } catch (e2) { }
                const open = menu.style.display !== 'none';
                menu.style.display = open ? 'none' : 'block';
                who.setAttribute('aria-expanded', open ? 'false' : 'true');
            };
            menu.onclick = (e) => {
                const b = e.target && e.target.closest ? e.target.closest('[data-go]') : null;
                if (!b) return;
                try { e.stopPropagation(); } catch (e2) { }
                shut();
                try { onPick(b.getAttribute('data-go')); } catch (e2) { }
            };
            wrap.addEventListener('click', shut);
            return shut;
        };

        // ONE MENU ON A ROW, INSTEAD OF A RANK OF BUTTONS.
        //
        //   row HTML:  ... + rowMenu('ps', i, [{ key:'open', label:'Open' }, ...])
        //   once:      wireRowMenus(wrap, 'ps', (key, i) => { ... })
        //
        // Six buttons on every row is six things to read on every row, and the row is not what
        // somebody is reading -- the name, the state and the sentence underneath are. On a phone
        // they wrap onto two lines of their own and take more height than the project does.
        //
        // DRAWN INLINE, NOT THROUGH THE WIDGET LAYER. These screens are fixed overlays at
        // z-index 2147483000 and the Angular widget layer renders UNDERNEATH them, so a menu
        // opened the usual way is invisible from in here. That has been learned three times; this
        // is a div positioned against its own button and nothing else.
        //
        // AN ITEM THAT CANNOT BE USED IS DISABLED, NOT MISSING. The arrows at the ends of a list
        // are the case: a menu whose items move about as it opens on different rows is one
        // somebody has to read every time rather than learn once.
        //
        // A `bad` item is drawn apart and in red, because Delete sitting flush against Share in
        // an identical typeface is a mis-click waiting to happen.
        const rowMenu = (ns, i, items) => {
            const list = (items || []).filter((x) => x && x.key);
            return '<div style="position:relative;flex:0 0 auto;">'
                + '<button type="button" class="' + ns + '-menu-btn" data-i="' + i + '"'
                + ' aria-haspopup="true" aria-expanded="false" aria-label="Actions"'
                + ' style="cursor:pointer;border-radius:7px;padding:7px 12px;'
                + 'font:700 15px/1 system-ui;letter-spacing:.08em;'
                + 'border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;">'
                + '\u22ef</button>'
                + '<div class="' + ns + '-menu" data-i="' + i + '" role="menu"'
                + ' style="display:none;position:absolute;right:0;top:calc(100% + 6px);z-index:40;'
                + 'min-width:184px;padding:6px;border-radius:10px;background:' + C.head + ';'
                + 'border:1px solid rgba(255,255,255,0.16);'
                + 'box-shadow:0 14px 34px rgba(0,0,0,0.5);">'
                + list.map((x) => (x.bad
                    ? '<div style="height:1px;margin:5px 4px;background:rgba(255,255,255,0.12);"></div>'
                    : '')
                    + '<button type="button" role="menuitem"'
                    + (x.off ? ' disabled' : ' data-go="' + esc(x.key) + '"')
                    + ' style="display:block;width:100%;text-align:left;border:0;background:none;'
                    + 'border-radius:7px;padding:8px 10px;font:600 13px system-ui;'
                    + 'cursor:' + (x.off ? 'default' : 'pointer') + ';'
                    + 'color:' + (x.off ? C.quiet : (x.bad ? C.bad : '#fff')) + ';'
                    + 'opacity:' + (x.off ? '0.45' : '1') + ';">' + esc(x.label) + '</button>').join('')
                + '</div></div>';
        };

        // Every row menu in one pass, and only one open at a time: two menus open at once is a
        // person wondering which row the next press belongs to.
        const wireRowMenus = (wrap, ns, onPick) => {
            const all = [].slice.call(wrap.querySelectorAll('.' + ns + '-menu'));
            const shut = () => { for (const m of all) m.style.display = 'none';
                for (const b of wrap.querySelectorAll('.' + ns + '-menu-btn')) {
                    b.setAttribute('aria-expanded', 'false');
                } };
            for (const btn of wrap.querySelectorAll('.' + ns + '-menu-btn')) {
                btn.onclick = (e) => {
                    try { e.stopPropagation(); } catch (e2) { }
                    const i = btn.getAttribute('data-i');
                    const m = wrap.querySelector('.' + ns + '-menu[data-i="' + i + '"]');
                    if (!m) return;
                    const open = m.style.display !== 'none';
                    shut();
                    if (!open) { m.style.display = 'block'; btn.setAttribute('aria-expanded', 'true'); }
                };
            }
            for (const m of all) {
                m.onclick = (e) => {
                    const b = e.target && e.target.closest ? e.target.closest('[data-go]') : null;
                    if (!b) return;
                    try { e.stopPropagation(); } catch (e2) { }
                    shut();
                    try { onPick(b.getAttribute('data-go'), +m.getAttribute('data-i')); } catch (e2) { }
                };
            }
            // Anything else closes it, including Escape: a menu that can only be closed by
            // choosing something is a menu somebody is trapped in.
            wrap.addEventListener('click', shut);
            wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') shut(); });
            return shut;
        };

        // WHEN SOMETHING HAPPENED, said the way a person would say it.
        //
        // Three screens show "last saved" and each was about to grow its own date formatting.
        // The useful form is relative near the present and absolute once it is not: "today" and
        // "3 days ago" are what somebody is actually asking, and a date from last March is more
        // use than "258 days ago".
        //
        // An unreadable or missing date returns '' rather than "Invalid Date" or the epoch. A
        // gap says "not recorded"; a wrong date says something false with confidence.
        const ago = (iso) => {
            const t = Date.parse('' + (iso || ''));
            if (!isFinite(t)) return '';
            const day = 86400000;
            const now = Date.now();
            const diff = now - t;
            if (diff < 0) return when(iso);                     // a clock skew, not the future
            if (diff < 60000) return 'just now';
            if (diff < 3600000) {
                const m = Math.round(diff / 60000);
                return m + (m === 1 ? ' minute ago' : ' minutes ago');
            }
            if (diff < day) {
                const h = Math.round(diff / 3600000);
                return h + (h === 1 ? ' hour ago' : ' hours ago');
            }
            const days = Math.floor(diff / day);
            if (days === 1) return 'yesterday';
            if (days < 14) return days + ' days ago';
            return when(iso);
        };
        // A DATE WITHOUT A TIME IS A DAY, AND STAYS THAT DAY.
        //
        // "2026-09-29" parses as midnight UTC, so formatted in the reader's own zone it came out
        // as 28 September everywhere west of London: a project typed as started on the 29th said
        // the 28th back to the person who typed it. A bug that reads as a typo, which is why it
        // survives.
        //
        // So a bare date is read and written in UTC, and a full timestamp -- which really is a
        // moment, not a day -- is read in the reader's own zone as before.
        const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
        const when = (iso) => {
            const raw = ('' + (iso || '')).trim();
            const t = Date.parse(raw);
            if (!isFinite(t)) return '';
            try {
                const dayOnly = DAY_ONLY.test(raw);
                const d = new Date(t);
                const year = dayOnly ? d.getUTCFullYear() : d.getFullYear();
                const opts = (year === new Date().getFullYear())
                    ? { month: 'short', day: 'numeric' }
                    : { year: 'numeric', month: 'short', day: 'numeric' };
                if (dayOnly) opts.timeZone = 'UTC';
                return d.toLocaleDateString(undefined, opts);
            } catch (e) { return ''; }
        };
        // A size somebody can read. Files here run from a few hundred bytes to tens of
        // megabytes, so the unit has to move.
        const size = (n) => {
            const v = +n;
            if (!isFinite(v) || v < 0) return '';
            if (v < 1024) return v + ' B';
            if (v < 1024 * 1024) return Math.round(v / 1024) + ' KB';
            return (v / (1024 * 1024)).toFixed(v < 10 * 1024 * 1024 ? 1 : 0) + ' MB';
        };

        // A CELL IN A ROW OF COLUMNS, which becomes a named field when the row is a stack.
        // The label is written for the phone and hidden on a wide screen, where the column
        // heading above says the same thing.
        const cell = (label, inner) => '<label class="cs-cell">'
            + '<span class="cs-cell-label">' + esc(label) + '</span>' + inner + '</label>';

        return {
            esc, C, FONT, lbl, inp, reqInp, tag, sec, part, btn, cell,
            frame, signInFirst, wireMenu, rowMenu, wireRowMenus, ago, when, size, ensureCss
        };
    })();
}

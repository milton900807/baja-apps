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
        const sec = (title, o) => {
            const O = o || {};
            return '<div style="' + (O.first ? 'margin-top:4px;'
                : 'margin-top:34px;padding-top:24px;border-top:2px dotted rgba(159,195,214,0.28);') + '">'
                + '<div style="font:700 13px system-ui;letter-spacing:.09em;text-transform:uppercase;color:'
                + C.accent + ';">' + title + tag(O.tag) + '</div>'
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
            const no = document.createElement('div');
            no.id = O.id || 'baja-console';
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
            const wrap = document.createElement('div');
            wrap.id = id;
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
        const when = (iso) => {
            const t = Date.parse('' + (iso || ''));
            if (!isFinite(t)) return '';
            try {
                const d = new Date(t);
                const sameYear = d.getFullYear() === new Date().getFullYear();
                return d.toLocaleDateString(undefined, sameYear
                    ? { month: 'short', day: 'numeric' }
                    : { year: 'numeric', month: 'short', day: 'numeric' });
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

        return { esc, C, FONT, lbl, inp, reqInp, tag, sec, part, btn, frame, signInFirst,
            wireMenu, ago, when, size };
    })();
}

function (path, config) {

    // THE PROJECT MANAGER.
    //
    //   /app/project/console                 a new project
    //   /app/project/console?path=<path>     the project saved there
    //
    // A project is the work of getting one thing done, and in this application that work is
    // spread across four apps: a design in the editor, a workbook of costs and stages in Baja
    // Project, experimental data in Analytics, and whatever else is in My Files. Each of those
    // knows its own file and nothing about the others, so there has been nowhere to see what
    // a project IS -- which design is the one that matters, what it is costing, where it has
    // got to.
    //
    // WHAT A PROJECT FILE HOLDS: PATHS, NOT COPIES.
    //
    //   { kind:'project', v:1, name, summary, status, started, due,
    //     files: [{ path, name, role, kind, note, added }],
    //     primary: <path>,          the one design this project IS, when there is one
    //     updated }
    //
    // A copy would be a second version of a design that the editor no longer updates: the
    // project would show last week's while the editor shows today's, and nothing on either
    // screen would say which. A path means every file stays editable where it belongs and the
    // project records which ones matter. The cost is that a file moved or deleted elsewhere
    // leaves a path that no longer opens, so a row that cannot be found says so rather than
    // failing when it is pressed.
    //
    // THIS IS THE FIRST CUT: the shell and the file set. Cost and schedule, the timeline, and
    // the compound summary come next, and they come from code that already exists --
    // fundraise/plan-editor.js and plan-view.js for the budget and the timeline,
    // cpd/baja-project.js for the workbook they are read from -- rather than from new
    // arithmetic written here.
    //
    // NOT A FUNDRAISING PAGE. The console it is dressed as publishes a public display that
    // re-reads itself every few seconds, takes card payments and lists donors; a project needs
    // none of that and must not quietly acquire it. What the two share is baja/ui/console-shell.js,
    // which knows how a console LOOKS and nothing about what either is for. Raising money
    // against a project is still one button in Baja Project ("Add to a fundraising campaign").

    return (async () => {
        const S = await exec('baja/ui/console-shell.js');
        const esc = S.esc;
        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-project-console';
        const qp = (k) => { try { return new URL(window.location.href).searchParams.get(k); } catch (e) { return null; } };

        if (!user) {
            S.signInFirst({
                id: ID, title: 'Project Manager',
                line: 'Sign in to open a project. A project is saved in your own files and '
                    + 'points at the designs, workbooks and data that belong to it, so this '
                    + 'screen needs an account.',
                note: 'Nothing is published: a project is yours until you share it.'
            });
            return false;
        }

        // ---- the document ------------------------------------------------------------------
        const EMPTY = () => ({
            kind: 'project', v: 1,
            name: '', summary: '', status: 'Active', started: '', due: '',
            files: [], primary: '', updated: '',
            // The schedule, in the same shape a fundraising campaign carries (project/gantt.js
            // builds it, fundraise/plan-view.js draws it). Null until there is one.
            plan: null,
            // Positions of this project's own, past the five every programme has, and the date
            // each position was filled. A file system records when a FILE changed, which is a
            // different fact: a design saved this morning may have been the primary design since
            // August, and the page should say August.
            extraSlots: [], slotDates: {},
            // The one-line summary and the facts it was written from. Null until a save has
            // built one. The status object travels WITH the sentence so the next save can say
            // what moved, and so a reader can check the sentence against the figures.
            note: null,
            // WHO, AS WELL AS WHEN. A file system records only when a file changed, so "last
            // saved by" can only be true for the documents this application writes itself --
            // and a project is one of them. Recorded at the moment of saving, by the account
            // that saved it, which is the one fact available that is not a guess.
            //
            // It matters more the moment a project can belong to a group: "saved three minutes
            // ago" answers a different question from "saved three minutes ago by someone else".
            updatedBy: '', createdBy: '', created: ''
        });
        let doc = EMPTY();
        let docPath = ('' + (path || qp('path') || '')).trim();
        let dirty = false;

        const slug = (s) => ('' + (s || 'project')).toLowerCase()
            .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'project';

        // What a file is and what opens it: project/file-kinds.js, which the dashboard reads
        // too. A row's label, whether it offers Open, and which app that button goes to are
        // three answers to the same question, and a second copy is where a new kind of file
        // gets half-added.
        const K = await exec('project/file-kinds.js');
        const SL = await exec('project/slots.js');
        // The same renderer the fundraising console and the public campaign page draw a plan
        // with. A schedule built here is the same object they carry, so there is one picture of
        // what a plan looks like rather than a second one that drifts from it.
        const PV = await exec('fundraise/plan-view.js');
        const SN = await exec('project/status-note.js');
        const kindOf = (name) => K.of(name);

        // WHAT /load-file ACTUALLY ANSWERS WITH. Not { value }: it reads the file, inflates it
        // if it is compressed, parses the JSON, and returns THE DOCUMENT ITSELF as the response
        // body. Looking for a wrapper that is not there made every project on the list read as
        // broken, under its file name, with a red "could not be read" beside it -- while the
        // files were perfectly good. The wrapper fields are still accepted, because a refusal
        // ({ msg: 'You do not have access...' }) does come back shaped like one.
        const docOf = (rs) => {
            if (!rs) return null;
            try {
                if (typeof rs === 'string') return JSON.parse(rs);
                if (rs.kind === 'project') return rs;
                const raw = (rs.value != null) ? rs.value : rs.data;
                if (raw == null) return null;
                return (typeof raw === 'string') ? JSON.parse(raw) : raw;
            } catch (e) { return null; }
        };

        const read = async (p) => {
            const ask = async (q) => await POSTJSON({ path: q, key: 'user', user: user }, host + '/load-file');
            let rs = await ask((function () { try { return decodeURIComponent(p); } catch (e) { return p; } })());
            if (rs && rs.shared_from) {
                let q = '' + rs.shared_from;
                if (!q.startsWith('/')) q = '/' + q;
                rs = await ask(q);
            }
            return rs;
        };

        if (docPath) {
            try {
                const got = docOf(await read(docPath));
                if (got && got.kind === 'project') doc = Object.assign(EMPTY(), got);
            } catch (e) { /* reported on screen below, once there is a screen */ }
        }

        // ---- the screen ----------------------------------------------------------------------
        const A = (id, label, kind) => S.btn(id, label, kind);
        const wrap = S.frame({
            id: ID,
            title: 'Project Manager',
            blurb: 'One project: the designs, workbooks and data it is made of, and its status.',
            user: user,
            menu: [
                { key: 'home', label: 'Home' },
                { key: 'files', label: 'My files' },
                { key: 'projects', label: 'My projects' },
                { key: 'out', label: 'Sign out', danger: true }
            ],
            actions: A('pc-done', 'Done') + A('pc-close', 'Close') + A('pc-share', 'Share')
                + A('pc-save', 'Save', 'go')
        });
        document.body.appendChild(wrap);
        try { document.title = 'Project Manager'; } catch (e) { }
        // A console is a form: a keystroke in it is not a canvas shortcut for whatever is
        // still listening underneath.
        for (const ev of ['keydown', 'keyup', 'paste', 'cut', 'copy', 'input']) {
            wrap.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (e2) { } });
        }

        const $ = (id) => wrap.querySelector('#' + id);
        const body = wrap.querySelector('.cs-body');
        const alarm = (msg) => {
            const a = $(ID + '-alarm');
            if (!a) return;
            if (!msg) { a.style.display = 'none'; a.textContent = ''; return; }
            a.style.display = 'block';
            a.innerHTML = esc(msg);
        };

        const leaveFor = (p, url) => {
            try { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); } catch (e) { }
            try { if (url) window.history.pushState({}, '', url); } catch (e) { }
            try { exec(p); } catch (e) { }
        };
        S.wireMenu(wrap, ID, (k) => {
            if (k === 'home') { leaveFor('baja/home.js', '/app/home'); return; }
            if (k === 'files') { leaveFor('baja/home.js', '/app/files'); return; }
            if (k === 'projects') { openProjects(); return; }
            if (k === 'out') { try { if (typeof signOut === 'function') signOut(); } catch (e) { } return; }
        });

        // ---- drawing ---------------------------------------------------------------------------
        //
        // WHAT A FILE IS FOR, FROM ONE LIST.
        //
        // This dropdown offered Primary design, Design, Workbook, Analytics, Report, Data,
        // Other -- a vocabulary invented before Status existed. Two inches below it the same
        // page asks the same question in different words: which file is the primary screen, the
        // dose-response, the order that went out. A file could be marked Analytics here and be
        // nothing at all down there, and nothing reconciled the two.
        //
        // So the positions ARE the roles. Choosing one here fills that position, and filling a
        // position down there sets the role here, because they were always the same statement.
        // Workbook and Analytics are gone: neither names a question anybody asks of a programme,
        // which is why nothing ever read them.
        //
        // The tail is for files a project carries that answer none of those -- a protocol, a
        // contract, a figure. They are a label and nothing more, and a file given one of them
        // leaves whatever position it held.
        // WHAT A FILE IS FOR DECIDES WHICH FILES ARE OFFERED. One list (project/slots.js:
        // adding), used for both the Add dropdown at the top of the files section and the role
        // dropdown on each row, because they ask the same question. Each entry carries the file
        // type that answers it, so choosing "Compounds ordered" searches the account for CSVs and
        // spreadsheets rather than handing somebody every file they own and leaving them to know
        // which extensions count.
        //
        // NOT THE PRIMARY DESIGN, in either. That one has had its own control on the row all
        // along -- the Primary badge, which marks and unmarks it -- and offering it here as well
        // put one statement in two places on a single row.
        const addList = () => SL.adding(doc).filter((x) => x.key !== 'primary');
        const roleList = () => addList().map((x) => x.label);
        // Which POSITION a label names, or null when it is one of the plain kinds. It still
        // answers for the primary design: a project saved earlier carries that role on a file,
        // and what it means has not changed because it can no longer be picked.
        const slotForRole = (label) => SL.all(doc).filter((x) => x.label === label)[0] || null;

        const fileRow = (f, i) => {
            const k = kindOf(f.name || f.path);
            const isPrimary = doc.primary && doc.primary === f.path;
            return '<div class="pc-file" data-i="' + i + '" style="display:flex;gap:12px;align-items:flex-start;'
                + 'padding:11px 13px;margin-top:8px;border-radius:10px;background:rgba(255,255,255,0.03);'
                + 'border:1px solid ' + (isPrimary ? 'rgba(251,191,36,0.55)' : 'rgba(255,255,255,0.10)') + ';">'
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:600 13.5px system-ui;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
                + esc(f.name || (('' + f.path).split('/').pop() || 'file'))
                + (isPrimary ? '<span style="margin-left:8px;padding:2px 8px;border-radius:999px;'
                    + 'background:' + S.C.warn + ';color:#3a2600;font:800 9.5px system-ui;letter-spacing:.08em;'
                    + 'text-transform:uppercase;vertical-align:1px;">Primary</span>' : '')
                + '</div>'
                + '<div style="margin-top:3px;font:11.5px system-ui;color:' + S.C.dim + ';overflow:hidden;'
                + 'text-overflow:ellipsis;white-space:nowrap;">' + esc(k.kind) + ' · ' + esc(f.path) + '</div>'
                + '<input class="pc-note" data-i="' + i + '" value="' + esc(f.note || '')
                + '" placeholder="What this one is for (optional)" style="' + S.inp
                + 'margin-top:7px;padding:6px 9px;font:12px system-ui;"/>'
                + '</div>'
                + '<div style="flex:0 0 auto;display:flex;flex-direction:column;gap:6px;align-items:stretch;">'
                + '<select class="pc-role" data-i="' + i + '" style="' + S.inp + 'padding:6px 8px;font:12px system-ui;">'
                // A file that IS the primary design shows that, and cannot be made something
                // else from here: the select would otherwise fall back to its first option and
                // quietly reassign the file on the next change. Use the badge to unmark it.
                + (isPrimary
                    ? '<option selected disabled>' + esc(SL.byKey.primary.label) + '</option>'
                    : '')
                + roleList().map((r) => '<option' + (!isPrimary && r === (f.role || 'Other') ? ' selected' : '')
                    + '>' + esc(r) + '</option>').join('')
                + '</select>'
                + '<div style="display:flex;gap:6px;">'
                + (k.app ? ('<button type="button" class="pc-open" data-i="' + i + '" style="cursor:pointer;'
                    + 'border-radius:7px;padding:6px 11px;font:700 11.5px system-ui;border:1px solid rgba(255,255,255,0.22);'
                    + 'background:transparent;color:#fff;">Open</button>') : '')
                + '<button type="button" class="pc-primary" data-i="' + i + '" style="cursor:pointer;'
                + 'border-radius:7px;padding:6px 11px;font:700 11.5px system-ui;border:1px solid rgba(251,191,36,0.5);'
                + 'background:transparent;color:' + S.C.warnInk + ';">' + (isPrimary ? 'Unset' : 'Primary') + '</button>'
                + '<button type="button" class="pc-drop" data-i="' + i + '" style="cursor:pointer;'
                + 'border-radius:7px;padding:6px 11px;font:700 11.5px system-ui;border:1px solid rgba(252,165,165,0.45);'
                + 'background:transparent;color:' + S.C.bad + ';">Remove</button>'
                + '</div></div></div>';
        };

        const draw = () => {
            const files = doc.files || [];
            const banner = SN.banner(doc, S);
            body.innerHTML = '<div class="pc-col" style="flex:1 1 460px;max-width:720px;">'
                + banner
                + S.sec('The project', { first: !banner })
                + '<label for="pc-name" style="' + S.lbl + 'margin-top:12px;color:' + S.C.warnInk
                + ';">Project name' + S.tag(doc.name ? '' : 'required') + '</label>'
                + '<input id="pc-name" value="' + esc(doc.name) + '" placeholder="What this project is"'
                + ' style="' + (doc.name ? S.inp : S.reqInp) + '"/>'
                // CALLED A DESCRIPTION, NOT A SUMMARY. The page now carries a summary of its own
                // at the top, written at each save; two things called the same word on one page
                // is one too many, and this is the one somebody types.
                + '<label for="pc-summary" style="' + S.lbl + '">Description' + S.tag('optional') + '</label>'
                + '<textarea id="pc-summary" rows="3" placeholder="A sentence or two: what it is for, and for whom"'
                + ' style="' + S.inp + 'resize:vertical;">' + esc(doc.summary) + '</textarea>'
                + '<div class="cs-stack" style="display:flex;gap:12px;flex-wrap:wrap;">'
                + '<div style="flex:1 1 150px;"><label for="pc-status" style="' + S.lbl + '">Status</label>'
                + '<select id="pc-status" style="' + S.inp + '">'
                + ['Active', 'Planning', 'On hold', 'Complete', 'Stopped']
                    .map((x) => '<option' + (x === doc.status ? ' selected' : '') + '>' + esc(x) + '</option>').join('')
                + '</select></div>'
                + '<div style="flex:1 1 130px;"><label for="pc-started" style="' + S.lbl + '">Started' + S.tag('optional') + '</label>'
                + '<input id="pc-started" type="date" value="' + esc(doc.started) + '" style="' + S.inp + '"/></div>'
                + '<div style="flex:1 1 130px;"><label for="pc-due" style="' + S.lbl + '">Due' + S.tag('optional') + '</label>'
                + '<input id="pc-due" type="date" value="' + esc(doc.due) + '" style="' + S.inp + '"/></div>'
                + '</div>'

                // NO HEADING AND NO EXPLANATION. It said "The files it is made of" over a
                // paragraph about how a project points at files rather than holding copies and
                // how to mark a primary. All true, all read once, and all standing between
                // somebody and the control that does the thing. The dropdown below says what it
                // is for, and the rows say what is in it.
                + S.sec('')
                // ONE CONTROL: say what you are adding, and the files that could be it are what
                // you are shown. It was two buttons, "Add Design" and "Add another file", and the
                // second showed every file in the account on the theory that the person knows
                // which extensions count. Saying what it is first is one more choice and several
                // fewer things to read.
                + '<div class="cs-stack" style="margin-top:12px;display:flex;gap:10px;'
                + 'align-items:center;flex-wrap:wrap;">'
                + '<select id="pc-add-kind" style="' + S.inp + 'width:auto;min-width:210px;">'
                + '<option value="">Add a file\u2026</option>'
                + addList().map((x) => '<option value="' + esc(x.label) + '" title="' + esc(x.note)
                    + '">' + esc(x.label) + '</option>').join('')
                + '</select>'
                + '</div>'
                + '<div id="pc-files" style="margin-top:6px;">'
                + (files.length ? files.map(fileRow).join('')
                    : '<div style="margin-top:10px;padding:14px;border-radius:10px;border:1px dashed '
                        + 'rgba(159,195,214,0.3);font:13px/1.6 system-ui;color:' + S.C.dim + ';">'
                        + 'Nothing yet. Add the editor design, the workbook its costs are in, and whatever '
                        + 'else belongs to this project.</div>')
                + '</div>'

                // No standing explanation under the heading either: it said the same thing
                // every time, to somebody who by now knows it, above the rows that are the
                // actual answer.
                + S.sec('Status')
                + SL.all(doc).filter((x) => SL.pathOf(doc, x.key)).map(slotRow).join('')
                // THE EMPTY POSITIONS, AS A ROW OF BUTTONS. The sentence each one used to print
                // is its tooltip; the label says which question it answers, which is the part
                // worth reading every time.
                + (() => {
                    const left = SL.all(doc).filter((x) => !SL.pathOf(doc, x.key));
                    if (!left.length) return '';
                    return '<div style="margin-top:' + (SL.filled(doc) ? '14' : '12') + 'px;">'
                        + '<div style="font:12px system-ui;color:' + S.C.quiet + ';margin-bottom:8px;">'
                        + (SL.filled(doc) ? 'Not yet:' : 'Nothing recorded yet. Add what there is:')
                        + '</div>'
                        + '<div style="display:flex;gap:8px;flex-wrap:wrap;">'
                        + left.map((x) => '<button type="button" class="pc-slot-add" data-k="'
                            + esc(x.key) + '" title="' + esc(x.note) + '" style="cursor:pointer;'
                            + 'border-radius:8px;padding:8px 14px;font:700 12px system-ui;'
                            + 'border:1px dashed rgba(159,195,214,0.42);background:rgba(255,255,255,0.02);'
                            + 'color:#cfe6f0;">' + esc(x.label)
                            // A position the project invented can be dropped, and with no row of
                            // its own left to drop it from, the cross goes on the button.
                            + '</button>'
                            + (x.custom
                                ? ('<button type="button" class="pc-slot-drop" data-k="' + esc(x.key)
                                    + '" title="Remove the ' + esc(x.label) + ' position" '
                                    + 'style="cursor:pointer;border-radius:8px;padding:8px 10px;'
                                    + 'font:700 12px system-ui;border:1px solid rgba(255,255,255,0.14);'
                                    + 'background:transparent;color:' + S.C.quiet + ';margin-left:-4px;">'
                                    + '\u2715</button>')
                                : '')).join('')
                        + '</div></div>';
                })()
                + '<div class="cs-stack" style="display:flex;gap:8px;align-items:flex-end;'
                + 'flex-wrap:wrap;margin-top:14px;">'
                + '<label style="flex:1 1 240px;max-width:360px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">Another position</span>'
                + '<input id="pc-slot-new" placeholder="what else this project has to get to" '
                + 'maxlength="60" style="' + S.inp + '"></label>'
                + A('pc-slot-addnew', 'Add it')
                + '</div>'

                // The explanation only while there is nothing to explain it ABOUT. Over a chart
                // that is already on the screen, a paragraph saying what a chart is reads as
                // filler, and it was three lines of it every single time.
                + S.sec('Schedule and cost', {
                    sub: hasPlan() ? '' : 'What this project does, in what order, for how long and '
                        + 'at what cost, drawn as a chart.'
                })
                + '<div id="pc-plan" style="margin-top:14px;"></div>'
                + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">'
                + A('pc-gantt', hasPlan() ? 'Edit the schedule' : 'Build the schedule')
                + (hasPlan() ? A('pc-gantt-rm', 'Remove the schedule') : '')
                + '</div>'

                // "STILL TO COME" IS GONE. A page that tells its reader what it will do one day
                // spends their attention on something they cannot use, every time they open it,
                // and it is the one part of the page that is never about their project. The
                // compound summary will turn up when it turns up.

                + '</div>';
            wire();
            mark();
            drawPlan();
        };

        // STATUS IS WHAT HAS HAPPENED, NOT A LIST OF WHAT HAS NOT.
        //
        // Every position used to get a row whether or not it was filled, and every empty one
        // carried a sentence explaining what would go in it. Five cards of prose stood between
        // the reader and anything that was true of their own project. The argument for it was
        // that an empty position is itself an answer, and it is -- the first time somebody reads
        // the page. By the third it is a script.
        //
        // So the filled positions are the section. The empty ones become a row of small buttons
        // underneath, each one named for the position it fills, which is less to read AND fewer
        // presses than finding the right card and pressing the button on it. The sentence that
        // used to be printed is the button's tooltip, where it is available to somebody who
        // wants it and silent to everybody else.
        const slotRow = (slot) => {
            const p = SL.pathOf(doc, slot.key);
            // The date the POSITION was filled, which the project wrote down at the time.
            const when = p ? S.when(SL.dateOf(doc, slot.key)) : '';
            const f = p ? ((doc.files || []).filter((x) => x.path === p)[0] || { path: p }) : null;
            const nm = f ? ('' + (f.name || (('' + f.path).split('/').pop()) || 'file')) : '';
            const k = f ? K.of(nm) : null;
            return '<div class="cs-stack" style="display:flex;gap:12px;align-items:flex-start;'
                + 'padding:12px 14px;'
                + 'margin-top:8px;border-radius:10px;background:rgba(255,255,255,0.03);'
                + 'border:1px solid ' + (p ? 'rgba(34,197,94,0.4)' : 'rgba(255,255,255,0.10)') + ';">'
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:600 10.5px system-ui;letter-spacing:.09em;text-transform:uppercase;'
                + 'color:' + (p ? S.C.accent : '#5f8599') + ';">' + esc(slot.label) + '</div>'
                + (p
                    ? ('<div style="margin-top:4px;font:600 13.5px system-ui;overflow:hidden;'
                        + 'text-overflow:ellipsis;white-space:nowrap;">' + esc(nm) + '</div>'
                        + '<div style="margin-top:2px;font:11.5px system-ui;color:' + S.C.dim + ';">'
                        + [esc(k ? k.kind : ''), (when ? esc('added ' + when) : '')]
                            .filter(Boolean).join(' \u00b7 ') + '</div>')
                    : '')
                + '</div>'
                + '<div class="cs-rowacts" style="flex:0 0 auto;display:flex;gap:6px;'
                + 'align-items:center;flex-wrap:wrap;">'
                + (p
                    ? ((k && k.app ? ('<button type="button" class="pc-slot-open" data-k="' + esc(slot.key)
                        + '" style="cursor:pointer;border-radius:7px;padding:6px 12px;font:700 11.5px '
                        + 'system-ui;border:1px solid rgba(255,255,255,0.22);background:transparent;'
                        + 'color:#fff;">Open</button>') : '')
                        + '<button type="button" class="pc-slot-clear" data-k="' + esc(slot.key)
                        + '" style="cursor:pointer;border-radius:7px;padding:6px 12px;font:700 11.5px '
                        + 'system-ui;border:1px solid rgba(252,165,165,0.45);background:transparent;'
                        + 'color:' + S.C.bad + ';">Clear</button>')
                    : ('<button type="button" class="pc-slot-add" data-k="' + esc(slot.key)
                        + '" style="cursor:pointer;border-radius:7px;padding:7px 14px;font:700 12px '
                        + 'system-ui;border:1px solid ' + S.C.go + ';background:' + S.C.go + ';color:'
                        + S.C.goInk + ';">' + esc(slot.verb) + '</button>'))
                // A position the project added is the project's to drop again. The built-in
                // five are not: they are the questions asked of every programme.
                + (slot.custom
                    ? ('<button type="button" class="pc-slot-drop" data-k="' + esc(slot.key)
                        + '" title="Remove this position" style="cursor:pointer;border-radius:7px;'
                        + 'padding:6px 10px;font:700 11.5px system-ui;border:1px solid '
                        + 'rgba(255,255,255,0.18);background:transparent;color:' + S.C.quiet + ';">'
                        + '\u2715</button>')
                    : '')
                + '</div></div>';
        };

        // The one required field looks required while it is empty, and stops looking it once
        // it is filled, without redrawing the form under the cursor.
        // A SCHEDULE IS WORTH DRAWING when it has something on the calendar. clean() is the
        // renderer's own test, so this agrees with the picture rather than guessing at it.
        const hasPlan = () => !!PV.clean(doc.plan);

        const drawPlan = () => {
            const el = $('pc-plan');
            if (!el) return;
            const cleaned = PV.clean(doc.plan);
            if (!cleaned) {
                el.innerHTML = '<div style="padding:16px;border-radius:10px;border:1px dashed '
                    + 'rgba(159,195,214,0.3);font:13px/1.65 system-ui;color:' + S.C.dim + ';max-width:64ch;">'
                    + 'No schedule yet. Build one and the stages, their costs and whatever has been '
                    + 'reached so far are drawn here and on the project\u2019s dashboard.</div>';
                return;
            }
            el.innerHTML = PV.html(cleaned, { noHead: true });
        };

        const mark = () => {
            const n = $('pc-name');
            if (!n) return;
            const ok = !!('' + n.value).trim();
            n.style.cssText = ok ? S.inp : S.reqInp;
        };

        const touch = () => { dirty = true; };

        const wire = () => {
            const bindText = (id, key) => {
                const el = $(id);
                if (!el) return;
                el.oninput = () => { doc[key] = el.value; touch(); if (id === 'pc-name') mark(); };
            };
            bindText('pc-name', 'name');
            bindText('pc-summary', 'summary');
            bindText('pc-status', 'status');
            bindText('pc-started', 'started');
            bindText('pc-due', 'due');
            const st = $('pc-status');
            if (st) st.onchange = () => { doc.status = st.value; touch(); };

            const g = $('pc-gantt');
            if (g) g.onclick = async () => {
                try {
                    const plan = await exec('project/gantt.js', {
                        plan: doc.plan,
                        // A schedule with no name of its own is this project's schedule, and
                        // saying so beats an empty box.
                        title: ('' + (doc.name || '')).trim(),
                        hide: wrap,
                        // SAVE WITHOUT COMING BACK HERE. The schedule editor owns no document,
                        // so saving from it means writing this one -- otherwise its only way out
                        // was to hand the plan back and leave it unsaved on a screen behind it,
                        // with nothing saying that closing the tab would lose the lot.
                        save: async (p) => {
                            doc.plan = p;
                            dirty = true;
                            await writeDoc();
                            // A schedule is most of what the summary is about, so a save from
                            // that screen earns a new one as much as a save from this one.
                            addNote();
                        }
                    });
                    // Whether or not it saved along the way, the plan it was last holding is
                    // the one this project has.
                    if (plan) { doc.plan = plan; touch(); }
                    draw();
                } catch (e) {
                    alarm('The schedule editor could not be opened: ' + (e && e.message ? e.message : e));
                }
            };
            // Removing it takes two presses rather than a dialog: a dialog opened from this
            // screen renders underneath it and cannot be seen.
            let rmArmed = false;
            const grm = $('pc-gantt-rm');
            if (grm) grm.onclick = () => {
                if (!rmArmed) {
                    rmArmed = true;
                    grm.textContent = 'Really remove it';
                    alarm('Press again to drop the schedule from this project. Nothing else changes.');
                    return;
                }
                doc.plan = null;
                touch(); draw();
                alarm('Schedule removed.');
            };

            const addKindSel = $('pc-add-kind');
            if (addKindSel) addKindSel.onchange = async () => {
                const entry = SL.forLabel(doc, addKindSel.value);
                // Back to "Add a file…" either way: it is a verb, not a setting, and leaving the
                // last thing added sitting in it reads as a state the project is in.
                addKindSel.value = '';
                if (!entry) return;
                const picked = await askFor(entry);
                if (!picked || !picked.path) return;
                if (entry.kind) {
                    // A plain label: the file joins the project carrying it, and answers no
                    // position.
                    addPath(picked.path, picked.name, entry.label);
                } else {
                    // A position: filling it adds the file too, and dates it.
                    SL.set(doc, entry.key, picked.path, picked.name);
                }
                touch(); draw();
                alarm((picked.uploaded ? 'Uploaded ' + picked.name + ' as ' : 'Added ' + picked.name + ' as ')
                    + entry.label.toLowerCase() + '. Save the project to keep it.');
            };


            const newSlot = $('pc-slot-new');
            const addNew = $('pc-slot-addnew');
            if (addNew) addNew.onclick = () => {
                const label = ('' + ((newSlot && newSlot.value) || '')).trim();
                if (!label) { alarm('Give the position a name first: what is it this project has to get to?'); return; }
                const row = SL.addSlot(doc, label);
                if (!row) { alarm('That is as many positions as a project can hold.'); return; }
                touch(); draw();
                alarm('Added ' + label + ', dated today. Add a file to it when there is one.');
            };
            // Enter in the box is the same press as the button: typing a name and then having to
            // find the button is two actions for one intention.
            if (newSlot) newSlot.onkeydown = (e) => {
                if (e && e.key === 'Enter') { try { e.preventDefault(); } catch (e2) { } if (addNew) addNew.onclick(); }
            };
            for (const el of wrap.querySelectorAll('.pc-slot-drop')) {
                el.onclick = () => {
                    const slot = SL.find(doc, el.getAttribute('data-k'));
                    SL.removeSlot(doc, el.getAttribute('data-k'));
                    touch(); draw();
                    alarm('Removed the ' + ((slot && slot.label) || 'position')
                        + ' position. Any file that was in it is still in this project.');
                };
            }
            for (const el of wrap.querySelectorAll('.pc-slot-add')) {
                el.onclick = async () => {
                    const slot = SL.find(doc, el.getAttribute('data-k'));
                    if (!slot) return;
                    const picked = await askFor(slot);
                    if (picked && picked.path) {
                        SL.set(doc, slot.key, picked.path, picked.name);
                        touch(); draw();
                        alarm((picked.uploaded ? 'Uploaded ' + picked.name + ' and set it as '
                            : 'Set ' + picked.name + ' as ') + slot.label.toLowerCase()
                            + ', dated today. Save the project to keep it.');
                    }
                };
            }
            for (const el of wrap.querySelectorAll('.pc-slot-open')) {
                el.onclick = () => {
                    const p = SL.pathOf(doc, el.getAttribute('data-k'));
                    if (!p) return;
                    K.open(p);
                };
            }
            for (const el of wrap.querySelectorAll('.pc-slot-clear')) {
                el.onclick = () => {
                    // Clearing a position leaves the file in the project: it is no longer the
                    // answer to that question, which is not the same as having nothing to do
                    // with the work. No confirmation for that reason -- nothing is lost.
                    SL.clear(doc, el.getAttribute('data-k'));
                    touch(); draw();
                };
            }
            for (const el of wrap.querySelectorAll('.pc-note')) {
                el.oninput = () => {
                    const i = +el.getAttribute('data-i');
                    if (doc.files[i]) { doc.files[i].note = el.value; touch(); }
                };
            }
            for (const el of wrap.querySelectorAll('.pc-role')) {
                el.onchange = () => {
                    const i = +el.getAttribute('data-i');
                    const f = doc.files[i];
                    if (!f) return;
                    const slot = slotForRole(el.value);
                    if (slot) {
                        // Naming a position here and filling it in Status are the same
                        // statement. SL.set does the rest: it empties whichever other position
                        // held this file, since a file answers one question, and dates this one.
                        SL.set(doc, slot.key, f.path, f.name);
                    } else {
                        // A plain label is not an answer to any of the positions, so the file
                        // leaves the one it was in rather than sitting in two states at once.
                        for (const x of SL.all(doc)) if (SL.pathOf(doc, x.key) === f.path) SL.clear(doc, x.key);
                        f.role = el.value;
                    }
                    touch(); draw();
                };
            }
            for (const el of wrap.querySelectorAll('.pc-open')) {
                el.onclick = () => openFile(+el.getAttribute('data-i'));
            }
            for (const el of wrap.querySelectorAll('.pc-primary')) {
                el.onclick = () => {
                    const i = +el.getAttribute('data-i');
                    const f = doc.files[i];
                    if (!f) return;
                    // Through the positions, like every other way of saying this. Done by hand
                    // it set doc.primary and a role string and nothing else, so the primary
                    // design carried no date while every other position recorded one.
                    if (SL.pathOf(doc, 'primary') === f.path) SL.clear(doc, 'primary');
                    else SL.set(doc, 'primary', f.path, f.name);
                    touch(); draw();
                };
            }
            for (const el of wrap.querySelectorAll('.pc-drop')) {
                el.onclick = () => {
                    const i = +el.getAttribute('data-i');
                    const f = doc.files[i];
                    if (!f) return;
                    // REMOVING IT FROM THE PROJECT IS NOT DELETING IT, and that is why this
                    // does not ask. The file stays in My Files, untouched; all that changes is
                    // that the project stops pointing at it, and Add puts it back. There is
                    // nothing here worth a confirmation.
                    //
                    // It USED to ask, through baja/lib/confirm.js, which falls back to a
                    // widget-layer modal when there is no graph canvas -- and this screen is a
                    // fixed overlay above that layer, so the question appeared BEHIND it.
                    // Pressing Remove looked exactly like pressing nothing. Third time that
                    // trap has been walked into from one of these overlays.
                    const nm = f.name || (('' + f.path).split('/').pop()) || 'that file';
                    if (doc.primary === f.path) doc.primary = '';
                    for (const k of Object.keys(doc.slots || {})) {
                        if (doc.slots[k] === f.path) delete doc.slots[k];
                    }
                    doc.files.splice(i, 1);
                    touch(); draw();
                    alarm('Removed ' + nm + ' from this project. The file itself is untouched '
                        + 'in My Files.');
                };
            }
        };

        // ---- adding ------------------------------------------------------------------------------
        const addPath = (p, name, role) => {
            const q = ('' + (p || '')).trim();
            if (!q) return false;
            if ((doc.files || []).some((f) => f.path === q)) {
                alarm('That file is already in this project.');
                return false;
            }
            const nm = ('' + (name || '')).trim() || (q.split('/').pop() || 'file');
            const k = kindOf(nm);
            // THE FIRST DESIGN ADDED IS THE PRIMARY ONE. A project usually has exactly one, and
            // making the common case happen by itself beats a badge nobody notices they have to
            // press. A second design changes nothing, because by then it is a real choice.
            // Routed through the positions like every other way of saying it, so it is dated.
            const firstDesign = SL.DESIGN.test(nm) && !SL.pathOf(doc, 'primary');
            if (firstDesign) {
                SL.set(doc, 'primary', q, nm);
                const row = doc.files.filter((f) => f.path === q)[0];
                if (row) { row.kind = k.kind; row.note = ''; }
            } else {
                doc.files.push({
                    path: q, name: nm,
                    role: ('' + (role || '')).trim() || (k.kind === 'Editor design' ? 'Design' : 'Other'),
                    kind: k.kind, note: '', added: new Date().toISOString().slice(0, 10)
                });
            }
            alarm('');
            touch();
            draw();
            return true;
        };

        // ADD BY KIND, NOT BY BROWSING. "Add a file" opened the Angular file browser and
        // "Add the open design" needed a design to already be open in the editor -- which, from
        // a project page reached from the home screen, there never is: it answered with a red
        // "No design is open" and nothing else. Both are replaced by a list of the files that
        // could actually be the answer, found by extension.
        //
        // The caller says which extensions it is asking for, so a project asking for its design
        // is not a file-system expedition through every file in the account.
        const askFor = async (slot) => {
            try {
                return await exec('project/pick-from-files.js', {
                    hide: wrap,
                    title: slot.label,
                    blurb: slot.note,
                    match: slot.match,
                    empty: slot.empty,
                    verb: slot.verb || 'Choose',
                    // An uploaded file lands beside the project rather than at the root of My
                    // Files: the project is what it belongs to.
                    uploadTo: (config && config.folder) || 'projects',
                    // For a POSITION, a file already in the project is a candidate: it can be in
                    // the list and not yet be the answer to this question. For a plain label it
                    // is not, because adding it again is a duplicate somebody then has to find
                    // and remove.
                    exclude: slot.kind ? (doc.files || []).map((f) => f.path) : []
                });
            } catch (e) { alarm('Could not read your files: ' + (e && e.message ? e.message : e)); return null; }
        };

        const openFile = (i) => {
            const f = doc.files[i];
            if (!f) return;
            const k = kindOf(f.name || f.path);
            if (!k.app) { alarm('There is no app here that opens a ' + k.kind + '.'); return; }
            // No save-first gate any more: the file opens in a new tab, so this page and its
            // unsaved edits stay exactly where they are. That message was the button's whole
            // behaviour for anyone who had typed anything.
            K.open(f.path);
        };

        // ---- saving -------------------------------------------------------------------------------
        // WRITING THE PROJECT, with no screen of its own attached. It throws rather than
        // reporting, so a caller that is not this screen -- the schedule editor, which owns no
        // document and has its own Save -- can say what went wrong in its own words instead of
        // being told nothing while this screen talks to itself underneath it.
        const writeDoc = async () => {
            const name = ('' + (doc.name || '')).trim();
            if (!name) throw new Error('the project needs a name first');
            doc.updated = new Date().toISOString();
            doc.updatedBy = user;
            if (!doc.createdBy) doc.createdBy = user;
            if (!doc.created) doc.created = doc.updated;
            const rs = await POSTJSON({
                name: slug(name) + '.project', key: 'user', user: user,
                spath: (config && config.folder) || 'projects',
                value: JSON.stringify(doc)
            }, host + '/save-user-data');
            if (!rs || !(rs.status === 'saved' || rs.path)) {
                throw new Error((rs && (rs.error || rs.msg || rs.status)) || 'the project was not saved');
            }
            docPath = ('' + (rs.path || docPath)).replace(/\/{2,}/g, '/');
            dirty = false;
            // The URL now names a real file, so a reload comes back to this project rather than
            // to an empty console.
            try { window.history.replaceState({}, '', '/app/project/console?path=' + encodeURIComponent(docPath)); } catch (e) { }
            return docPath;
        };

        // THE ONE-LINE SUMMARY, BUILT AFTER THE SAVE AND NEVER BEFORE IT.
        //
        // The project is written first and the sentence is written second, as its own save. Two
        // reasons, and the first is the one that decides it: a model takes seconds and can fail,
        // and nothing about pressing Save should wait on a sentence or be lost to one. The
        // second is that the sentence describes the project AS SAVED, so it has to be written
        // from what actually reached the server rather than from what was about to.
        //
        // The status object is worked out here, from the document, with no model involved
        // (project/status-note.js), and the previous one travels with the previous sentence, so
        // "what happened last time" is the difference between two snapshots of the same facts
        // rather than a model's impression. If the sentence cannot be written, the status object
        // is saved on its own and the screens read their plainer summary off it.
        let noting = false;
        const addNote = async () => {
            if (noting) return;
            noting = true;
            try {
                const st = SN.build(doc, user);
                const ch = SN.changed(doc.note && doc.note.status, st);
                const got = await SN.ask(st, ch);
                doc.note = {
                    line: got.line || '',
                    // Said plainly, because this sits where a measurement would: the sentence
                    // is a model reading the status object aloud, and the object is beside it.
                    written_by: got.line ? 'model' : '',
                    model: got.model || '',
                    built: new Date().toISOString(),
                    status: st,
                    changed: ch
                };
                // A second write, quiet: the project is already safe and this only adds to it.
                // A failure here loses the sentence, not the work.
                try { await writeDoc(); } catch (e) { }
                draw();
            } catch (e) {
                // Nothing to report: the project saved, and a project with no sentence shows
                // the one its own figures make.
            } finally { noting = false; }
        };

        const save = async () => {
            if (!('' + (doc.name || '')).trim()) {
                alarm('Give the project a name first.');
                try { $('pc-name').focus(); } catch (e) { }
                return false;
            }
            const b = $('pc-save');
            if (b) { b.disabled = true; b.textContent = 'Saving...'; }
            try {
                await writeDoc();
                alarm('');
                if (b) { b.textContent = 'Saved'; setTimeout(() => { try { b.textContent = 'Save'; } catch (e) { } }, 1400); }
                // Not awaited: the save is done and the person can carry on. The summary lands
                // a moment later and redraws the one line it belongs to.
                addNote();
                return true;
            } catch (e) {
                alarm('Not saved: ' + (e && e.message ? e.message : e));
                if (b) b.textContent = 'Save';
                return false;
            } finally {
                if (b) b.disabled = false;
            }
        };

        // ---- the other head buttons -------------------------------------------------------------------
        // WHICH PROJECTS EXIST IS ITS OWN SCREEN, not a file browser. Asking "which file?"
        // of somebody who wants to know which PROJECTS there are is the wrong question, and
        // it answers with every file in the account. project/projects-screen.js reads the
        // projects and lists them: name, state, how many files, when it was last saved.
        const openProjects = async () => {
            const wasHidden = wrap.style.display;
            try {
                wrap.style.display = 'none';
                const picked = await exec('project/projects-screen.js', {});
                wrap.style.display = wasHidden;
                if (!picked) return;
                if (picked.create) {
                    // "Start a project" from that screen means a NEW one, and this console
                    // with nothing in it is already that. Nothing to do but come back to it.
                    return;
                }
                if (picked.path) {
                    // Another project opens as its dashboard, the same as everywhere else: the
                    // console is where a project is CHANGED, and arriving in it to read one is
                    // how a stray keystroke becomes an edit.
                    try { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); } catch (e) { }
                    try { window.history.pushState({}, '', '/app/project/dashboard?path=' + encodeURIComponent(picked.path)); } catch (e) { }
                    exec('project/dashboard', picked.path);
                }
            } catch (e) {
                wrap.style.display = wasHidden;
                alarm('Could not list your projects: ' + (e && e.message ? e.message : e));
            }
        };

        // DONE IS THE WAY BACK TO READING IT. Editing is a thing somebody finishes, and
        // without this the only way out of the form was Close, which leaves the project
        // altogether. It saves first when there is anything to save, because leaving the editor
        // is the moment somebody expects their edits to be kept.
        $('pc-done').onclick = async () => {
            if (dirty) { await save(); if (dirty) return; }
            if (!docPath) { alarm('Give the project a name and save it first.'); return; }
            try { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); } catch (e) { }
            try { window.history.pushState({}, '', '/app/project/dashboard?path=' + encodeURIComponent(docPath)); } catch (e) { }
            exec('project/dashboard', docPath);
        };
        $('pc-save').onclick = () => save();
        // CLOSING WITH UNSAVED EDITS ASKS ON THE BUTTON ITSELF. The modal it used to ask
        // through renders under this overlay and could not be seen, so Close either did
        // nothing (looking broken) or threw the edits away (looking careless). Pressing it once
        // with unsaved work says what will be lost; pressing it again goes.
        let closeArmed = false;
        $('pc-close').onclick = () => {
            if (!dirty) { leaveFor('baja/home.js', '/app/home'); return; }
            if (!closeArmed) {
                closeArmed = true;
                alarm('There are unsaved changes. Press Close again to leave without saving, '
                    + 'or Save first.');
                try { $('pc-close').textContent = 'Close without saving'; } catch (e) { }
                return;
            }
            leaveFor('baja/home.js', '/app/home');
        };
        $('pc-share').onclick = async () => {
            if (!docPath) { alarm('Save the project first, then share it.'); return; }
            if (dirty) { alarm('Save the project first: sharing sends what is saved.'); return; }
            try {
                const openShare = await exec('manchester/design-share.js');
                openShare(null, slug(doc.name), {
                    what: 'project', ext: '.project', viewer: 'project/console',
                    note: 'The project is shared as it was last saved. The files it points at are '
                        + 'not shared with it.',
                    textOf: async () => {
                        // The SAVED one, read back rather than the one on screen: sharing sends
                        // what is saved, and this is refused above when there are unsaved edits.
                        const got = docOf(await read(docPath));
                        if (!got || got.kind !== 'project') {
                            throw new Error('the saved project could not be read. Save it first, then share.');
                        }
                        return JSON.stringify(got);
                    }
                });
            } catch (e) { alarm('Could not open sharing: ' + (e && e.message ? e.message : e)); }
        };

        draw();
        // ARRIVING TO OPEN ONE. The home screen's "Projects already under way" sends
        // config.open rather than keeping its own list of what exists: two lists of the same
        // files, in two places, is two answers to the same question. An empty project is
        // already drawn behind the picker, so closing it leaves a usable screen rather than
        // nothing.
        if (!docPath && config && config.open) {
            openProjects();
        }
        if (docPath && !doc.name) {
            alarm('That project could not be read, so this is a new one. Nothing has been overwritten: '
                + 'saving writes a file named after whatever you call it.');
        }
        try { $('pc-name').focus(); } catch (e) { }
        return true;
    })();
}

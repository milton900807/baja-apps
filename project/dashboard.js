function (path, config) {

    // ONE PROJECT, AT A GLANCE.
    //
    //   /app/project/dashboard?path=<the .project file>
    //
    // Opening a project used to drop straight into the form that edits it: fourteen fields and
    // a file list with Remove buttons on it, when the question was "what is this project?".
    // Most of the time a project is opened to be READ -- which design is the one that matters,
    // what is in it, where it has got to -- and editing is the rarer thing done afterwards.
    // So this is what opens, and Edit is a button on it.
    //
    // NOTHING HERE WRITES. Every control either opens a file in the app that owns it, or goes
    // to the console to make a change. That is worth more than it sounds: a screen somebody
    // reads is a screen they should be able to click around without wondering what they have
    // just changed.
    //
    // Cost, schedule and the compound summary belong on this page when they exist. They are
    // named at the bottom as still to come, with where they will be read from, rather than
    // left as a gap the reader has to guess the meaning of.

    return (async () => {
        const S = await exec('baja/ui/console-shell.js');
        const K = await exec('project/file-kinds.js');
        const SL = await exec('project/slots.js');
        // One renderer for a plan, shared with the project console and the public campaign page.
        const PV = await exec('fundraise/plan-view.js');
        const SN = await exec('project/status-note.js');
        const esc = S.esc;
        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-project-dashboard';
        const qp = (k) => { try { return new URL(window.location.href).searchParams.get(k); } catch (e) { return null; } };
        const docPath = ('' + (path || qp('path') || '')).trim();

        if (!user) {
            S.signInFirst({
                id: ID, title: 'Project',
                line: 'Sign in to open a project. Projects are saved in your own files, so this '
                    + 'screen needs an account.'
            });
            return false;
        }

        // WHAT /load-file ANSWERS WITH is the document, not { value }: it reads the file,
        // inflates it when it is compressed, parses the JSON and returns that as the response
        // body. The wrapper fields are still read, because a refusal arrives shaped like one.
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

        let doc = null;
        try { doc = docOf(await read(docPath)); } catch (e) { doc = null; }

        const A = (id, label, kind) => S.btn(id, label, kind);
        const wrap = S.frame({
            id: ID,
            title: (doc && ('' + (doc.name || '')).trim()) || 'Project',
            blurb: 'What this project is made of, and its status.',
            user: user,
            menu: [{ key: 'projects', label: 'All projects' }, { key: 'home', label: 'Home' }],
            actions: A('pd-projects', 'All projects') + A('pd-share', 'Share') + A('pd-edit', 'Edit', 'go')
        });
        document.body.appendChild(wrap);
        try { document.title = (doc && doc.name) ? ('Project: ' + doc.name) : 'Project'; } catch (e) { }
        const body = wrap.querySelector('.cs-body');
        const $ = (id) => wrap.querySelector('#' + id);

        const close = () => { try { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); } catch (e) { } };
        const goProjects = async () => {
            close();
            const picked = await exec('project/projects-screen.js', {});
            if (!picked) { try { exec('baja/home.js'); } catch (e) { } return; }
            if (picked.create) {
                try { window.history.pushState({}, '', '/app/project/console'); } catch (e) { }
                exec('project/console', '');
                return;
            }
            if (picked.path) {
                try { window.history.pushState({}, '', '/app/project/dashboard?path=' + encodeURIComponent(picked.path)); } catch (e) { }
                exec('project/dashboard', picked.path);
            }
        };
        const goEdit = () => {
            close();
            try { window.history.pushState({}, '', '/app/project/console?path=' + encodeURIComponent(docPath)); } catch (e) { }
            exec('project/console', docPath);
        };
        S.wireMenu(wrap, ID, (k) => {
            if (k === 'projects') { goProjects(); return; }
            if (k === 'home') { close(); try { exec('baja/home.js'); } catch (e) { } return; }
        });
        $('pd-projects').onclick = () => goProjects();
        $('pd-edit').onclick = () => goEdit();
        $('pd-share').onclick = async () => {
            try {
                const openShare = await exec('manchester/design-share.js');
                openShare(null, ('' + ((doc && doc.name) || 'project')).toLowerCase().replace(/[^a-z0-9]+/g, '-'), {
                    what: 'project', ext: '.project', viewer: 'project/dashboard',
                    note: 'The project is shared as it was last saved. The files it points at are '
                        + 'not shared with it.',
                    textOf: async () => {
                        const got = docOf(await read(docPath));
                        if (!got || got.kind !== 'project') throw new Error('the saved project could not be read.');
                        return JSON.stringify(got);
                    }
                });
            } catch (e) { say('Could not open sharing: ' + (e && e.message ? e.message : e)); }
        };

        const say = (m) => {
            const a = $(ID + '-alarm');
            if (!a) return;
            if (!m) { a.style.display = 'none'; a.textContent = ''; return; }
            a.style.display = 'block';
            a.textContent = '' + m;
        };

        if (!doc || doc.kind !== 'project') {
            body.innerHTML = '<div style="flex:1 1 520px;max-width:760px;">'
                + S.sec('This project could not be read', { first: true })
                + '<div style="margin-top:12px;padding:14px 16px;border-radius:10px;'
                + 'border:1px solid rgba(252,165,165,0.5);background:rgba(127,29,29,0.3);'
                + 'font:13px/1.65 system-ui;color:#fecaca;max-width:62ch;">'
                + 'The file is at <b>' + esc(docPath || '(no path)') + '</b> and either is not '
                + 'there any more, is not a project file, or this account cannot open it. '
                + 'Nothing has been changed.</div></div>';
            return true;
        }

        // ---- the page -------------------------------------------------------------------------
        const files = doc.files || [];
        const when = (iso) => S.when(iso);
        const nameOf = (f) => ('' + (f.name || (('' + f.path).split('/').pop()) || 'file'));

        const fact = (label, value) => '<div style="flex:0 1 auto;min-width:130px;">'
            + '<div style="font:600 10.5px system-ui;letter-spacing:.09em;text-transform:uppercase;'
            + 'color:#5f8599;">' + esc(label) + '</div>'
            + '<div style="margin-top:3px;font:600 14px system-ui;">' + (value || '<span style="color:'
                + S.C.dim + ';font-weight:400;">not set</span>') + '</div></div>';

        const fileRow = (f, i) => {
            const k = K.of(nameOf(f));
            const isPrimary = doc.primary && doc.primary === f.path;
            return '<div style="display:flex;gap:12px;align-items:flex-start;padding:11px 13px;'
                + 'margin-top:8px;border-radius:10px;background:rgba(255,255,255,0.03);'
                + 'border:1px solid ' + (isPrimary ? 'rgba(251,191,36,0.55)' : 'rgba(255,255,255,0.10)') + ';">'
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:600 13.5px system-ui;overflow:hidden;text-overflow:ellipsis;'
                + 'white-space:nowrap;">' + esc(nameOf(f))
                + (isPrimary ? ('<span style="margin-left:8px;padding:2px 8px;border-radius:999px;'
                    + 'background:' + S.C.warn + ';color:#3a2600;font:800 9.5px system-ui;'
                    + 'letter-spacing:.08em;text-transform:uppercase;vertical-align:1px;">Primary</span>') : '')
                + '</div>'
                + '<div style="margin-top:3px;font:11.5px system-ui;color:' + S.C.dim + ';">'
                + esc(k.kind) + (f.role ? (' · ' + esc(f.role)) : '') + '</div>'
                + (f.note ? ('<div style="margin-top:4px;font:12px/1.5 system-ui;color:#b9cddb;">'
                    + esc(f.note) + '</div>') : '')
                + '</div>'
                + '<div style="flex:0 0 auto;">'
                + (k.app
                    ? ('<button type="button" class="pd-open" data-i="' + i + '" style="cursor:pointer;'
                        + 'border-radius:7px;padding:7px 14px;font:700 12px system-ui;'
                        + 'border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;">Open</button>')
                    // Not a dead button: a PDF or a spreadsheet belongs to a project as much as
                    // a design does, it simply has no screen in this application.
                    : ('<span style="font:11.5px system-ui;color:#5f8599;">no viewer here</span>'))
                + '</div></div>';
        };

        // STATUS IS WHAT HAS HAPPENED, NOT A LIST OF WHAT HAS NOT.
        //
        // This section used to print every position whether or not it was filled, each empty one
        // carrying a sentence explaining what would go in it: five cards of "Not yet. The screen
        // these compounds went into, and the one its conclusions rest on." before the reader got
        // to anything that was actually true of the project. The argument for it was that an
        // empty position is itself an answer, and it is -- the first time somebody reads the
        // page. By the third time it is a script, and it pushes the real content off the screen.
        //
        // So the filled ones are the section, and what is missing is said once, by name, in a
        // line underneath. The reader still learns there is no dose-response; they just do not
        // read a paragraph about it.
        const slotRow = (slot) => {
            const p = SL.pathOf(doc, slot.key);
            const f = p ? (files.filter((x) => x.path === p)[0] || { path: p }) : null;
            const nm = f ? nameOf(f) : '';
            const k = f ? K.of(nm) : null;
            const isFirst = slot.key === 'primary';
            // The date the POSITION was filled, which the project wrote down at the time. Not
            // the date the FILE last changed: a design saved this morning may have been the
            // primary design since August, and this page should say August.
            const when = p ? S.when(SL.dateOf(doc, slot.key)) : '';
            return '<div class="cs-stack" style="display:flex;gap:12px;align-items:flex-start;'
                + 'padding:13px 15px;'
                + 'margin-top:8px;border-radius:10px;'
                + (p
                    ? ('background:' + (isFirst ? 'rgba(251,191,36,0.07)' : 'rgba(34,197,94,0.06)')
                        + ';border:1px solid ' + (isFirst ? 'rgba(251,191,36,0.5)' : 'rgba(34,197,94,0.35)') + ';')
                    : 'background:rgba(255,255,255,0.02);border:1px dashed rgba(159,195,214,0.26);')
                + '">'
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:600 10.5px system-ui;letter-spacing:.09em;text-transform:uppercase;'
                + 'color:' + (p ? (isFirst ? S.C.warnInk : S.C.accent) + '' : '#5f8599') + ';">'
                + esc(slot.label) + '</div>'
                + (p
                    ? ('<div style="margin-top:4px;font:600 15px system-ui;overflow:hidden;'
                        + 'text-overflow:ellipsis;white-space:nowrap;">' + esc(nm) + '</div>'
                        + '<div style="margin-top:2px;font:12px system-ui;color:' + S.C.dim + ';">'
                        + [esc(k ? k.kind : ''), (when ? esc('added ' + when) : '')]
                            .filter(Boolean).join(' \u00b7 ') + '</div>')
                    : '')
                + '</div>'
                + (p && k && k.app
                    ? ('<button type="button" class="pd-slot" data-k="' + esc(slot.key)
                        + '" style="flex:0 0 auto;cursor:pointer;border-radius:8px;padding:8px 15px;'
                        + 'font:700 12.5px system-ui;border:1px solid '
                        + (isFirst ? (S.C.warn + ';background:' + S.C.warn + ';color:#3a2600')
                            : 'rgba(255,255,255,0.22);background:transparent;color:#fff')
                        + ';">Open</button>')
                    : '')
                + '</div>';
        };

        const primaryFile = files.filter((f) => f.path === doc.primary)[0] || null;

        // The schedule, cleaned by the renderer's own rules: a plan that would not draw is a
        // plan this page says is not there, rather than an empty frame with a heading over it.
        const plan = PV.clean(doc.plan);

        // WHERE IT STANDS, FIRST. One line before the headings, because somebody opening a
        // project they have not touched for three weeks wants the answer before the layout.
        const banner = SN.banner(doc, S);

        body.innerHTML = '<div style="flex:1 1 520px;max-width:820px;">'
            + banner
            + S.sec('The project', { first: !banner })
            + (doc.summary
                ? ('<div style="margin-top:12px;font:14px/1.7 system-ui;color:#d6e4f0;max-width:68ch;">'
                    + esc(doc.summary) + '</div>')
                : ('<div style="margin-top:12px;font:13px system-ui;color:' + S.C.dim + ';">'
                    + 'No description. <b>Edit</b> adds one.</div>'))
            + '<div style="margin-top:16px;display:flex;gap:26px;flex-wrap:wrap;">'
            + fact('Status', esc(doc.status || ''))
            + fact('Started', esc(when(doc.started)) || (doc.started ? esc(doc.started) : ''))
            + fact('Due', esc(when(doc.due)) || (doc.due ? esc(doc.due) : ''))
            + fact('Files', '' + files.length)
            // WHEN AND BY WHOM, side by side. A file system records only when, so "by whom" is
            // true here because the console writes it at the moment of saving. A project saved
            // before that existed carries no author: it says so rather than naming whoever is
            // reading the screen.
            + fact('Last saved', doc.updated
                ? (esc(S.ago(doc.updated)) + '<span style="font:400 12px system-ui;color:'
                    + S.C.dim + ';"> \u00b7 ' + esc(when(doc.updated)) + '</span>')
                : '')
            + fact('Saved by', doc.updatedBy
                ? esc(doc.updatedBy === user ? 'you' : doc.updatedBy)
                : '<span style="color:' + S.C.dim + ';font-weight:400;">not recorded</span>')
            + (doc.createdBy && doc.createdBy !== doc.updatedBy
                ? fact('Started by', esc(doc.createdBy === user ? 'you' : doc.createdBy))
                : '')
            + '</div>'

            // THE NAMED POSITIONS, IN THE ORDER THE WORK HAPPENS IN: a design, the compounds
            // made from it, the screen they went into, the dose-response that came out, the raw
            // data underneath. Read top to bottom this section is the history of the programme,
            // which is what somebody opening a project is usually after.
            //
            // AN EMPTY POSITION GETS A NAME AND NOT A ROW. It used to get a row, on the argument
            // that "no dose-response yet" is an answer and a missing row reads as a page that
            // forgot to mention it. Both true, and both outweighed by what it cost: five cards
            // of standing prose above the handful of rows that were true of this project. The
            // names are listed in one line underneath instead, so nothing is unsaid and nothing
            // is said five times.
            //
            // No count either. Said once and by name beats counted: "0 of 5 filled in" over
            // five rows that each said "Not yet" was the same nothing said twice.
            + S.sec('Status')
            + (SL.all(doc).filter((x) => SL.pathOf(doc, x.key)).map(slotRow).join('')
                || ('<div style="margin-top:12px;font:13px/1.65 system-ui;color:' + S.C.dim
                    + ';max-width:64ch;">Nothing recorded against this project yet. '
                    + '<b>Edit</b> adds the design, the order, the screens and the data.</div>'))
            // WHAT IS NOT THERE, SAID ONCE AND BY NAME. A reader does still need to know that
            // there is no dose-response; they do not need a paragraph about what one would be.
            + (() => {
                const left = SL.all(doc).filter((x) => !SL.pathOf(doc, x.key)).map((x) => x.label);
                if (!left.length || !SL.filled(doc)) return '';
                return '<div style="margin-top:12px;font:12.5px/1.6 system-ui;color:#6f99ad;">'
                    + 'Not yet: ' + esc(left.join(', ').toLowerCase()) + '.</div>';
            })()

            + S.sec('Its files (' + files.length + ')')
            + (files.length
                ? files.map(fileRow).join('')
                : ('<div style="margin-top:12px;padding:14px;border-radius:10px;border:1px dashed '
                    + 'rgba(159,195,214,0.3);font:13px/1.65 system-ui;color:' + S.C.dim + ';max-width:62ch;">'
                    + 'Nothing yet. <b>Edit</b> adds the design, the workbook its costs are in, and '
                    + 'whatever else belongs to this project.</div>'))

            + (plan
                ? (S.sec('Schedule and cost', {
                    sub: plan.phases.length + (plan.phases.length === 1 ? ' stage' : ' stages')
                        + (plan.total > 0 ? ' \u00b7 ' + esc(PV.money(plan.total, plan.currency)) : '')
                        + (plan.milestones.length ? ' \u00b7 ' + plan.milestones.length
                            + (plan.milestones.length === 1 ? ' milestone' : ' milestones') : '')
                        + '. <b>Edit</b> changes it.'
                })
                    + '<div id="pd-plan" style="margin-top:16px;"></div>')
                : (S.sec('Schedule and cost', {
                    sub: 'Not built yet. <b>Edit</b> adds one.'
                })))

            // "Still to come" removed: see project/console.js. A page does not advertise its
            // own roadmap to somebody who opened it to read their project.

            + '</div>';

        // AFTER the body is in the document: the renderer writes its own markup, and building
        // it into the string above would mean escaping a picture.
        if (plan) { const pe = wrap.querySelector('#pd-plan'); if (pe) pe.innerHTML = PV.html(plan, { noHead: true }); }

        const openAt = (i) => {
            const f = files[i];
            if (!f) return;
            if (!K.open(f.path)) say('There is no app here that opens that file.');
        };
        for (const el of wrap.querySelectorAll('.pd-open')) {
            el.onclick = () => openAt(+el.getAttribute('data-i'));
        }
        for (const el of wrap.querySelectorAll('.pd-slot')) {
            el.onclick = () => {
                const p = SL.pathOf(doc, el.getAttribute('data-k'));
                if (!p) return;
                if (!K.open(p)) say('There is no app here that opens that file.');
            };
        }

        return true;
    })();
}

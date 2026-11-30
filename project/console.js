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
            files: [], primary: '', updated: ''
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
            blurb: 'One project: the designs, workbooks and data it is made of, and where it has got to.',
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
        const ROLES = ['Primary design', 'Design', 'Workbook', 'Analytics', 'Report', 'Data', 'Other'];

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
                + ROLES.map((r) => '<option' + (r === (f.role || 'Other') ? ' selected' : '') + '>' + esc(r) + '</option>').join('')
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
            body.innerHTML = '<div class="pc-col" style="flex:1 1 460px;max-width:720px;">'
                + S.sec('The project', { first: true })
                + '<label for="pc-name" style="' + S.lbl + 'margin-top:12px;color:' + S.C.warnInk
                + ';">Project name' + S.tag(doc.name ? '' : 'required') + '</label>'
                + '<input id="pc-name" value="' + esc(doc.name) + '" placeholder="What this project is"'
                + ' style="' + (doc.name ? S.inp : S.reqInp) + '"/>'
                + '<label for="pc-summary" style="' + S.lbl + '">Summary' + S.tag('optional') + '</label>'
                + '<textarea id="pc-summary" rows="3" placeholder="A sentence or two: what it is for, and for whom"'
                + ' style="' + S.inp + 'resize:vertical;">' + esc(doc.summary) + '</textarea>'
                + '<div style="display:flex;gap:12px;flex-wrap:wrap;">'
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

                + S.sec('The files it is made of', {
                    sub: 'A project points at the files it is made of rather than holding copies, so each '
                        + 'one stays editable where it belongs and the project never shows a design the '
                        + 'editor has moved on from. Mark the one design this project IS as its primary.'
                })
                + '<div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;">'
                + A('pc-add-design', 'Add Design', 'go') + A('pc-add', 'Add another file')
                + '</div>'
                + '<div id="pc-files" style="margin-top:6px;">'
                + (files.length ? files.map(fileRow).join('')
                    : '<div style="margin-top:10px;padding:14px;border-radius:10px;border:1px dashed '
                        + 'rgba(159,195,214,0.3);font:13px/1.6 system-ui;color:' + S.C.dim + ';">'
                        + 'Nothing yet. Add the editor design, the workbook its costs are in, and whatever '
                        + 'else belongs to this project.</div>')
                + '</div>'

                + S.sec('Still to come', {
                    sub: 'Cost and schedule, the timeline, and a summary of the compounds on the primary '
                        + 'design. They will be read from the workbook and the design this project already '
                        + 'points at rather than typed again here.'
                })
                + '</div>';
            wire();
            mark();
        };

        // The one required field looks required while it is empty, and stops looking it once
        // it is filled, without redrawing the form under the cursor.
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

            const addD = $('pc-add-design');
            if (addD) addD.onclick = () => addKind({
                title: 'Add a design',
                blurb: 'The designs in your folders. The project points at one; it stays where '
                    + 'it is and stays editable in the editor.',
                match: /\.(baja|design)$/i,
                empty: 'No .baja or .design files were found in your folders. Save a design in '
                    + 'the editor first and it will appear here.'
            });
            const add = $('pc-add');
            if (add) add.onclick = () => addKind({
                title: 'Add a file',
                blurb: 'Everything else this project is made of: the workbook its costs are in, '
                    + 'its data, a report.',
                match: /\.[A-Za-z0-9]+$/,
                empty: 'No files were found in your folders.'
            });

            for (const el of wrap.querySelectorAll('.pc-note')) {
                el.oninput = () => {
                    const i = +el.getAttribute('data-i');
                    if (doc.files[i]) { doc.files[i].note = el.value; touch(); }
                };
            }
            for (const el of wrap.querySelectorAll('.pc-role')) {
                el.onchange = () => {
                    const i = +el.getAttribute('data-i');
                    if (!doc.files[i]) return;
                    doc.files[i].role = el.value;
                    // Choosing "Primary design" as a role and marking a primary are the same
                    // statement; two ways to say it that disagreed would be worse than one.
                    if (el.value === 'Primary design') doc.primary = doc.files[i].path;
                    else if (doc.primary === doc.files[i].path) doc.primary = '';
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
                    if (doc.primary === f.path) { doc.primary = ''; if (f.role === 'Primary design') f.role = 'Design'; }
                    else {
                        doc.primary = f.path;
                        f.role = 'Primary design';
                        for (const g of doc.files) if (g !== f && g.role === 'Primary design') g.role = 'Design';
                    }
                    touch(); draw();
                };
            }
            for (const el of wrap.querySelectorAll('.pc-drop')) {
                el.onclick = () => {
                    const i = +el.getAttribute('data-i');
                    const f = doc.files[i];
                    if (!f) return;
                    // REMOVING IT FROM THE PROJECT IS NOT DELETING IT. The file stays in My
                    // Files; this only stops the project pointing at it. Said on the button's
                    // own confirmation rather than assumed.
                    const go = () => {
                        if (doc.primary === f.path) doc.primary = '';
                        doc.files.splice(i, 1);
                        touch(); draw();
                    };
                    try {
                        Promise.resolve(exec('baja/lib/confirm.js',
                            'Remove "' + (f.name || f.path) + '" from this project? The file itself stays '
                            + 'in My Files; only the project stops pointing at it.', go, 'Remove'))
                            .then((c) => { try { showModal(c); } catch (e) { go(); } })
                            .catch(() => go());
                    } catch (e) { go(); }
                };
            }
        };

        // ---- adding ------------------------------------------------------------------------------
        const addPath = (p, name) => {
            const q = ('' + (p || '')).trim();
            if (!q) return false;
            if ((doc.files || []).some((f) => f.path === q)) {
                alarm('That file is already in this project.');
                return false;
            }
            const nm = ('' + (name || '')).trim() || (q.split('/').pop() || 'file');
            const k = kindOf(nm);
            // The FIRST editor design added is the obvious primary: a project usually has one,
            // and making the common case happen by itself beats a badge nobody notices they
            // have to set. A second one changes nothing, because then it is a real choice.
            const firstDesign = /\.baja$/i.test(nm) && !doc.primary;
            doc.files.push({
                path: q, name: nm, role: firstDesign ? 'Primary design' : (k.kind === 'Editor design' ? 'Design' : 'Other'),
                kind: k.kind, note: '', added: new Date().toISOString().slice(0, 10)
            });
            if (firstDesign) doc.primary = q;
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
        const addKind = async (ask) => {
            try {
                const picked = await exec('project/pick-from-files.js', {
                    hide: wrap,
                    title: ask.title,
                    blurb: ask.blurb,
                    match: ask.match,
                    empty: ask.empty,
                    verb: 'Add',
                    // What is already here is not a candidate: offering it again invites a
                    // duplicate somebody then has to find and remove.
                    exclude: (doc.files || []).map((f) => f.path)
                });
                if (picked && picked.path) addPath(picked.path, picked.name);
            } catch (e) { alarm('Could not read your files: ' + (e && e.message ? e.message : e)); }
        };

        const openFile = (i) => {
            const f = doc.files[i];
            if (!f) return;
            const k = kindOf(f.name || f.path);
            if (!k.app) { alarm('There is no app here that opens a ' + k.kind + '.'); return; }
            // Leaving with unsaved edits loses them, and a project is cheap to save.
            if (dirty) { alarm('Save the project before opening a file, or your edits here are lost.'); return; }
            K.open(f.path, () => { try { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); } catch (e) { } });
        };

        // ---- saving -------------------------------------------------------------------------------
        const save = async () => {
            const name = ('' + (doc.name || '')).trim();
            if (!name) { alarm('Give the project a name first.'); try { $('pc-name').focus(); } catch (e) { } return; }
            doc.updated = new Date().toISOString();
            const fileName = slug(name) + '.project';
            const b = $('pc-save');
            if (b) { b.disabled = true; b.textContent = 'Saving...'; }
            try {
                const rs = await POSTJSON({
                    name: fileName, key: 'user', user: user,
                    spath: (config && config.folder) || 'projects',
                    value: JSON.stringify(doc)
                }, host + '/save-user-data');
                if (!rs || !(rs.status === 'saved' || rs.path)) {
                    throw new Error((rs && (rs.error || rs.status)) || 'the project was not saved');
                }
                docPath = ('' + (rs.path || docPath)).replace(/\/{2,}/g, '/');
                dirty = false;
                alarm('');
                // The URL now names a real file, so a reload comes back to this project rather
                // than to an empty console.
                try { window.history.replaceState({}, '', '/app/project/console?path=' + encodeURIComponent(docPath)); } catch (e) { }
                if (b) { b.textContent = 'Saved'; setTimeout(() => { try { b.textContent = 'Save'; } catch (e) { } }, 1400); }
            } catch (e) {
                alarm('Not saved: ' + (e && e.message ? e.message : e));
                if (b) b.textContent = 'Save';
            }
            if (b) b.disabled = false;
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
        $('pc-close').onclick = () => {
            const go = () => leaveFor('baja/home.js', '/app/home');
            if (!dirty) { go(); return; }
            try {
                Promise.resolve(exec('baja/lib/confirm.js',
                    'Close without saving? The changes to this project are not written yet.', go, 'Discard'))
                    .then((c) => { try { showModal(c); } catch (e) { go(); } })
                    .catch(() => go());
            } catch (e) { go(); }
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

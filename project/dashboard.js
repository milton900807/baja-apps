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
            blurb: 'What this project is made of, and where it has got to.',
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
        const when = (iso) => {
            const t = ('' + (iso || '')).trim();
            if (!t) return '';
            try {
                const d = new Date(t);
                return isNaN(+d) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
            } catch (e) { return ''; }
        };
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

        const primaryFile = files.filter((f) => f.path === doc.primary)[0] || null;

        body.innerHTML = '<div style="flex:1 1 520px;max-width:820px;">'
            + S.sec('The project', { first: true })
            + (doc.summary
                ? ('<div style="margin-top:12px;font:14px/1.7 system-ui;color:#d6e4f0;max-width:68ch;">'
                    + esc(doc.summary) + '</div>')
                : ('<div style="margin-top:12px;font:13px system-ui;color:' + S.C.dim + ';">'
                    + 'No summary. <b>Edit</b> adds one.</div>'))
            + '<div style="margin-top:16px;display:flex;gap:26px;flex-wrap:wrap;">'
            + fact('Status', esc(doc.status || ''))
            + fact('Started', esc(when(doc.started)) || (doc.started ? esc(doc.started) : ''))
            + fact('Due', esc(when(doc.due)) || (doc.due ? esc(doc.due) : ''))
            + fact('Files', '' + files.length)
            + fact('Last saved', esc(when(doc.updated)))
            + '</div>'

            // THE PRIMARY DESIGN GETS ITS OWN LINE. It is the answer to "what IS this project",
            // and in a list of nine files it is one row among nine.
            + S.sec('The design this project is')
            + (primaryFile
                ? ('<div style="margin-top:12px;padding:14px 16px;border-radius:10px;'
                    + 'border:1px solid rgba(251,191,36,0.5);background:rgba(251,191,36,0.07);">'
                    + '<div style="font:700 15px system-ui;color:' + S.C.warnInk + ';">'
                    + esc(nameOf(primaryFile)) + '</div>'
                    + '<div style="margin-top:3px;font:12px system-ui;color:#9fc4d4;">'
                    + esc(K.of(nameOf(primaryFile)).kind) + '</div>'
                    + '<div style="margin-top:10px;">'
                    + (K.of(nameOf(primaryFile)).app
                        ? '<button type="button" id="pd-open-primary" style="cursor:pointer;'
                            + 'border-radius:8px;padding:8px 16px;font:700 12.5px system-ui;'
                            + 'border:1px solid ' + S.C.warn + ';background:' + S.C.warn
                            + ';color:#3a2600;">Open the design</button>'
                        : '')
                    + '</div></div>')
                : ('<div style="margin-top:12px;font:13px/1.65 system-ui;color:' + S.C.dim + ';max-width:62ch;">'
                    + 'None marked. A project usually has one design that it IS, as opposed to the '
                    + 'files that support it. <b>Edit</b> marks one.</div>'))

            + S.sec('Its files (' + files.length + ')')
            + (files.length
                ? files.map(fileRow).join('')
                : ('<div style="margin-top:12px;padding:14px;border-radius:10px;border:1px dashed '
                    + 'rgba(159,195,214,0.3);font:13px/1.65 system-ui;color:' + S.C.dim + ';max-width:62ch;">'
                    + 'Nothing yet. <b>Edit</b> adds the design, the workbook its costs are in, and '
                    + 'whatever else belongs to this project.</div>'))

            + S.sec('Still to come', {
                sub: 'Cost and schedule, the timeline, and a summary of the compounds on the primary '
                    + 'design. They will be read from the workbook and the design this project '
                    + 'already points at rather than entered again here.'
            })
            + '</div>';

        const openAt = (i) => {
            const f = files[i];
            if (!f) return;
            if (!K.open(f.path, close)) say('There is no app here that opens that file.');
        };
        for (const el of wrap.querySelectorAll('.pd-open')) {
            el.onclick = () => openAt(+el.getAttribute('data-i'));
        }
        const op = $('pd-open-primary');
        if (op) op.onclick = () => { if (!K.open(doc.primary, close)) say('There is no app here that opens that file.'); };

        return true;
    })();
}

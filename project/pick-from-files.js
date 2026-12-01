function (opts) {

    // PICK ONE OF THE ACCOUNT'S FILES, BY KIND.
    //
    //   const f = await exec('project/pick-from-files.js', {
    //       title: 'Add a design', match: /\.(baja|design)$/i, hide: wrapEl });
    //   // -> { path, name } or null
    //
    // A LIST OF THE FILES THAT COULD BE THE ANSWER, drawn here. The Angular file browser was
    // tried twice for this and came back unusable both times -- a dialog sizes itself around
    // its content, and a browser handed no width reports a grid of icons with no names. Worse,
    // it showed EVERY file in the account when the question was "which design?", leaving the
    // person to know which extensions count.
    //
    // So the caller says what kind of file it is asking for, the account is searched for those,
    // and what comes back is a list of candidates with nothing else in it. A project asking for
    // its design should not be a file-system expedition.
    //
    // Drawn as a fixed overlay, like every other screen in this corner of the application, and
    // for the same reason: the widget layer renders UNDER these overlays, so anything put there
    // from inside one is invisible. That has now been learned three times.
    //
    // Resolves { path, name }, or null when the person backs out.

    return new Promise(async (resolve) => {
        const O = opts || {};
        const S = await exec('baja/ui/console-shell.js');
        const esc = S.esc;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-pick-from-files';
        const hide = O.hide || null;
        const prev = hide ? hide.style.display : '';
        let done = false;

        const finish = (v) => {
            if (done) return;
            done = true;
            try { const el = document.getElementById(ID); if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            try { if (hide) hide.style.display = prev; } catch (e) { }
            resolve(v || null);
        };

        if (!user) { finish(null); return; }
        if (hide) hide.style.display = 'none';

        const title = '' + (O.title || 'Pick a file');
        const A = (id, label, kind) => S.btn(id, label, kind);
        const wrap = S.frame({
            id: ID,
            title: title,
            blurb: O.blurb || '',
            user: user,
            menu: [{ key: 'back', label: 'Back' }],
            actions: A('pf-back', 'Back')
        });
        document.body.appendChild(wrap);
        for (const ev of ['keydown', 'keyup', 'paste', 'cut', 'copy', 'input']) {
            wrap.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (e2) { } });
        }
        const body = wrap.querySelector('.cs-body');
        const $ = (id) => wrap.querySelector('#' + id);
        S.wireMenu(wrap, ID, (k) => { if (k === 'back') finish(null); });
        $('pf-back').onclick = () => finish(null);
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') finish(null); });

        const show = (inner) => { body.innerHTML = '<div style="flex:1 1 560px;max-width:900px;">' + inner + '</div>'; };

        show(S.sec('Looking', { first: true })
            + '<div style="margin-top:12px;font:13px system-ui;color:' + S.C.dim + ';">'
            + 'Reading your folders…</div>');

        let found = { files: [], whole: true };
        try { found = await exec('project/find-files.js', { match: O.match, user: user }); }
        catch (e) {
            show(S.sec('Could not read your files', { first: true })
                + '<div style="margin-top:12px;font:13px/1.6 system-ui;color:#fecaca;max-width:62ch;">'
                + esc('' + (e && e.message ? e.message : e)) + '</div>');
            return;
        }

        // Anything already in the project is not a candidate: offering it again invites a
        // duplicate the person would then have to find and remove.
        const taken = {};
        for (const p of (O.exclude || [])) taken['' + p] = true;
        const files = found.files.filter((f) => !taken[f.path]);

        if (!files.length) {
            show(S.sec('Nothing to add', { first: true })
                + '<div style="margin-top:12px;padding:16px;border-radius:10px;border:1px dashed '
                + 'rgba(159,195,214,0.3);font:13px/1.65 system-ui;color:' + S.C.dim + ';max-width:64ch;">'
                + esc(O.empty || 'No files of that kind were found in your folders.')
                + (found.files.length && !files.length
                    ? ' Everything of that kind is already in this project.' : '')
                + '</div>');
            return;
        }

        // WHAT IS WORTH KNOWING BEFORE PRESSING ADD: when it was last saved, how big it is,
        // and where it sits. Fifty-seven rows of bare file names is a list somebody has to
        // recognise a name in; with a date it is a list they can navigate.
        //
        // BY WHOM IS THE ACCOUNT, AND SAID AS SUCH. A file system records when a file changed,
        // never who changed it. Everything here is in the signed-in account's own folders, so
        // "you" is the true answer and is said once at the top rather than repeated down every
        // row as though it had been looked up per file. A file that arrived from somebody else
        // is a copy in this account, and the file system still says this account.
        const row = (f, i) => '<div style="display:flex;gap:12px;align-items:center;'
            + 'padding:11px 14px;margin-top:8px;border-radius:10px;background:rgba(255,255,255,0.03);'
            + 'border:1px solid rgba(255,255,255,0.10);">'
            + '<div style="flex:1 1 auto;min-width:0;">'
            + '<div style="font:600 13.5px system-ui;overflow:hidden;text-overflow:ellipsis;'
            + 'white-space:nowrap;">' + esc(f.name) + '</div>'
            + '<div style="margin-top:3px;font:11px system-ui;color:#5f8599;'
            + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
            + [
                (S.ago(f.lastEdited) ? ('saved ' + S.ago(f.lastEdited)) : 'save date not recorded'),
                S.size(f.size),
                f.folder
            ].filter(Boolean).map(esc).join(' \u00b7 ')
            + '</div>'
            + '</div>'
            + '<button type="button" class="pf-pick" data-i="' + i + '" style="flex:0 0 auto;'
            + 'cursor:pointer;border-radius:7px;padding:7px 16px;font:700 12px system-ui;'
            + 'border:1px solid ' + S.C.go + ';background:' + S.C.go + ';color:' + S.C.goInk + ';">'
            + esc(O.verb || 'Add') + '</button>'
            + '</div>';

        show(S.sec(files.length + (files.length === 1 ? ' file' : ' files'), {
            first: true,
            sub: (O.sub ? (O.sub + ' ') : '')
                + 'Most recently saved first. All of them are in ' + esc(user) + '\u2019s folders.'
        })
            + (found.whole ? ''
                : ('<div style="margin-top:10px;padding:10px 13px;border-radius:9px;'
                    + 'border:1px solid rgba(251,191,36,0.45);background:rgba(120,83,10,0.22);'
                    + 'font:12.5px/1.6 system-ui;color:' + S.C.warnInk + ';max-width:62ch;">'
                    + 'Your folders go deeper than this screen reads, so there may be more it has '
                    + 'not found. The ones listed are real; the list may not be all of them.</div>'))
            + files.map(row).join(''));

        for (const el of wrap.querySelectorAll('.pf-pick')) {
            el.onclick = () => {
                const f = files[+el.getAttribute('data-i')];
                if (f) finish({ path: f.path, name: f.name });
            };
        }
    });
}

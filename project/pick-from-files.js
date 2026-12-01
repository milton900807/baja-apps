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
        // UPLOADING IS THE SAME ANSWER AS PICKING, so it lives here rather than as a second
        // button beside every position. An order placed through this application exports as a
        // CSV and is in the account already; an order placed by somebody else arrives as an
        // attachment, and until now there was no way to get it in at all except to save it
        // somewhere else first and come back.
        const upload = O.upload !== false;
        document.body.appendChild(wrap);
        for (const ev of ['keydown', 'keyup', 'paste', 'cut', 'copy', 'input']) {
            wrap.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (e2) { } });
        }
        const body = wrap.querySelector('.cs-body');
        const $ = (id) => wrap.querySelector('#' + id);
        S.wireMenu(wrap, ID, (k) => { if (k === 'back') finish(null); });
        $('pf-back').onclick = () => finish(null);
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') finish(null); });

        // The upload control is drawn above whatever the list is doing, and stays put: it must
        // be there when the account has no matching files at all, which is exactly the case that
        // made somebody want to upload one.
        const UP = upload
            ? ('<div style="margin-top:14px;padding:13px 15px;border-radius:10px;'
                + 'border:1px solid rgba(79,208,230,0.22);background:rgba(79,208,230,0.06);">'
                + '<div style="font:600 12.5px system-ui;color:#cfeef6;">Or upload one from this computer</div>'
                + '<div style="margin-top:3px;font:11.5px/1.6 system-ui;color:#9fc4d4;max-width:66ch;">'
                + 'It is saved into your own files and then added here.</div>'
                // The native file input draws a light grey system button, which on this dark
                // panel looks like a piece of another application. It is still the input doing
                // the work -- a label wrapping it opens the same picker, with the same keyboard
                // behaviour -- it is just not the thing being looked at.
                + '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;">'
                + '<label for="pf-file" style="cursor:pointer;border-radius:8px;padding:9px 16px;'
                + 'font:700 12.5px system-ui;border:1px solid rgba(79,208,230,0.5);'
                + 'background:rgba(79,208,230,0.12);color:#cfeef6;display:inline-block;">'
                + 'Choose a file\u2026</label>'
                // WHAT THE SYSTEM PICKER OFFERS IS WHAT THIS POSITION ASKS FOR. It was a fixed
                // list of text types, so the Report position -- which searches the account for
                // PDFs -- opened a picker that would not show one.
                + '<input id="pf-file" type="file"'
                + (O.accept ? ' accept="' + esc('' + O.accept) + '"' : '')
                + ' style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;">'
                + '</div>'
                + '<div id="pf-upout" style="margin-top:8px;font:12px/1.6 system-ui;color:' + S.C.dim + ';"></div>'
                + '</div>')
            : '';

        const show = (inner) => {
            body.innerHTML = '<div style="flex:1 1 560px;max-width:900px;">' + UP + inner + '</div>';
            wireUpload();
        };

        // ---- taking a file off the computer ----------------------------------------------
        //
        // TWO ROUTES, CHOSEN BY WHAT THE FILE ACTUALLY IS.
        //
        // /save-user-data writes req.body.value with fs.writeFileSync(path, '' + value): a UTF-8
        // string. A .xlsx or a .pdf put through that comes back with the right name and the wrong
        // bytes -- it opens as corrupt, or worse, half-opens, and the person finds out later with
        // no idea which step broke it.
        //
        // So a binary USED TO BE REFUSED here, which left the Report position asking for a PDF
        // and the uploader beside it refusing one. It now goes through /upload instead
        // (project/upload-file.js), which is multipart and writes Buffers into the same account
        // folder. Text keeps the simpler route: one request, no chunking, no temporary .part file
        // to leave behind if the tab closes.
        //
        // The sniff stays, and is still done on the bytes rather than the extension -- it just
        // picks the route now instead of producing a refusal. An .xlsx somebody renamed .csv is
        // still a zip, and sending it as text would still destroy it.
        // TWO LIMITS, BECAUSE THERE ARE TWO ROUTES. /save-user-data takes the whole file as one
        // field of one JSON body, so a big one is a big request and a big string in memory at
        // both ends. /upload was built to be chunked and the route appends as it goes, so a
        // report of a hundred megabytes is a hundred requests of a megabyte and nothing holds all
        // of it. Holding a PDF to the text route's limit would be a limit imposed by a route it
        // does not use.
        const MAX_TEXT = 8 * 1024 * 1024;
        const MAX_BINARY = 200 * 1024 * 1024;
        const looksBinary = (buf) => {
            const b = new Uint8Array(buf);
            // The signatures worth naming, so the message can say what the file actually is.
            const starts = (sig) => sig.every((c, i) => b[i] === c);
            if (starts([0x50, 0x4b, 0x03, 0x04])) return 'a zip-based file (xlsx, docx, pptx)';
            if (starts([0x25, 0x50, 0x44, 0x46])) return 'a PDF';
            if (starts([0xd0, 0xcf, 0x11, 0xe0])) return 'an older Office file (xls, doc)';
            if (starts([0x89, 0x50, 0x4e, 0x47])) return 'a PNG image';
            if (starts([0xff, 0xd8, 0xff])) return 'a JPEG image';
            // Anything else: a NUL byte in the first stretch means it is not text.
            const n = Math.min(b.length, 8000);
            for (let i = 0; i < n; i++) if (b[i] === 0) return 'binary';
            return '';
        };
        const readAs = (file, how) => new Promise((res, rej) => {
            const fr = new FileReader();
            fr.onerror = () => rej(new Error('the file could not be read'));
            fr.onload = () => res(fr.result);
            if (how === 'buf') fr.readAsArrayBuffer(file); else fr.readAsText(file);
        });

        // THE FIRST FEW KILOBYTES, NOT THE WHOLE FILE. The sniff only ever looks at the start --
        // a signature, or a NUL byte in the first stretch -- and reading a two hundred megabyte
        // report into an ArrayBuffer to look at eight thousand bytes of it is the sort of thing
        // that works on every file anybody tested with and then stalls the tab on a real one.
        const head = (file) => readAs(file.slice(0, 8192), 'buf');

        let uploading = false;
        const wireUpload = () => {
            const inp = $('pf-file');
            if (!inp) return;
            const out = $('pf-upout');
            const say = (t, bad) => {
                if (!out) return;
                out.style.color = bad ? S.C.bad : S.C.dim;
                out.textContent = t || '';
            };
            inp.onchange = async () => {
                const file = inp.files && inp.files[0];
                if (!file || uploading) return;
                uploading = true;
                try {
                    if (file.size > MAX_BINARY) {
                        say('That file is ' + S.size(file.size) + '. The limit here is '
                            + S.size(MAX_BINARY) + '.', true);
                        return;
                    }
                    // WHAT THIS POSITION IS ASKING FOR, CHECKED BEFORE ANYTHING IS SENT. The
                    // list below is filtered by the caller's match and the upload was not, so a
                    // .txt could be uploaded into a position that only lists .baja files and
                    // would then sit there as the project's design.
                    if (O.match && !O.match.test('' + file.name)) {
                        say(file.name + ' is not the kind of file this is asking for.'
                            + (O.wants ? ' It wants ' + O.wants + '.' : ''), true);
                        return;
                    }
                    say('Reading ' + file.name + '\u2026');
                    const kind = looksBinary(await head(file));
                    // A name that cannot be a path. The server joins this straight onto a
                    // directory, so a slash or a dot-dot in it would write somewhere else.
                    const safe = ('' + file.name).replace(/[\\/]/g, '-').replace(/\.\./g, '.')
                        .replace(/^\.+/, '').trim().slice(0, 120) || 'upload.txt';
                    const to = ('' + (O.uploadTo || 'projects')).replace(/^\/+|\/+$/g, '');

                    if (kind) {
                        const up = await exec('project/upload-file.js', {
                            file: file, user: user, to: to, name: safe, say: say });
                        finish({ path: up.path, name: up.name, uploaded: true });
                        return;
                    }

                    // The text route's own limit, checked here rather than above: which limit
                    // applies is not known until the sniff has said which route this is taking.
                    if (file.size > MAX_TEXT) {
                        say('That file is ' + S.size(file.size) + '. A text file is saved in one '
                            + 'request, so the limit for one is ' + S.size(MAX_TEXT) + '.', true);
                        return;
                    }
                    const text = await readAs(file, 'text');
                    say('Saving ' + safe + '\u2026');
                    const rs = await POSTJSON({
                        name: safe, key: 'user', user: user, spath: to, value: text
                    }, host + '/save-user-data');
                    if (!rs || !(rs.status === 'saved' || rs.path)) {
                        throw new Error((rs && (rs.error || rs.msg || rs.status)) || 'it was not saved');
                    }
                    finish({ path: ('' + rs.path).replace(/\/{2,}/g, '/'), name: safe, uploaded: true });
                } catch (e) {
                    say('Not uploaded: ' + (e && e.message ? e.message : e), true);
                } finally {
                    uploading = false;
                    try { inp.value = ''; } catch (e) { }
                }
            };
        };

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
        const row = (f, i) => '<div class="cs-stack" style="display:flex;gap:12px;align-items:center;'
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

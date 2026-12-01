function () {
    // SHARING AN LOH DESIGN STRATEGY. The same two ways the Genome Viewer shares a genome:
    //   a public link   a copy saved in the owner's public folder, a short /s/<code> alias for
    //                   it, opened view-only by anyone through manchester/viewer.js;
    //   with people     a copy for each address through /share-with, which emails a link that
    //                   opens in the Design Viewer after sign-in.
    // Returns open(doc, name, opts): a dialog offering both, for a document already built.
    //
    // opts, for sharing something that is NOT an LOH design doc:
    //   what     the noun in the heading and the prose: 'project', 'genome', ...
    //   ext      the file extension the copy is saved under ('.baja')
    //   viewer   the app a public link opens ('manchester/editor'); the default is the
    //            Design Viewer, which can only read a design
    //   textOf   an async function returning the content to share, instead of the doc being
    //            JSON-stringified. A project is a saved file of its own and re-serializing
    //            the live graph would mean reaching into the editor's canvas and listeners,
    //            which is what the save routine does to it and then has to undo. Reading what
    //            is saved shares what is saved, and nothing on screen is touched.
    //   note     one line under the heading, for anything the sharer should know first --
    //            that a project is shared as it was last saved, for instance.
    //   heading  the heading over the address box ('With people' by default). A caller that
    //            knows which kind of sharing this is says so here, because the words in this
    //            dialog are read as the answer to whatever was pressed to reach it.
    //   withPeople  the whole line under that heading, the note about commas included. The
    //            default says each person gets their own copy, which is true of a design
    //            strategy and NOT true of a project shared to work on together -- the one case
    //            where leaving it alone contradicts the button that opened this.
    //   access   'edit' (the default) or 'view'. A copy and a shared file both go out as
    //            'edit' -- the server keeps one file and hands out a pointer either way, and
    //            which of the two it is depends on where the recipient's client SAVES, which
    //            the shared document itself records. 'view' asks the server to refuse their
    //            writes outright.
    //   to       addresses to start with in the To box, already filled in. A group
    //            (project/groups.js) is a list of addresses, so sharing with one is sharing
    //            with each of them -- the same dialog, the same /share-with, the addresses
    //            typed once instead of every time. Still editable before it is sent, because
    //            the person sharing may want all but one of them.
    //
    // ONE SHARING DIALOG. The editor's Share wrote a link into an infoPrompt: a URL to the
    // owner's own path, which opens for nobody else, with no copy made and no email sent. A
    // second dialog built beside this one would have been a second set of answers to who can
    // see what.
    return (doc, name, opts) => {
        const O = opts || {};
        const host_ = window['env']['apiUrl'];
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const esc = (t) => ('' + (t == null ? '' : t)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const body = (r) => (r && r.error && typeof r.error === 'object') ? r.error : r;
        // The same dialog shares a design strategy (.design) and a mutational matrix (.mutmax):
        // the extension comes from the name it is given, and only the wording follows it.
        const ext = O.ext || (/\.mutmax$/i.test('' + (name || '')) ? '.mutmax' : '.design');
        const what = O.what || (ext === '.mutmax' ? 'mutational matrix' : 'design strategy');
        const viewerApp = O.viewer || 'manchester/viewer';
        let fileName = ('' + (name || 'LOH_design_strategy')).replace(/[\\/]+/g, '_').replace(/\.(design|mutmax|baja)$/i, '').trim() || 'LOH_design_strategy';
        fileName += ext;

        try { const old = document.getElementById('baja-design-share'); if (old && old.parentNode) old.parentNode.removeChild(old); } catch (e) { }
        const wrap = document.createElement('div');
        wrap.id = 'baja-design-share';
        wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483200;background:rgba(0,0,0,0.45);font-family:Arial,Helvetica,sans-serif;';
        const btn = (id, label, primary) => '<button id="' + id + '" style="cursor:pointer;border-radius:8px;padding:9px 16px;font:700 12.5px Arial;'
            + (primary ? 'border:1px solid #22c55e;background:#22c55e;color:#04210f;' : 'border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;') + '">' + label + '</button>';
        const field = 'width:100%;box-sizing:border-box;background:#0a1e3a;color:#e8f0fb;border:1px solid rgba(255,255,255,0.16);border-radius:8px;padding:9px;font:13px Arial;';
        wrap.innerHTML = '<div style="position:absolute;top:70px;left:50%;transform:translateX(-50%);width:min(560px,94vw);max-height:calc(100vh - 100px);overflow:auto;'
            + 'background:#0b2545;color:#fff;border:1px solid rgba(255,255,255,0.14);border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,0.45);padding:18px;">'
            + '<div style="font:700 16px Arial;margin-bottom:4px;">Share this ' + what + '</div>'
            + '<div style="font:12px Arial;color:#9fb3c8;margin-bottom:14px;">' + esc(fileName)
            + (O.note ? ('<div style="margin-top:6px;color:#fcd34d;">' + esc(O.note) + '</div>') : '')
            + '</div>'
            + '<div style="font:700 13px Arial;margin-bottom:6px;">A public link</div>'
            + '<div style="font:12px Arial;color:#9fb3c8;margin-bottom:8px;">Anyone with the link can view it, without signing in.</div>'
            + btn('ds-public', 'Create a public link', false)
            + '<div id="ds-public-out" style="margin-top:8px;font:12px Arial;"></div>'
            + '<div style="height:1px;background:rgba(255,255,255,0.12);margin:16px 0;"></div>'
            // WHAT THIS SECTION DOES IS THE CALLER'S TO SAY.
            //
            // It said "Each person gets their own copy and an email with the link" to everybody,
            // which was true of a design and became a lie the moment a project could be shared
            // to work on together: somebody pressed "Work on it together", read this, and
            // reasonably concluded the two buttons on the screen before were wired backwards.
            // They were not -- this line simply contradicted the one they had just pressed.
            //
            // A caller that knows which kind of sharing this is says so; one that does not gets
            // the old line, which is still right for a design strategy and a genome.
            + '<div style="font:700 13px Arial;margin-bottom:6px;">'
            + esc(O.heading || 'With people') + '</div>'
            // THE WHOLE LINE, not a sentence of the caller's with one of ours stapled on. The
            // comma note used to be appended regardless, so a caller replacing this line got
            // its own sentence followed by somebody else's.
            + '<div style="font:12px Arial;color:#9fb3c8;margin-bottom:8px;">'
            + esc(O.withPeople
                || 'Each person gets their own copy and an email with the link. '
                   + 'Separate addresses with commas.')
            + '</div>'
            + '<input id="ds-to" value="' + esc(('' + (O.to || '')).trim())
            + '" placeholder="name@example.com" style="' + field + '"/>'
            + '<textarea id="ds-msg" rows="3" placeholder="A message (optional)" style="' + field + 'margin-top:8px;resize:vertical;"></textarea>'
            + '<div style="margin-top:10px;display:flex;gap:10px;">' + btn('ds-send', 'Share', true) + btn('ds-close', 'Close', false) + '</div>'
            + '<div id="ds-status" style="margin-top:10px;font:12px Arial;color:#cfe0f5;"></div>'
            + '<div id="ds-results"></div></div>';
        document.body.appendChild(wrap);
        for (const ev of ['paste', 'cut', 'copy', 'keydown', 'keyup', 'input']) wrap.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (e2) { } });
        const $ = (id) => document.getElementById(id);
        const close = () => { try { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); } catch (e) { } };
        wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
        wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
        $('ds-close').onclick = close;
        if (!user) {
            $('ds-status').textContent = 'Sign in to share.';
            $('ds-public').disabled = true; $('ds-send').disabled = true;
            return;
        }
        // THE CONTENT, FETCHED WHEN IT IS NEEDED. A project is read from the server and that
        // is a request; doing it to open a dialog the user may close again is a request for
        // nothing. It is also the step most likely to fail -- an unsaved project, a path that
        // has moved -- and a failure has somewhere to be said once a button has been pressed.
        let __text = null;
        const contentOf = async () => {
            if (__text != null) return __text;
            __text = O.textOf ? await O.textOf() : JSON.stringify(doc);
            if (!__text) throw new Error('there is nothing saved to share');
            return __text;
        };

        $('ds-public').onclick = async () => {
            const out = $('ds-public-out');
            $('ds-public').disabled = true;
            out.textContent = 'Creating the link...';
            try {
                const text = await contentOf();
                const rs = await POSTJSON({ name: fileName, key: 'user', user: user, spath: 'public', value: text }, host_ + '/save-user-data');
                if (!rs || !(rs.status === 'saved' || rs.path)) throw new Error((rs && (rs.status || rs.error)) || 'the copy could not be saved');
                try { await POSTJSON({ name: '.share', key: 'user', user: user, spath: 'public', value: 'public\n/public' }, host_ + '/save-user-data'); } catch (e) { }
                const sharedPath = ('' + (rs.path || '')).replace(/\/{2,}/g, '/');
                let link = window.location.origin + '/app/' + viewerApp + '?path=' + encodeURIComponent(sharedPath);
                try { const al = await POSTJSON({ path: sharedPath }, host_ + '/share-alias'); if (al && al.code) link = window.location.origin + '/s/' + al.code; } catch (e) { }
                let copied = false;
                try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(link); copied = true; } } catch (e) { }
                out.innerHTML = (copied ? 'Copied to your clipboard: ' : 'The link: ')
                    + '<a href="' + esc(link) + '" target="_blank" rel="noopener" style="color:#4fd0e6;word-break:break-all;">' + esc(link) + '</a>';
            } catch (e) { out.innerHTML = '<span style="color:#fca5a5;">Could not create the link: ' + esc(e && e.message ? e.message : e) + '</span>'; }
            $('ds-public').disabled = false;
        };

        $('ds-send').onclick = async () => {
            const addrs = ('' + ($('ds-to').value || '')).split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /.+@.+\..+/.test(x));
            if (!addrs.length) { $('ds-status').textContent = 'Enter an email address.'; return; }
            const message = ('' + ($('ds-msg').value || '')).trim();
            const b = $('ds-send');
            b.disabled = true; b.textContent = 'Sharing...';
            let text = '';
            try { text = await contentOf(); }
            catch (e) {
                $('ds-status').innerHTML = '<span style="color:#fca5a5;">Nothing was shared: '
                    + esc(e && e.message ? e.message : e) + '</span>';
                b.disabled = false; b.textContent = 'Share';
                return;
            }
            $('ds-status').textContent = 'Saving a copy for ' + (addrs.length === 1 ? addrs[0] : addrs.length + ' people') + '...';
            let firstLink = '';
            for (const to of addrs) {
                let r = null;
                try { r = body(await POSTJSON({ user: user, to: to, name: fileName, value: text, message: message, access: (O.access === 'view' ? 'view' : 'edit') }, host_ + '/share-with')); }
                catch (e) { r = { error: '' + (e && e.message ? e.message : e) }; }
                if (r && r.url) {
                    if (!firstLink) firstLink = r.url;
                    const mail = r.mailed ? '<span style="color:#86efac;">Emailed to ' + esc(to) + '.</span>'
                        : '<span style="color:#fcd34d;">Email not sent' + (r.mailError ? ' (' + esc(r.mailError) + ')' : '') + ': copy the link and send it.</span>';
                    $('ds-results').insertAdjacentHTML('beforeend', '<div style="background:#0a1e3a;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:8px 10px;margin:6px 0;font:12px Arial;">'
                        + '<b>' + esc(to) + '</b><div style="word-break:break-all;margin-top:4px;"><a href="' + esc(r.url) + '" target="_blank" rel="noopener" style="color:#4fd0e6;">' + esc(r.url) + '</a></div>'
                        + '<div style="margin-top:4px;">' + mail + '</div></div>');
                } else {
                    $('ds-results').insertAdjacentHTML('beforeend', '<div style="font:12px Arial;color:#fca5a5;margin:6px 0;">' + esc(to) + ': '
                        + esc((r && (r.error || r.message)) || 'sharing failed') + '</div>');
                }
            }
            if (firstLink && addrs.length === 1) { try { await navigator.clipboard.writeText(firstLink); } catch (e) { } }
            $('ds-status').textContent = firstLink ? ('Shared.' + (addrs.length === 1 ? ' The link is on your clipboard.' : '')) : 'Nothing was shared.';
            $('ds-to').value = '';
            b.disabled = false; b.textContent = 'Share';
        };
        try { $('ds-to').focus(); } catch (e) { }
    };
}

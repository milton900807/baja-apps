function (opts) {

    // WHO MAY ADMINISTER SUBSCRIPTIONS.
    //
    //   await exec('admin/admins.js', { hide: wrap });
    //
    // A list of addresses, kept by the administrators themselves in config/admins.json on the
    // server.
    //
    // ONE ROLE, AND IT INCLUDES APPOINTING. Anybody on this list can add and remove
    // subscriptions AND add and remove administrators -- which means anybody added here can
    // remove whoever added them. That is a real consequence of a flat list and this screen says
    // it in those words, above the box, rather than leaving it to be discovered. A second,
    // lesser role is the obvious refinement; it is not worth inventing before somebody wants it.
    //
    // THE FIRST ADMINISTRATOR IS SEEDED, NEVER CLAIMED. When the file does not exist the server
    // writes it with the founder's address, not with whoever happened to ask first: an endpoint
    // that made its caller an administrator because there were none yet is a land grab waiting
    // for the first person to find it.
    //
    // THE LAST ONE CANNOT BE REMOVED, because an empty list is a system nobody can administer,
    // recoverable only by somebody with a shell on the box. The server refuses it and says why.
    //
    // AND THE GATE IS THIS FILE, NOT A SESSION. It was a verified session -- the server read the
    // HMAC it minted itself and answered 403 to anybody who merely SAID they were an
    // administrator -- and that is the stronger gate. It is not what is here now: the server
    // prefers a verified session where there is one and accepts the claimed address where there
    // is not, so membership in admins.json is the whole of it.
    //
    // The claim is a header. Anybody who can reach the server can send any address, so an
    // address in that file is a password that is written down in plain text and shown on this
    // screen. That is the trade, asked for deliberately after the session system turned out to
    // be broken in a way nothing here could show; the server logs every admin action taken on a
    // claim rather than a session, so the log at least says which it was.

    return new Promise(async (resolve) => {
        const O = opts || {};
        const S = await exec('baja/ui/console-shell.js');
        const esc = S.esc;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-admin-admins';
        const hide = O.hide || null;
        const prevDisp = hide ? hide.style.display : '';
        let done = false;

        const finish = (v) => {
            if (done) return;
            done = true;
            try { const el = document.getElementById(ID); if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            try { if (hide) hide.style.display = prevDisp; } catch (e) { }
            resolve(v || null);
        };
        if (hide) hide.style.display = 'none';

        const A = (id, label, kind) => S.btn(id, label, kind);
        const wrap = S.frame({
            id: ID,
            title: 'Administrators',
            blurb: '',
            user: user,
            menu: [{ key: 'back', label: 'Back' }],
            actions: A('aa-subs', 'Subscriptions') + A('aa-back', 'Done')
        });
        document.body.appendChild(wrap);
        for (const ev of ['keydown', 'keyup', 'paste', 'cut', 'copy', 'input']) {
            wrap.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (e2) { } });
        }
        const body = wrap.querySelector('.cs-body');
        const $ = (id) => wrap.querySelector('#' + id);
        const alarm = (msg, bad) => {
            const a = $(ID + '-alarm');
            if (!a) return;
            if (!msg) { a.style.display = 'none'; a.textContent = ''; return; }
            a.style.display = 'block';
            a.style.color = bad ? S.C.bad : '';
            a.textContent = '' + msg;
        };
        S.wireMenu(wrap, ID, (k) => { if (k === 'back') finish(null); });
        $('aa-back').onclick = () => finish(null);
        $('aa-subs').onclick = async () => {
            try { await exec('admin/subscriptions.js', { hide: wrap }); }
            catch (e) { alarm('Could not open subscriptions: ' + (e && e.message ? e.message : e), true); }
        };
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') finish(null); });

        let rows = [];
        let refusedWhy = '';

        // Every call goes through the one reader, which knows that GETJSON resolves on a
        // non-2xx and digs the server's own words out of the HttpErrorResponse it hands back.
        const call = (p, b) => exec('admin/call.js', p, b);

        const load = async () => {
            try {
                const r = await call('/admin/admins');
                rows = (r && r.admins) || [];
                refusedWhy = '';
                return true;
            } catch (e) {
                const m = '' + ((e && e.message) || e);

                // ASK whoami ONLY WHEN THE SERVER ACTUALLY REFUSED. It was being asked after any
                // failure at all, including a deployment that has none of these routes -- so the
                // probe failed the same way, and the screen reported a refusal for a server that
                // had not been installed. The message from admin/call.js already names that case;
                // whoami adds something only to a genuine 403, where it separates an account that
                // is not an administrator from a server with no session to verify.
                refusedWhy = m;
                if (/administrator|not an admin|forbidden/i.test(m)) {
                    try {
                        const w = await call('/admin/whoami');
                        refusedWhy = (w && w.verified)
                            ? 'This account is not an administrator.'
                            : 'This deployment is not minting sessions yet, so the server has '
                              + 'nothing to verify and refuses every administrative call. That is '
                              + 'the correct failure, not a fault in this screen.';
                    } catch (e2) { refusedWhy = m; }
                }
                return false;
            }
        };

        const row = (r) => {
            const me = ('' + (r.email || '')).toLowerCase() === user.toLowerCase();
            const seeded = ('' + (r.addedBy || '')) === 'seed';
            return '<div class="cs-stack" style="display:flex;gap:12px;align-items:center;'
                + 'padding:12px 14px;margin-top:8px;border-radius:10px;'
                + 'background:rgba(255,255,255,0.03);border:1px solid '
                + (me ? 'rgba(79,208,230,0.4)' : 'rgba(255,255,255,0.10)') + ';">'
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:600 14px system-ui;overflow:hidden;text-overflow:ellipsis;'
                + 'white-space:nowrap;">' + esc(r.email)
                + (me ? '<span style="margin-left:8px;font:11px system-ui;color:' + S.C.quiet
                    + ';">you</span>' : '')
                + '</div>'
                + '<div style="margin-top:3px;font:11.5px system-ui;color:' + S.C.dim + ';">'
                + esc(seeded ? 'the first administrator'
                    : (r.addedBy ? 'added by ' + r.addedBy : 'added')
                      + (r.addedAt ? ' · ' + (S.when(r.addedAt) || r.addedAt) : ''))
                + '</div></div>'
                + '<div class="cs-rowacts" style="flex:0 0 auto;display:flex;">'
                + '<button type="button" class="aa-rm" data-e="' + esc(r.email) + '" '
                + 'style="cursor:pointer;border-radius:7px;padding:7px 12px;font:700 12px system-ui;'
                + 'border:1px solid rgba(252,165,165,0.45);background:transparent;color:'
                + S.C.bad + ';">Remove</button>'
                + '</div></div>';
        };

        const draw = () => {
            if (refusedWhy) {
                body.innerHTML = '<div style="flex:1 1 560px;max-width:860px;">'
                    + S.sec('Not available', { first: true })
                    + '<div style="margin-top:12px;font:13px/1.7 system-ui;color:#fecaca;max-width:70ch;">'
                    + esc(refusedWhy) + '</div></div>';
                return;
            }
            body.innerHTML = '<div style="flex:1 1 560px;max-width:860px;">'

                // SAID ABOVE THE BOX, not after somebody has used it.
                + '<div style="padding:13px 15px;border-radius:10px;'
                + 'border:1px solid rgba(251,191,36,0.45);background:rgba(120,83,10,0.18);'
                + 'font:12.5px/1.65 system-ui;color:' + S.C.warnInk + ';max-width:74ch;">'
                + '<b>An administrator can do everything you can.</b> That includes adding and '
                + 'removing subscriptions for anybody, and adding and removing administrators — '
                + 'so anyone you add here can remove you.'
                + '</div>'

                + S.sec(rows.length + (rows.length === 1 ? ' administrator' : ' administrators'))
                + rows.map(row).join('')

                + S.sec('Add one')
                + '<div class="cs-stack" style="display:flex;gap:8px;align-items:flex-end;'
                + 'flex-wrap:wrap;margin-top:12px;">'
                + '<label style="flex:1 1 260px;max-width:400px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">Email address</span>'
                + '<input id="aa-new" placeholder="name@example.com" style="' + S.inp + '"></label>'
                + A('aa-add', 'Make them an administrator')
                + '</div>'
                + '<div style="margin-top:10px;font:11.5px/1.6 system-ui;color:' + S.C.quiet + ';max-width:72ch;">'
                + 'The last administrator cannot be removed: there would be nobody who could add '
                + 'one. Subscriptions themselves are on the <b>Subscriptions</b> screen.'
                + '</div>'
                + '</div>';
            wire();
        };

        const wire = () => {
            const box = $('aa-new');
            const add = $('aa-add');
            if (add) add.onclick = async () => {
                const e = ('' + ((box && box.value) || '')).trim().toLowerCase();
                if (e.indexOf('@') <= 0) { alarm('That is not an email address.', true); return; }
                add.disabled = true; add.textContent = 'Adding...';
                try {
                    const r = await call('/admin/admins', { email: e });
                    rows = (r && r.admins) || rows;
                    draw();
                    alarm(e + ': ' + ((r && r.status) || 'added') + '.');
                } catch (err) {
                    alarm('Not added: ' + (err && err.message ? err.message : err), true);
                    add.disabled = false; add.textContent = 'Make them an administrator';
                }
            };
            if (box) box.onkeydown = (e) => {
                if (e && e.key === 'Enter') { try { e.preventDefault(); } catch (e2) { } if (add) add.onclick(); }
            };

            // REMOVING ASKS ON THE BUTTON, like every screen here: a dialog opened from a fixed
            // overlay renders underneath it and cannot be seen. Removing YOURSELF says so
            // separately, because the consequence is different and immediate.
            const armed = {};
            for (const el of wrap.querySelectorAll('.aa-rm')) {
                el.onclick = async () => {
                    const e = el.getAttribute('data-e');
                    const me = ('' + e).toLowerCase() === user.toLowerCase();
                    if (!armed[e]) {
                        armed[e] = true;
                        el.textContent = 'Really remove';
                        alarm(me
                            ? ('Press again to remove YOURSELF. You will not be able to add '
                                + 'anybody back, including yourself, unless another administrator '
                                + 'does it for you.')
                            : ('Press again to remove ' + e + '. They keep any subscription they '
                                + 'have; what they lose is the ability to change anybody else’s.'));
                        return;
                    }
                    try {
                        const r = await call('/admin/admins/remove', { email: e });
                        rows = (r && r.admins) || rows;
                        draw();
                        if (r && r.self) { alarm('You are no longer an administrator.'); return; }
                        alarm(e + ': ' + ((r && r.status) || 'removed') + '.');
                    } catch (err) {
                        alarm('Not removed: ' + (err && err.message ? err.message : err), true);
                    }
                };
            }
        };

        body.innerHTML = '<div style="flex:1 1 560px;max-width:860px;">'
            + '<div style="font:13px system-ui;color:' + S.C.dim + ';">Reading the administrators…</div></div>';
        await load();
        draw();
    });
}

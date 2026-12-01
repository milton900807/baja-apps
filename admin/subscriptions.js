function (opts) {

    // SUBSCRIPTIONS: WHO HAS ONE, AND FOR WHAT.
    //
    //   await exec('admin/subscriptions.js', {});
    //
    // Adding and removing subscriptions, for one person or for a whole domain.
    //
    // THE GATE IS ON THE SERVER, AND IT IS A VERIFIED SESSION. The check in this file -- that the
    // signed-in address is on the list below -- decides only whether the screen is worth drawing.
    // It is not a security control and must never be mistaken for one: anybody can run this
    // module, and a browser is the one place a client-side check is trivially removed.
    //
    // What actually refuses is /admin/subscriptions on the server, which reads the HMAC session
    // the server itself minted (x-baja-session) and nothing else, and answers 403 to a caller who
    // merely SAYS they are the administrator. The rest of this application still identifies
    // people by the address they claim -- that is what a request carries -- which is precisely
    // why an endpoint handing out paid subscriptions could not be built on the same footing.
    //
    // SO THIS SCREEN DOES NOT WORK UNTIL SESSIONS ARE BEING MINTED. Before that the server has
    // nothing to verify, adminEmail() is empty, and every call here answers 403. That is the
    // correct failure -- closed -- and the screen says so rather than leaving somebody to guess.
    //
    // WHAT A SUBSCRIPTION IS ON DISK: config/subscriptions/<domain>/<username>.json, or
    // _domain.json for everybody at that domain. A personal file wins over the domain one, and a
    // personal file with an empty subscriptionId is how somebody is excluded from a domain-wide
    // grant -- which is why removing one person writes a stub rather than deleting the file.

    return new Promise(async (resolve) => {
        const O = opts || {};
        const S = await exec('baja/ui/console-shell.js');
        const esc = S.esc;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-admin-subscriptions';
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
            title: 'Subscriptions',
            blurb: '',
            user: user,
            menu: [{ key: 'back', label: 'Back' }],
            actions: A('as-back', 'Done')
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
        $('as-back').onclick = () => finish(null);
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') finish(null); });

        let domain = ('' + (O.domain || '')).trim().toLowerCase();
        let domains = [];
        let entries = [];
        let busy = false;

        // A 403 here means one of two things and they call for different answers, so it says
        // which: either the session is not being minted yet (the server has nothing to verify),
        // or this account is not on the administrator list.
        const refused = (msg) => 'The server refused: ' + msg
            + ' If sessions are not being minted on this deployment yet, every call here is '
            + 'refused, which is the correct failure.';

        const call = async (path_, bodyObj) => {
            const url = host + path_;
            const r = bodyObj
                ? await POSTJSON(bodyObj, url)
                : await GETJSON(url);
            if (r && r.error) throw new Error('' + r.error);
            return r;
        };

        const load = async () => {
            busy = true;
            try {
                const r = await call('/admin/subscriptions'
                    + (domain ? ('?domain=' + encodeURIComponent(domain)) : ''));
                domains = (r && r.domains) || [];
                entries = (r && r.entries) || [];
                alarm('');
                return true;
            } catch (e) {
                const m = '' + (e && e.message ? e.message : e);
                alarm(/administrator|403/i.test(m) ? refused(m) : ('Could not read them: ' + m), true);
                return false;
            } finally { busy = false; }
        };

        const row = (x) => {
            const bad = x.broken || (!x.active) || x.expired;
            return '<div class="cs-stack" style="display:flex;gap:12px;align-items:flex-start;'
                + 'padding:12px 14px;margin-top:8px;border-radius:10px;background:rgba(255,255,255,0.03);'
                + 'border:1px solid ' + (x.whole ? 'rgba(251,191,36,0.5)'
                    : bad ? 'rgba(255,255,255,0.10)' : 'rgba(34,197,94,0.35)') + ';">'
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:600 14px system-ui;overflow:hidden;text-overflow:ellipsis;'
                + 'white-space:nowrap;">' + esc(x.who)
                + (x.whole ? '<span style="margin-left:8px;padding:2px 8px;border-radius:999px;'
                    + 'background:' + S.C.warn + ';color:#3a2600;font:800 9.5px system-ui;'
                    + 'letter-spacing:.08em;text-transform:uppercase;vertical-align:1px;">'
                    + 'Whole domain</span>' : '')
                + '</div>'
                + '<div style="margin-top:3px;font:11.5px/1.6 system-ui;color:' + S.C.dim + ';">'
                + (x.broken ? 'That file could not be read.'
                    : (!x.active
                        // THREE STATES, NOT TWO. A stub -- no subscription of their own -- still
                        // inherits a grant to the whole domain; somebody REMOVED is kept out of
                        // it. They look identical on disk apart from one flag, and telling them
                        // apart is most of why this screen exists.
                        ? (x.excluded
                            ? 'Removed, and kept out: a grant to the whole domain does not reach '
                              + 'this person. Granting one again lets them back in.'
                            : 'No subscription of their own, so a grant to the whole domain '
                              + 'applies to them if there is one.')
                        : [
                            esc(x.subscriptionId),
                            (x.apps || []).length
                                ? esc((x.apps || []).map((a) => a.app
                                    + (a.positions && a.positions.length ? ' (' + a.positions.join(', ') + ')' : '')).join(', '))
                                : 'no apps listed, so no app is licensed',
                            x.expiresAt ? esc((x.expired ? 'expired ' : 'until ') + x.expiresAt) : 'no expiry',
                            x.updatedAt ? esc('changed ' + (S.ago(x.updatedAt) || x.updatedAt)) : ''
                        ].filter(Boolean).join(' · ')))
                + '</div></div>'
                + (x.broken ? '' : ('<div class="cs-rowacts" style="flex:0 0 auto;display:flex;gap:7px;">'
                    + '<button type="button" class="as-edit" data-w="' + esc(x.who) + '" '
                    + 'data-s="' + esc(x.subscriptionId || '') + '" data-a="'
                    + esc((x.apps || []).map((a) => a.app).join(', ')) + '" data-e="' + esc(x.expiresAt || '')
                    + '" data-whole="' + (x.whole ? '1' : '') + '" style="cursor:pointer;'
                    + 'border-radius:7px;padding:7px 13px;font:700 12px system-ui;'
                    + 'border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;">Change</button>'
                    + (x.active ? ('<button type="button" class="as-rm" data-w="' + esc(x.who)
                        + '" data-whole="' + (x.whole ? '1' : '') + '" style="cursor:pointer;'
                        + 'border-radius:7px;padding:7px 12px;font:700 12px system-ui;'
                        + 'border:1px solid rgba(252,165,165,0.45);background:transparent;color:'
                        + S.C.bad + ';">Remove</button>') : '')
                    + '</div>'))
                + '</div>';
        };

        const draw = () => {
            body.innerHTML = '<div style="flex:1 1 620px;max-width:940px;">'

                + S.sec('Where to look', { first: true })
                + '<div class="cs-stack" style="display:flex;gap:10px;align-items:flex-end;'
                + 'flex-wrap:wrap;margin-top:12px;">'
                + '<label style="flex:1 1 240px;max-width:360px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">Domain</span>'
                + '<input id="as-domain" list="as-domains" value="' + esc(domain)
                + '" placeholder="violetresearch.org" style="' + S.inp + '"></label>'
                + '<datalist id="as-domains">'
                + domains.map((d) => '<option value="' + esc(d) + '"></option>').join('')
                + '</datalist>'
                + A('as-look', 'Look')
                + '</div>'
                + (domains.length
                    ? ('<div style="margin-top:8px;font:11.5px system-ui;color:' + S.C.quiet + ';">'
                        + 'On this deployment: ' + esc(domains.join(', ')) + '</div>')
                    : '')

                + (domain
                    ? (S.sec(entries.length
                        ? (entries.length + (entries.length === 1 ? ' entry in ' : ' entries in ') + domain)
                        : ('Nothing in ' + domain))
                        + (entries.length ? entries.map(row).join('') : ''))
                    : '')

                + S.sec('Grant one', {
                    sub: 'An address for one person, or a bare domain for everybody at it. A '
                        + 'person’s own entry wins over the domain’s.'
                })
                + '<div class="cs-stack" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">'
                + '<label style="flex:1 1 240px;max-width:330px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">Who</span>'
                + '<input id="as-who" placeholder="violetresearch.org" style="' + S.inp + '"></label>'
                + '<label style="flex:1 1 170px;max-width:240px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">Subscription id</span>'
                + '<input id="as-sub" placeholder="d-vri-2026" style="' + S.inp + '"></label>'
                + '<label style="flex:1 1 150px;max-width:200px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">Expires</span>'
                + '<input id="as-exp" type="date" style="' + S.inp + '"></label>'
                + '</div>'
                + '<div class="cs-stack" style="display:flex;gap:10px;align-items:flex-end;'
                + 'flex-wrap:wrap;margin-top:10px;">'
                + '<label style="flex:1 1 300px;max-width:430px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">Apps</span>'
                + '<input id="as-apps" placeholder="ptx_designer, baja_analytics" style="' + S.inp + '"></label>'
                + A('as-save', 'Grant it', 'go')
                + '</div>'
                // AN EMPTY APP LIST LICENSES NOTHING. determineLicenseStatus answers "granted"
                // for a caller that asks about no particular app, and denies every app that is
                // not listed -- so a subscription with no apps is active and useless, which is
                // not what anybody means to create.
                + '<div style="margin-top:8px;font:11.5px/1.6 system-ui;color:' + S.C.quiet + ';max-width:70ch;">'
                + 'An id beginning with <b>d</b> counts as ptx_active; anything else is active. '
                + 'Leaving Apps empty grants a subscription that licenses no app at all. Leaving '
                + 'Expires empty means it does not expire.'
                + '</div>'
                + '</div>';
            wire();
        };

        const wire = () => {
            const dom = $('as-domain');
            const look = $('as-look');
            if (look) look.onclick = async () => {
                domain = ('' + ((dom && dom.value) || '')).trim().toLowerCase().replace(/^@/, '');
                if (await load()) draw(); else draw();
            };
            if (dom) dom.onkeydown = (e) => {
                if (e && e.key === 'Enter') { try { e.preventDefault(); } catch (e2) { } if (look) look.onclick(); }
            };

            const save = $('as-save');
            if (save) save.onclick = async () => {
                const who = ('' + (($('as-who') || {}).value || '')).trim();
                const sub = ('' + (($('as-sub') || {}).value || '')).trim();
                const exp = ('' + (($('as-exp') || {}).value || '')).trim();
                const apps = ('' + (($('as-apps') || {}).value || '')).split(/[,;\s]+/)
                    .map((a) => a.trim()).filter(Boolean).map((a) => ({ app: a, positions: [] }));
                if (!who) { alarm('Give an address or a domain.', true); return; }
                if (!sub) { alarm('Give the subscription an id.', true); return; }
                save.disabled = true; save.textContent = 'Granting...';
                try {
                    const r = await call('/admin/subscriptions', {
                        who: who, subscriptionId: sub, expiresAt: exp, apps: apps
                    });
                    if (!domain) domain = who.indexOf('@') > 0 ? who.split('@')[1] : who.replace(/^@/, '');
                    await load();
                    draw();
                    alarm((r && r.who ? r.who : who) + ' now has ' + sub
                        + (apps.length ? ' for ' + apps.map((a) => a.app).join(', ') : ', licensing no app')
                        + (exp ? ', until ' + exp : '') + '.');
                } catch (e) {
                    const m = '' + (e && e.message ? e.message : e);
                    alarm(/administrator|403/i.test(m) ? refused(m) : ('Not granted: ' + m), true);
                    save.disabled = false; save.textContent = 'Grant it';
                }
            };

            // Change fills the form rather than editing in place: granting and changing write the
            // same file through the same route, so one form is all there is to get right.
            for (const el of wrap.querySelectorAll('.as-edit')) {
                el.onclick = () => {
                    const w = el.getAttribute('data-w');
                    const who = el.getAttribute('data-whole')
                        ? ('' + w).replace(/^everyone at /, '') : w;
                    if ($('as-who')) $('as-who').value = who;
                    if ($('as-sub')) $('as-sub').value = el.getAttribute('data-s') || '';
                    if ($('as-apps')) $('as-apps').value = el.getAttribute('data-a') || '';
                    if ($('as-exp')) $('as-exp').value = el.getAttribute('data-e') || '';
                    try { $('as-who').scrollIntoView({ block: 'center' }); $('as-sub').focus(); } catch (e) { }
                    alarm('Change what you need and press Grant it. It writes the same entry.');
                };
            }

            // REMOVING ASKS ON THE BUTTON, like everything else in these screens: a dialog opened
            // from a fixed overlay renders underneath it and cannot be seen.
            const armed = {};
            for (const el of wrap.querySelectorAll('.as-rm')) {
                el.onclick = async () => {
                    const w = el.getAttribute('data-w');
                    const whole = !!el.getAttribute('data-whole');
                    const who = whole ? ('' + w).replace(/^everyone at /, '') : w;
                    if (!armed[w]) {
                        armed[w] = true;
                        el.textContent = 'Really remove';
                        alarm(whole
                            ? ('Press again to remove the subscription for everyone at ' + who
                                + '. Anybody with one of their own keeps it.')
                            : ('Press again to remove ' + who + '’s subscription. They are '
                                + 'also kept out of any grant to the whole domain, until one is '
                                + 'granted to them again.'));
                        return;
                    }
                    try {
                        const r = await call('/admin/subscriptions/remove', { who: who });
                        await load();
                        draw();
                        alarm((r && r.who ? r.who : who) + ': ' + ((r && r.status) || 'removed') + '.');
                    } catch (e) {
                        const m = '' + (e && e.message ? e.message : e);
                        alarm(/administrator|403/i.test(m) ? refused(m) : ('Not removed: ' + m), true);
                    }
                };
            }
        };

        body.innerHTML = '<div style="flex:1 1 620px;max-width:940px;">'
            + '<div style="font:13px system-ui;color:' + S.C.dim + ';">Reading the subscriptions…</div></div>';
        await load();
        draw();
    });
}

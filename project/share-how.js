function (opts) {

    // WHICH KIND OF SHARING, ASKED BEFORE THE ADDRESSES.
    //
    //   const how = await exec('project/share-how.js', { hide: wrap, name: 'SPTLC2' });
    //   // -> 'together' | 'copy' | null
    //
    // These are two different things and calling them both "sharing" is how somebody ends up
    // waiting for edits that are never coming. So the choice is made first, in its own words,
    // before anybody types an address:
    //
    //   together  ONE project. Everyone named opens the same file and saves back into it. The
    //             server keeps the single copy under the owner's folder, checks the folder's
    //             own list of who may write before letting anybody, and tells the others when
    //             it changes. Whoever saves second is told the other got there first rather
    //             than writing over them.
    //   a copy    A snapshot each, as the project was last saved. Theirs is theirs: nothing
    //             comes back and nothing reaches them afterwards.
    //
    // WHAT THE LIST CAN AND CANNOT DO, said on the screen rather than only here. The server
    // does check the list before writing, so it is a real lock. What it cannot do yet is prove
    // who is at the door: the only identity a request carries is the address it claims, so
    // somebody who knows a member's address can present it. That is a lock that accepts a name
    // rather than a key, and the screen says so, because a person deciding what to put in a
    // shared project deserves to know which it is.

    return new Promise(async (resolve) => {
        const O = opts || {};
        const S = await exec('baja/ui/console-shell.js');
        const esc = S.esc;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-share-how';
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
            title: 'Share ' + (('' + (O.name || 'this project')).trim() || 'this project'),
            blurb: '',
            user: user,
            menu: [{ key: 'back', label: 'Back' }],
            actions: A('sh-cancel', 'Cancel')
        });
        document.body.appendChild(wrap);
        const body = wrap.querySelector('.cs-body');
        const $ = (id) => wrap.querySelector('#' + id);
        S.wireMenu(wrap, ID, (k) => { if (k === 'back') finish(null); });
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') finish(null); });

        const card = (id, title, lines, kind) => '<div style="flex:1 1 300px;max-width:430px;'
            + 'padding:16px 17px;border-radius:12px;background:rgba(255,255,255,0.03);'
            + 'border:1px solid ' + (kind === 'go' ? 'rgba(34,197,94,0.45)' : 'rgba(255,255,255,0.14)') + ';">'
            + '<div style="font:700 15px system-ui;">' + esc(title) + '</div>'
            + lines.map((l) => '<div style="margin-top:8px;font:12.5px/1.65 system-ui;color:'
                + S.C.dim + ';">' + l + '</div>').join('')
            + '<div style="margin-top:14px;">'
            + '<button type="button" id="' + id + '" style="cursor:pointer;border-radius:8px;'
            + 'padding:9px 18px;font:700 12.5px system-ui;border:1px solid '
            + (kind === 'go' ? (S.C.go + ';background:' + S.C.go + ';color:' + S.C.goInk)
                : 'rgba(255,255,255,0.22);background:transparent;color:#fff')
            + ';">' + esc(title) + '</button></div></div>';

        body.innerHTML = '<div style="flex:1 1 620px;max-width:920px;">'
            + S.sec('How', { first: true, sub: 'These are different things, so they are asked '
                + 'before the addresses rather than after.' })
            + '<div class="cs-stack" style="display:flex;gap:14px;flex-wrap:wrap;margin-top:14px;">'
            + card('sh-together', 'Work on it together', [
                '<b>One project.</b> Everyone you name opens the same file, and their edits go '
                + 'into it as yours do.',
                'Whoever saves second is told if the other got there first, rather than writing '
                + 'over them.'
            ], 'go')
            + card('sh-copy', 'Send a copy', [
                '<b>A snapshot each</b>, as the project was last saved.',
                'Theirs is theirs: nothing comes back to you, and nothing you do afterwards '
                + 'reaches them.'
            ])
            + '</div>'

            // SAID HERE BECAUSE THIS IS WHERE SOMEBODY DECIDES WHAT TO PUT IN A SHARED PROJECT.
            + '<div style="margin-top:22px;padding:13px 15px;border-radius:10px;'
            + 'border:1px solid rgba(251,191,36,0.4);background:rgba(120,83,10,0.18);'
            + 'font:12.5px/1.65 system-ui;color:' + S.C.warnInk + ';max-width:74ch;">'
            + '<b>What the list of people can and cannot do.</b> The server does check it before '
            + 'letting anybody write, so sharing is not open to the world. What it cannot do yet '
            + 'is prove who is asking: a request carries the address it claims, so somebody who '
            + 'knows a named person’s address could present it. Treat it as a lock that '
            + 'accepts a name rather than a key, and keep anything that must not be read by the '
            + 'wrong person out of a shared project until that changes.'
            + '</div>'

            + '<div style="margin-top:16px;font:12px/1.6 system-ui;color:' + S.C.quiet + ';max-width:74ch;">'
            + 'Either way, the files the project points at are not shared with it. The project '
            + 'carries where they are; each of them is shared, or not, on its own.'
            + '</div>'
            + '</div>';

        $('sh-together').onclick = () => finish('together');
        $('sh-copy').onclick = () => finish('copy');
        $('sh-cancel').onclick = () => finish(null);
    });
}

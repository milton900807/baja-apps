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
    // WHAT THE LIST CAN AND CANNOT DO. The server does check it before writing, so it is a real
    // lock: /share-with writes each member's address into the shared folder's .share file and
    // /collab/save refuses a caller the list does not name. What it cannot do yet is prove who
    // is at the door, because a request carries the address it CLAIMS -- somebody who knows a
    // member's address can present it. A lock that accepts a name rather than a key.
    //
    // THIS SCREEN NO LONGER SAYS SO, by the owner's decision. The fact is not softened anywhere
    // it counts: project/groups.js carries it, the deploy note carries it, and
    // tools/test/co-editing.js holds it to being written down. Verifying the session is the
    // change that turns the name into a key.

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

            + '</div>';

        $('sh-together').onclick = () => finish('together');
        $('sh-copy').onclick = () => finish('copy');
        $('sh-cancel').onclick = () => finish(null);
    });
}

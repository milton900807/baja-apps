function (opts) {

    // THE GROUPS SCREEN: named lists of people, so an address is typed once.
    //
    //   await exec('project/groups-screen.js', { hide: wrap, back: () => redraw() });
    //   const picked = await exec('project/groups-screen.js', { hide: wrap, pick: true });
    //   // with pick: resolves { id, name, members: [...] }, or null
    //
    // Two jobs, one screen, because they are the same screen with one button different: making
    // and editing the lists, and choosing one to share with. A separate chooser would have been
    // a second place where a group is drawn and a second thing to keep in step.
    //
    // WHAT IT SAYS ABOUT ITSELF. A group is a list of addresses; WHICH KIND of sharing it is
    // used for is chosen per project, in project/share-how.js -- one project everybody edits, or
    // a copy each. This screen says that, at the top, because "share with a group" is read as
    // collaboration and somebody who got a copy instead finds out when an edit they expected
    // never arrives.
    //
    // It used to say sharing was ALWAYS a copy. That was wrong, and wrong in the direction that
    // matters: the server keeps one file under the owner's folder, writes the member's address
    // into that folder's .share list, and /collab/save checks the list before letting anybody
    // write to it. Working on one project together was already supported; what made it behave as
    // a copy was this application saving through /save-user-data, which writes into whichever
    // account asked.
    //
    // Drawn as a fixed overlay like every screen here: the widget layer renders UNDER these, so
    // a dialog opened from inside one cannot be seen.

    return new Promise(async (resolve) => {
        const O = opts || {};
        const S = await exec('baja/ui/console-shell.js');
        const G = await exec('project/groups.js');
        const esc = S.esc;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-groups-screen';
        const hide = O.hide || null;
        const prevDisp = hide ? hide.style.display : '';
        const picking = !!O.pick;
        // Which groups already have the thing being assigned. The picker says so rather than
        // offering one of them as though it were new -- and still allows it, because sharing
        // again is how somebody brings a group up to date with a project that has moved on.
        const has = {};
        for (const id of (O.has || [])) has['' + id] = true;
        let done = false;

        const finish = (v) => {
            if (done) return;
            done = true;
            try { const el = document.getElementById(ID); if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            try { if (hide) hide.style.display = prevDisp; } catch (e) { }
            resolve(v || null);
        };
        if (!user) { finish(null); return; }
        if (hide) hide.style.display = 'none';

        const A = (id, label, kind) => S.btn(id, label, kind);
        const wrap = S.frame({
            id: ID,
            title: picking ? 'Share with a group' : 'Groups',
            blurb: '',
            user: user,
            menu: [{ key: 'back', label: 'Back' }],
            actions: A('gs-back', picking ? 'Cancel' : 'Done')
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
        $('gs-back').onclick = () => finish(null);
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') finish(null); });

        let doc = G.EMPTY();
        let open = '';          // which group is expanded
        let saving = false;

        // CATCHING A NEW MEMBER UP ON THE GROUP'S PROJECTS. Each project is read back as it is
        // saved -- not from any copy this screen happens to hold -- because what gets shared
        // should be the project as it stands, and this screen holds no projects at all.
        const catchUp = async (g, who) => {
            const GS = await exec('project/group-share.js');
            const said = [];
            for (const p of (g.projects || [])) {
                alarm('Sharing ' + p.name + ' with ' + (who.length === 1 ? who[0] : who.length + ' people') + '\u2026');
                let text = '';
                try {
                    const rs = await POSTJSON({ path: p.path, key: 'user', user: user }, host + '/load-file');
                    const d = (rs && rs.kind === 'project') ? rs
                        : (rs && rs.value != null ? (typeof rs.value === 'string' ? JSON.parse(rs.value) : rs.value) : null);
                    if (!d || d.kind !== 'project') throw new Error('it could not be read');
                    text = JSON.stringify(Object.assign({}, d, {
                        shared: { mode: 'together', by: user, at: new Date().toISOString(), group: g.name }
                    }));
                } catch (e) {
                    said.push(p.name + ' could not be shared: ' + (e && e.message ? e.message : e));
                    continue;
                }
                const out = await GS.toMembers({
                    name: p.name, text: text, addresses: who,
                    message: 'You have been added to ' + g.name + ', which works on ' + p.name + '.',
                    say: (m) => alarm(m)
                });
                said.push(GS.report(out, p.name));
            }
            alarm(said.join(' '));
        };

        // THERE IS NOTHING TO SAVE ANY MORE. Groups are global and every change is its own
        // server call, so this used to be load-mutate-save and is now do-then-reread: keep()
        // wrote the whole document back, which meant a mutator whose caller forgot it changed
        // nothing and said nothing.
        //
        // Re-reading after each change rather than patching the local copy, because the group is
        // shared: somebody else may have added a member or a project since this screen drew, and
        // the version in front of the person is the one the server has.
        const again = async () => {
            if (saving) return false;
            saving = true;
            try { doc = await G.load(user); alarm(doc.error ? doc.error : ''); return !doc.error; }
            finally { saving = false; }
        };
        // Does a thing, says what went wrong if it did, and redraws from what the server now has.
        const act = async (what, fn) => {
            if (saving) return false;
            saving = true;
            try {
                await fn();
                doc = await G.load(user);
                return true;
            } catch (e) {
                alarm(what + ' ' + ((e && e.message) || e), true);
                try { doc = await G.load(user); } catch (e2) { }
                return false;
            } finally { saving = false; draw(); }
        };

        // THERE ARE TWO WAYS TO SHARE AND THEY ARE DIFFERENT THINGS, so the screen says which
        // is which rather than calling both "sharing". The choice is made when a project is
        // shared, not here; this is the list of people, and it says what the list is for.
        const WHAT_SHARING_IS = '<div style="padding:13px 15px;border-radius:10px;'
            + 'background:rgba(79,208,230,0.07);border:1px solid rgba(79,208,230,0.22);'
            + 'font:12.5px/1.65 system-ui;color:#cfeef6;max-width:74ch;">'
            + '<b>A group is a list of addresses, so you type them once.</b> When you share a '
            + 'project you choose what sharing means: <b>work on it together</b>, where there is '
            + 'one project and everyone\u2019s edits go into it, or <b>send a copy</b>, where '
            + 'each person gets their own and nothing comes back.'
            + '</div>';

        const memberRow = (g, e) => '<div class="cs-stack" style="display:flex;gap:10px;'
            + 'align-items:center;padding:7px 11px;margin-top:6px;border-radius:8px;'
            + 'background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);">'
            + '<div style="flex:1 1 auto;min-width:0;font:12.5px system-ui;overflow:hidden;'
            + 'text-overflow:ellipsis;white-space:nowrap;">' + esc(e)
            + (e === G.cleanEmail(user) ? '<span style="margin-left:8px;color:' + S.C.quiet
                + ';font:11px system-ui;">you</span>' : '')
            + '</div>'
            + '<div class="cs-rowacts" style="flex:0 0 auto;display:flex;">'
            + '<button type="button" class="gs-mrm" data-g="' + esc(g.id) + '" data-e="' + esc(e)
            + '" title="Take out of this group" style="cursor:pointer;border-radius:7px;'
            + 'padding:5px 10px;font:700 11.5px system-ui;border:1px solid rgba(255,255,255,0.16);'
            + 'background:transparent;color:' + S.C.quiet + ';">✕</button>'
            + '</div></div>';

        // WHOSE GROUP IT IS. The groups are global, so this list shows other people's as well --
        // which is how somebody finds out a name is taken before trying to use it. The server
        // works `mine` out; a group read from an old local file has none and is by definition the
        // reader's own, so an absent flag means yes rather than no.
        const mine = (g) => {
            if (!g) return false;
            if (g.mine !== undefined) return !!g.mine;
            return true;
        };

        const groupRow = (g) => {
            const n = g.members.length;
            const isOpen = open === g.id;
            return '<div style="margin-top:9px;border-radius:10px;'
                + 'background:rgba(255,255,255,0.03);border:1px solid '
                + (isOpen ? 'rgba(79,208,230,0.4)' : 'rgba(255,255,255,0.10)') + ';">'
                + '<div class="cs-stack" style="display:flex;gap:12px;align-items:center;padding:12px 14px;">'
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:600 14px system-ui;overflow:hidden;text-overflow:ellipsis;'
                + 'white-space:nowrap;">' + esc(g.name) + '</div>'
                + (mine(g) ? '' : ('<div style="margin-top:3px;font:11.5px system-ui;'
                    + 'color:' + S.C.warnInk + ';">Somebody else\u2019s group'
                    + (g.createdBy ? esc(' \u00b7 ' + g.createdBy) : '')
                    + '. The name is taken.</div>'))
                + '<div style="margin-top:3px;font:11.5px system-ui;color:' + S.C.dim + ';'
                + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
                + (n
                    // The addresses themselves, not a count: a group is its members, and "4
                    // people" is the one thing about it nobody needs to be told.
                    ? esc(g.members.slice(0, 3).join(', ') + (n > 3 ? ' and ' + (n - 3) + ' more' : ''))
                    : 'No addresses yet.')
                + '</div>'
                // WHAT THE GROUP IS WORKING ON, on the row itself. It was only visible behind
                // Edit, so a list of groups said who was in each one and nothing about what any
                // of them was for -- and now that the groups are global, a group holds every
                // project anybody has assigned to it, which is the more useful half.
                //
                // Named, not counted. "3 projects" is the one thing about a group that nobody
                // needs to be told, and whichever three they are is what somebody is looking for.
                + ((() => {
                    const ps = g.projects || [];
                    if (!ps.length) return '';
                    const names = ps.slice(0, 3).map((x) => x.name).join(', ')
                        + (ps.length > 3 ? ' and ' + (ps.length - 3) + ' more' : '');
                    // WHOSE, when it is not the reader's. A project lives in its owner's folder
                    // and only they can open it from their own files, so a row naming somebody
                    // else's project without saying whose is a row that cannot be acted on.
                    const others = [];
                    for (const x of ps) {
                        const o = ('' + (x.owner || '')).toLowerCase();
                        if (o && o !== user.toLowerCase() && others.indexOf(o) < 0) others.push(o);
                    }
                    // "from" rather than a possessive: "milton@baja.bio, sarah@x.org's" has to
                    // be read twice to work out that the apostrophe governs both.
                    return '<div style="margin-top:3px;font:11.5px system-ui;color:#86efac;'
                        + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
                        + esc(names)
                        + (others.length ? esc(' \u00b7 from ' + others.join(', ')) : '')
                        + '</div>';
                })())
                + (has[g.id]
                    ? ('<div style="margin-top:3px;font:11.5px system-ui;color:#86efac;">'
                        + 'Already has this project.</div>')
                    : '')
                + '</div>'
                + '<div class="cs-rowacts" style="flex:0 0 auto;display:flex;gap:7px;flex-wrap:wrap;">'
                + (picking
                    ? ('<button type="button" class="gs-pick" data-g="' + esc(g.id) + '"'
                        + (n ? '' : ' disabled title="This group has nobody in it yet."')
                        + ' style="cursor:' + (n ? 'pointer' : 'not-allowed') + ';border-radius:7px;'
                        + 'padding:7px 15px;font:700 12px system-ui;border:1px solid '
                        + (n ? (has[g.id]
                                ? 'rgba(255,255,255,0.22);background:transparent;color:#fff'
                                : (S.C.go + ';background:' + S.C.go + ';color:' + S.C.goInk))
                            : 'rgba(255,255,255,0.14);background:transparent;color:' + S.C.quiet)
                        + ';">' + (has[g.id] ? 'Share it again' : 'Share with these') + '</button>')
                    : '')
                + '<button type="button" class="gs-open" data-g="' + esc(g.id) + '" '
                + 'style="cursor:pointer;border-radius:7px;padding:7px 13px;font:700 12px system-ui;'
                + 'border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;">'
                + (isOpen ? 'Close' : (picking ? 'Who is in it' : 'Edit')) + '</button>'
                // DELETE ONLY ON A GROUP THIS PERSON MADE. The groups are global now, so this
                // list shows other people's as well -- which is how somebody learns a name is
                // taken -- and offering Delete on one the server will refuse is a button that
                // does nothing when pressed. The server refuses it either way; this stops the
                // screen from asking.
                + ((picking || !mine(g)) ? ''
                    : ('<button type="button" class="gs-rm" data-g="' + esc(g.id)
                    + '" style="cursor:pointer;border-radius:7px;padding:7px 12px;font:700 12px '
                    + 'system-ui;border:1px solid rgba(252,165,165,0.45);background:transparent;'
                    + 'color:' + S.C.bad + ';">Delete</button>'))
                + '</div></div>'
                + (isOpen
                    ? ('<div style="padding:0 14px 14px;">'
                        + (picking ? '' : ('<label style="display:block;max-width:420px;">'
                            + '<span style="' + S.lbl + '">Name</span>'
                            + '<input class="gs-name" data-g="' + esc(g.id) + '" value="' + esc(g.name)
                            + '" maxlength="80" style="' + S.inp + '"></label>'))
                        + '<div style="margin-top:12px;font:600 10.5px system-ui;letter-spacing:.07em;'
                        + 'text-transform:uppercase;color:#5f8599;">Projects</div>'
                        + ((g.projects || []).length
                            ? (g.projects || []).map((x) => '<div class="cs-stack" '
                                + 'style="display:flex;gap:10px;align-items:center;padding:7px 11px;'
                                + 'margin-top:6px;border-radius:8px;background:rgba(34,197,94,0.06);'
                                + 'border:1px solid rgba(34,197,94,0.28);">'
                                + '<div style="flex:1 1 auto;min-width:0;font:12.5px system-ui;'
                                + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
                                + esc(x.name) + '</div>'
                                + '<div class="cs-rowacts" style="flex:0 0 auto;display:flex;">'
                                + '<button type="button" class="gs-prm" data-g="' + esc(g.id)
                                + '" data-p="' + esc(x.path) + '" style="cursor:pointer;'
                                + 'border-radius:7px;padding:5px 11px;font:700 11.5px system-ui;'
                                + 'border:1px solid rgba(255,255,255,0.16);background:transparent;'
                                + 'color:' + S.C.quiet + ';">Take out</button>'
                                + '</div></div>').join('')
                            : ('<div style="margin-top:7px;font:12.5px system-ui;color:' + S.C.dim
                                + ';">None yet. Share a project with this group from the projects '
                                + 'page.</div>'))
                        + '<div style="margin-top:12px;font:600 10.5px system-ui;letter-spacing:.07em;'
                        + 'text-transform:uppercase;color:#5f8599;">Addresses</div>'
                        + (g.members.length ? g.members.map((e) => memberRow(g, e)).join('')
                            : ('<div style="margin-top:7px;font:12.5px system-ui;color:' + S.C.dim
                                + ';">Nobody yet.</div>'))
                        + '<div class="cs-stack" style="display:flex;gap:8px;align-items:flex-end;'
                        + 'flex-wrap:wrap;margin-top:12px;">'
                        + '<label style="flex:1 1 260px;max-width:420px;">'
                        + '<span style="' + S.lbl + 'margin-top:0;">Add addresses</span>'
                        + '<input class="gs-madd" data-g="' + esc(g.id) + '" '
                        + 'placeholder="sam@lab.org, dana@lab.org" style="' + S.inp + '"></label>'
                        + '<button type="button" class="gs-mgo" data-g="' + esc(g.id) + '" '
                        + 'style="cursor:pointer;border-radius:8px;padding:9px 16px;font:700 12px '
                        + 'system-ui;border:1px solid rgba(255,255,255,0.22);background:transparent;'
                        + 'color:#fff;">Add</button>'
                        + '</div>'
                        + '<div style="margin-top:6px;font:11.5px/1.6 system-ui;color:' + S.C.quiet
                        + ';max-width:62ch;">Several at once is fine: separate them with commas, or '
                        + 'paste a line out of your mail client.</div>'
                        + '</div>')
                    : '')
                + '</div>';
        };

        const draw = () => {
            body.innerHTML = '<div style="flex:1 1 560px;max-width:880px;">'
                + WHAT_SHARING_IS
                + S.sec(doc.groups.length
                    ? (doc.groups.length + (doc.groups.length === 1 ? ' group' : ' groups'))
                    : 'No groups yet')
                + (doc.groups.length
                    ? doc.groups.map(groupRow).join('')
                    : ('<div style="margin-top:12px;font:13px/1.65 system-ui;color:' + S.C.dim
                        + ';max-width:64ch;">A group is a name and a list of addresses. Make one '
                        + 'for the people you share with most and you will not type their '
                        + 'addresses again.</div>'))
                // THE BOX IS HERE WHEN PICKING TOO. Somebody choosing a group who finds the one
                // they want is not there had to cancel, leave for the groups screen, make it, and
                // start sharing again. It is the same box; hiding it only lengthened that path.
                + '<div class="cs-stack" style="display:flex;gap:8px;'
                + 'align-items:flex-end;flex-wrap:wrap;margin-top:16px;">'
                + '<label style="flex:1 1 240px;max-width:380px;">'
                + '<span style="' + S.lbl + 'margin-top:0;">New group</span>'
                + '<input id="gs-new" placeholder="what to call it" maxlength="80" style="'
                + S.inp + '"></label>'
                + A('gs-newgo', 'Create it')
                + '</div>'
                // AND A WAY PAST IT. Sharing with one person who is in no group is an ordinary
                // thing to want, and a screen whose only other button is Cancel turns it into
                // starting over.
                // The button says what it does, so there is nothing to explain above it.
                + (picking
                    ? ('<div style="margin-top:18px;padding-top:16px;'
                        + 'border-top:1px dotted rgba(159,195,214,0.26);">'
                        + A('gs-skip', 'Share with user')
                        + '</div>')
                    : '')
                + '</div>';
            wire();
        };

        const wire = () => {
            const newBox = $('gs-new');
            const newGo = $('gs-newgo');
            if (newGo) newGo.onclick = async () => {
                const nm = ('' + ((newBox && newBox.value) || '')).trim();
                if (!nm) { alarm('Give the group a name first.', true); return; }
                // A NAME ALREADY TAKEN IS AN ORDINARY THING TO RUN INTO, not a fault: the names
                // are global now, so somebody else may hold this one. The server says who, and
                // whether the person asking is already in it, which is what decides what to do
                // next -- join it, or pick another name.
                let made = null;
                const ok = await act('Not created:', async () => { made = await G.add(user, nm); });
                if (!ok) return;
                if (made) {
                    open = made.id;
                    if (newBox) newBox.value = '';
                    draw();
                    alarm('Made ' + made.name + '. Add the addresses.');
                }
            };
            if (newBox) newBox.onkeydown = (e) => {
                if (e && e.key === 'Enter') { try { e.preventDefault(); } catch (e2) { } if (newGo) newGo.onclick(); }
            };

            for (const el of wrap.querySelectorAll('.gs-open')) {
                el.onclick = () => { const g = el.getAttribute('data-g'); open = (open === g) ? '' : g; draw(); };
            }
            // DELETING A GROUP ASKS ON THE BUTTON. A dialog opened from this screen renders
            // beneath it and cannot be seen, and a list of people is worth one press of warning.
            const armed = {};
            for (const el of wrap.querySelectorAll('.gs-rm')) {
                el.onclick = async () => {
                    const id = el.getAttribute('data-g');
                    const g = G.byId(doc, id);
                    if (!g) return;
                    if (!armed[id]) {
                        armed[id] = true;
                        el.textContent = 'Really delete';
                        alarm('Press again to delete ' + g.name + ' and its ' + g.members.length
                            + ' address' + (g.members.length === 1 ? '' : 'es')
                            + '. Nothing you have already shared is affected.');
                        return;
                    }
                    if (open === id) open = '';
                    if (await act('Not deleted:', () => G.remove(user, id))) {
                        alarm('Deleted ' + g.name + '.');
                    }
                };
            }
            // NO RENAMING. The name IS the group now: renaming is making a different one, and a
            // rename that moved the file would leave every project row pointing at a name that is
            // gone while freeing the old one for somebody else to take in between. Make the new
            // group and delete the old one, which is what a rename would have to do anyway.
            for (const el of wrap.querySelectorAll('.gs-name')) {
                el.readOnly = true;
                el.title = 'A group name is global and cannot be changed. Make a new group instead.';
            }
            for (const el of wrap.querySelectorAll('.gs-mgo')) {
                el.onclick = async () => {
                    const id = el.getAttribute('data-g');
                    const box = wrap.querySelector('.gs-madd[data-g="' + id + '"]');
                    const before = (G.byId(doc, id) || { members: [] }).members.slice();
                    let why = '';
                    // Nothing reaches the server when the box holds no address at all, so that
                    // case is answered before anything is sent.
                    const pre = G.parse(box ? box.value : '');
                    if (!pre.good.length) {
                        alarm(pre.bad.length
                            ? ('That does not look like an email address: ' + pre.bad.join(', ') + '.')
                            : 'Type an email address first.', true);
                        return;
                    }
                    if (box) box.value = '';
                    if (!(await act('Not added:', async () => {
                        why = await G.addMember(user, id, pre.good.join(','));
                    }))) return;
                    if (why) alarm(why.charAt(0).toUpperCase() + why.slice(1) + '.', true);
                    // SOMEBODY WHO JOINS GETS WHAT THE GROUP HAS. "Any project in a group is
                    // accessible by anyone in the group" is not true of a member added
                    // afterwards unless somebody does this, and the obvious moment is now,
                    // while the person who added them is looking at the screen.
                    const g = G.byId(doc, id);
                    const fresh = (g ? g.members : []).filter((m) => before.indexOf(m) < 0);
                    if (g && fresh.length && (g.projects || []).length) await catchUp(g, fresh);
                };
            }
            for (const el of wrap.querySelectorAll('.gs-madd')) {
                el.onkeydown = (e) => {
                    if (e && e.key === 'Enter') {
                        try { e.preventDefault(); } catch (e2) { }
                        const b = wrap.querySelector('.gs-mgo[data-g="' + el.getAttribute('data-g') + '"]');
                        if (b) b.onclick();
                    }
                };
            }
            for (const el of wrap.querySelectorAll('.gs-mrm')) {
                el.onclick = async () => {
                    await act('Not removed:', () => G.removeMember(
                        user, el.getAttribute('data-g'), el.getAttribute('data-e')));
                };
            }
            const skip = $('gs-skip');
            // Not null: null is Cancel, and these are different answers. This one says carry on
            // without a group.
            if (skip) skip.onclick = () => finish({ id: '', name: '', members: [], skip: true });

            for (const el of wrap.querySelectorAll('.gs-prm')) {
                el.onclick = async () => {
                    const gid = el.getAttribute('data-g');
                    const pth = el.getAttribute('data-p');
                    const g = G.byId(doc, gid);
                    const row = ((g && g.projects) || []).filter((x) => x.path === pth)[0];
                    if (!row) { draw(); return; }
                    if (!(await act('Not removed:', () => G.removeProject(user, gid, pth)))) return;
                    // SAID PLAINLY, BECAUSE "removed" WOULD BE A LIE. The server grants a share
                    // by writing each address into the shared folder's .share file and has no
                    // route that removes one again, so nothing this screen can call takes the
                    // access back. What this did is stop the project being shared to anybody who
                    // joins the group later.
                    alarm(row.name + ' is off ' + ((g && g.name) || 'the group')
                        + ', so it will not be shared to anybody who joins later. The people '
                        + 'already named on it keep their access: taking that back needs a change '
                        + 'on the server, which this screen cannot make.');
                };
            }
            for (const el of wrap.querySelectorAll('.gs-pick')) {
                el.onclick = () => {
                    const g = G.byId(doc, el.getAttribute('data-g'));
                    if (g && g.members.length) finish({ id: g.id, name: g.name, members: g.members.slice() });
                };
            }
        };

        body.innerHTML = '<div style="flex:1 1 560px;max-width:880px;">'
            + '<div style="font:13px system-ui;color:' + S.C.dim + ';">Reading the groups…</div></div>';
        try { doc = await G.load(user); } catch (e) { doc = G.EMPTY(); }

        // GROUPS SOMEBODY HAD BEFORE THEY WERE GLOBAL. They were a file in each person's own
        // folder; without this, opening this screen after the change shows an empty list, which
        // is indistinguishable from the groups having been deleted. Safe to run every time: a
        // name already taken is skipped rather than merged into.
        try {
            const moved = await G.importOld(user);
            if (moved.brought.length || moved.taken.length) {
                doc = await G.load(user);
                const bits = [];
                if (moved.brought.length) {
                    bits.push('Brought ' + moved.brought.join(', ')
                        + ' across to the shared groups.');
                }
                if (moved.taken.length) {
                    // NOT MERGED, and said so. Two people with a group called VRI now mean one
                    // group called VRI, and tipping one person's members and projects into
                    // another's because the names matched is a leak, not a migration.
                    bits.push('Could not bring ' + moved.taken.join(', ')
                        + ': a group of that name already exists and belongs to somebody else. '
                        + 'Ask to be added to it, or make one under another name.');
                }
                alarm(bits.join(' '));
            }
        } catch (e) { }
        draw();
    });
}

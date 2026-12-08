function (opts) {

    // THE PROJECTS A PERSON CAN OPEN.
    //
    //   const picked = await exec('project/projects-screen.js', {});
    //   // -> { path, name } for the one chosen, or null if they went back
    //
    // A LIST, DRAWN HERE, NOT A FILE BROWSER. Choosing a project went through the Angular
    // file browser twice and came back unusable both times: a dialog sizes itself around its
    // content, and a browser handed no width reports a grid of icons with no names under
    // them. Even working it was the wrong question -- it asked "which file?" of somebody who
    // wanted to know which PROJECTS there are, and answered with every file in the account.
    //
    // So this reads the projects and draws them: name, what state it is in, how many files it
    // holds, when it was last saved. It is the same fixed overlay the console is drawn as,
    // which is the one approach in this application that has worked on the first try.
    //
    // WHERE THE LIST COMES FROM is one function, projectsFor(), because that is the thing
    // groups will widen. Today a person can open the projects in their own folder; once a
    // project can belong to a group, the group's folder is another place to look, and it
    // should be one change here rather than a second list somewhere else.
    //
    // Resolves { path, name }, or null for "back" / "start a new one" (which the caller then
    // handles, because creating a project is the console's job, not this screen's).

    return new Promise(async (resolve) => {
        const O = opts || {};
        const S = await exec('baja/ui/console-shell.js');
        const SN = await exec('project/status-note.js');
        const K = await exec('project/file-kinds.js');
        const ST = await exec('project/states.js');
        const OR = await exec('project/order.js');
        const esc = S.esc;
        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-projects-screen';
        let done = false;

        const finish = (v) => {
            if (done) return;
            done = true;
            try { const el = document.getElementById(ID); if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            resolve(v || null);
        };

        if (!user) {
            S.signInFirst({
                id: ID, title: 'Projects',
                line: 'Sign in to see your projects. They are saved in your own files, so this '
                    + 'screen needs an account.'
            });
            // Nothing to wait for: there is no list to pick from and no way to make one.
            setTimeout(() => finish(null), 0);
            return;
        }

        // ---- reading -----------------------------------------------------------------------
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

        // The files in one folder. /get-nodes is what the file browser itself lists from, so
        // this is the same view of a folder the rest of the application has.
        const nodesIn = async (folder) => {
            try {
                const url = host + '/get-nodes?key=user&path=' + encodeURIComponent(folder);
                const rs = await GETJSON(url, { 'x-user-id': user });
                const vals = (rs && (rs.values || rs.nodes)) || [];
                return Array.isArray(vals) ? vals : [];
            } catch (e) { return []; }
        };

        // THE FOLDER AS SOMEBODY WOULD SAY IT. A path here begins with the account's folder id,
        // which is the signed-in address encoded -- a sixty-four character hex string that is the
        // same on every row and tells the reader nothing. What is worth showing is where inside
        // the account it is: "projects", or "SPTLC2/designs". The root segment goes.
        // From project/file-kinds.js, which is where this lives now: it was written here and
        // again in project/find-files.js, and the project console needed it too, which is three
        // copies of one rule about one path.
        const shortFolder = (full) => K.folderOf(full);

        // EVERY PLACE A PROJECT CAN BE, in one function, because that is the thing groups
        // widen: a group's folder becomes another root here and nothing else changes.
        //
        // ANYWHERE IN THE ACCOUNT'S FOLDERS, not just a projects folder. People save files
        // where the work is -- beside the design, in a folder named after the programme -- and
        // a list that read one folder would quietly leave out the projects that are not in it.
        // There is nothing worse for a list than being almost complete, because nothing about
        // it says which ones are missing.
        //
        // BOUNDED, AND HONEST WHEN IT STOPS. Each folder is one request, so a deep drive is a
        // lot of them. The walk is capped, and if it runs into a cap the screen says so rather
        // than presenting a truncated list as the whole answer. Breadth first, so a cap cuts
        // off the far corners of a drive rather than everything under the first deep folder.
        let walkedAll = true;
        const MAX_FOLDERS = 400;
        const MAX_DEPTH = 8;
        const projectsFor = async (who) => {
            const out = [];
            const seenFile = {};
            const seenDir = {};
            let queue = [{ path: '/' + who, depth: 0 }];
            let visited = 0;
            walkedAll = true;

            while (queue.length) {
                // A rank of folders at a time, in parallel: the server answers them
                // independently, and a hundred folders one after another is a hundred round
                // trips the person waits through.
                const batch = queue.splice(0, 12);
                const listings = await Promise.all(batch.map(async (f) => ({ f: f, nodes: await nodesIn(f.path) })));
                visited += batch.length;

                const next = [];
                for (const got of listings) {
                    for (const n of got.nodes) {
                        const nm = '' + ((n && n.name) || '');
                        const q = '' + ((n && n.path) || '');
                        if (!q) continue;
                        if (n && n.isFolder) {
                            if (seenDir[q]) continue;
                            seenDir[q] = true;
                            if (got.f.depth + 1 > MAX_DEPTH) { walkedAll = false; continue; }
                            next.push({ path: q, depth: got.f.depth + 1 });
                            continue;
                        }
                        if (!/\.project$/i.test(nm)) continue;
                        if (seenFile[q]) continue;
                        seenFile[q] = true;
                        out.push({ path: q, file: nm, folder: shortFolder(q) });
                    }
                }

                const room = Math.max(0, MAX_FOLDERS - visited - queue.length);
                if (next.length > room) { walkedAll = false; queue = queue.concat(next.slice(0, room)); }
                else { queue = queue.concat(next); }
            }
            return out;
        };

        // ---- the screen ----------------------------------------------------------------------
        const A = (id, label, kind) => S.btn(id, label, kind);
        const wrap = S.frame({
            id: ID,
            title: 'Projects',
            blurb: 'Everything you can open. A project points at the design it is, the workbook '
                + 'its costs are in, and the rest of its files.',
            user: user,
            menu: [{ key: 'back', label: 'Back' }],
            actions: A('ps-new', 'Start a project', 'go') + A('ps-groups', 'Groups')
                + A('ps-back', 'Back')
        });
        document.body.appendChild(wrap);
        try { document.title = 'Projects'; } catch (e) { }
        for (const ev of ['keydown', 'keyup', 'paste', 'cut', 'copy', 'input']) {
            wrap.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (e2) { } });
        }
        const body = wrap.querySelector('.cs-body');
        const $ = (id) => wrap.querySelector('#' + id);
        S.wireMenu(wrap, ID, (k) => { if (k === 'back') finish(null); });
        $('ps-back').onclick = () => finish(null);
        $('ps-new').onclick = () => finish({ create: true });
        // THE HEAD BAR IS WIRED ONCE, HERE, WITH THE OTHER TWO.
        //
        // Groups was wired inside paint(), which is called at the end of render() -- and
        // render() returns early when there are no projects, before reaching it. So on exactly
        // the account that has no projects yet, which is the account most likely to be setting
        // up a group, the button did nothing at all.
        //
        // The head bar is not redrawn by show() either, so binding it per render was wrong even
        // where it worked: paint() is for the rows show() has just written.
        $('ps-groups').onclick = async () => {
            try { await exec('project/groups-screen.js', { hide: wrap }); }
            catch (e) { note = 'Could not open groups: ' + (e && e.message ? e.message : e); render(); }
        };
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') finish(null); });

        const show = (inner) => {
            body.innerHTML = '<div style="flex:1 1 560px;max-width:900px;">' + inner + '</div>';
        };

        show(S.sec('Looking', { first: true })
            + '<div style="margin-top:12px;font:13px system-ui;color:' + S.C.dim + ';">Reading your folders for anything saved as a project…</div>');

        // THE GROUPS, READ WITH THE PROJECTS, so a row can say which groups it is in without a
        // request of its own and without the page waiting on one per row. Reloaded after any
        // change here, because what a group contains is the thing these rows are reporting.
        // Declared ABOVE the load that calls it: a `let` or `const` read before its declaration
        // is a ReferenceError at run time that parsing the file will never show. Caught by
        // opening the page in a browser, which is the only thing that catches it.
        let gdoc = null;
        const loadGroups = async () => {
            try { gdoc = await (await exec('project/groups.js')).load(user); }
            catch (e) { gdoc = null; }
        };
        // Read straight off the loaded document: a row is drawn synchronously, and a per-row
        // await would mean the list rendering in pieces.
        const groupsOf = (p) => {
            if (!gdoc || !Array.isArray(gdoc.groups)) return [];
            const q = '' + (p || '');
            return gdoc.groups.filter((g) => Array.isArray(g.projects)
                && g.projects.some((x) => x.path === q));
        };

        // ---- the list ---------------------------------------------------------------------------
        //
        // THE GROUPS FIRST, because they are part of WHERE the list comes from and not only of
        // what each row says about itself.
        await loadGroups();
        const found = await projectsFor(user);

        // A PROJECT SHARED WITH A GROUP IS IN THE LIST, WHOEVER OWNS THE FOLDER IT LIVES IN.
        //
        // The walk above reads the signed-in person's own folders and nothing else, so a project
        // owned by somebody else and shared with a group was never looked for: a member of VRI
        // signed in as one address saw four projects and signed in as another saw none, with the
        // group naming both addresses the whole time. The comment at the top of projectsFor
        // promised this -- "a group's folder becomes another root here" -- and it was never
        // done.
        //
        // NOT BY WALKING ANOTHER PERSON'S DRIVE. The group already records the path of every
        // project assigned to it and who owns it, which is the answer; walking somebody else's
        // folders to rediscover it would be slower, would need permission the group does not
        // imply, and would list things that were never shared.
        //
        // ONLY GROUPS THIS PERSON IS IN. Group names are global and everybody can see that a
        // name is taken, so the list of groups is not the list of groups whose work is theirs.
        // `mine` is the server's answer to that and it is the one thing consulted here.
        //
        // The row builder below reads each file itself, so a project that is listed and cannot
        // be read still appears under its file name -- which is exactly the one somebody needs
        // to get at. Whether the read succeeds is the .share file's business, not this screen's.
        // AN ADDRESS IS NOT A STRING. The group records the owner as whoever typed it, so a
        // case difference alone would put "in my own folder" on a row that is in fact mine --
        // a label that misreports the one thing the row is there to say.
        const sameWho = (a, b) => ('' + (a || '')).trim().toLowerCase()
            === ('' + (b || '')).trim().toLowerCase();

        // Named, and given everything it uses, so a test can run THIS code rather than a
        // second copy of it written to agree with it.
        const withGroupShared = (have, groups, folderOf) => {
            const already = {};
            for (const f of have) already[f.path] = true;
            for (const g of (Array.isArray(groups) ? groups : [])) {
                if (!g || !g.mine) continue;
                for (const x of (Array.isArray(g.projects) ? g.projects : [])) {
                    const q = '' + ((x && x.path) || '');
                    if (!q || already[q]) continue;
                    already[q] = true;
                    have.push({
                        path: q,
                        file: (q.split('/').pop() || 'project'),
                        folder: folderOf(q),
                        // Whose folder it is in, so a row can say so: once a list spans people,
                        // whose it is becomes the thing somebody needs to know to open it.
                        owner: ('' + ((x && x.owner) || '')) || null,
                        viaGroup: g.name || g.slug || null
                    });
                }
            }
            return have;
        };

        // A group document that will not read leaves the walked list exactly as it was: fewer
        // projects is a smaller fault than a screen that does not draw.
        try { withGroupShared(found, (gdoc && gdoc.groups) || [], shortFolder); } catch (e) { }

        // Each project's own details. Read in parallel: a person with twenty projects should
        // not wait for twenty round trips one after another. A file that will not read is
        // still listed, under its file name, because a project that exists and cannot be
        // parsed is exactly the one somebody needs to get at.
        const rows = await Promise.all(found.map(async (f) => {
            let doc = null;
            // A REFUSAL IS NOT A CORRUPT FILE. /load-file answers a refusal with
            // { msg: 'You do not have access to this resource.' }, which docOf correctly reads
            // as "no document" -- and the row then said "could not be read", the same words it
            // uses for a file that will not parse. Those are different faults with different
            // fixes, and saying the wrong one sent somebody looking at the file.
            let rs = null;
            try { rs = await read(f.path); } catch (e) { rs = null; }
            doc = docOf(rs);
            const refused = !doc && !!(rs && typeof rs === 'object'
                && /do not have access|access denied|protected/i.test('' + (rs.msg || rs.error || '')));
            const ok = !!(doc && doc.kind === 'project');
            return {
                path: f.path,
                file: f.file,
                folder: f.folder || '',
                owner: f.owner || null,
                viaGroup: f.viaGroup || null,
                name: (ok && ('' + (doc.name || '')).trim()) || f.file.replace(/\.project$/i, ''),
                status: ok ? ('' + (doc.status || '')) : '',
                files: ok ? ((doc.files || []).length) : 0,
                primary: ok ? ('' + (doc.primary || '')) : '',
                updated: ok ? ('' + (doc.updated || '')) : '',
                updatedBy: ok ? ('' + (doc.updatedBy || '')) : '',
                // The whole document, for the one line at the top of the row. It is already
                // read and parsed to get the name and the file count; keeping it costs nothing
                // and saves reading every project a second time to summarize it.
                doc: ok ? doc : null,
                broken: !ok,
                refused: refused
            };
        }));

        // HOW THE LIST IS ORDERED, AND IT IS NOT ONE ANSWER.
        //
        // Most recently saved first was the only order, and it is the right default: the project
        // somebody is coming back to is almost always the one they left. But a list of twenty
        // projects is read for different reasons -- what is running, what is finished, where is
        // the one called SPTLC2 -- and the save date answers none of those.
        //
        // MINE is a hand-made order, which is the one the others cannot approximate: the order
        // somebody's work is actually in is in their head, and no field on the document holds it.
        // It is kept as a list of paths in the account (project/order.js), so it survives a
        // refresh and follows the person to another machine.
        //
        // The choice is kept with it, because a sort somebody picked and found reset next time is
        // the same as not having the control.
        let order = await OR.load(user);
        const SORTS = [
            { key: 'saved', label: 'Recently saved' },
            { key: 'status', label: 'Status' },
            { key: 'name', label: 'Name' },
            { key: 'mine', label: 'My order' }
        ];
        let sortBy = SORTS.some((x) => x.key === order.sort) ? order.sort : 'saved';

        // Sorting leaves `rows` alone and hands back a view of it, because the row controls
        // address rows by index and a sort that rewrote the array underneath them would wire
        // Delete on one project to the row of another.
        const sorted = () => {
            const base = rows.slice();
            if (sortBy === 'mine') return OR.apply(order, base);
            if (sortBy === 'name') {
                return base.sort((a, b) => ('' + a.name).localeCompare('' + b.name, undefined,
                    { sensitivity: 'base', numeric: true }));
            }
            if (sortBy === 'status') {
                // Within a state, the most recently saved first -- otherwise the five Active
                // projects come back in whatever order the folder walk found them, which changes
                // between refreshes for no reason the reader can see.
                return base.sort((a, b) => (ST.rank(a.status) - ST.rank(b.status))
                    || ('' + b.updated).localeCompare('' + a.updated));
            }
            return base.sort((a, b) => ('' + b.updated).localeCompare('' + a.updated));
        };

        // MOVING A ROW PUTS THE LIST INTO THE HAND-MADE ORDER, because a row moved up in a list
        // sorted by date would spring back on the next render and look like a fault. Pressing an
        // arrow means "I want them in this order", so that is what it switches to.
        const moveRow = async (view, i, by) => {
            const j = i + by;
            if (j < 0 || j >= view.length) return;
            order = OR.moved(order, view, i, by);
            order.sort = sortBy = 'mine';
            render();
            try { await OR.save(user, order); }
            catch (e) {
                // Said, not swallowed: the rows have already moved on screen, so silence here
                // means finding them back where they were after a refresh with nothing to look
                // at.
                note = 'Moved here, but the order was not saved: ' + ((e && e.message) || e);
                render();
            }
        };

        // How long ago, said the way a person would say it: baja/ui/console-shell.js, which the
        // chooser and the dashboard use as well.
        const when = (iso) => S.ago(iso);

        // A ROW IS NOT ONE BUTTON ANY MORE. It was: pressing anywhere on it opened the project.
        // With Delete on the row as well, a row that is itself a button would mean a press
        // meant for Delete landing on Open if it missed by a pixel -- and the two are not
        // equally recoverable. The row is a div, and each action is its own control.
        // NOT cs-stack ANY MORE. That class turns a row into a column under 760px and
        // .cs-rowacts into a full-width band below the content, which is what six buttons needed
        // -- and with one menu button it put the button on a line of its own with a gap above it,
        // and pulled the menu to the left edge where right:0 anchored it off the screen.
        //
        // One button is 44px. The row stays a row at every width, the content cell has min-width:0
        // so it is the thing that shrinks, and the menu stays at the top right where the stamp is.
        const row = (r, i, v, n) => '<div class="ps-row" data-i="' + i + '" '
            + 'style="display:flex;gap:12px;align-items:flex-start;margin-top:8px;'
            + 'padding:13px 15px;border-radius:10px;background:rgba(255,255,255,0.03);'
            + 'border:1px solid rgba(255,255,255,0.10);">'
            + '<div style="flex:1 1 auto;min-width:0;">'
            + '<div class="cs-stack" style="display:flex;gap:12px;align-items:baseline;'
            + 'flex-wrap:wrap;">'
            + '<span style="font:600 15px system-ui;">' + esc(r.name) + '</span>'
            // THE STATE, IN THE WORD THE DROPDOWN NOW USES AND THE COLOUR THAT GOES WITH IT.
            // It was printed as whatever string the document happened to hold, in the one accent
            // colour, so Active and Deprecated looked identical on a list being scanned for the
            // live work -- and a project saved as "Planning" kept saying Planning after the word
            // became Potential.
            + ((() => {
                const st = ST.read(r.status);
                if (!st) return '';
                const t = ST.tone(st);
                return '<span style="font:600 10.5px system-ui;letter-spacing:.06em;'
                    + 'text-transform:uppercase;padding:2px 8px;border-radius:999px;'
                    + 'border:1px solid ' + t.edge + ';color:' + t.ink + ';">' + esc(st) + '</span>';
            })())
            + (r.broken ? ('<span style="font:600 10.5px system-ui;color:' + S.C.bad
                + ';">' + (r.refused ? 'no access' : 'could not be read') + '</span>') : '')
            + '<span style="margin-left:auto;font:12px system-ui;color:' + S.C.dim + ';">'
            + esc(when(r.updated) || 'never saved') + '</span></div>'
            + '<div style="margin-top:4px;font:12px system-ui;color:' + S.C.dim + ';">'
            + (r.broken
                ? esc(r.file)
                : (r.files + ' file' + (r.files === 1 ? '' : 's')
                    // WHO, when the project recorded one. Projects saved before this existed
                    // carry no author, and saying nothing is better than naming the person
                    // reading the screen on no evidence at all.
                    + (r.updatedBy ? (' \u00b7 saved by ' + esc(r.updatedBy === user ? 'you' : r.updatedBy)) : '')
                    // WHOSE FOLDER IT IS IN, on a project that is not in this person's. Once the
                    // list spans people, that is the thing somebody needs in order to know what
                    // they are looking at: two members of a group see the same four projects,
                    // and only this says which of them are theirs to move or delete.
                    + ((r.owner && !sameWho(r.owner, user))
                        ? (' \u00b7 in ' + esc(r.owner) + '\u2019s folder') : '')
                    + (r.primary ? (' · primary: ' + esc((r.primary.split('/').pop() || ''))) : '')))
            + '</div>'
            // WHICH GROUPS IT IS IN. A project in a group is open to everybody in that group, so
            // this is the most consequential fact on the row and it was not on it at all: the
            // only way to find out was to open the groups screen and read every group's list.
            + ((() => {
                const gs = groupsOf(r.path);
                if (!gs.length) return '';
                const people = gs.reduce((n, g) => n + ((g.members || []).length), 0);
                return '<div style="margin-top:5px;font:11.5px system-ui;color:#86efac;'
                    + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
                    + 'Shared with ' + esc(gs.map((g) => g.name).join(', '))
                    + (people ? esc(' \u00b7 ' + people + (people === 1 ? ' person' : ' people')) : '')
                    + '</div>';
            })())
            // WHERE IT HAS GOT TO, in the project's own words -- the line written when it was
            // last saved, or, for one saved before summaries existed, the line its own figures
            // make. Under the facts rather than over them: the name and the save date are what
            // somebody scans a list by, and the sentence is what they read once they have found
            // the row they wanted.
            + (r.doc ? SN.banner(r.doc, S, { compact: true }) : '')
            // WHERE IT IS. A project can be anywhere in the account now, so two can carry the
            // same name in different folders and the name alone would not tell them apart.
            + (r.folder ? ('<div style="margin-top:3px;font:11px system-ui;color:#5f8599;'
                + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(r.folder)
                + '</div>') : '')
            + '</div>'
            + '<div style="flex:0 0 auto;display:flex;gap:7px;align-items:center;">'
            // ONE MENU, NOT SIX BUTTONS. Open, Groups, Share, Delete and two arrows made six
            // controls on every row -- six things to read on each of them, when what somebody is
            // reading is the name, the state and the sentence underneath. On a phone they wrapped
            // onto two lines of their own and took more height than the project did.
            //
            // UP AND DOWN STILL, NOT DRAG. Dragging is the obvious gesture and the wrong one
            // here: this screen is used on a phone, where a long-press drag fights the page
            // scroll and a drop between two rows has to be guessed at. One place at a time is
            // unambiguous and reversible.
            //
            // The end rows keep the arrow they cannot use, disabled: a menu whose items move
            // about as it opens on different rows is one somebody reads every time rather than
            // learns once.
            //
            // data-i for everything that is about WHICH project, data-v for the arrows, which
            // are about where it sits on screen -- so a sort cannot move what Delete points at.
            // The menu carries data-i; the arrows look their position up when picked.
            + S.rowMenu('ps', i, [
                { key: 'open', label: 'Open' },
                { key: 'up', label: 'Move up', off: v === 0 },
                { key: 'down', label: 'Move down', off: v >= n - 1 },
                { key: 'group', label: 'Groups\u2026' },
                { key: 'share', label: 'Share\u2026' },
                { key: 'del', label: 'Delete\u2026', bad: true }
            ])
            + '</div></div>';

        // Anything to say about the last thing pressed, above the list. The screen is redrawn
        // from `rows` after a delete, so a message has to survive that redraw: it is state, not
        // something written into the markup once.
        let note = '';
        const alarm = (m) => { note = '' + (m || ''); render(); };

        // A project this screen cannot draw is still a project, and the one thing somebody
        // needs from it is the way in. Its name and Open, and what went wrong said plainly.
        const brokenRow = (r, i, e) => '<div class="cs-stack" style="display:flex;gap:12px;'
            + 'align-items:flex-start;margin-top:8px;padding:13px 15px;border-radius:10px;'
            + 'background:rgba(127,29,29,0.18);border:1px solid rgba(252,165,165,0.4);">'
            + '<div style="flex:1 1 auto;min-width:0;">'
            + '<div style="font:600 15px system-ui;">' + esc((r && r.name) || 'A project') + '</div>'
            + '<div style="margin-top:3px;font:11.5px/1.6 system-ui;color:#fecaca;">'
            + 'This row could not be drawn: ' + esc('' + (e && e.message ? e.message : e))
            + '. The project itself is not damaged; opening it should still work.</div></div>'
            + '<div class="cs-rowacts" style="flex:0 0 auto;display:flex;">'
            + '<button type="button" class="ps-open" data-i="' + i + '" style="cursor:pointer;'
            + 'border-radius:7px;padding:7px 14px;font:700 12px system-ui;'
            + 'border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;">Open</button>'
            + '</div></div>';

        let view = [];
        const render = () => {
            view = sorted();
            if (!rows.length) {
                // No paragraph explaining what a project is. Start a project is in the head bar
                // and says what to press; the rest was read once by everybody who ever saw it.
                show(S.sec('No projects yet', { first: true }) + (note ? problem(note) : ''));
                // Still paints: there are no rows to bind, but an early return here is what hid
                // the Groups button, and the next thing added to paint() would find the same
                // trap waiting.
                paint();
                return;
            }
            show(S.sec(rows.length + (rows.length === 1 ? ' project' : ' projects'), { first: true })
                + sortBar()
                + (note ? problem(note) : '')
                + (walkedAll ? ''
                    : ('<div style="margin-top:10px;padding:10px 13px;border-radius:9px;'
                        + 'border:1px solid rgba(251,191,36,0.45);background:rgba(120,83,10,0.22);'
                        + 'font:12.5px/1.6 system-ui;color:' + S.C.warnInk + ';max-width:62ch;">'
                        + 'Your folders go deeper than this screen reads, so there may be projects '
                        + 'it has not found. The ones listed are real; the list may not be all of '
                        + 'them.</div>'))
                + '<div id="ps-list">'
                // PER ROW, so one project that cannot be drawn does not take the list with it.
                // That is not hypothetical: a project saved by an older version carried a status
                // object of the old shape, drawing its summary threw, and the whole page sat on
                // "Reading your folders..." for ever with the real error only in the console --
                // the one project at fault invisible and the ones that were fine gone too.
                + view.map((r, v) => {
                    // TWO INDEXES, AND THEY ARE NOT THE SAME NUMBER. data-i is the row's place in
                    // `rows`, which is its identity: Open, Delete and the rest address it by that
                    // and a sort must not move what Delete is pointing at. data-v is where it
                    // currently sits on screen, which is the only thing the arrows can mean.
                    const i = rows.indexOf(r);
                    try { return (i === confirming ? confirmRow(r) : row(r, i, v, view.length)); }
                    catch (e) { return brokenRow(r, i, e); }
                }).join('')
                + '</div>');
            paint();
        };

        // ONE CONTROL, NOT FOUR BUTTONS. A select says which order the list is in even when
        // nobody has touched it, which a row of buttons does not: the state has to be readable at
        // a glance or somebody looking at an order they did not expect has no way to tell whether
        // it is a setting or a fault.
        const sortBar = () => '<div class="cs-stack" style="display:flex;gap:10px;'
            + 'align-items:center;flex-wrap:wrap;margin-top:12px;">'
            // NO VISIBLE LABEL EITHER. Every option in it names an order -- Recently saved,
            // Status, Name, My order -- so the control says what it is by what it is showing, and
            // a word above it repeating that is a word taking space on a page whose job is the
            // list below it.
            //
            // The name stays in aria-label, because a screen reader is handed the current value
            // and nothing else: "Recently saved", on its own, is not a question anybody can
            // answer. That is an accessible name, not a caption, and nothing draws it.
            + '<select id="ps-sort" aria-label="Order the projects by"'
            + ' style="' + S.inp + 'width:auto;min-width:160px;margin:0;">'
            + SORTS.map((x) => '<option value="' + x.key + '"' + (x.key === sortBy ? ' selected' : '')
                + '>' + esc(x.label) + '</option>').join('')
            + '</select>'
            // NO LINE EXPLAINING THE ARROWS. Two arrows on a row are self-evident, and a
            // sentence beside the control telling somebody what pressing one will do is read
            // once by everybody who ever sees it and then is just width. The hint said what the
            // arrows do rather than what the control in front of it is for, which is the thing a
            // label is there to say.
            + '</div>';

        const problem = (m) => '<div style="margin-top:10px;padding:10px 13px;border-radius:9px;'
            + 'border:1px solid rgba(252,165,165,0.5);background:rgba(127,29,29,0.3);'
            + 'font:12.5px/1.6 system-ui;color:#fecaca;max-width:62ch;">' + esc(m) + '</div>';

        // SHARING A PROJECT WITH A GROUP is sharing it with each address in the group: the same
        // dialog and the same /share-with as sharing with one person, with the addresses already
        // filled in. A group is a list of addresses, so that is all it can mean while the server
        // has no identity to build anything else on -- each person gets their own copy, which the
        // groups screen says in those words before anybody picks one.
        // PUTTING A PROJECT IN A GROUP, from wherever somebody asks for it: a row on this page,
        // or the share flow. Adding it to the list and sharing it with every member are the same
        // act -- a project in a group is open to everybody in it -- so they are one function
        // rather than two that could be performed separately and disagree.
        const toGroup = async (r, g) => {
            const GS = await exec('project/group-share.js');
            const G2 = await exec('project/groups.js');
            if (!gdoc) await loadGroups();
            if (!gdoc) { note = 'Your groups could not be read.'; render(); return; }
            // Work against the group as it is in the document just read, not a copy from an
            // earlier render: somebody may have changed it on the groups screen since.
            const live = G2.byId(gdoc, g.id);
            if (!live) { note = 'That group is not there any more.'; render(); return; }
            const already = G2.hasProject(live, r.path);
            // ONE CALL, AND THE GROUP IS THE SERVER'S. There is no document to save back: a group
            // is global now, so adding a project to it is a request rather than an edit to a local
            // copy somebody then has to remember to write.
            try { await G2.addProject(user, live.slug || live.id, r.path, r.name, user); }
            catch (e) { note = 'The group was not updated: ' + ((e && e.message) || e); render(); return; }

            note = 'Sharing ' + r.name + ' with ' + live.name + '\u2026';
            render();
            const out = await GS.toMembers({
                name: r.name, text: JSON.stringify(Object.assign({}, r.doc, {
                    shared: { mode: 'together', by: user, at: new Date().toISOString(), group: live.name }
                })),
                addresses: live.members,
                message: (already ? 'Updated' : 'Added') + ' in ' + live.name + ': '
                    + r.name + '. Everyone in the group works on this one file.',
                say: (m) => { note = m; render(); }
            });
            await loadGroups();
            note = GS.report(out, r.name);
            render();
        };

        // TWO WAYS TO SHARE, AND THEY ARE DIFFERENT THINGS.
        //
        //   together  ONE project. Everyone named on it opens the same file and saves back into
        //             it, so edits are shared. The server keeps the one copy under the owner's
        //             folder, checks the folder's list of who may write before letting anybody,
        //             and tells the others when it changes.
        //   a copy    A snapshot each. Theirs is theirs; nothing comes back and nothing reaches
        //             them afterwards.
        //
        // Both go through the same /share-with; what differs is where the other person's SAVE
        // goes, which is why this was behaving as a copy whatever anybody chose: the console
        // saved through /save-user-data, which writes into whichever account asked, so a second
        // person's edits landed in their own files. It now saves back to the file it opened.
        const shareRow = async (r) => {
            if (!r || r.broken) { note = 'That project could not be read, so there is nothing to share.'; render(); return; }
            try {
                const how = await exec('project/share-how.js', { hide: wrap, name: r.name });
                if (!how) return;

                // THE GROUP STEP IS SKIPPED WHEN THERE ARE NO GROUPS. It was shown regardless,
                // so pressing "Work on it together" on an account with none landed on a page
                // headed "No groups yet" with nothing to press but Cancel -- a step that exists
                // only to say it has nothing to offer. The addresses can be typed in the dialog
                // that comes next, which is where somebody sharing with one person was always
                // going to type them.
                let picked = null;
                if (!gdoc) await loadGroups();
                const haveGroups = !!(gdoc && gdoc.groups && gdoc.groups.length);

                // A GROUP MEANS EVERYBODY IN IT, so sharing a project with one is not a
                // dialog to fill in: the addresses are already known, the project goes on the
                // group's list, and each member is shared with and emailed. The dialog is still
                // there for sharing with somebody who is in no group.
                if (haveGroups) {
                    picked = await exec('project/groups-screen.js', { hide: wrap, pick: true });
                    // CANCEL MEANS CANCEL. It used to carry on to the share dialog with nothing
                    // filled in, on the theory that somebody might have been looking at the
                    // groups on the way to sharing with one person. Pressing Cancel and getting
                    // the next screen anyway is not that theory being right, it is a button that
                    // does not do what it says.
                    if (!picked) return;
                    // "Share with user" is not Cancel: it carries on to the dialog with nothing
                    // filled in, for sharing with somebody who is in no group.
                    if (picked.skip) picked = null;
                    else if (how === 'together') {
                        // The group route does not need the dialog at all.
                        await loadGroups();
                        const g = ((gdoc && gdoc.groups) || []).filter((x) => x.id === picked.id)[0];
                        if (g) { await toGroup(r, g); return; }
                    }
                }
                const openShare = await exec('manchester/design-share.js');
                const doc = r.doc;
                openShare(null, ('' + (r.name || 'project')).replace(/[\\/]+/g, '_'), {
                    what: 'project', ext: '.project', viewer: 'project/dashboard',
                    to: picked ? picked.members.join(', ') : '',
                    access: how === 'together' ? 'edit' : 'copy',
                    heading: how === 'together' ? 'Work on it together' : 'Send a copy',
                    // THE DIALOG MUST NOT CONTRADICT THE BUTTON THAT OPENED IT. Its own line
                    // said "each person gets their own copy" whatever had been chosen, so
                    // pressing "Work on it together" led to a screen saying the opposite -- and
                    // read, reasonably, as the two buttons being wired backwards.
                    // "In this group" only when there IS one: somebody who chose to type an
                    // address instead is not in a group, and telling them about one they do not
                    // have is the same class of wrong as the line this replaced.
                    withPeople: how === 'together'
                        ? (picked
                            ? 'Users in this group work on the same project file.'
                            : 'Everyone you name works on the same project file.')
                        : 'Each person gets their own copy and an email with the link. '
                            + 'Separate addresses with commas.',
                    note: (how === 'together'
                        ? 'One project. Whoever saves second is told if the other got there '
                            + 'first, rather than writing over them.'
                        : 'A snapshot each, as the project was last saved. Theirs is theirs: '
                            + 'nothing comes back and nothing reaches them afterwards.')
                        + (picked ? ' Addresses from ' + picked.name + '.' : ''),
                    textOf: async () => {
                        if (!doc || doc.kind !== 'project') throw new Error('the project could not be read');
                        // THE DOCUMENT RECORDS HOW IT WAS SHARED, because the server cannot tell
                        // the two apart: /share-with keeps one copy and hands out a pointer to it
                        // either way, so what differs is only where the other person's SAVE goes.
                        // Writing it into the project means the console knows, on opening it,
                        // whether it is looking at the shared file or at its own snapshot --
                        // rather than that being a thing somebody has to remember.
                        return JSON.stringify(Object.assign({}, doc, {
                            shared: { mode: how, by: user, at: new Date().toISOString() }
                        }));
                    }
                });
            } catch (e) {
                note = 'Could not open sharing: ' + (e && e.message ? e.message : e);
                render();
            }
        };

        const paint = () => {
            // THE SORT CONTROL AND THE ARROWS ARE WIRED HERE WITH EVERYTHING ELSE. paint() runs
            // after every render, including the one with no rows at all -- which is why the
            // Groups button was dead until that early return was taken out, and the same trap
            // was waiting for anything added after it.
            const so = $('ps-sort');
            if (so) {
                so.onchange = async () => {
                    sortBy = so.value;
                    order.sort = sortBy;
                    render();
                    // The choice is part of the order document, so it is saved the same way --
                    // quietly, because picking a different order is not work that can be lost.
                    try { await OR.save(user, order); } catch (e) { }
                };
            }
            // ONE MENU PER ROW, SO ONE PLACE THAT SAYS WHAT EACH CHOICE MEANS. Each of these was
            // its own querySelectorAll over its own class, and every control added to a row meant
            // another loop to remember to write -- which is how the Groups button came to be dead
            // on the empty list.
            //
            // The index is the row's place in `rows`, which is its identity. The two arrows are
            // the exception: they are about where the row sits on screen, so they look that up in
            // the current view rather than being told, and a sort cannot move what they act on.
            S.wireRowMenus(wrap, 'ps', async (key, i) => {
                const r = rows[i];
                if (!r) return;
                if (key === 'open') { finish({ path: r.path, name: r.name }); return; }
                if (key === 'up' || key === 'down') {
                    const v = view.indexOf(r);
                    if (v >= 0) await moveRow(view, v, key === 'up' ? -1 : 1);
                    return;
                }
                if (key === 'share') { shareRow(r); return; }
                if (key === 'del') { confirming = i; note = ''; render(); return; }
                if (key === 'group') {
                    // ASSIGNING A GROUP FROM THE ROW. It was only reachable through Share, behind
                    // the choice between working together and sending a copy -- three screens to
                    // answer a question somebody is asking about the row in front of them.
                    if (r.broken) { note = 'That project could not be read.'; render(); return; }
                    try {
                        const picked = await exec('project/groups-screen.js', {
                            hide: wrap, pick: true,
                            // Which groups it is already in, so the picker can say so rather
                            // than offering the same group again as though it were new.
                            has: groupsOf(r.path).map((g) => g.id)
                        });
                        if (!picked || picked.skip) return;
                        await loadGroups();
                        const g = ((gdoc && gdoc.groups) || []).filter((x) => x.id === picked.id)[0];
                        if (g) await toGroup(r, g);
                    } catch (e) {
                        note = 'Could not open groups: ' + ((e && e.message) || e);
                        render();
                    }
                }
            });
            // The broken-row and confirm-row Open buttons keep their own class: those rows are
            // drawn instead of a normal one and carry no menu.
            for (const el of wrap.querySelectorAll('.ps-open')) {
                el.onclick = () => {
                    const r = rows[+el.getAttribute('data-i')];
                    if (r) finish({ path: r.path, name: r.name });
                };
            }
            const yes = wrap.querySelector('#ps-yes');
            if (yes) yes.onclick = () => { const i = confirming; const r = rows[i]; if (r) doDelete(r, i); };
            const no = wrap.querySelector('#ps-no');
            if (no) no.onclick = () => { confirming = -1; render(); };
        };

        // DELETING A PROJECT DELETES THE PROJECT FILE AND NOTHING ELSE. The design, the
        // workbook and the data it pointed at stay where they are: a project is a list of
        // paths, and throwing the list away is not throwing away the work. Said on the
        // confirmation, because "delete this project" reads the other way just as easily.
        //
        // THE CONFIRMATION IS DRAWN IN HERE. It went through baja/lib/confirm.js, which falls
        // back to a widget-layer modal when there is no graph canvas to draw on -- and this
        // screen is a fixed overlay above that layer, so the confirmation appeared BEHIND it.
        // Pressing Delete looked like pressing nothing, which is exactly what was reported.
        // Two buttons on the row itself need nothing from the widget layer and cannot be
        // covered by the screen they belong to.
        let confirming = -1;
        const confirmRow = (r) => '<div style="margin-top:8px;padding:13px 15px;border-radius:10px;'
            + 'background:rgba(127,29,29,0.28);border:1px solid rgba(252,165,165,0.55);">'
            + '<div style="font:600 13.5px system-ui;color:#fecaca;">Delete \u201c' + esc(r.name) + '\u201d?</div>'
            + '<div style="margin-top:5px;font:12.5px/1.6 system-ui;color:#fca5a5;max-width:60ch;">'
            + 'This removes the project file. The design, the workbook and the other files it '
            + 'points at are not touched. It cannot be undone.</div>'
            + '<div class="cs-rowacts" style="margin-top:11px;display:flex;gap:8px;flex-wrap:wrap;">'
            + '<button type="button" id="ps-yes" style="cursor:pointer;border-radius:7px;'
            + 'padding:7px 15px;font:700 12px system-ui;border:1px solid #ef4444;background:#ef4444;'
            + 'color:#2b0707;">Delete it</button>'
            + '<button type="button" id="ps-no" style="cursor:pointer;border-radius:7px;'
            + 'padding:7px 15px;font:700 12px system-ui;border:1px solid rgba(255,255,255,0.22);'
            + 'background:transparent;color:#fff;">Keep it</button>'
            + '</div></div>';

        // /rm IS A POST. It was called as a GET with the path in the query string, which the
        // route never reads -- it takes req.body.path -- so the request did nothing at all and
        // reported no error either. The path goes in the body, unencoded: the server splits it
        // on the separators itself.
        const doDelete = async (r, i) => {
            try {
                const rs = await POSTJSON({ path: r.path, key: 'user', user: user }, host + '/rm');
                const msg = '' + ((rs && rs.msg) || '');
                if (!/removed/i.test(msg)) {
                    alarm('It was not deleted' + (msg ? (': ' + msg) : '.')
                        + ' Nothing has been changed.');
                    return;
                }
                rows.splice(i, 1);
                confirming = -1;
                note = '';
                // Renumbered from scratch: a row carries its index, and a stale one after a
                // delete would point Open or Delete at the wrong project.
                render();
            } catch (e) {
                alarm('It was not deleted: ' + (e && e.message ? e.message : e)
                    + '. Nothing has been changed.');
            }
        };

        // THE LAST THING THIS SCREEN DOES, and if it throws the page is left on "Reading your
        // folders..." with nothing to act on. Saying what happened is the least this owes
        // somebody whose list did not appear.
        try { render(); }
        catch (e) {
            show(S.sec('Could not draw the list', { first: true })
                + '<div style="margin-top:12px;font:13px/1.65 system-ui;color:#fecaca;max-width:66ch;">'
                + esc('' + (e && e.message ? e.message : e))
                + '</div><div style="margin-top:10px;font:12.5px/1.6 system-ui;color:' + S.C.dim
                + ';max-width:66ch;">Your projects are not damaged. Reload the page; if it keeps '
                + 'happening, the message above is the thing to report.</div>');
        }
    });
}

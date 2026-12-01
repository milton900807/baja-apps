// GROUPS: NAMED LISTS OF PEOPLE, SO AN ADDRESS IS TYPED ONCE.
//
//     node tools/test/project-groups.js
//
// WHAT A GROUP IS HERE, AND WHAT IT IS NOT. Sharing a project with a group shares it with every
// address in it, through the same /share-with that sharing with one person uses: each of them
// gets their OWN COPY, in their own files, with an email linking to it. It does not give them
// this project -- their edits do not come back and yours do not reach them.
//
// That is not a design preference, it is where the server is. The only identity a request
// carries is the address it claims: /save-user-data reads req.body.user, and /session/whoami
// answers enforcing:false. A members list checked against a self-declared identity is a lock on
// an open door, so nothing here is written as though it granted anything, and the screen says in
// plain words that a copy is what gets sent.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const src = fs.readFileSync('project/groups.js', 'utf8');
const screen = fs.readFileSync('project/groups-screen.js', 'utf8');
const list = fs.readFileSync('project/projects-screen.js', 'utf8');
const share = fs.readFileSync('manchester/design-share.js', 'utf8');

(async () => {
    // THE STUB IS THE SERVER, and the server now holds the groups: one file per group under
    // config/groups/<slug>.json, so the filesystem is what makes a name unique. This stub keeps
    // them in a map keyed by slug and answers the same way, including the refusals -- a name
    // already taken, and a caller who is not in the group.
    //
    // It is strict about the one thing the old stub was loose about and which let the original
    // bug through: a path /load-file could not resolve. That matters still, because the migration
    // reads the old per-person file through exactly that route.
    const store = {};
    const asked = [];
    let oldFile = null;                               // what /myfiles/groups/groups.json holds
    const REAL = '/a9f3c1e7b2/groups/groups.json';     // what encodeEmail would produce, in effect
    const slugOf = (n) => ('' + n).toLowerCase().replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '').slice(0, 48);
    const may = (g, who) => !!g && (g.createdBy === who || (g.members || []).indexOf(who) >= 0);

    global.window = { env: { apiUrl: 'https://example.invalid' }, location: { origin: '' } };
    global.host = 'https://example.invalid';
    global.GETJSON = async (url) => {
        if (/\/groups(\?|$)/.test(url)) {
            const m = /user=([^&]*)/.exec(url);
            const who = decodeURIComponent(m ? m[1] : '');
            return {
                caller: who || null,
                groups: Object.keys(store).sort().map((k) => Object.assign({}, store[k],
                    { mine: may(store[k], who) }))
            };
        }
        return {};
    };
    global.POSTJSON = async (body, url) => {
        const who = ('' + ((body && body.user) || '')).toLowerCase();
        if (/load-file/.test(url)) {
            const pth = '' + (body && body.path);
            asked.push(pth);
            const resolves = pth.indexOf('/myfiles/') === 0 || pth === REAL;
            if (!resolves || !oldFile) return { msg: 'You do not have access to this resource.' };
            return oldFile;
        }
        if (/\/groups\/delete/.test(url)) {
            const slug = slugOf(body.slug || body.name);
            const g = store[slug];
            if (!g) return { status: 'gone' };
            if (g.createdBy !== who) {
                return { error: g.name + ' was made by ' + g.createdBy + ', and only they can delete it.' };
            }
            delete store[slug];
            return { status: 'deleted', slug: slug };
        }
        if (/\/groups\/members/.test(url)) {
            const g = store[slugOf(body.slug || body.name)];
            if (!g) return { error: 'There is no group by that name.' };
            if (!may(g, who)) return { error: 'Only somebody in ' + g.name + ' can change it.' };
            const e = ('' + body.email).toLowerCase();
            const at = g.members.indexOf(e);
            if (body.remove) {
                if (at < 0) return { status: 'not in it', group: g };
                if (g.members.length <= 1) return { error: 'That is the only person in ' + g.name + '.' };
                g.members.splice(at, 1);
                return { status: 'removed', group: g };
            }
            if (at >= 0) return { status: 'already in it', group: g };
            g.members.push(e);
            return { status: 'added', group: g };
        }
        if (/\/groups\/projects/.test(url)) {
            const g = store[slugOf(body.slug || body.name)];
            if (!g) return { error: 'There is no group by that name.' };
            if (!may(g, who)) return { error: 'Only somebody in ' + g.name + ' can change it.' };
            const at = g.projects.map((x) => x.path).indexOf('' + body.path);
            if (body.remove) {
                if (at < 0) return { status: 'not in it', group: g };
                g.projects.splice(at, 1);
                return { status: 'removed', group: g };
            }
            if (at >= 0) return { status: 'already in it', group: g };
            g.projects.push({ path: '' + body.path, name: '' + (body.projectName || ''),
                owner: ('' + (body.owner || who)).toLowerCase(), at: new Date().toISOString(), by: who });
            return { status: 'added', group: g };
        }
        if (/\/groups/.test(url)) {
            const name = ('' + (body.name || '')).trim();
            const slug = slugOf(name);
            if (!slug) return { error: 'That is not a name.' };
            if (store[slug]) {
                const had = store[slug];
                return { error: 'There is already a group called ' + had.name + ', made by '
                    + had.createdBy + '.', taken: true, slug: slug, name: had.name,
                    createdBy: had.createdBy, youAreIn: may(had, who) };
            }
            store[slug] = { kind: 'group', v: 1, slug: slug, name: name, createdBy: who,
                created: new Date().toISOString(), members: [who], projects: [] };
            return { status: 'created', group: store[slug] };
        }
        if (/save-user-data/.test(url)) return { status: 'saved', path: REAL };
        return {};
    };
    const G = await new Function('host', 'POSTJSON', 'GETJSON', 'window',
        'return (' + src + ')()')(global.host, global.POSTJSON, global.GETJSON, global.window);

    // ---- no groups yet is not an error ------------------------------------------------
    {
        const d = await G.load('jeff@x.com');
        ok(d.kind === 'groups' && d.groups.length === 0 && !d.error,
            'the first time anybody opens this there are none, and an empty list is the right answer');
    }

    // ---- THE NAME IS THE IDENTITY, AND IT CANNOT CLASH ------------------------------------
    //
    // This is the whole of what changed. They were each person's own file, so Jeff's VRI and
    // Sarah's VRI were two unrelated lists and a project Sarah put in hers was invisible in his.
    // "A group contains ALL the projects assigned to it" cannot be true of a per-person list.
    {
        const g = await G.add('jeff@x.com', '  Screening team  ');
        ok(!!g && g.name === 'Screening team', 'a group is a name, trimmed');
        ok(g.slug === 'screening-team' && g.id === g.slug,
            'identified by the slug of that name, which is also its id: ' + g.slug);
        ok(g.members.length === 1 && g.members[0] === 'jeff@x.com',
            'and whoever made it is in it, or they could not then add a project to it');

        let threw = null;
        try { await G.add('sarah@x.com', 'screening TEAM'); } catch (e) { threw = e; }
        ok(threw && threw.taken, 'the same name in another case is the SAME group, and is refused');
        ok(/already a group called Screening team/.test(threw.message)
            && /jeff@x\.com/.test(threw.message),
            'saying what it is called and who has it, so somebody can ask to join: ' + threw.message);
        ok(threw.youAreIn === false, 'and whether they are in it already, which decides what to offer');

        // WHAT COUNTS AS THE SAME NAME, checked both ways round. Case, surrounding space,
        // repeated space and the choice of separator do not make a second group. Different
        // letters do -- "V.R.I." is v-r-i and is NOT VRI, deliberately, because collapsing
        // punctuation away entirely would make "no-vri" and "novri" one group, which is a
        // surprise in the other direction.
        await G.add('jeff@x.com', 'VRI');
        for (const same of ['vri', ' VRI ', 'VRI  ', '--vri--']) {
            let t2 = null;
            try { await G.add('jeff@x.com', same); } catch (e) { t2 = e; }
            ok(t2 && t2.taken, 'the same name written differently is the same group: '
                + JSON.stringify(same));
        }
        for (const other of ['V.R.I.', 'VRI 2', 'VRIa']) {
            let t3 = null;
            try { await G.add('jeff@x.com', other); } catch (e) { t3 = e; }
            ok(!t3, 'and different letters are a different group: ' + JSON.stringify(other));
        }
        ok(G.slugOf('Screening team') === G.slugOf('Screening-team')
            && G.slugOf('Screening team') === G.slugOf('Screening  TEAM'),
            'a separator is a separator, however it was typed');
        ok(G.slugOf('V.R.I.') === 'v-r-i' && G.slugOf('VRI') === 'vri',
            'and punctuation is not silently dropped: ' + G.slugOf('V.R.I.'));

        for (const bad of ['', '   ', '...', '-']) {
            let t3 = null;
            try { await G.add('jeff@x.com', bad); } catch (e) { t3 = e; }
            ok(!!t3, 'a name with nothing in it is not a name: ' + JSON.stringify(bad));
        }
    }

    // ---- addresses: one box, several addresses --------------------------------------------
    //
    // People paste a line out of a mail client. Refusing all of that and asking for one address
    // at a time is the kind of correctness nobody wants.
    {
        const slug = 'screening-team';
        ok(await G.addMember('jeff@x.com', slug, 'sam@lab.org') === '', 'one address goes in');
        ok(await G.addMember('jeff@x.com', slug, 'dana@lab.org, ana@lab.org') === '',
            'and several at once');
        ok(await G.addMember('jeff@x.com', slug, 'Sam Okafor <sam2@lab.org>; Lee <lee@lab.org>') === '',
            'including a line pasted out of a mail client');
        let d = await G.load('jeff@x.com');
        let g = G.byId(d, slug);
        ok(g.members.indexOf('sam2@lab.org') >= 0 && g.members.indexOf('lee@lab.org') >= 0,
            'with the address taken out of the brackets');
        ok(g.members.length === 6, 'six of them, counting whoever made it: ' + g.members.join(', '));

        ok(await G.addMember('jeff@x.com', slug, 'SAM@LAB.ORG') === 'already in this group',
            'the same address in different case is the same address');

        const why = await G.addMember('jeff@x.com', slug, 'not-an-address');
        ok(/does not look like an email address/.test(why) && /not-an-address/.test(why),
            'and something that is not an address says which part failed: ' + why);

        // Loose on purpose: a validator that refuses a real address is worse than one that lets
        // a typo through, because a typo bounces and a refusal stops the work.
        ok(G.isEmail('a.b+tag@sub.example.co.uk'), 'a real address with a plus and subdomains is accepted');
        ok(!G.isEmail('a@b') && !G.isEmail('a b@c.com'), 'and an obvious non-address is not');

        await G.removeMember('jeff@x.com', slug, 'SAM@LAB.ORG');
        d = await G.load('jeff@x.com');
        g = G.byId(d, slug);
        ok(g.members.indexOf('sam@lab.org') < 0 && g.members.length === 5,
            'taking somebody out matches regardless of case');
    }

    // ---- ALL THE PROJECTS ASSIGNED TO IT, BY ANYBODY IN IT -------------------------------
    {
        const slug = 'screening-team';
        await G.addProject('jeff@x.com', slug, '/jefffolder/projects/sptlc2.project', 'SPTLC2');
        // A member who is not the creator can assign one: a group is a working list, and a
        // member who cannot add the project they are working on has a list that stays wrong.
        await G.addProject('dana@lab.org', slug, '/danafolder/projects/dnm1.project', 'DNM1');
        const d = await G.load('jeff@x.com');
        const g = G.byId(d, slug);
        ok(g.projects.length === 2, 'both are in the group, whoever put them there: '
            + g.projects.map((x) => x.name).join(', '));
        ok(g.projects.filter((x) => x.name === 'DNM1')[0].owner === 'dana@lab.org',
            'and each one records WHOSE it is -- the path begins with the owner’s encoded '
            + 'address, which no other member can work out');
        ok(G.hasProject(g, '/danafolder/projects/dnm1.project'), 'asked about by path');
        ok(G.groupsWith(d, '/danafolder/projects/dnm1.project').length === 1,
            'and answered the other way round, for a screen holding a project');

        // Somebody not in the group cannot change it.
        let t = null;
        try { await G.addProject('stranger@x.com', slug, '/x/y.project', 'Y'); } catch (e) { t = e; }
        ok(t && /Only somebody in/.test(t.message),
            'somebody outside the group cannot put a project in it: ' + (t && t.message));
    }

    // ---- the groups somebody had before they were global ----------------------------------
    //
    // The old store was a file per person. Without the import, opening the screen after the
    // change shows an empty list, which is indistinguishable from the groups having been deleted.
    {
        oldFile = { kind: 'groups', v: 1, groups: [
            { id: 'g-1', name: 'Wolverine', members: ['kit@found.org'],
              projects: [{ path: '/mine/projects/jip3.project', name: 'MAPK8IP3' }] },
            { id: 'g-2', name: 'Screening Team', members: ['zz@lab.org'], projects: [] }
        ] };
        const moved = await G.importOld('milton@baja.bio');
        ok(moved.brought.indexOf('Wolverine') >= 0, 'a group that was only in the old file comes across');
        const d = await G.load('milton@baja.bio');
        const w = G.byId(d, 'wolverine');
        ok(!!w && w.members.indexOf('kit@found.org') >= 0, 'with its members');
        ok(w.projects.length === 1 && w.projects[0].name === 'MAPK8IP3', 'and its projects');
        // NOT MERGED. Two people with a group called VRI now mean ONE group, and tipping one
        // person's members into another's because the names matched is a leak, not a migration.
        ok(moved.taken.indexOf('Screening Team') >= 0,
            'a name somebody else already holds is reported, not merged into: ' + moved.taken.join(', '));
        const st = G.byId(d, 'screening-team');
        ok(st.members.indexOf('zz@lab.org') < 0,
            'and nothing of the old group was written into the one that already existed');
        // Safe to run twice: the rows already imported are exactly the ones that then collide.
        const again = await G.importOld('milton@baja.bio');
        ok(again.brought.length === 0, 'running it again brings nothing across a second time');
        const after = await G.load('milton@baja.bio');
        ok(G.byId(after, 'wolverine').projects.length === 1, 'and does not double the projects');
        oldFile = null;
    }

    // ---- a path the server can resolve ----------------------------------------------------
    {
        ok(asked.length && asked.every((p) => p.indexOf('/myfiles/') === 0 || p === REAL),
            'the old file is asked for by a path the server can resolve: ' + asked.join(', '));
        ok(!asked.some((p) => /%40|@/.test(p)),
            'and never by one with an email in it, which names no folder that exists');
    }

    // ---- what comes back from something edited by hand ----------------------------------
    {
        const messy = G.clean({
            groups: [
                { name: 'A', members: ['x@y.com', 'X@Y.COM', 'nope', ''] },
                { name: '', members: ['a@b.com'] },
                { name: 'B', members: [] },
                { name: 'b', members: ['c@d.com'] }
            ]
        });
        ok(messy.groups.length === 2,
            'a group with no name is dropped, and B and b are one group rather than two: '
            + messy.groups.map((x) => x.name).join(', '));
        ok(messy.groups[0].members.length === 1, 'a duplicate address is one address');
        // TWO GROUPS CANNOT SHARE A NAME. The server cannot produce that -- one file per slug --
        // but an old local file can, and merging them would report members of one as members of
        // another.
        ok(messy.groups.filter((x) => x.slug === 'b').length === 1
            && messy.groups.filter((x) => x.slug === 'b')[0].name === 'B',
            'the first spelling wins, rather than the two being merged into each other');
        ok(messy.groups.every((x) => !!x.slug && x.id === x.slug),
            'every group is identified by its name and nothing else');
    }

    // ---- the screen, now that the groups are everybody's ----------------------------------
    {
        const sc = codeOf(screen);
        ok(/const mine = \(g\) =>/.test(sc) && /g\.mine !== undefined/.test(sc),
            'the screen can tell its own groups from other people\u2019s');
        // A group somebody else made is SHOWN -- that is how a name being taken is discovered
        // before trying to use it -- but Delete on one the server will refuse is a button that
        // does nothing when pressed.
        ok(/\(picking \|\| !mine\(g\)\) \? ''/.test(sc),
            'and does not offer Delete on one it cannot delete');
        ok(/Somebody else\\u2019s group/.test(screen) && /The name is taken/.test(screen),
            'saying whose it is and that the name is gone, rather than leaving a create to fail');
        // ALL the projects, named rather than counted, with whose they are.
        ok(/const ps = g\.projects \|\| \[\]/.test(sc) && /from ' \+ others\.join/.test(sc),
            'the row names the projects in the group and who they belong to');
        ok(!/' projects'/.test(sc.split('const ps = g.projects')[1] || ''),
            'rather than counting them, which is the one thing nobody needs to be told');
        // NO RENAME. The name IS the group: renaming is making a different one.
        ok(/el\.readOnly = true/.test(sc) && /cannot be changed/.test(screen),
            'and the name cannot be edited, because the name is the identity');
    }

    // ---- the screen says what a group is FOR, and leaves the kind of sharing to the project ----
    //
    // It used to say sharing was always a copy, which was wrong: the server keeps one file and
    // checks the folder's list before letting anybody write to it, so working on one project
    // together is a real thing. Which of the two a share is gets chosen per project, in
    // project/share-how.js, so this screen says what the list is for and names both.
    const flat = screen.replace(/'\s*\n?\s*\+\s*'/g, '');
    ok(/A group is a list of addresses, so you type them once/.test(flat),
        'the screen says what the list is for');
    ok(/work on it together/i.test(flat) && /send a copy/i.test(flat),
        'and names both kinds of sharing, since the choice is made per project');
    ok(/one project and everyone/i.test(flat), 'saying what working together means');
    ok(/each person gets their own and nothing comes back/i.test(flat),
        'and what a copy means');
    ok(!/does not give them this project/i.test(flat),
        'and no longer claims sharing can never give access, which was not true');

    // ---- sharing with a group is the ordinary share, with the addresses filled in -----------------
    ok(/to: picked \? picked\.members\.join\(', '\) : ''/.test(codeOf(list)),
        'picking a group fills the ordinary share dialog with its addresses');
    ok(/value="' \+ esc\(\('' \+ \(O\.to \|\| ''\)\)\.trim\(\)\)/.test(codeOf(share)),
        'which the dialog takes as a starting point');
    ok(/share-with/.test(share), 'and sends them through the same /share-with as one person');
    ok(/CANCEL MEANS CANCEL/.test(list),
        'and backing out of the group list stops, rather than opening the next screen anyway');
    // THE HEAD BAR IS WIRED ONCE, with Back and Start a project, not in paint(). paint() runs at
    // the end of render(), and render() returned early when there were no projects -- so on
    // exactly the account with none, which is the one most likely to be setting up a group, the
    // button did nothing. The head bar is not redrawn by show() either, so binding it per render
    // was wrong even where it happened to work.
    {
        const lc = codeOf(list);
        const head = lc.slice(lc.indexOf("$('ps-back').onclick"), lc.indexOf('const paint = ()'));
        ok(/\$\('ps-groups'\)\.onclick/.test(head),
            'the Groups button is wired with the other head-bar buttons, outside the row painting');
        const paintBody = lc.slice(lc.indexOf('const paint = ()'));
        ok(!/ps-groups/.test(paintBody), 'and not inside it');
        ok(/paint\(\);\s*\n\s*return;/.test(lc),
            'and the empty-list branch paints too, so the next thing added to paint() does not hit the same trap');
    }
    // In the row's menu now, with Open, the arrows, Groups and Delete: six buttons on a row is
    // six things to read on a row nobody is reading for its buttons.
    ok(/key: 'share'/.test(codeOf(list)), 'and a Share on each project');

    // ---- cancel means cancel, and an empty step is not shown at all --------------------------
    {
        const list = codeOf(fs.readFileSync('project/projects-screen.js', 'utf8'));
        const screen = fs.readFileSync('project/groups-screen.js', 'utf8');

        ok(/if \(!picked\) return;/.test(list),
            'backing out of the group list stops sharing, rather than opening the next screen anyway');
        ok(/haveGroups \? *\n?|if \(haveGroups\)/.test(list),
            'and the group step is only shown when there are groups to show');
        ok(/picked\.skip/.test(list) && /gs-skip/.test(screen),
            'with a way past it for sharing with somebody who is in no group');
        ok(/id="gs-new"/.test(codeOf(screen)) && !/picking \? '' : \('<div class="cs-stack"/.test(codeOf(screen)),
            'and the new-group box is there while picking too, so finding none is not a dead end');
    }

    // ---- a project in a group is open to everybody in it ----------------------------------------
    //
    // That is what putting it there means. The group carries the list; one /share-with per
    // address both GRANTS the access (the server writes each address into the shared folder's
    // .share file, and /collab/save refuses anybody that file does not name) and SENDS the mail.
    // One call, both jobs, which is why there is no separate notification step to go wrong.
    {
        const made = await G.add('jeff@x.com', 'Oligo panel');
        await G.addMember('jeff@x.com', made.slug, 'sam@lab.org, dana@lab.org');
        ok(made.projects.length === 0, 'a new group has no projects');

        const g2 = await G.addProject('jeff@x.com', made.slug, '/u/p/sptlc2.project', 'SPTLC2');
        const row = g2.projects.filter((x) => x.path === '/u/p/sptlc2.project')[0];
        ok(!!row && row.name === 'SPTLC2', 'a project can be put in a group');
        ok(!!row.at && !isNaN(Date.parse(row.at)) && row.by === 'jeff@x.com',
            'with when and by whom, so the group can say how it got there');
        ok(row.owner === 'jeff@x.com',
            'and whose it is, which defaults to whoever assigned it');
        ok(G.hasProject(g2, '/u/p/sptlc2.project'), 'and the group knows it has it');

        const twice = await G.addProject('jeff@x.com', made.slug, '/u/p/sptlc2.project', 'SPTLC2');
        ok(twice.projects.filter((x) => x.path === '/u/p/sptlc2.project').length === 1,
            'putting it in twice is not two projects');

        const d2 = await G.load('jeff@x.com');
        ok(G.groupsWith(d2, '/u/p/sptlc2.project').length === 1,
            'and a project can say which groups it is in');
        ok(G.byId(d2, made.slug).projects.length === 1,
            'and it is still there when the groups are read again');

        // TAKING IT OUT DOES NOT TAKE BACK THE ACCESS. The server grants by writing to .share and
        // has no route that removes one again, so nothing the client can call un-grants it.
        // Saying "removed" and leaving it open would be the worst outcome available.
        const after = await G.removeProject('jeff@x.com', made.slug, '/u/p/sptlc2.project');
        ok(!G.hasProject(after, '/u/p/sptlc2.project'), 'taking it out takes it off the list');
        const screen = fs.readFileSync('project/groups-screen.js', 'utf8');
        ok(/keep their access/.test(screen) && /needs a change on the server|change \n?\s*\+? ?'on the server/.test(screen.replace(/'\s*\n?\s*\+\s*'/g, '')),
            'and the screen says the people already named keep theirs, rather than implying a removal that did not happen');
        const gsrc = fs.readFileSync('project/groups.js', 'utf8').replace(/\n\s*\/\/ /g, ' ');
        ok(/TAKING A PROJECT OUT OF A GROUP DOES NOT TAKE BACK THE ACCESS/.test(gsrc)
            && /no route that removes one again/.test(gsrc),
            'with the reason recorded where somebody would otherwise add a false revoke');
    }

    // ---- granting and notifying are one call, not two ---------------------------------------------
    {
        const gs = fs.readFileSync('project/group-share.js', 'utf8');
        const code = codeOf(gs);
        ok(/host \+ '\/share-with'/.test(code), 'members are shared with through /share-with');
        ok(/access: 'edit'/.test(code), 'with edit access, because a group works on the file');
        ok(/e !== user\.toLowerCase\(\)/.test(code),
            'and the owner is skipped, since the server refuses sharing with yourself');
        // One at a time and reported as it goes: twenty members is twenty round trips, and a
        // screen that goes quiet for twenty of them looks broken.
        ok(/say\('Sharing with ' \+ to/.test(code), 'progress is reported as it goes');
        ok(/failed\.push/.test(code) && /sent\.push/.test(code),
            'and one failure does not stop the rest: both lists come back');
        // A share that worked with an email that did not is not a failure of the share.
        ok(/soft: true/.test(code) && /shared but not emailed/.test(gs),
            'a share that went through with an email that did not says exactly that');

        // AND NOTHING SAYS "and all of them were emailed". Emailing is what sharing does, so
        // reporting that it happened adds a clause to every success for the sake of the normal
        // case; the exception is where the information is, and it has its own sentence.
        ok(!/all of them were/.test(code), 'and a success does not report that the mail went out');
        const GS = await new Function('host', 'getUser', 'POSTJSON', 'return (' + gs + ')()')(
            global.host, () => 'jeff@x.com', global.POSTJSON);
        ok(GS.report({ sent: ['a@x.com', 'b@x.com'], failed: [], mailed: 2 }, 'SPTLC2')
            === 'SPTLC2 is now open to 2 people.',
            'so an ordinary success is one short sentence');
        ok(/Not shared with b@x\.com \(sharing failed\)\.$/.test(
            GS.report({ sent: ['a@x.com'], failed: [{ to: 'b@x.com', why: 'sharing failed' }], mailed: 1 }, 'SPTLC2')),
            'and a clause after a full stop starts like a sentence');

        const list = codeOf(fs.readFileSync('project/projects-screen.js', 'utf8'));
        ok(/const toGroup = async/.test(list) && /G2\.addProject/.test(list),
            'sharing a project with a group puts it on the group\u2019s list');
        ok(/GS\.toMembers/.test(list), 'and shares it with every member');
        ok(/catchUp\(g, fresh\)/.test(codeOf(screen)),
            'and somebody who joins later is caught up on what the group already has');
    }

    // ---- the projects page shows and assigns groups --------------------------------------------
    //
    // A project in a group is open to everybody in that group, which makes it the most
    // consequential fact about the project -- and it was not on the row at all: the only way to
    // find out was to open the groups screen and read every group's list. Assigning one was
    // reachable only through Share, behind the choice between working together and sending a
    // copy: three screens to answer a question somebody is asking about the row in front of them.
    {
        const list = fs.readFileSync('project/projects-screen.js', 'utf8');
        const lc = codeOf(list);
        ok(/const groupsOf = \(p\) =>/.test(lc), 'the page can say which groups a project is in');
        ok(/Shared with ' \+ esc\(gs\.map/.test(lc), 'and the row says so, by name');
        ok(/key: 'group'/.test(lc), 'with Groups in the row menu');
        ok(/const toGroup = async \(r, g\)/.test(lc),
            'and one function that puts a project in a group, used by the row and by Share alike');
        ok(/await loadGroups\(\);/.test(lc), 'the groups are read with the projects');
        // Read off the loaded document rather than per row: a row is drawn synchronously, and a
        // per-row await would render the list in pieces.
        ok(!/groupsOf = async/.test(lc), 'synchronously, so the list does not render in pieces');
        // A `let` read before its declaration is a ReferenceError at run time that parsing the
        // file never shows. This one was caught by opening the page in a browser.
        ok(lc.indexOf('let gdoc = null;') < lc.indexOf('await loadGroups();'),
            'with the declaration above the load that calls it');

        const screen = codeOf(fs.readFileSync('project/groups-screen.js', 'utf8'));
        ok(/has\[g\.id\]/.test(screen),
            'and the picker marks a group that already has the project rather than offering it as new');
        ok(/Share it again/.test(screen),
            'while still allowing it, since that is how a group is brought up to date');
    }

    console.log(fails ? '\n' + fails + ' failed' : '\nall good');
    process.exit(fails ? 1 : 0);
})();

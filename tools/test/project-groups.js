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
    // THE STUB IS THE SERVER, AND IT IS STRICT ABOUT PATHS. The first version of this test
    // accepted any path at all on /load-file, which is precisely how the real bug got through: a
    // group saved fine and then vanished, because load() asked for
    // '/<the email, URI-encoded>/groups/groups.json' and no such folder exists.
    //
    // A user's folder is named by encodeEmail(), which is AES with a server-side key -- a client
    // cannot compute it. What /load-file does with key:'user' is SUBSTITUTE: a path containing
    // '/myfiles/' has that replaced with the caller's real folder. So this stub answers for
    // '/myfiles/...' and for a path it handed back itself, and refuses anything else exactly as
    // the server would: with a refusal-shaped body that looks just like "no file yet".
    let saved = null;
    const asked = [];
    const REAL = '/a9f3c1e7b2/groups/groups.json';   // what encodeEmail would produce, in effect
    global.host = 'https://example.invalid';
    global.POSTJSON = async (body, url) => {
        if (/save-user-data/.test(url)) { saved = body; return { status: 'saved', path: REAL }; }
        if (/load-file/.test(url)) {
            const p = '' + (body && body.path);
            asked.push(p);
            const resolves = p.indexOf('/myfiles/') === 0 || p === REAL;
            if (!resolves || !saved) return { msg: 'You do not have access to this resource.' };
            // The shape /load-file really answers with: the parsed document AS the body.
            return JSON.parse(saved.value);
        }
        return {};
    };
    const G = await new Function('host', 'POSTJSON', 'return (' + src + ')()')(global.host, global.POSTJSON);

    // ---- no groups yet is not an error ------------------------------------------------
    {
        const d = await G.load('jeff@x.com');
        ok(d.kind === 'groups' && d.groups.length === 0,
            'the first time anybody opens this there is no file, and an empty list is the right answer');
    }

    // ---- making one ---------------------------------------------------------------------
    const d = G.EMPTY();
    const g = G.add(d, '  Screening team  ');
    ok(!!g && g.name === 'Screening team', 'a group is a name, trimmed');
    ok(!!g.created && !isNaN(Date.parse(g.created)), 'and is dated');
    ok(G.add(d, '') === null, 'a group with no name is not a group');
    ok(d.groups.length === 1, 'and was not added');

    // ---- addresses: one box, several addresses --------------------------------------------
    //
    // People paste a line out of a mail client. Refusing all of that and asking for one address
    // at a time is the kind of correctness nobody wants.
    {
        ok(G.addMember(d, g.id, 'sam@lab.org') === '', 'one address goes in');
        ok(G.addMember(d, g.id, 'dana@lab.org, ana@lab.org') === '', 'and several at once');
        ok(G.addMember(d, g.id, 'Sam Okafor <sam2@lab.org>; Lee <lee@lab.org>') === '',
            'including a line pasted out of a mail client');
        ok(g.members.indexOf('sam2@lab.org') >= 0 && g.members.indexOf('lee@lab.org') >= 0,
            'with the address taken out of the brackets');
        ok(g.members.length === 5, 'five of them: ' + g.members.join(', '));

        ok(G.addMember(d, g.id, 'SAM@LAB.ORG') === 'already in this group',
            'the same address in different case is the same address');
        ok(g.members.length === 5, 'and is not added twice');

        const why = G.addMember(d, g.id, 'not-an-address');
        ok(/does not look like an email address/.test(why) && /not-an-address/.test(why),
            'and something that is not an address says which part failed: ' + why);

        // Loose on purpose: a validator that refuses a real address is worse than one that lets
        // a typo through, because a typo bounces and a refusal stops the work.
        ok(G.isEmail('a.b+tag@sub.example.co.uk'), 'a real address with a plus and subdomains is accepted');
        ok(!G.isEmail('a@b') && !G.isEmail('a b@c.com'), 'and an obvious non-address is not');

        G.removeMember(d, g.id, 'SAM@LAB.ORG');
        ok(g.members.indexOf('sam@lab.org') < 0 && g.members.length === 4,
            'taking somebody out matches regardless of case');
    }

    // ---- it is the owner's own file ---------------------------------------------------------
    {
        await G.save('jeff@x.com', d);
        ok(saved && saved.name === 'groups.json' && saved.spath === 'groups' && saved.user === 'jeff@x.com',
            'the groups are a file in the owner’s own folder, like everything else here');
        const back = await G.load('jeff@x.com');
        // THE ONE THAT BIT. A group was saved and then gone, because the load asked somewhere
        // the server could not resolve and a missing file answers the same way a first run does.
        ok(back.groups.length === 1 && back.groups[0].members.length === 4,
            'and read back as they were saved, which is the whole point and did not work');
        ok(!!back.updated, 'with when');
        ok(asked.length && asked.every((p) => p.indexOf('/myfiles/') === 0 || p === REAL),
            'asked for by a path the server can resolve: ' + asked.join(', '));
        ok(!asked.some((p) => /%40|@/.test(p)),
            'and never by one with an email in it, which names no folder that exists');
    }

    // ---- what comes back from a file somebody edited by hand ----------------------------------
    {
        const messy = G.clean({
            kind: 'groups',
            groups: [
                { name: 'A', members: ['x@y.com', 'X@Y.COM', 'nope', ''] },
                { name: '', members: ['a@b.com'] },
                { id: 'dup', name: 'B', members: [] },
                { id: 'dup', name: 'C', members: [] }
            ]
        });
        ok(messy.groups.length === 3, 'a group with no name is dropped and the rest kept');
        ok(messy.groups[0].members.length === 1, 'a duplicate address is one address');
        ok(messy.groups[1].id !== messy.groups[2].id,
            'and two groups never share an id, which would make them one group with two names');
        ok(messy.groups.every((x) => !!x.id), 'every group has an id, including one saved without');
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
        const d2 = G.EMPTY();
        const g2 = G.add(d2, 'VRI');
        G.addMember(d2, g2.id, 'sam@lab.org, dana@lab.org');

        ok(Array.isArray(g2.projects) && g2.projects.length === 0, 'a new group has no projects');
        const row = G.addProject(d2, g2.id, '/u/p/sptlc2.project', 'SPTLC2', 'jeff@x.com');
        ok(!!row && row.name === 'SPTLC2', 'a project can be put in a group');
        ok(!!row.at && !isNaN(Date.parse(row.at)) && row.by === 'jeff@x.com',
            'with when and by whom, so the group can say how it got there');
        ok(G.hasProject(g2, '/u/p/sptlc2.project'), 'and the group knows it has it');
        ok(G.addProject(d2, g2.id, '/u/p/sptlc2.project', 'SPTLC2', 'jeff@x.com') === null,
            'putting it in twice is not two projects');
        ok(G.groupsWith(d2, '/u/p/sptlc2.project').length === 1,
            'and a project can say which groups it is in');

        // It survives the round trip, which is the thing that failed for the groups themselves.
        await G.save('jeff@x.com', d2);
        const back = await G.load('jeff@x.com');
        ok(back.groups[0].projects.length === 1 && back.groups[0].projects[0].name === 'SPTLC2',
            'and is still there when the file is read back');

        // TAKING IT OUT DOES NOT TAKE BACK THE ACCESS. The server grants by writing to .share and
        // has no route that removes one again, so nothing the client can call un-grants it.
        // Saying "removed" and leaving it open would be the worst outcome available.
        const gone = G.removeProject(back, back.groups[0].id, '/u/p/sptlc2.project');
        ok(!!gone && !G.hasProject(back.groups[0], '/u/p/sptlc2.project'),
            'taking it out takes it off the list');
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

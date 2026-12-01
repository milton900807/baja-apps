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
    let saved = null;
    global.host = 'https://example.invalid';
    global.POSTJSON = async (body, url) => {
        if (/save-user-data/.test(url)) { saved = body; return { status: 'saved', path: '/u/groups/groups.json' }; }
        if (/load-file/.test(url)) {
            // The shape /load-file really answers with: the parsed document AS the body.
            return saved ? JSON.parse(saved.value) : { msg: 'You do not have access to this resource.' };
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
        ok(back.groups.length === 1 && back.groups[0].members.length === 4,
            'and read back as they were saved');
        ok(!!back.updated, 'with when');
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
    ok(/Backing out of the group list is not backing out of sharing/.test(list),
        'and backing out of the group list still leaves the dialog open, with nothing filled in');
    ok(/id="ps-groups"/.test(codeOf(list)) || /'ps-groups'/.test(codeOf(list)),
        'the projects page has a way into the groups');
    ok(/class="ps-share"/.test(codeOf(list)), 'and a Share on each project');

    console.log(fails ? '\n' + fails + ' failed' : '\nall good');
    process.exit(fails ? 1 : 0);
})();

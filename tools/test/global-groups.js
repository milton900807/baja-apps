// GROUPS THAT ARE GLOBAL, AND WHOSE NAMES CANNOT CLASH.
//
//     node tools/test/global-groups.js
//
// A group was each person's own file in their own folder, so Jeff's "VRI" and Sarah's "VRI" were
// two unrelated address book pages and a project Sarah assigned to hers was invisible in his.
// "A group contains ALL the projects assigned to it" cannot be true of a per-person list.
//
// WHAT THIS PINS, by running the server's own compiled routes.
//
//   ONE FILE PER GROUP IS THE UNIQUENESS CONSTRAINT. Two groups cannot share a name because two
//   files cannot share a path, and the second create is refused with who holds it.
//
//   THE SAME NAME WRITTEN DIFFERENTLY IS THE SAME GROUP -- case, surrounding space, repeated
//   space, the separator -- and different letters are a different group. Both directions, because
//   a rule that only ever collapses is one that eventually collapses something it should not.
//
//   ALL THE PROJECTS, ASSIGNED BY ANYBODY IN IT, each carrying whose it is: a project lives in
//   its owner's folder and the path begins with their encoded address, which no other member can
//   work out.
//
//   ANYBODY IN IT MAY CHANGE IT; ONLY WHOEVER MADE IT MAY DELETE IT. A member removing a group
//   removes it for everybody and frees the name for somebody else to take.
//
//   AND THE LAST MEMBER STAYS, because a group nobody is in is a name reserved against everybody
//   with no way into it, and the name cannot be reused while the file is there.
//
// THE BLOCK UNDER TEST IS THE COMPILER'S OWN OUTPUT, taken out of the patch script -- so this
// exercises what actually gets installed, including the emitted fs_1/path_1 names. The last
// hand-written patch of this kind called a bare `path`, which does not exist in a compiled
// module, and threw on every call for a day behind a fallback that kept things looking normal.
const fs = require('fs');
const os = require('os');
const pathmod = require('path');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const script = fs.readFileSync('tools/hotfix/install-global-groups.py', 'utf8');
const block = JSON.parse(/^JS_BLOCK = ("(?:[^"\\]|\\.)*")$/m.exec(script)[1]);

// A standing-in Express: each route registered under its first path, called directly.
const routes = {};
const app = {
    get: (p, h) => { routes['GET ' + (Array.isArray(p) ? p[0] : p)] = h; },
    post: (p, h) => { routes['POST ' + (Array.isArray(p) ? p[0] : p)] = h; },
    use: () => { }
};
const dir = fs.mkdtempSync(pathmod.join(os.tmpdir(), 'ggroups-'));

// The emitted names the block depends on, as the real dist has them.
new Function('fs_1', 'path_1', 'configPath', 'callerEmail', 'app', 'console', block)(
    { default: fs }, { default: pathmod }, dir,
    (req) => ('' + ((req.headers && req.headers['x-user-id']) || (req.query && req.query.user) || '')).trim().toLowerCase(),
    app, { log: () => { }, warn: () => { }, error: () => { } });

const call = async (key, who, body) => {
    let code = 200, out = null;
    const res = {
        status: (c) => { code = c; return res; },
        json: (v) => { out = v; return res; }
    };
    const h = routes[key];
    if (!h) throw new Error('no route ' + key);
    await h({ query: { user: who }, headers: { 'x-user-id': who }, body: body || {} }, res);
    return { code, body: out };
};

(async () => {
    ok(Object.keys(routes).length >= 5, 'the block registers its routes: ' + Object.keys(routes).join(', '));

    // ---- one file per group, and the name is the identity ----------------------------------
    let r = await call('POST /groups', 'jeff@x.com', { name: '  Screening team  ' });
    ok(r.code === 200 && r.body.group.slug === 'screening-team',
        'a group is created under the slug of its name: ' + JSON.stringify(r.body.group && r.body.group.slug));
    ok(r.body.group.name === 'Screening team', 'with the name as it was typed, trimmed');
    ok(r.body.group.members.length === 1 && r.body.group.members[0] === 'jeff@x.com',
        'and whoever made it in it, or they could not then add a project');
    ok(fs.existsSync(pathmod.join(dir, 'groups', 'screening-team.json')),
        'as one file, which is what makes the name unique');

    // THE SAME NAME, WRITTEN DIFFERENTLY.
    for (const same of ['screening TEAM', ' Screening team ', 'Screening-team', 'screening  team']) {
        r = await call('POST /groups', 'sarah@x.com', { name: same });
        ok(r.code === 409 && r.body.taken === true,
            'refused as already taken: ' + JSON.stringify(same));
    }
    r = await call('POST /groups', 'sarah@x.com', { name: 'Screening team' });
    ok(/already a group called Screening team/.test(r.body.error) && /jeff@x\.com/.test(r.body.error),
        'saying what it is called and who holds it, so somebody can ask to join: ' + r.body.error);
    ok(r.body.youAreIn === false, 'and whether they are in it already, which decides what to offer');

    // AND DIFFERENT LETTERS ARE A DIFFERENT GROUP. A rule that only collapses eventually
    // collapses something it should not.
    for (const other of ['Screening team 2', 'Screening teams', 'S.T.']) {
        r = await call('POST /groups', 'sarah@x.com', { name: other });
        ok(r.code === 200, 'a different name is a different group: ' + JSON.stringify(other));
    }
    for (const bad of ['', '   ', '...', '-']) {
        r = await call('POST /groups', 'jeff@x.com', { name: bad });
        ok(r.code === 400, 'a name with nothing in it is not a name: ' + JSON.stringify(bad));
    }

    // ---- every group is listed, not only the caller's --------------------------------------
    r = await call('GET /groups', 'nobody@x.com', null);
    ok(r.body.groups.length >= 4, 'the list is global: ' + r.body.groups.map((g) => g.slug).join(', '));
    ok(r.body.groups.every((g) => g.mine === false),
        'with `mine` false for somebody in none of them, so a screen can show their own first');
    ok(r.body.groups.map((g) => g.name).join(',') === r.body.groups.map((g) => g.name).sort((a, b) => ('' + a).localeCompare('' + b)).join(','),
        'in a settled order, so the list does not reshuffle between reads');
    // Somebody about to make one has to be able to see the name is taken: a create that fails on
    // a name they could not know was in use is a create that looks broken.
    ok(r.body.groups.some((g) => g.slug === 'screening-team'),
        'including groups the caller is not in, which is how they learn the name is taken');

    // ---- all the projects assigned to it, by anybody in it ---------------------------------
    await call('POST /groups/members', 'jeff@x.com', { slug: 'screening-team', email: 'dana@lab.org' });
    r = await call('POST /groups/projects', 'jeff@x.com',
        { slug: 'screening-team', path: '/jeff/projects/sptlc2.project', projectName: 'SPTLC2' });
    ok(r.code === 200 && r.body.group.projects.length === 1, 'a project goes in');
    r = await call('POST /groups/projects', 'dana@lab.org',
        { slug: 'screening-team', path: '/dana/projects/dnm1.project', projectName: 'DNM1' });
    ok(r.code === 200 && r.body.group.projects.length === 2,
        'and a member who did not make the group can add one too, since a group is a working list');
    ok(r.body.group.projects.filter((p) => p.name === 'DNM1')[0].owner === 'dana@lab.org',
        'each one recording whose it is');
    r = await call('POST /groups/projects', 'stranger@x.com',
        { slug: 'screening-team', path: '/x/y.project', projectName: 'Y' });
    ok(r.code === 403, 'while somebody outside the group cannot change it');
    r = await call('POST /groups/projects', 'jeff@x.com',
        { slug: 'screening-team', path: '/jeff/projects/sptlc2.project', projectName: 'SPTLC2 renamed' });
    ok(r.body.status === 'already in it' && r.body.group.projects.length === 2,
        'putting one in twice is not two projects');
    ok(r.body.group.projects.filter((p) => p.path === '/jeff/projects/sptlc2.project')[0].name === 'SPTLC2 renamed',
        'but the name is refreshed, because a project gets renamed and the group should say what '
        + 'it is called now');

    // ---- who may do what -------------------------------------------------------------------
    r = await call('POST /groups/delete', 'dana@lab.org', { slug: 'screening-team' });
    ok(r.code === 403 && /only they can delete it/.test(r.body.error),
        'a member cannot delete a group out from under whoever made it: ' + r.body.error);
    r = await call('POST /groups/members', 'dana@lab.org', { slug: 'screening-team', email: 'jeff@x.com', remove: true });
    ok(r.code === 200, 'but a member can change the membership, including removing another');
    r = await call('POST /groups/members', 'dana@lab.org', { slug: 'screening-team', email: 'dana@lab.org', remove: true });
    ok(r.code === 400 && /only person/.test(r.body.error),
        'and the last member stays, or the name is reserved against everybody with no way in: '
        + r.body.error);

    r = await call('POST /groups/delete', 'jeff@x.com', { slug: 'screening-team' });
    ok(r.code === 200 && r.body.status === 'deleted', 'whoever made it can delete it');
    ok(!fs.existsSync(pathmod.join(dir, 'groups', 'screening-team.json')), 'which removes the file');
    r = await call('POST /groups', 'sarah@x.com', { name: 'Screening team' });
    ok(r.code === 200, 'and frees the name for somebody else to take');

    // ---- a group that is not there -----------------------------------------------------------
    for (const key of ['POST /groups/members', 'POST /groups/projects']) {
        r = await call(key, 'jeff@x.com', { slug: 'no-such-group', email: 'a@b.com', path: '/x' });
        ok(r.code === 404, key + ' on a group that does not exist says so rather than creating one');
    }
    r = await call('POST /groups/delete', 'jeff@x.com', { slug: 'no-such-group' });
    ok(r.code === 200 && r.body.status === 'gone',
        'while deleting one that is already gone is not an error: the end state is what was asked for');

    // ---- the patch script refuses rather than half-applying ----------------------------------
    ok(/function callerEmail' not in s/.test(script) || /'function callerEmail' not in s/.test(script),
        'the script refuses without callerEmail, since a reference to a missing function is a '
        + 'server that will not start');
    ok(/node', '--check'/.test(script), 'and checks the result parses before replacing the file');
    ok(/before-groups-/.test(script), 'keeping the previous copy beside it');
    ok(!/\bpath\.join\(/.test(block), 'the block uses no bare path, which a compiled module has not');
    ok(!/\bfs\.readFileSync\(/.test(block), 'nor a bare fs');
    ok(/path_1\.default/.test(block) && /fs_1\.default/.test(block),
        'but the emitted names, because this block came out of tsc rather than being written by hand');

    fs.rmSync(dir, { recursive: true, force: true });
    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();

// A PROJECT IN A GROUP IS REACHABLE BY THE PEOPLE IN THAT GROUP, AND NOTHING ELSE IS.
//
//     node tools/test/group-access.js
//
// Adding somebody to a group writes the group file and nothing else, so a person named in a
// group still could not open the projects assigned to it: the group said they were a member and
// every file said they were a stranger.
//
// THE PATHS ARE IN TWO DIFFERENT FRAMES, which is what the first version of this got wrong and
// what this file now exists to pin down. A group records a project the way the client names it,
// beginning at the owner's encoded address:
//
//     /7587630b...e64e7/projects/dnm1.project
//
// while the check is handed the path on disk, beginning at the drive:
//
//     /home/ubuntu/baja-users/7587630b...e64e7/projects/dnm1.project
//
// The first version compared those whole, so the grant fired for nobody -- and its test passed,
// because the test handed it drive-relative paths on BOTH sides. That is the assumption being
// tested here, so the fixtures below are absolute on the canon side and drive-relative on the
// group side, which is what the two sides actually hold.
//
// AND A PROJECT IS NOT THE FOLDER IT SITS IN. These projects live together in one "projects"
// folder, so granting the containing folder would grant every project in the account, including
// ones nobody put in a group. A project is the .project file plus the files that file lists.
//
// THIS WIDENS A FILE ACCESS CHECK, so most of what is tested here is what it must NOT grant.
// The function is lifted out of the server source and run against real files on disk, rather
// than described, because the thing that can be wrong about it is the path matching.
const fs = require('fs');
const path = require('path');
const os = require('os');

const SRV = process.env.BAJA_SERVER_SRC || '/home/claude/baja-server/src/index.ts';
if (!fs.existsSync(SRV)) {
    console.log('ok   (baja-server is not in this checkout; skipped)');
    process.exit(0);
}
const src = fs.readFileSync(SRV, 'utf8');
const strip = (t) => t
    .replace(/: string\[\]/g, '').replace(/: string/g, '').replace(/: boolean/g, '')
    .replace(/: any\[\]/g, '').replace(/: any/g, '');

// groupMay comes along, because WHO IS IN A GROUP is the question this got wrong: the projects
// page asked groupMay, which counts the creator, and the grant scanned members itself, which
// does not. Lifting both means the test cannot pass with the two disagreeing.
const ma = src.indexOf('function groupMay(');
const mb = src.indexOf('\n}\n', ma);
const GROUP_MAY = strip(src.slice(ma, mb + 3));

const a = src.indexOf('function groupGrantsAccess(');
const b = src.indexOf('\n}\n', a);
const body = strip(src.slice(a, b + 3));

// ---- a drive that looks like the real one ---------------------------------------------
const USERS = fs.mkdtempSync(path.join(os.tmpdir(), 'baja-users-'));
const OWNER = 'a'.repeat(64);          // an encoded address is 64 hex characters
const OTHER = 'b'.repeat(64);          // somebody else entirely

const put = (rel, obj) => {
    const abs = path.join(USERS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof obj === 'string' ? obj : JSON.stringify(obj));
    return abs;
};

// The project in the group, and what it is made of.
put(OWNER + '/projects/dnm1.project', {
    kind: 'project', name: 'dnm1',
    primary: '/' + OWNER + '/designs/dnm1.baja',
    files: [
        { path: '/' + OWNER + '/designs/dnm1.baja', role: 'design' },
        { path: '/' + OWNER + '/costs/dnm1.xlsx', role: 'workbook' }
    ]
});
put(OWNER + '/designs/dnm1.baja', { kind: 'design' });
put(OWNER + '/costs/dnm1.xlsx', 'not json at all');

// A project of the SAME owner, in the SAME folder, that nobody put in a group.
put(OWNER + '/projects/sptlc2.project', { kind: 'project', name: 'sptlc2', files: [] });

// A project that names somebody else's file. Writing another person's path into your own
// project document must not reach it.
put(OWNER + '/projects/greedy.project', {
    kind: 'project', name: 'greedy',
    files: [{ path: '/' + OTHER + '/designs/secret.baja' }]
});
put(OTHER + '/designs/secret.baja', { kind: 'design' });

const GROUPS = [];
const fn = new Function('allGroups', 'fs', 'path', 'userData', 'pako', 'stringToBinary',
    GROUP_MAY + '\n' + body + '; return groupGrantsAccess;')(
    () => GROUPS, fs, path, USERS,
    // The real files above are written uncompressed, which is the branch a plain .project takes.
    { inflate: () => { throw new Error('not compressed'); } }, (x) => x);

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const abs = (rel) => path.join(USERS, rel);

GROUPS.push({
    slug: 'vri', name: 'VRI',
    members: ['jeff@violetresearch.org', 'jeffmilto@gmail.com'],
    projects: [
        { path: '/' + OWNER + '/projects/dnm1.project', owner: 'jeff@violetresearch.org' },
        { path: '/' + OWNER + '/projects/greedy.project', owner: 'jeff@violetresearch.org' }
    ]
});

const M = 'jeffmilto@gmail.com';

// ---- what a member must be able to open ------------------------------------------------
ok(fn(abs(OWNER + '/projects/dnm1.project'), M) === true,
   'a member reaches the project file, named on disk as the server names it');
ok(fn(abs(OWNER + '/designs/dnm1.baja'), M) === true,
   'and the design the project says it is');
ok(fn(abs(OWNER + '/costs/dnm1.xlsx'), M) === true,
   'and the workbook it lists');
ok(fn(abs(OWNER + '/designs/dnm1.baja/layer-3.json'), M) === true,
   'and a file inside a listed path, because a design is as often a folder');
ok(fn(abs(OWNER + '/PROJECTS/DNM1.PROJECT'), M) === true,
   'the same path in another case is the same path');
ok(fn(abs(OWNER + '//projects///dnm1.project'), M) === true,
   'and a doubled separator is the same path');

// ---- and what it must NOT grant ---------------------------------------------------------
ok(fn(abs(OWNER + '/projects/sptlc2.project'), M) === false,
   'a project in the SAME folder that nobody put in the group stays shut');
ok(fn(abs(OWNER + '/projects'), M) === false,
   'and the folder holding them is not itself granted');
ok(fn(abs(OWNER + '/projects/dnm1.project.bak'), M) === false,
   'a longer name that merely starts the same is not the project');
ok(fn(abs(OWNER + '/designs/dnm1.baja2'), M) === false,
   'nor a longer name beside a listed file');
ok(fn(abs(OTHER + '/designs/secret.baja'), M) === false,
   'a file listed under ANOTHER owner is not reached through a project document');
ok(fn(abs(OWNER + '/notes/private.md'), M) === false,
   'another folder of the same owner is not opened by the group');
ok(fn(abs(OWNER + '/projects/dnm1.project'), 'nobody@elsewhere.com') === false,
   'somebody in no group gets nothing');
ok(fn(abs(OWNER + '/projects/dnm1.project'), 'JeffMilto@Gmail.com') === true,
   'the address is matched without regard to case');
ok(fn('', M) === false, 'no path, no access');
ok(fn(abs(OWNER + '/projects/dnm1.project'), '') === false, 'no user, no access');

// It is not a domain rule.
GROUPS.push({
    slug: 'dom', name: 'Dom', members: ['boss@violetresearch.org'],
    projects: [{ path: '/' + OTHER + '/projects/x.project' }]
});
put(OTHER + '/projects/x.project', { kind: 'project', files: [] });
ok(fn(abs(OTHER + '/projects/x.project'), M) === false,
   'and another group at the same domain admits nobody by domain');

// ---- in the group by having made it ----------------------------------------------------
//
// This is what was actually wrong when the projects were listed and every row said "no access".
// groupMay counts the creator, so the projects page listed them; the grant scanned members and
// did not, so every open was refused. A creator who never added their own address to members is
// in the group by every other measure in the application.
{
    const OWN2 = 'c'.repeat(64);
    put(OWN2 + '/projects/solo.project', { kind: 'project', name: 'solo', files: [] });
    GROUPS.push({
        slug: 'made-it', name: 'MadeIt',
        createdBy: 'maker@violetresearch.org',
        members: ['someone.else@violetresearch.org'],
        projects: [{ path: '/' + OWN2 + '/projects/solo.project', owner: 'maker@violetresearch.org' }]
    });
    ok(fn(abs(OWN2 + '/projects/solo.project'), 'maker@violetresearch.org') === true,
       'whoever created the group reaches its projects, as the projects page already said');
    ok(fn(abs(OWN2 + '/projects/solo.project'), 'Maker@VioletResearch.org') === true,
       'and the creator is matched without regard to case');
    ok(fn(abs(OWN2 + '/projects/solo.project'), 'someone.else@violetresearch.org') === true,
       'a named member still reaches it');
    ok(fn(abs(OWN2 + '/projects/solo.project'), 'stranger@violetresearch.org') === false,
       'and somebody who neither made it nor is named in it does not');
}

// An address written with stray whitespace is the same address.
{
    const OWN3 = 'd'.repeat(64);
    put(OWN3 + '/projects/spaced.project', { kind: 'project', name: 'spaced', files: [] });
    GROUPS.push({ slug: 'spaced', name: 'Spaced', members: ['  padded@violetresearch.org  '],
        projects: [{ path: '/' + OWN3 + '/projects/spaced.project' }] });
    ok(fn(abs(OWN3 + '/projects/spaced.project'), 'padded@violetresearch.org') === true,
       'a member written with stray spaces in the group file is still a member');
}

// ---- THROUGH THE WRAPPER THE READ ROUTES ACTUALLY CALL ---------------------------------
//
// Everything above runs groupGrantsAccess on its own, and that is how this test stayed green
// while nothing worked: the routes do not call it, they call collabUserMayAccess, and whether
// that wrapper ever reaches the group check is a separate fact. The live server reported the
// group matching the path and the verdict still false, which is only possible if the wrapper
// refuses before asking.
//
// The folder in that report had NO .share file at all, so that is the case tested here.
{
    const ca = src.indexOf('function collabUserMayAccess(');
    const cb = src.indexOf('\n}\n', ca);
    const WRAP = strip(src.slice(ca, cb + 3));

    const encodeEmailStub = (e) => 'enc-' + ('' + e).toLowerCase();
    const may = new Function('allGroups', 'fs', 'path', 'userData', 'pako', 'stringToBinary',
        'encodeEmail',
        GROUP_MAY + '\n' + body + '\n' + WRAP + '; return collabUserMayAccess;')(
        () => GROUPS, fs, path, USERS,
        { inflate: () => { throw new Error('not compressed'); } }, (x) => x, encodeEmailStub);

    const OWN4 = 'e'.repeat(64);
    put(OWN4 + '/projects/noshare.project', { kind: 'project', name: 'noshare', files: [] });
    GROUPS.push({
        slug: 'noshare', name: 'NoShare',
        createdBy: 'owner@violetresearch.org',
        members: ['owner@violetresearch.org', 'member@violetresearch.org'],
        projects: [{ path: '/' + OWN4 + '/projects/noshare.project', owner: 'owner@violetresearch.org' }]
    });
    const target = abs(OWN4 + '/projects/noshare.project');
    ok(!fs.existsSync(path.join(path.dirname(target), '.share')),
       'the fixture has no .share file, which is the case the server reported');
    ok(may(target, 'member@violetresearch.org') === true,
       'a member reaches the project THROUGH the wrapper, with no .share file anywhere');
    ok(may(target, 'stranger@violetresearch.org') === false,
       'and somebody in no group still does not');

    // And with a .share that does not name them, which must not shadow the group either.
    fs.writeFileSync(path.join(path.dirname(target), '.share'), 'somebody@else.com\n');
    ok(may(target, 'member@violetresearch.org') === true,
       'nor does a .share that names somebody else hide the group');
}

// A group whose project file is gone grants the file nothing and does not throw.
GROUPS.push({ slug: 'gone', name: 'Gone', members: [M],
    projects: [{ path: '/' + OWNER + '/projects/vanished.project' }] });
let threw = false;
try { fn(abs(OWNER + '/notes/private.md'), M); } catch (e) { threw = true; }
ok(!threw, 'a project file that is not there is skipped rather than thrown over');

try { fs.rmSync(USERS, { recursive: true, force: true }); } catch (e) { }

// ---- and the rule stays in ONE place ---------------------------------------------------
//
// This is what the bug actually was. collabUserMayAccess was correct and /load-file never
// called it: the route had its own copy of the same rule, written out longhand, and the two
// had drifted -- that copy matched the address with includes(userId), so a .share naming
// Jeff@... refused jeff@..., and neither copy knew about groups. Fixing the shared check
// changed nothing anybody could see, because the route projects are actually read through
// never asked it. The projects listed, and every row said "could not be read".
//
// So the read routes must ASK the shared check, and must not grow a second copy of it.
{
    // SRV is resolved at the top of this file, the way the rest of it finds the server.
    if (!fs.existsSync(SRV)) {
        console.log('skip baja-server is not beside this checkout');
    } else {
        const src = fs.readFileSync(SRV, 'utf8');

        ok(src.indexOf('if (!collabUserMayAccess(c, user)) {') >= 0,
           'POST /load-file asks the shared check');
        ok(src.indexOf('if (!collabUserMayAccess(filePath, user)) {') >= 0,
           '/download-user-file asks the shared check');

        // The copies that were there, named by the lines that were uniquely theirs.
        ok(src.indexOf('const isSharedWithUser = lines.includes(userId);') < 0,
           'POST /load-file no longer keeps its own copy of the rule');
        ok(src.indexOf('let allowed = false;') < 0,
           '/download-user-file no longer keeps its own copy');

        ok(/collabUserMayAccess\(filePath, user\)[\s\S]{0,120}Access denied\./.test(src),
           '/load-pdf asks the shared check');
        ok(src.indexOf('const isPublic = lines.includes("public");') < 0,
           '/load-pdf no longer keeps its own copy');

        // A COUNT, so a copy appearing somewhere new is noticed rather than discovered the way
        // this one was: four routes had written this rule out, and the fourth only turned up
        // because the count did not come down. Exactly one place DECIDES access from a .share.
        //
        // The /access/why route is cut out before counting, and only that route: it reads the
        // file to REPORT whether it names you and decides nothing, which is why its verdict comes
        // from collabUserMayAccess above. Cutting it is not a loophole for a route that decides,
        // because any such route would be outside the slice and counted.
        const whyAt = src.indexOf("app.get(['/access/why'");
        const whyEnd = whyAt < 0 ? -1 : src.indexOf('\n});\n', whyAt);
        const deciding = (whyAt >= 0 && whyEnd > whyAt)
            ? src.slice(0, whyAt) + src.slice(whyEnd)
            : src;
        const reads = (deciding.match(/readFileSync\([^;]{0,200}?\.share/g) || []).length;
        ok(reads === 1, 'exactly one place decides access from a .share (found ' + reads + ')');

        // ---- and there is a way to ask the server WHY, which it answers with the check ----
        //
        // Three fixes in a row were aimed from a screenshot of a red label, and twice the aim
        // was wrong, because "no access" names none of the reasons it could be. The diagnostic
        // must report the verdict by CALLING the real check: one that works the answer out again
        // is a second implementation, and two implementations can agree while both are wrong.
        ok(src.indexOf("app.get(['/access/why'") >= 0,
           'there is a route that says why a path was refused');
        ok(/mayRead: collabUserMayAccess\(c, asked\)/.test(src),
           'and it takes its verdict from the check the read routes use, not its own reasoning');
        ok(src.indexOf('This only answers about the caller.') >= 0,
           'and it answers only about the caller, so it is not an oracle about anybody else');

        // ---- and the deploy proves the patch is the code that is running ----------------
        //
        // The patch steps print applied, skipped or REFUSED and are followed by "Everything else
        // carries on", so a refusal does not stop a deploy that then ends saying it worked. Four
        // rounds went into fixing code that was already right in git. The deploy now asks the
        // restarted server for its own fingerprint, so this is reported where it happens.
        const dep = fs.readFileSync(path.join(__dirname, '..', 'ops', 'deploy-all.sh'), 'utf8');
        ok(dep.indexOf('/access/why') >= 0,
           'the deploy asks the running server which code it is running');
        ok(dep.toLowerCase().indexOf('the patch above did not land') >= 0,
           'and says plainly when a piece is not live rather than ending on success');

        // The two spellings the old copies disagreed about, settled in the one place.
        ok(/lines\.includes\('\/public'\) \|\| lines\.includes\('public'\)/.test(src),
           'the shared check honours both spellings of public, so no route lost one');
    }
}

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);

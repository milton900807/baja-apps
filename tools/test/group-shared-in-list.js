// A project shared with a group is in the member's list, and the row says whose folder it is in.
//
// Reported as "since jeffmilto@gmail.com is a member of the VRI group that user should see the
// same thing on the project page": one address saw four projects, the other saw none, with the
// group naming both the whole time. The listing walked the signed-in person's own folders and
// nothing else, so a project owned by somebody else was never looked for.
//
// This lifts withGroupShared out of project/projects-screen.js and runs THAT function, rather
// than a second copy written here to agree with it. A copy would pass while the screen was
// broken, which is the failure this file exists to prevent.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'project', 'projects-screen.js');
const src = fs.readFileSync(SRC, 'utf8');

const start = src.indexOf('const withGroupShared = (have, groups, folderOf) => {');
if (start < 0) {
    console.error('withGroupShared is not in projects-screen.js any more: the listing was');
    console.error('rewritten and this test is checking something that no longer exists.');
    process.exit(1);
}
// To the line that closes it, which is the only '        };' after it at that indent.
const end = src.indexOf('\n        };', start);
if (end < 0) { console.error('could not find the end of withGroupShared'); process.exit(1); }
const body = src.slice(start, end + '\n        };'.length);

const withGroupShared = new Function(body + '\nreturn withGroupShared;')();

let bad = 0;
const ok = (what, cond) => {
    console.log((cond ? 'ok   ' : 'FAIL ') + what);
    if (!cond) bad++;
};

const folderOf = (p) => p.split('/').slice(0, -1).pop() || '';
const paths = (rows) => rows.map((r) => r.path).sort();

// ---- the fault itself -----------------------------------------------------------------
{
    const walked = [];           // signed in as the address that owns nothing
    const groups = [{
        name: 'VRI', mine: true,
        members: ['jeff@violetresearch.org', 'jeffmilto@gmail.com'],
        projects: [
            { path: '/jeff%40violetresearch.org/SPTLC2/SPTLC2.project', owner: 'jeff@violetresearch.org' },
            { path: '/jeff%40violetresearch.org/HTT/HTT.project', owner: 'jeff@violetresearch.org' }
        ]
    }];
    const rows = withGroupShared(walked, groups, folderOf);
    ok('a member who owns none of them still gets both', rows.length === 2);
    ok('the owner is carried so the row can say whose folder it is in',
        rows.every((r) => r.owner === 'jeff@violetresearch.org'));
    ok('the group is carried too', rows.every((r) => r.viaGroup === 'VRI'));
    ok('the file name comes off the path', paths(rows).length === 2
        && rows.some((r) => r.file === 'SPTLC2.project'));
}

// ---- and it does not double-list the owner's own projects -----------------------------
{
    const mine = '/jeff%40violetresearch.org/SPTLC2/SPTLC2.project';
    const walked = [{ path: mine, file: 'SPTLC2.project', folder: 'SPTLC2' }];
    const groups = [{
        name: 'VRI', mine: true,
        projects: [{ path: mine, owner: 'jeff@violetresearch.org' }]
    }];
    const rows = withGroupShared(walked, groups, folderOf);
    ok('a project already found by the walk is listed once, not twice', rows.length === 1);
    ok('and the walked row is left as the walk made it', rows[0].owner === undefined);
}

// ---- only groups that are this person's -----------------------------------------------
//
// Group names are global: everybody can see that a name is taken, so the list of groups is
// not the list of groups whose work is theirs. If this ever reads a group without `mine`,
// one account lists another company's project paths.
{
    const groups = [
        { name: 'VRI', mine: true, projects: [{ path: '/a/mine.project', owner: 'a' }] },
        { name: 'SomebodyElse', mine: false, projects: [{ path: '/b/theirs.project', owner: 'b' }] },
        { name: 'NoFlagAtAll', projects: [{ path: '/c/theirs.project', owner: 'c' }] }
    ];
    const rows = withGroupShared([], groups, folderOf);
    ok('a group this person is not in contributes nothing',
        JSON.stringify(paths(rows)) === JSON.stringify(['/a/mine.project']));
}

// ---- rubbish in a group document does not take the screen down ------------------------
{
    const groups = [
        null,
        { mine: true, projects: null },
        { mine: true, projects: [null, {}, { path: '' }, { path: '/d/real.project' }] },
        { mine: true }
    ];
    let rows = null;
    try { rows = withGroupShared([], groups, folderOf); } catch (e) { rows = 'threw: ' + e.message; }
    ok('a malformed group is skipped rather than thrown over',
        Array.isArray(rows) && JSON.stringify(paths(rows)) === JSON.stringify(['/d/real.project']));
    ok('an entry with no path is not listed as a project called undefined',
        Array.isArray(rows) && rows.every((r) => r.path && r.path !== 'undefined'));
}

// ---- a group with no projects, and no groups at all -----------------------------------
{
    ok('no groups leaves the walked list alone',
        withGroupShared([{ path: '/x/p.project' }], [], folderOf).length === 1);
    ok('a group with an empty project list adds nothing',
        withGroupShared([], [{ mine: true, projects: [] }], folderOf).length === 0);
}

// ---- the slug stands in when a group has no name --------------------------------------
{
    const rows = withGroupShared([], [{ slug: 'vri', mine: true,
        projects: [{ path: '/e/p.project', owner: 'e' }] }], folderOf);
    ok('a group with only a slug still names itself on the row', rows[0].viaGroup === 'vri');
}

// ---- and a refusal does not masquerade as a corrupt file ------------------------------
//
// Both rendered as "could not be read", which is what made this take two rounds to find: the
// files were perfectly good and the server was refusing them. Different faults, different
// fixes, and the row now says which one it is.
{
    ok('the row distinguishes a refusal from an unreadable file',
        /r\.refused \? 'no access' : 'could not be read'/.test(src));
    ok('a refusal is recognised from what the server actually answers',
        src.indexOf('do not have access|access denied|protected') >= 0);
    ok('and it is only a refusal when no document came back',
        /const refused = !doc &&/.test(src));
}

console.log('');
if (bad) { console.log(bad + ' failed'); process.exit(1); }
console.log('all passed');

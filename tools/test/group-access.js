// A PROJECT IN A GROUP IS REACHABLE BY THE PEOPLE IN THAT GROUP.
//
//     node tools/test/group-access.js
//
// Sharing a project with a group writes each member into the folder's .share, which works for
// the members who were in the group AT THE TIME. Adding somebody afterwards writes the group
// file and nothing else, so a person named in a group still could not open the projects
// assigned to it: the group said they were a member and every file said they were a stranger.
// Signed in as jeff@violetresearch.org the projects page showed four projects; signed in as
// jeffmilto@gmail.com, a member of the same group, it showed none.
//
// ASKED OF THE GROUP RATHER THAN COPIED INTO THE FILES. Writing the new member into every
// project's .share would work once and then drift: removing them from the group would leave the
// grants behind, and a project added later would miss them again.
//
// THIS WIDENS A FILE ACCESS CHECK, so what it must NOT do is most of what is tested here. It
// grants the project folders a group explicitly lists, to the addresses that group explicitly
// names, and nothing else: not another folder of the same owner, not a sibling folder whose
// name merely starts the same, and never anybody by their domain.
//
// The function is lifted out of the server source and run, rather than described, because the
// thing that can be wrong about it is the path matching.
const fs = require('fs');
const SRV = process.env.BAJA_SERVER_SRC || '/home/claude/baja-server/src/index.ts';
if (!fs.existsSync(SRV)) {
    // The server lives in its own repository. Where this checkout has no copy of it there is
    // nothing to test, and saying so is better than passing on an empty assertion.
    console.log('ok   (baja-server is not in this checkout; skipped)');
    process.exit(0);
}
const src = fs.readFileSync(SRV, 'utf8');
const a = src.indexOf('function groupGrantsAccess(');
const b = src.indexOf('\n}', a);
let body = src.slice(a, b + 2).replace(/: string/g, '').replace(/: boolean/g, '')
    .replace(/: any\[\]/g, '').replace(/: any/g, '').replace(/\(m: any\)/g, '(m)');
const GROUPS = [];
const fn = new Function('allGroups', body + '; return groupGrantsAccess;')(() => GROUPS);

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

GROUPS.push({
    slug: 'vri', name: 'VRI',
    members: ['jeff@violetresearch.org', 'jeffmilto@gmail.com'],
    projects: [{ path: '/jeff%40violetresearch.org/SPTLC2/sptlc2.project', owner: 'jeff@violetresearch.org' }]
});
GROUPS.push({
    slug: 'other', name: 'Other', members: ['someone@else.com'],
    projects: [{ path: '/someone%40else.com/Secret/secret.project' }]
});

const P = '/jeff%40violetresearch.org/SPTLC2/sptlc2.project';
const DIR = '/jeff%40violetresearch.org/SPTLC2';

ok(fn(P, 'jeffmilto@gmail.com') === true, 'a member reaches the project file');
ok(fn(DIR, 'jeffmilto@gmail.com') === true, 'and the folder it lives in');
ok(fn(DIR + '/sptlc2-design.baja', 'jeffmilto@gmail.com') === true, 'and a file beside it');
ok(fn(DIR + '/designs/old/x.baja', 'jeffmilto@gmail.com') === true, 'and one further down');
ok(fn(P, 'JeffMilto@Gmail.com') === true, 'the address is matched without regard to case');
ok(fn('/jeff%40violetresearch.org//SPTLC2/', 'jeffmilto@gmail.com') === true,
   'and a doubled or trailing separator is the same path');

console.log('--- and nothing else');
ok(fn(P, 'nobody@elsewhere.com') === false, 'somebody in no group gets nothing');
ok(fn('/someone%40else.com/Secret/secret.project', 'jeffmilto@gmail.com') === false,
   'a project in a group they are NOT in stays shut');
ok(fn('/jeff%40violetresearch.org/Private/notes.baja', 'jeffmilto@gmail.com') === false,
   'another folder of the same owner is not opened by the group');
// The boundary check: a sibling folder whose name starts with the shared one.
ok(fn('/jeff%40violetresearch.org/SPTLC2-archive/x.baja', 'jeffmilto@gmail.com') === false,
   'and SPTLC2-archive is not SPTLC2');
ok(fn(P, '') === false, 'no user, no access');
ok(fn('', 'jeffmilto@gmail.com') === false, 'no path, no access');
// It is not a domain rule.
GROUPS.push({ slug: 'dom', name: 'Dom', members: ['boss@violetresearch.org'],
    projects: [{ path: '/boss%40violetresearch.org/X/x.project' }] });
ok(fn('/boss%40violetresearch.org/X/x.project', 'jeffmilto@gmail.com') === false,
   'and another group at the same domain admits nobody by domain');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);

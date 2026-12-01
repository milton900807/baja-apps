// ONE PROJECT, SHARED, WITH EDITS GOING INTO IT.
//
//     node tools/test/co-editing.js
//
// WHAT WAS ACTUALLY WRONG. Sharing was described as "each person gets their own copy", and that
// was not the server's doing. /share-with keeps ONE file under the owner's folder, writes the
// recipient's address into that folder's .share list, and gives the recipient a pointer to it;
// /collab/save writes that one file in place after checking the list, refuses a view-only share,
// and tells the others it changed. The copy behaviour came from THIS CLIENT: the console saved
// through /save-user-data, which derives the folder from whichever account asked, so the second
// person's edits landed in their own files and the first person never saw them.
//
// WHAT THIS PINS.
//
//   A SHARED PROJECT SAVES BACK TO THE FILE IT CAME FROM, through /collab/save, not into the
//   reader's own folder.
//
//   THE SECOND SAVE MUST NOT EAT THE FIRST. Both people load, both type, and whoever saves
//   second would otherwise write over the other with no error and no warning. The file is
//   re-read immediately before writing and the save is refused if it moved, naming who moved it.
//   Refused rather than merged: a project holds a schedule, a file list and somebody's note, and
//   a merge that guessed which half to keep would look like success.
//
//   A COPY IS STILL A COPY. Both arrive as a pointer to the same one file, because that is the
//   only shape /share-with has, so the DOCUMENT records which it is and a copy saves into the
//   reader's own files the first time they press Save.
//
//   AND THE SCREENS SAY WHICH IS WHICH, before anybody types an address, because waiting for
//   edits that are never coming is what calling both of them "sharing" produces.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const con = fs.readFileSync('project/console.js', 'utf8');
const list = fs.readFileSync('project/projects-screen.js', 'utf8');
const how = fs.readFileSync('project/share-how.js', 'utf8');
const groups = fs.readFileSync('project/groups-screen.js', 'utf8');
const share = fs.readFileSync('manchester/design-share.js', 'utf8');
const cc = codeOf(con);

// ---- the shared file is remembered, and written back to ----------------------------------
ok(/sharedPath = q;/.test(cc),
    'following a share pointer remembers the real path rather than only reading through it');
ok(/sharedBy = '' \+ \(rs\.shared_by \|\| ''\)/.test(cc), 'and whose project it is');
ok(/'\/collab\/save'/.test(cc), 'a shared project saves through /collab/save');
ok(/path: sharedPath, user: user, value: body/.test(cc), 'to the path it was opened from');
ok(/save-user-data/.test(cc), 'and a project of one’s own still saves the ordinary way');
// The order matters: the shared branch must return before the /save-user-data call, or a shared
// project would be written twice -- once in place and once as a copy.
ok(cc.indexOf("'/collab/save'") < cc.indexOf('save-user-data'),
    'with the shared branch first and returning, so nothing is written twice');

// ---- the second save does not eat the first -------------------------------------------------
ok(/let savedStamp = '';/.test(cc), 'what the file said when we last agreed with it is kept');
ok(/savedStamp = '' \+ \(got\.updated \|\| ''\)/.test(cc), 'set when it is loaded');
ok((cc.match(/savedStamp = doc\.updated;/g) || []).length === 2, 'and after every save, both kinds');
ok(/theirs !== savedStamp/.test(cc), 'and compared with the file just before writing');
ok(/somebody else saved this project/.test(con), 'a save that would overwrite is refused, in words');
ok(/Your changes are still on screen and have not been written/.test(con),
    'saying the work is not lost, which is the first thing somebody needs to hear');
ok(/live\.updatedBy/.test(cc), 'and naming who got there first where the project recorded it');
// The declaration has to sit above the load that assigns it: a `let` read before its declaration
// is a ReferenceError at run time that parsing the file will never show.
ok(cc.indexOf("let savedStamp") < cc.indexOf("savedStamp = '' + (got.updated"),
    'with the declaration above its first use, which parsing alone would not have caught');
// Honest about the window: check-then-write is two requests, not a transaction.
ok(/window between the check and the write/.test(con),
    'and the remaining race is written down rather than implied away');

// ---- a copy is still a copy --------------------------------------------------------------------
ok(/shared: \{ mode: how, by: user, at: new Date\(\)\.toISOString\(\) \}/.test(codeOf(list)),
    'the shared document records which kind of sharing it was');
ok(/got\.shared && got\.shared\.mode === 'copy'/.test(cc), 'and the console reads it on opening');
ok(/sharedPath = '';[\s\S]{0,60}docPath = '';/.test(cc),
    'a copy forgets the shared path, so Save writes into the reader’s own files');

// ---- the choice is made before the addresses -----------------------------------------------------
ok(/project\/share-how\.js/.test(codeOf(list)), 'the projects page asks which kind of sharing first');
ok(/Work on it together/.test(how) && /Send a copy/.test(how), 'offering both, by name');
ok(/One project\./.test(how) && /A snapshot each/.test(how), 'each saying what it actually does');
ok(/finish\('together'\)/.test(how) && /finish\('copy'\)/.test(how), 'and answering one or the other');
ok(/access: how === 'together' \? 'edit' : 'copy'/.test(codeOf(list)),
    'which is carried into the share');
ok(/access: \(O\.access === 'view' \? 'view' : 'edit'\)/.test(codeOf(share)),
    'and the dialog sends the server an access it understands');

// ---- what the list can and cannot do, said on the screen -------------------------------------------
//
// The server DOES check the list before writing, so this is a real lock -- which is more than I
// said earlier. What it cannot do is prove who is at the door: a request carries the address it
// claims. A lock that accepts a name rather than a key, and the person deciding what to put in a
// shared project is the one who needs to know that.
// The screen itself no longer says this -- the owner asked for the paragraph off, and he is the
// one person who certainly knows. Removing it from the screen does not remove the limitation, so
// what this holds is that the limitation is still written down where somebody working on this
// will meet it: neither softened nor quietly dropped along with the paragraph.
const howText = how.replace(/'\s*\n?\s*\+\s*'/g, '');
ok(/lock that accepts a name rather than a key/.test(howText),
    'the file records that the list is checked but the caller is not proved');
ok(/THIS SCREEN NO LONGER SAYS SO/.test(howText),
    'and records that the screen does not say it, so nobody re-derives it as fixed');
ok(/lock that accepts a name rather than a key/.test(fs.readFileSync('project/groups.js', 'utf8')),
    'and the groups module says it too, where a member list is actually built');
ok(/does check it/.test(howText) || /real\s*lock/.test(howText),
    'without understating it either: the list is a real check, not decoration');
ok(!/each person gets their own copy/i.test(groups),
    'and the groups screen no longer says sharing is always a copy, which was not true');
ok(/work on it together/i.test(groups) && /send a copy/i.test(groups),
    'but names both, since the choice is made per project');

// ---- somebody editing a shared project is told before they type, not after they save ----------------
ok(/You are editing the shared project/.test(con), 'the console says so at the top of the page');
ok(/your changes are theirs too/.test(con), 'and what saving means');
ok(/const shareBar = sharedPath/.test(cc), 'only when it really is one');

// ---- THE DIALOG MUST NOT CONTRADICT THE BUTTON THAT OPENED IT -------------------------------
//
// It was reported as "these two buttons are reversed", and they were not: the chooser resolved
// 'together' for Work on it together and 'copy' for Send a copy, every time. What was wrong was
// the NEXT screen, which said "Each person gets their own copy and an email with the link" to
// everybody. Press the together button, read that, and the only sane conclusion is that the
// buttons are wired backwards. A screen that contradicts the one before it is a wiring bug as
// far as anybody using it is concerned.
{
    const sc = codeOf(share);
    ok(/esc\(O\.withPeople\s*\n?\s*\|\| 'Each person gets their own copy/.test(sc),
        'the line under the address box is the caller\u2019s to say, with the old one as the default');
    // The whole line, comma note included: appending ours to a caller's sentence gave them their
    // own line followed by somebody else's.
    ok(/Separate addresses with commas\.'\)/.test(sc) || /Separate addresses with commas\.'\s*\n/.test(sc),
        'and the note about commas is part of that default, not stapled on afterwards');
    ok(/esc\(O\.heading \|\| 'With people'\)/.test(sc), 'and so is the heading over it');
    ok(!/>Each person gets their own copy and an email with the link\. Separate/.test(sc),
        'and nothing says it unconditionally any more');

    const lc = codeOf(list);
    ok(/withPeople: how === 'together'/.test(lc),
        'the projects page tells the dialog which kind of sharing it is');
    ok(/work on the same project file/.test(list),
        'so a shared project says the people named work on the same file');
    ok(/Each person gets their own copy and an email with the link\. '/.test(list),
        'and a copy still says a copy');
    // "In this group" only where there is one: somebody who chose to type an address instead is
    // not in a group, and telling them about one they do not have is the same class of wrong as
    // the line this replaced.
    ok(/picked\s*\n?\s*\? 'Users in this group work on the same project file\.'/.test(list),
        'naming the group when one was picked');
    ok(/: 'Everyone you name works on the same project file\.'/.test(list),
        'and not naming one when none was');
    // The thing that made it look reversed: the two must not be the same string.
    const m = /withPeople: how === 'together'\s*\n?\s*\?([\s\S]*?):([\s\S]*?),\n/.exec(list);
    ok(!!m && m[1].trim() !== m[2].trim(), 'and the two are different sentences, which is the whole point');
}

console.log(fails ? '\n' + fails + ' failed' : '\nall good');
process.exit(fails ? 1 : 0);

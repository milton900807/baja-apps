#!/usr/bin/env python3
"""Patch compiled dist/index.js so a member of a group may READ the projects shared with it.

Reported as "if the projects are part of a group then anyone in the group should be able to
read them": the projects were listed and every row said "could not be read".

Four pieces, each applied or skipped on its own, so running this after an earlier version of
it finishes the job rather than reporting nothing to do.

  A  collabUserMayAccess consults the group, via groupGrantsAccess, after the owner check,
     the folder .share and /public have said no. The group is read at check time rather than
     copied into .share files, where it would drift: removing a member would leave the grant
     behind, and a project shared later would miss it.

  B  POST /load-file stops deciding for itself. It had its own copy of the same rule and the
     two had drifted: that copy matched the address with includes(userId), so a .share naming
     Jeff@... refused jeff@..., and neither copy knew about groups. This is the piece that
     produced "could not be read" on every row.

  C  /download-user-file asks the same question, because a project somebody may open is a
     project whose files they may fetch.

  D  /load-pdf asks it too. Note what this does NOT fix: that route pins every path to the
     caller's own folder, so a PDF inside a project shared with a group, which lives in the
     OWNER's folder, is still refused by that containment guard before the question is asked.
     Widening it changes what the route may reach and is not done quietly here.

The server has no src/, so the TypeScript change in git does not reach it. Requires
install-global-groups.py to have run first: that is what puts allGroups() in.

    python3 install-group-file-access.py [/opt/baja-server]
"""

import os
import sys

# deploy-all.sh hands every server hotfix the server directory, so accept either that or the
# built file itself.
ARG = sys.argv[1] if len(sys.argv) > 1 else '/opt/baja-server'
DIST = ARG if ARG.endswith('.js') else os.path.join(ARG, 'dist', 'index.js')

# (name, what it does, already-applied test, text to find, text to put there)
PIECES = [
    ('A', 'the shared access check consults the group, and honours both spellings of public',
     'function groupGrantsAccess(', "// Owner of the path, or someone the folder's .share names (or a public folder).\nfunction collabUserMayAccess(canon, user) {\n    if (!canon || !user)\n        return false;\n    try {\n        if (canon.indexOf(encodeEmail(user)) >= 0)\n            return true;\n        const f = path_1.default.join(path_1.default.dirname(canon), '.share');\n        if (!fs_1.default.existsSync(f))\n            return false;\n        const lines = fs_1.default.readFileSync(f, 'utf-8').split('\\n').map((l) => l.trim()).filter(Boolean);\n        return lines.includes('/public') || lines.includes(user) || lines.map((l) => l.toLowerCase()).includes(user.toLowerCase());\n    }\n    catch {\n        return false;\n    }\n}\n", '// A PROJECT IN A GROUP IS REACHABLE BY THE PEOPLE IN THAT GROUP.\n//\n// Sharing with a group writes each member into the folder\'s .share, which works for the members\n// who were in the group AT THE TIME. Adding somebody afterwards writes the group file and\n// nothing else, so a person named in a group still could not open the projects assigned to it:\n// the group said they were a member and every file said they were a stranger.\n//\n// ASKED OF THE GROUP RATHER THAN COPIED INTO THE FILES. Writing the new member into every\n// project\'s .share would work once and then drift -- removing them from the group would leave\n// the grants behind, and a project added later would miss them again -- so the group file is\n// consulted directly and stays the single answer to who is in it. It also fixes the projects\n// already assigned without a migration.\n//\n// NARROW ON PURPOSE. This grants nothing except the project folders a group explicitly lists,\n// and only to the addresses that group explicitly names. It is not a domain rule and not a\n// wildcard: a group containing jeff@violetresearch.org does not admit anybody else at that\n// domain, and a project nobody assigned to a group is not reachable through one.\nfunction groupGrantsAccess(canon, user) {\n    if (!canon || !user)\n        return false;\n    const who = (\'\' + user).trim().toLowerCase();\n    if (!who)\n        return false;\n    // Both sides normalised the same way before any comparison: a path that differs only by a\n    // leading slash or a doubled separator is the same path, and a check that says otherwise\n    // fails open for nobody but closed for somebody who should be let in.\n    const norm = (x) => (\'\' + (x || \'\')).replace(/\\\\/g, \'/\').replace(/\\/+/g, \'/\')\n        .replace(/^\\//, \'\').replace(/\\/$/, \'\').toLowerCase();\n    const target = norm(canon);\n    if (!target)\n        return false;\n    try {\n        for (const g of allGroups()) {\n            const members = (Array.isArray(g.members) ? g.members : [])\n                .map((m) => (\'\' + (m || \'\')).trim().toLowerCase());\n            if (members.indexOf(who) < 0)\n                continue;\n            for (const pr of (Array.isArray(g.projects) ? g.projects : [])) {\n                const raw = norm(pr && pr.path);\n                if (!raw)\n                    continue;\n                // The project is a .project FILE; what the group opens is the folder it sits\n                // in, which is where the design and the workbook are. Compared at a path\n                // boundary, so "SPTLC2" never matches "SPTLC2-archive".\n                const dir = raw.replace(/\\/[^/]*$/, \'\');\n                if (!dir)\n                    continue;\n                if (target === raw || target === dir || target.indexOf(dir + \'/\') === 0)\n                    return true;\n            }\n        }\n    }\n    catch (e) { /* a group that cannot be read grants nothing */ }\n    return false;\n}\n// Owner of the path, or someone the folder\'s .share names (or a public folder), or somebody in a\n// group the project is assigned to.\nfunction collabUserMayAccess(canon, user) {\n    if (!canon || !user)\n        return false;\n    try {\n        if (canon.indexOf(encodeEmail(user)) >= 0)\n            return true;\n        const f = path_1.default.join(path_1.default.dirname(canon), \'.share\');\n        if (fs_1.default.existsSync(f)) {\n            const lines = fs_1.default.readFileSync(f, \'utf-8\').split(\'\\n\').map((l) => l.trim()).filter(Boolean);\n            // BOTH SPELLINGS OF PUBLIC. The routes that used to decide for themselves did not\n            // agree on this: two looked for \'/public\' and two for \'public\', so the same folder\n            // was public to some of them and not others. Accepting both here is what lets those\n            // routes ask this question without any of them losing something it allowed before.\n            if (lines.includes(\'/public\') || lines.includes(\'public\') || lines.includes(user)\n                || lines.map((l) => l.toLowerCase()).includes(user.toLowerCase()))\n                return true;\n        }\n        // Checked last, and only once the cheaper answers have said no: reading the groups is a\n        // directory listing and this runs on every access.\n        return groupGrantsAccess(canon, user);\n    }\n    catch {\n        return false;\n    }\n}\n'),
    ('B', 'POST /load-file asks the shared check instead of deciding for itself',
     'ONE ANSWER TO "MAY THIS PERSON READ THIS FILE"', "        const sessionuser = encodeEmail(userId.toString());\n        if (c.indexOf(sessionuser) < 0) {\n            try {\n                const path = require('path');\n                const dir = path.dirname(c);\n                const shareFilePath = path.join(dir, '.share');\n                if (fs_1.default.existsSync(shareFilePath)) {\n                    const shareData = fs_1.default.readFileSync(shareFilePath, 'utf-8');\n                    const lines = shareData.split('\\n').map((line) => line.trim());\n                    const isPublic = lines.includes('/public');\n                    const isSharedWithUser = lines.includes(userId);\n                    if (!isPublic && !isSharedWithUser) {\n                        return res.json({\n                            msg: 'You do not have access to this resource.',\n                        });\n                    }\n                    // else continue to read the file\n                }\n                else {\n                    return res.json({\n                        msg: 'You do not have access to this resource.',\n                    });\n                }\n            }\n            catch (e) {\n                console.error('Error checking .share file:', e);\n                return res.json({\n                    msg: 'You do not have access to this resource.',\n                });\n            }\n        }\n", '        // ONE ANSWER TO "MAY THIS PERSON READ THIS FILE", NOT A SECOND COPY OF IT.\n        //\n        // This route used to decide for itself: owner by path, else the folder .share, else\n        // refuse. That is the same rule collabUserMayAccess states, written out again, and the\n        // two had already drifted -- this copy matched the address with includes(userId), so a\n        // .share naming Jeff@... refused jeff@..., and neither copy knew about groups. A member\n        // added to a group after a project was shared with it saw the project listed and got\n        // "could not be read" on every row.\n        //\n        // The shared check also covers /public and matches addresses case-insensitively, so\n        // this is wider than what it replaces in exactly those three ways and narrower in none.\n        if (!collabUserMayAccess(c, user)) {\n            return res.json({\n                msg: \'You do not have access to this resource.\',\n            });\n        }\n'),
    ('C', '/download-user-file asks the shared check too',
     'not the owner, not shared, no group', "        // 2. ownership, or an explicit share\n        if (filePath.indexOf(puser) < 0) {\n            let allowed = false;\n            try {\n                const shareFilePath = path_1.default.posix.join(path_1.default.posix.dirname(filePath), '.share');\n                if (fs_1.default.existsSync(shareFilePath)) {\n                    const lines = fs_1.default.readFileSync(shareFilePath, 'utf-8')\n                        .split('\\n').map((l) => l.trim());\n                    allowed = lines.includes('/public') || lines.includes('public') || lines.includes(user);\n                }\n            }\n            catch (e) {\n                allowed = false;\n            }\n            if (!allowed) {\n                console.log('[download-user-file] refused, not the owner and not shared:', filePath);\n                return res.status(403).json({ msg: 'You do not have access to this resource.' });\n            }\n        }\n", "        // 2. ownership, a share, or a group -- the same check the read routes use, because a\n        // project somebody may open is a project whose files they may fetch.\n        if (!collabUserMayAccess(filePath, user)) {\n            console.log('[download-user-file] refused, not the owner, not shared, no group:', filePath);\n            return res.status(403).json({ msg: 'You do not have access to this resource.' });\n        }\n"),
    ('D', '/load-pdf asks the shared check too',
     'The fourth copy of the same rule', '            if (!filePath.includes(sessionUser)) {\n                try {\n                    const dir = path_1.default.dirname(filePath);\n                    const shareFilePath = path_1.default.join(dir, ".share");\n                    if (!fs_1.default.existsSync(shareFilePath)) {\n                        return res.status(403).json({ msg: "Access denied." });\n                    }\n                    const shareData = fs_1.default.readFileSync(shareFilePath, "utf-8");\n                    const lines = shareData.split("\\n").map((line) => line.trim());\n                    const isPublic = lines.includes("public");\n                    const isSharedWithUser = lines.includes(userId);\n                    if (!isPublic && !isSharedWithUser) {\n                        return res.status(403).json({ msg: "Access denied." });\n                    }\n                }\n                catch (e) {\n                    console.error("Error checking .share file:", e);\n                    return res.status(403).json({ msg: "Access denied." });\n                }\n            }\n', '            // The fourth copy of the same rule, now asking the one that answers it. Note what\n            // this does NOT fix: baseRoot above pins this route to the caller\'s own folder, so\n            // a PDF inside a project shared with a group, which lives in the OWNER\'s folder, is\n            // refused by the containment guard before the question is ever asked. Widening that\n            // is a change to what this route may reach and is not made quietly here.\n            if (!collabUserMayAccess(filePath, user)) {\n                return res.status(403).json({ msg: "Access denied." });\n            }\n'),
]


def main():
    if not os.path.exists(DIST):
        print('no such file: ' + DIST)
        return 1
    with open(DIST) as fh:
        src = fh.read()
    original = src

    if 'function allGroups(' not in src:
        print('allGroups() missing: run install-global-groups.py first')
        return 1

    done, skipped, failed = [], [], []
    for name, what, applied_test, old, new in PIECES:
        if applied_test in src:
            skipped.append(name + ': ' + what + ' -- already there')
            continue
        n = src.count(old)
        if n != 1:
            failed.append(name + ': ' + what + ' -- not found verbatim (' + str(n)
                          + ' matches), refusing to guess')
            continue
        src = src.replace(old, new)
        done.append(name + ': ' + what)

    for line in done:
        print('  applied  ' + line)
    for line in skipped:
        print('  skipped  ' + line)
    for line in failed:
        print('  REFUSED  ' + line)

    if not done:
        print('nothing to write' + (' -- every piece is already there' if not failed else ''))
        return 1 if failed else 0

    with open(DIST + '.bak-group-access', 'w') as fh:
        fh.write(original)
    with open(DIST, 'w') as fh:
        fh.write(src)
    print('patched ' + DIST + ' (backup at ' + DIST + '.bak-group-access)')
    print('restart the server for it to take effect')
    # A piece that refused leaves the rule in two places, which is the fault itself.
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())

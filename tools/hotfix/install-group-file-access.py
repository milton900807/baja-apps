#!/usr/bin/env python3
"""Patch compiled dist/index.js so a group member may OPEN a project shared with the group.

Why this is needed: /groups/members writes the group document and nothing else, so a member
added after a project was shared is named in the group and a stranger to every .share file.
collabUserMayAccess allowed only the owner, the folder .share and /public, so
jeffmilto@gmail.com saw the VRI projects listed and was refused when opening one.

The group is read at check time rather than copied into .share files, where it would drift:
removing a member would leave the grant behind, and a project shared later would miss it.

The server has no src/, so the TypeScript change in git does not reach it; this patches the
built file. install-global-groups.py must have run first: that is what puts allGroups() in.

    python3 install-group-file-access.py [/opt/baja-server/dist/index.js]
"""

import os
import sys

# deploy-all.sh hands every server hotfix the server directory, so accept either that or the
# built file itself.
ARG = sys.argv[1] if len(sys.argv) > 1 else '/opt/baja-server'
DIST = ARG if ARG.endswith('.js') else os.path.join(ARG, 'dist', 'index.js')

OLD_COLLAB = "function collabUserMayAccess(canon, user) {\n    if (!canon || !user)\n        return false;\n    try {\n        if (canon.indexOf(encodeEmail(user)) >= 0)\n            return true;\n        const f = path_1.default.join(path_1.default.dirname(canon), '.share');\n        if (!fs_1.default.existsSync(f))\n            return false;\n        const lines = fs_1.default.readFileSync(f, 'utf-8').split('\\n').map((l) => l.trim()).filter(Boolean);\n        return lines.includes('/public') || lines.includes(user) || lines.map((l) => l.toLowerCase()).includes(user.toLowerCase());\n    }\n    catch {\n        return false;\n    }\n}\n"

NEW_BLOCK = 'function groupGrantsAccess(canon, user) {\n    if (!canon || !user)\n        return false;\n    const who = (\'\' + user).trim().toLowerCase();\n    if (!who)\n        return false;\n    // Both sides normalised the same way before any comparison: a path that differs only by a\n    // leading slash or a doubled separator is the same path, and a check that says otherwise\n    // fails open for nobody but closed for somebody who should be let in.\n    const norm = (x) => (\'\' + (x || \'\')).replace(/\\\\/g, \'/\').replace(/\\/+/g, \'/\')\n        .replace(/^\\//, \'\').replace(/\\/$/, \'\').toLowerCase();\n    const target = norm(canon);\n    if (!target)\n        return false;\n    try {\n        for (const g of allGroups()) {\n            const members = (Array.isArray(g.members) ? g.members : [])\n                .map((m) => (\'\' + (m || \'\')).trim().toLowerCase());\n            if (members.indexOf(who) < 0)\n                continue;\n            for (const pr of (Array.isArray(g.projects) ? g.projects : [])) {\n                const raw = norm(pr && pr.path);\n                if (!raw)\n                    continue;\n                // The project is a .project FILE; what the group opens is the folder it sits\n                // in, which is where the design and the workbook are. Compared at a path\n                // boundary, so "SPTLC2" never matches "SPTLC2-archive".\n                const dir = raw.replace(/\\/[^/]*$/, \'\');\n                if (!dir)\n                    continue;\n                if (target === raw || target === dir || target.indexOf(dir + \'/\') === 0)\n                    return true;\n            }\n        }\n    }\n    catch (e) { /* a group that cannot be read grants nothing */ }\n    return false;\n}\n\nfunction collabUserMayAccess(canon, user) {\n    if (!canon || !user)\n        return false;\n    try {\n        if (canon.indexOf(encodeEmail(user)) >= 0)\n            return true;\n        const f = path_1.default.join(path_1.default.dirname(canon), \'.share\');\n        if (fs_1.default.existsSync(f)) {\n            const lines = fs_1.default.readFileSync(f, \'utf-8\').split(\'\\n\').map((l) => l.trim()).filter(Boolean);\n            if (lines.includes(\'/public\') || lines.includes(user)\n                || lines.map((l) => l.toLowerCase()).includes(user.toLowerCase()))\n                return true;\n        }\n        // Checked last, and only once the cheaper answers have said no: reading the groups is a\n        // directory listing and this runs on every access.\n        return groupGrantsAccess(canon, user);\n    }\n    catch {\n        return false;\n    }\n}\n'


def main():
    if not os.path.exists(DIST):
        print('no such file: ' + DIST)
        return 1
    with open(DIST) as fh:
        src = fh.read()

    if 'function groupGrantsAccess(' in src:
        print('already patched; nothing to do')
        return 0

    if 'function allGroups(' not in src:
        print('allGroups() missing: run install-global-groups.py first')
        return 1

    n = src.count(OLD_COLLAB)
    if n != 1:
        print('collabUserMayAccess not found verbatim (%d matches); this build predates or '
              'postdates the patch, refusing to guess' % n)
        return 1

    with open(DIST + '.bak-group-access', 'w') as fh:
        fh.write(src)
    with open(DIST, 'w') as fh:
        fh.write(src.replace(OLD_COLLAB, NEW_BLOCK))
    print('patched ' + DIST + ' (backup at ' + DIST + '.bak-group-access)')
    print('restart the server for it to take effect')
    return 0


if __name__ == '__main__':
    sys.exit(main())

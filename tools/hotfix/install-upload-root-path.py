#!/usr/bin/env python3
"""Patch compiled dist/index.js so an upload to the drive root lands in the root.

Reported as: uploading to the root folder put the file in

    ~/baja-users/<encodeEmail>/someone@example.com

when it should have gone to

    ~/baja-users/<encodeEmail>

manchester/fb.js opens its file browser at '/' + getUser(), so every path it reports is
rooted at the caller's plain address. /upload joined that address on as a folder name:
path.join(key, puser, pathr) with pathr = '/someone@example.com/'.

The listing route has rewritten this since it was written, with replaceEmailsWithPlaceholder
and then reduceContiguousNodes, which turn any email in a path into the caller's encoded
folder and collapse the doubling that produces. /upload never called them. This makes it
call the same two, in the same order, so upload and listing agree about where a path points.

It also adds the containment check /upload never had. path.join normalizes as it goes, so a
pathr of ../../.. resolved clean out of the drive and the route wrote wherever it landed.
That is fixed here because this is the code that decides the final path, not as a separate
change: the rewrites above are what the check has to run after.

One piece. The server has no src/, so the TypeScript change in git does not reach it.

    python3 install-upload-root-path.py [/opt/baja-server]
"""

import os
import sys

# deploy-all.sh hands every server hotfix the server directory, so accept either that or the
# built file itself.
ARG = sys.argv[1] if len(sys.argv) > 1 else '/opt/baja-server'
DIST = ARG if ARG.endswith('.js') else os.path.join(ARG, 'dist', 'index.js')

# (name, what it does, already-applied test, acceptable old texts, text to put there)
# The old text is taken from a real tsc build of the commit before this change, and the new
# text from a real build of the commit with it, so what goes in is what the compiler would
# have produced rather than compiled JS written by hand.
PIECES = [
    ('A', 'an upload to the drive root lands in the root, and cannot leave the drive',
     'THE DRIVE ROOT ARRIVES AS THE CALLER',
     ['uploadPath = pathr ? path_1.default.join(key, puser, pathr) : path_1.default.join(key, puser)'],
     '// THE DRIVE ROOT ARRIVES AS THE CALLER\'S EMAIL, AND THIS MADE A FOLDER OUT OF\n                // IT. manchester/fb.js opens its browser at \'/\' + getUser(), so every path it\n                // reports is rooted at the plain address: an upload to the root sent\n                // path=/someone@example.com/ and the join below put the file in\n                // <key>/<encodeEmail>/someone@example.com instead of the root itself.\n                //\n                // The listing route has answered this since it was written, with\n                // replaceEmailsWithPlaceholder and then reduceContiguousNodes: an email\n                // anywhere in a path becomes the caller\'s encoded folder, and the doubled\n                // folder that produces collapses. Calling those two, in that order, is what\n                // keeps upload and listing agreeing about where a path points. Working the\n                // rule out again here is how they would come to disagree, and a disagreement\n                // between them is a file written somewhere the browser will not look.\n                let want = pathr ? path_1.default.join(key, puser, pathr) : path_1.default.join(key, puser);\n                want = replaceEmailsWithPlaceholder(want, puser);\n                want = reduceContiguousNodes(want, puser);\n                // AND path.join NORMALIZES AS IT GOES, so a pathr of ../../.. resolved clean\n                // out of the drive and this route wrote wherever it landed. The listing route\n                // refuses that; nothing here did. The check is after the rewrites above\n                // because they are what decides the final path.\n                const root = path_1.default.join(key, puser);\n                want = path_1.default.normalize(want);\n                if (want.length > 1) {\n                    want = want.replace(/[\\/\\\\]+$/, "") || want;\n                }\n                if (want !== root && !want.startsWith(root + path_1.default.sep)) {\n                    console.error("upload refused, resolved outside the drive:", want);\n                    return res.status(400).json({ failed: "Security Error Logged." });\n                }\n                uploadPath = want'),
]


def main():
    if not os.path.exists(DIST):
        print('no such file: ' + DIST)
        return 1
    with open(DIST) as fh:
        src = fh.read()
    original = src

    if 'function replaceEmailsWithPlaceholder(' not in src:
        print('replaceEmailsWithPlaceholder() missing: this build is older than the rule itself')
        return 1
    if 'function reduceContiguousNodes(' not in src:
        print('reduceContiguousNodes() missing: this build is older than the rule itself')
        return 1

    done, skipped, failed = [], [], []
    for name, what, applied_test, olds, new in PIECES:
        if applied_test in src:
            skipped.append(name + ': ' + what + ' -- already there')
            continue
        # The longest match wins: one acceptable starting point can contain another once an
        # earlier version of this script has run, and treating that as ambiguous refuses a
        # server in a state this script knows perfectly well.
        hit = sorted([o for o in olds if src.count(o) == 1], key=len, reverse=True)
        if not hit:
            counts = ','.join(str(src.count(o)) for o in olds)
            failed.append(name + ': ' + what + ' -- no known starting point (match counts '
                          + counts + '), refusing to guess')
            continue
        src = src.replace(hit[0], new)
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

    with open(DIST + '.bak-upload-root-path', 'w') as fh:
        fh.write(original)
    with open(DIST, 'w') as fh:
        fh.write(src)
    print('patched ' + DIST + ' (backup at ' + DIST + '.bak-upload-root-path)')
    print('restart the server for it to take effect')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())

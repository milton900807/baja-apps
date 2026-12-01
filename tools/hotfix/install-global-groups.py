#!/usr/bin/env python3
"""GROUPS THAT ARE GLOBAL, AND WHOSE NAMES CANNOT CLASH.

    python3 install-global-groups.py /opt/baja-server

A group was each person's own file in their own folder -- /myfiles/groups/groups.json -- so
Jeff's "VRI" and Sarah's "VRI" were two unrelated address book pages, and a project Sarah
assigned to hers was invisible in his. "A group contains ALL the projects assigned to it"
cannot be true of a per-person list: it is one group or it is not.

This adds a server-side store: one file per group under config/groups/<slug>.json, so the
filesystem is the uniqueness constraint -- two groups cannot share a name because two files
cannot share a path.

WHAT COUNTS AS THE SAME NAME: case, surrounding space, repeated space, and which separator
was used. "VRI", "vri" and " VRI " are one group. Different letters are a different group.

WHERE IT WRITES. dist/index.js is what runs and is always patched; src/index.ts too when it
is there, so a later rebuild does not drop this. Backed up beside itself, and checked with
`node --check` before the real file is replaced: a server that does not parse does not start.

IT NEEDS callerEmail(), which install-session-identity.py adds, and refuses without it --
a reference to a function that is not there is a server that will not start.

THE BLOCK IS THE COMPILER'S OWN OUTPUT, not hand-written JavaScript. The first patch of this
kind was written by hand and called a bare `path`, which does not exist in a compiled module
-- TypeScript emits path_1 -- so it threw on every call for a day while a caught fallback
kept everything looking normal. This block came out of `tsc` against the real source, so the
emitted names are whatever the real dist uses.
"""
import os, shutil, subprocess, sys, time

MARK_A = '// >>> baja global groups'
MARK_B = '// <<< baja global groups'

JS_BLOCK = "function groupsDir() { return path_1.default.join(configPath, 'groups'); }\n// The name reduced to the thing that has to be unique. Everything that is not a letter or a digit\n// becomes a single dash, so spacing and punctuation cannot make a second group with the same\n// name. Empty after that is not a name.\nfunction groupSlug(name) {\n    return ('' + (name || '')).toLowerCase().replace(/[^a-z0-9]+/g, '-')\n        .replace(/^-+|-+$/g, '').slice(0, 48);\n}\nfunction groupFile(slug) { return path_1.default.join(groupsDir(), slug + '.json'); }\nfunction readGroup(slug) {\n    try {\n        const raw = fs_1.default.readFileSync(groupFile(slug), 'utf-8');\n        const d = JSON.parse(raw);\n        if (!d || !d.slug)\n            return null;\n        return d;\n    }\n    catch (e) {\n        return null;\n    }\n}\nfunction writeGroup(g) {\n    const dir = groupsDir();\n    if (!fs_1.default.existsSync(dir))\n        fs_1.default.mkdirSync(dir, { recursive: true });\n    g.updated = new Date().toISOString();\n    fs_1.default.writeFileSync(groupFile(g.slug), JSON.stringify(g, null, 2), 'utf-8');\n}\nfunction allGroups() {\n    try {\n        const dir = groupsDir();\n        if (!fs_1.default.existsSync(dir))\n            return [];\n        return fs_1.default.readdirSync(dir)\n            .filter((f) => /\\.json$/i.test(f))\n            .map((f) => readGroup(f.replace(/\\.json$/i, '')))\n            .filter((g) => !!g)\n            .sort((a, b) => ('' + a.name).localeCompare('' + b.name));\n    }\n    catch (e) {\n        return [];\n    }\n}\nconst GROUP_MEMBERS_MAX = 200;\nconst GROUP_PROJECTS_MAX = 200;\nfunction groupMay(g, who) {\n    if (!g || !who)\n        return false;\n    if (('' + (g.createdBy || '')).toLowerCase() === who)\n        return true;\n    return (Array.isArray(g.members) ? g.members : [])\n        .map((m) => ('' + (m || '')).toLowerCase()).indexOf(who) >= 0;\n}\n// EVERY GROUP, NOT ONLY THE CALLER'S. The names are global, so somebody about to make one has to\n// be able to see that the name is taken -- a create that fails on a name they could not know was\n// in use is a create that looks broken. `mine` says whether they are in it, so a screen can show\n// their own first without asking a second question.\napp.get(['/groups', '/api/groups'], (req, res) => {\n    const who = callerEmail(req);\n    const rows = allGroups().map((g) => ({\n        slug: g.slug,\n        name: g.name,\n        members: Array.isArray(g.members) ? g.members : [],\n        projects: Array.isArray(g.projects) ? g.projects : [],\n        createdBy: g.createdBy || null,\n        created: g.created || null,\n        updated: g.updated || null,\n        mine: groupMay(g, who)\n    }));\n    res.json({ caller: who || null, groups: rows });\n});\napp.post(['/groups', '/api/groups'], (req, res) => {\n    const who = callerEmail(req);\n    if (!who)\n        return res.status(400).json({ error: 'Nobody is signed in.' });\n    const name = ('' + ((req.body || {}).name || '')).trim().slice(0, 60);\n    const slug = groupSlug(name);\n    if (!slug)\n        return res.status(400).json({ error: 'That is not a name.' });\n    const had = readGroup(slug);\n    // THE NAME IS TAKEN, AND BY WHOM. Group names are global, so this is an ordinary thing to\n    // run into rather than a fault, and the answer has to say enough for somebody to decide\n    // whether to join it or pick another name.\n    if (had) {\n        return res.status(409).json({\n            error: 'There is already a group called ' + had.name\n                + (had.createdBy ? ', made by ' + had.createdBy : '') + '.',\n            taken: true, slug: had.slug, name: had.name, createdBy: had.createdBy || null,\n            youAreIn: groupMay(had, who)\n        });\n    }\n    const now = new Date().toISOString();\n    const g = {\n        kind: 'group', v: 1, slug: slug, name: name,\n        createdBy: who, created: now, updated: now,\n        // The maker is in it. A group whose creator is not a member is one they cannot then\n        // add a project to, which reads as the create having half failed.\n        members: [who], projects: []\n    };\n    writeGroup(g);\n    console.log('[groups] ' + who + ' created ' + slug);\n    return res.json({ status: 'created', group: g });\n});\napp.post(['/groups/members', '/api/groups/members'], (req, res) => {\n    const who = callerEmail(req);\n    const b = req.body || {};\n    const g = readGroup(groupSlug('' + (b.slug || b.name || '')));\n    if (!g)\n        return res.status(404).json({ error: 'There is no group by that name.' });\n    if (!groupMay(g, who)) {\n        return res.status(403).json({ error: 'Only somebody in ' + g.name + ' can change it.' });\n    }\n    const email = ('' + (b.email || '')).trim().toLowerCase();\n    if (!email || email.indexOf('@') <= 0) {\n        return res.status(400).json({ error: 'That is not an email address.' });\n    }\n    if (!Array.isArray(g.members))\n        g.members = [];\n    const at = g.members.map((m) => ('' + m).toLowerCase()).indexOf(email);\n    if (b.remove) {\n        if (at < 0)\n            return res.json({ status: 'not in it', group: g });\n        // THE LAST MEMBER STAYS. A group nobody is in is a name reserved against everybody with\n        // no way to get into it, and the name cannot be reused while the file is there.\n        if (g.members.length <= 1) {\n            return res.status(400).json({\n                error: 'That is the only person in ' + g.name\n                    + '. Add somebody else first, or delete the group.'\n            });\n        }\n        g.members.splice(at, 1);\n    }\n    else {\n        if (at >= 0)\n            return res.json({ status: 'already in it', group: g });\n        if (g.members.length >= GROUP_MEMBERS_MAX) {\n            return res.status(400).json({ error: g.name + ' is full.' });\n        }\n        g.members.push(email);\n    }\n    writeGroup(g);\n    return res.json({ status: b.remove ? 'removed' : 'added', group: g });\n});\n// ASSIGNING A PROJECT TO A GROUP, which is the thing a group is for. Recorded with WHOSE project\n// it is: the path begins with the owner's encoded address, which no other member can compute,\n// so without this the row names a file nobody else can reach.\napp.post(['/groups/projects', '/api/groups/projects'], (req, res) => {\n    const who = callerEmail(req);\n    const b = req.body || {};\n    const g = readGroup(groupSlug('' + (b.slug || b.name || '')));\n    if (!g)\n        return res.status(404).json({ error: 'There is no group by that name.' });\n    if (!groupMay(g, who)) {\n        return res.status(403).json({ error: 'Only somebody in ' + g.name + ' can change it.' });\n    }\n    const pth = ('' + (b.path || '')).trim();\n    if (!pth)\n        return res.status(400).json({ error: 'No project was named.' });\n    if (!Array.isArray(g.projects))\n        g.projects = [];\n    const at = g.projects.map((p) => '' + (p && p.path)).indexOf(pth);\n    if (b.remove) {\n        if (at < 0)\n            return res.json({ status: 'not in it', group: g });\n        g.projects.splice(at, 1);\n    }\n    else if (at >= 0) {\n        // Already there: keep the row, refresh the name, because a project gets renamed and the\n        // group should say what it is called now rather than what it was called when it was added.\n        if (b.projectName)\n            g.projects[at].name = ('' + b.projectName).slice(0, 120);\n        writeGroup(g);\n        return res.json({ status: 'already in it', group: g });\n    }\n    else {\n        if (g.projects.length >= GROUP_PROJECTS_MAX) {\n            return res.status(400).json({ error: g.name + ' holds as many projects as it can.' });\n        }\n        g.projects.push({\n            path: pth,\n            name: ('' + (b.projectName || '')).slice(0, 120),\n            owner: ('' + (b.owner || who || '')).toLowerCase(),\n            at: new Date().toISOString(),\n            by: who\n        });\n    }\n    writeGroup(g);\n    console.log('[groups] ' + who + ' ' + (b.remove ? 'took a project out of ' : 'put a project in ')\n        + g.slug);\n    return res.json({ status: b.remove ? 'removed' : 'added', group: g });\n});\n// ONLY WHOEVER MADE IT. A member removing a group removes it for everybody, and frees the name\n// for somebody else to take.\napp.post(['/groups/delete', '/api/groups/delete'], (req, res) => {\n    const who = callerEmail(req);\n    const b = req.body || {};\n    const slug = groupSlug('' + (b.slug || b.name || ''));\n    const g = readGroup(slug);\n    if (!g)\n        return res.json({ status: 'gone' });\n    if (('' + (g.createdBy || '')).toLowerCase() !== who) {\n        return res.status(403).json({\n            error: g.name + ' was made by ' + (g.createdBy || 'somebody else')\n                + ', and only they can delete it. Anybody in it can leave it instead.'\n        });\n    }\n    try {\n        fs_1.default.unlinkSync(groupFile(slug));\n    }\n    catch (e) { }\n    console.log('[groups] ' + who + ' deleted ' + slug);\n    return res.json({ status: 'deleted', slug: slug });\n});\n"

TS_BLOCK = "\n// ---------------------------------------------------------------------------------------\n// GROUPS, AND THEY ARE GLOBAL.\n//\n// A group is a name, a list of people, and every project anybody has assigned to it.\n//\n// THE NAME IS THE IDENTITY AND IT CANNOT CLASH. One file per group, named by the slug of the\n// group's name, so the filesystem is the constraint: two groups cannot share a name because two\n// files cannot share a path. A name differing only in case, spacing or punctuation is the SAME\n// group -- \"VRI\", \"vri\" and \"V.R.I.\" all slug to vri -- which is what a global name means. The\n// display name is kept as it was first typed, because that is what the person wrote.\n//\n// WHY GLOBAL AT ALL. They were each person's own file in their own folder, so Jeff's \"VRI\" and\n// Sarah's \"VRI\" were two unrelated lists, and a project Sarah assigned to hers was invisible in\n// his. \"The group should contain ALL projects that have been assigned to it\" cannot be true of a\n// per-person address book page: it is one group or it is not.\n//\n// A PROJECT CARRIES ITS OWNER. A project lives in somebody's own folder and the path begins with\n// their encoded address, so a path alone does not say whose it is -- and once the group is shared\n// across people, whose it is becomes the thing somebody needs to know to open it.\n//\n// WHO MAY CHANGE ONE: anybody in it, or whoever made it. A group is a working list rather than a\n// possession, and a member who cannot add the project they are working on has a list that is\n// wrong until its owner gets round to it. Deleting is the exception -- only the creator -- since\n// a member removing a group removes it for everybody.\n//\n// THIS IS NOT A LOCK. The caller is whoever the request says it is, as everywhere else here, so\n// anybody who can reach the server can present any address. A group is a convenience for naming\n// people and gathering work, and the file-level check that actually guards a shared project is\n// /share-with and /collab/save reading the folder's own .share list.\nfunction groupsDir(): string { return path.join(configPath, 'groups'); }\n\n// The name reduced to the thing that has to be unique. Everything that is not a letter or a digit\n// becomes a single dash, so spacing and punctuation cannot make a second group with the same\n// name. Empty after that is not a name.\nfunction groupSlug(name: string): string {\n    return ('' + (name || '')).toLowerCase().replace(/[^a-z0-9]+/g, '-')\n        .replace(/^-+|-+$/g, '').slice(0, 48);\n}\n\nfunction groupFile(slug: string): string { return path.join(groupsDir(), slug + '.json'); }\n\nfunction readGroup(slug: string): any {\n    try {\n        const raw = fs.readFileSync(groupFile(slug), 'utf-8');\n        const d = JSON.parse(raw);\n        if (!d || !d.slug) return null;\n        return d;\n    } catch (e) { return null; }\n}\n\nfunction writeGroup(g: any): void {\n    const dir = groupsDir();\n    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });\n    g.updated = new Date().toISOString();\n    fs.writeFileSync(groupFile(g.slug), JSON.stringify(g, null, 2), 'utf-8');\n}\n\nfunction allGroups(): any[] {\n    try {\n        const dir = groupsDir();\n        if (!fs.existsSync(dir)) return [];\n        return fs.readdirSync(dir)\n            .filter((f: string) => /\\.json$/i.test(f))\n            .map((f: string) => readGroup(f.replace(/\\.json$/i, '')))\n            .filter((g: any) => !!g)\n            .sort((a: any, b: any) => ('' + a.name).localeCompare('' + b.name));\n    } catch (e) { return []; }\n}\n\nconst GROUP_MEMBERS_MAX = 200;\nconst GROUP_PROJECTS_MAX = 200;\n\nfunction groupMay(g: any, who: string): boolean {\n    if (!g || !who) return false;\n    if (('' + (g.createdBy || '')).toLowerCase() === who) return true;\n    return (Array.isArray(g.members) ? g.members : [])\n        .map((m: any) => ('' + (m || '')).toLowerCase()).indexOf(who) >= 0;\n}\n\n// EVERY GROUP, NOT ONLY THE CALLER'S. The names are global, so somebody about to make one has to\n// be able to see that the name is taken -- a create that fails on a name they could not know was\n// in use is a create that looks broken. `mine` says whether they are in it, so a screen can show\n// their own first without asking a second question.\napp.get(['/groups', '/api/groups'], (req: any, res: any) => {\n    const who = callerEmail(req);\n    const rows = allGroups().map((g: any) => ({\n        slug: g.slug,\n        name: g.name,\n        members: Array.isArray(g.members) ? g.members : [],\n        projects: Array.isArray(g.projects) ? g.projects : [],\n        createdBy: g.createdBy || null,\n        created: g.created || null,\n        updated: g.updated || null,\n        mine: groupMay(g, who)\n    }));\n    res.json({ caller: who || null, groups: rows });\n});\n\napp.post(['/groups', '/api/groups'], (req: any, res: any) => {\n    const who = callerEmail(req);\n    if (!who) return res.status(400).json({ error: 'Nobody is signed in.' });\n    const name = ('' + ((req.body || {}).name || '')).trim().slice(0, 60);\n    const slug = groupSlug(name);\n    if (!slug) return res.status(400).json({ error: 'That is not a name.' });\n    const had = readGroup(slug);\n    // THE NAME IS TAKEN, AND BY WHOM. Group names are global, so this is an ordinary thing to\n    // run into rather than a fault, and the answer has to say enough for somebody to decide\n    // whether to join it or pick another name.\n    if (had) {\n        return res.status(409).json({\n            error: 'There is already a group called ' + had.name\n                + (had.createdBy ? ', made by ' + had.createdBy : '') + '.',\n            taken: true, slug: had.slug, name: had.name, createdBy: had.createdBy || null,\n            youAreIn: groupMay(had, who)\n        });\n    }\n    const now = new Date().toISOString();\n    const g = {\n        kind: 'group', v: 1, slug: slug, name: name,\n        createdBy: who, created: now, updated: now,\n        // The maker is in it. A group whose creator is not a member is one they cannot then\n        // add a project to, which reads as the create having half failed.\n        members: [who], projects: []\n    };\n    writeGroup(g);\n    console.log('[groups] ' + who + ' created ' + slug);\n    return res.json({ status: 'created', group: g });\n});\n\napp.post(['/groups/members', '/api/groups/members'], (req: any, res: any) => {\n    const who = callerEmail(req);\n    const b = req.body || {};\n    const g = readGroup(groupSlug('' + (b.slug || b.name || '')));\n    if (!g) return res.status(404).json({ error: 'There is no group by that name.' });\n    if (!groupMay(g, who)) {\n        return res.status(403).json({ error: 'Only somebody in ' + g.name + ' can change it.' });\n    }\n    const email = ('' + (b.email || '')).trim().toLowerCase();\n    if (!email || email.indexOf('@') <= 0) {\n        return res.status(400).json({ error: 'That is not an email address.' });\n    }\n    if (!Array.isArray(g.members)) g.members = [];\n    const at = g.members.map((m: any) => ('' + m).toLowerCase()).indexOf(email);\n    if (b.remove) {\n        if (at < 0) return res.json({ status: 'not in it', group: g });\n        // THE LAST MEMBER STAYS. A group nobody is in is a name reserved against everybody with\n        // no way to get into it, and the name cannot be reused while the file is there.\n        if (g.members.length <= 1) {\n            return res.status(400).json({\n                error: 'That is the only person in ' + g.name\n                    + '. Add somebody else first, or delete the group.'\n            });\n        }\n        g.members.splice(at, 1);\n    } else {\n        if (at >= 0) return res.json({ status: 'already in it', group: g });\n        if (g.members.length >= GROUP_MEMBERS_MAX) {\n            return res.status(400).json({ error: g.name + ' is full.' });\n        }\n        g.members.push(email);\n    }\n    writeGroup(g);\n    return res.json({ status: b.remove ? 'removed' : 'added', group: g });\n});\n\n// ASSIGNING A PROJECT TO A GROUP, which is the thing a group is for. Recorded with WHOSE project\n// it is: the path begins with the owner's encoded address, which no other member can compute,\n// so without this the row names a file nobody else can reach.\napp.post(['/groups/projects', '/api/groups/projects'], (req: any, res: any) => {\n    const who = callerEmail(req);\n    const b = req.body || {};\n    const g = readGroup(groupSlug('' + (b.slug || b.name || '')));\n    if (!g) return res.status(404).json({ error: 'There is no group by that name.' });\n    if (!groupMay(g, who)) {\n        return res.status(403).json({ error: 'Only somebody in ' + g.name + ' can change it.' });\n    }\n    const pth = ('' + (b.path || '')).trim();\n    if (!pth) return res.status(400).json({ error: 'No project was named.' });\n    if (!Array.isArray(g.projects)) g.projects = [];\n    const at = g.projects.map((p: any) => '' + (p && p.path)).indexOf(pth);\n    if (b.remove) {\n        if (at < 0) return res.json({ status: 'not in it', group: g });\n        g.projects.splice(at, 1);\n    } else if (at >= 0) {\n        // Already there: keep the row, refresh the name, because a project gets renamed and the\n        // group should say what it is called now rather than what it was called when it was added.\n        if (b.projectName) g.projects[at].name = ('' + b.projectName).slice(0, 120);\n        writeGroup(g);\n        return res.json({ status: 'already in it', group: g });\n    } else {\n        if (g.projects.length >= GROUP_PROJECTS_MAX) {\n            return res.status(400).json({ error: g.name + ' holds as many projects as it can.' });\n        }\n        g.projects.push({\n            path: pth,\n            name: ('' + (b.projectName || '')).slice(0, 120),\n            owner: ('' + (b.owner || who || '')).toLowerCase(),\n            at: new Date().toISOString(),\n            by: who\n        });\n    }\n    writeGroup(g);\n    console.log('[groups] ' + who + ' ' + (b.remove ? 'took a project out of ' : 'put a project in ')\n        + g.slug);\n    return res.json({ status: b.remove ? 'removed' : 'added', group: g });\n});\n\n// ONLY WHOEVER MADE IT. A member removing a group removes it for everybody, and frees the name\n// for somebody else to take.\napp.post(['/groups/delete', '/api/groups/delete'], (req: any, res: any) => {\n    const who = callerEmail(req);\n    const b = req.body || {};\n    const slug = groupSlug('' + (b.slug || b.name || ''));\n    const g = readGroup(slug);\n    if (!g) return res.json({ status: 'gone' });\n    if (('' + (g.createdBy || '')).toLowerCase() !== who) {\n        return res.status(403).json({\n            error: g.name + ' was made by ' + (g.createdBy || 'somebody else')\n                + ', and only they can delete it. Anybody in it can leave it instead.'\n        });\n    }\n    try { fs.unlinkSync(groupFile(slug)); } catch (e) { }\n    console.log('[groups] ' + who + ' deleted ' + slug);\n    return res.json({ status: 'deleted', slug: slug });\n});\n"

# Put before the /subscription route, which both files have and which is past everything these
# call.
IDX_ANCHOR_JS = "app.post('/subscription'"
IDX_ANCHOR_TS = "app.post('/subscription'"


def say(m):
    print('  ' + m)


def die(m):
    print('  ' + m)
    sys.exit(1)


def parses(path_, text):
    tmp = path_ + '.groups-check.js'
    open(tmp, 'w', encoding='utf-8', newline='').write(text)
    try:
        r = subprocess.run(['node', '--check', tmp], capture_output=True, text=True)
        if r.returncode != 0:
            say((r.stderr or r.stdout).strip())
            return False
    except FileNotFoundError:
        say('node is not on PATH, so the result could not be checked before writing.')
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass
    return True


def patch(path_, block, anchor, is_js):
    raw = open(path_, encoding='utf-8', newline='').read()
    crlf = '\r\n' in raw
    s = raw.replace('\r\n', '\n')

    if MARK_A in s:
        say(os.path.basename(path_) + ' already has it; left alone.')
        return False

    # EVERY REASON TO REFUSE, BEFORE ANYTHING IS WRITTEN. A half-applied patch is a server that
    # declares routes it cannot serve, and the last one of these left a box half-patched under a
    # message saying nothing had changed.
    if 'function callerEmail' not in s:
        die(os.path.basename(path_) + ' has no callerEmail(), which these routes read the caller'
            ' from. Run install-session-identity.py first. Nothing was changed.')
    if 'const configPath' not in s and 'configPath =' not in s:
        die(os.path.basename(path_) + ' has no configPath, which these write under.'
            ' Nothing was changed.')
    if anchor not in s:
        die(os.path.basename(path_) + " has no app.post('/subscription'), so there is nowhere"
            ' known to put these. Nothing was changed.')

    s = s.replace(anchor, MARK_A + '\n' + block.rstrip('\n') + '\n' + MARK_B + '\n\n' + anchor, 1)
    out = s.replace('\n', '\r\n') if crlf else s

    if is_js and not parses(path_, out):
        die('The patched ' + path_ + ' does not parse, so it was NOT written.')

    shutil.copy2(path_, path_ + '.before-groups-' + time.strftime('%Y%m%d%H%M%S'))
    open(path_, 'w', encoding='utf-8', newline='').write(out)
    say('patched ' + os.path.basename(path_) + ' (previous copy kept beside it)')
    return True


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else '/opt/baja-server'
    dist = os.path.join(root, 'dist', 'index.js')
    src = os.path.join(root, 'src', 'index.ts')
    if not os.path.isfile(dist):
        die('there is no dist/index.js in ' + root + '. Give the path to the server directory.')
    say('Groups that are global, in ' + root)

    did = patch(dist, JS_BLOCK, IDX_ANCHOR_JS, True)
    if os.path.isfile(src):
        did = patch(src, TS_BLOCK, IDX_ANCHOR_TS, False) or did
    else:
        say('no src/index.ts here, so only the compiled file was patched.')

    if did:
        say('')
        say('Restart the server, then check it:')
        say('  sudo systemctl restart baja-server')
        say('  curl -s "localhost:8080/groups?user=you@example.com"')
        say('')
        say('Groups live in <configPath>/groups/<slug>.json, one file per group, which is what')
        say('makes a name unique. The screens bring across anything that was in the old')
        say('per-person file the first time somebody opens them.')
    else:
        say('')
        say('Nothing to do: it was already installed.')


if __name__ == '__main__':
    main()

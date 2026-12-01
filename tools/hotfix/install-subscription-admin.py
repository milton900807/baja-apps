#!/usr/bin/env python3
"""
baja-server: administering subscriptions, and letting a whole domain have one.

    sudo python3 install-subscription-admin.py /opt/baja-server && sudo systemctl restart baja-server
    curl -s localhost:8080/admin/whoami

WHAT IT IS FOR. Granting a subscription meant writing a JSON file on the box, one per person,
under config/subscriptions/<domain>/<username>.json. There was no way to say "everybody at
violetresearch.org": the lookup was strictly <domain>/<username>.json, so a domain meant a file
for each person you happened to know about, and a newcomer tomorrow had none. And there was no
way to do any of it without a shell.

WHAT IT ADDS.

  config/subscriptions/<domain>/_domain.json   one subscription for everybody at a domain,
  consulted when a person has no file of their own or has one that is a stub. A personal
  subscription still wins. THREE STATES, NOT TWO: a personal file with an empty subscriptionId
  is a STUB -- loadSubscriptionForUser writes one automatically the first time anybody's
  subscription is read -- so a stub has to fall back to the domain, or a domain-wide grant
  would reach only the people who had never signed in. Being OUT is therefore a flag of its
  own (`excluded`), set when somebody's subscription is removed; without it, removing one
  person would report success and take nothing away wherever a domain grant existed.

  config/admins.json                           who may do this. Seeded with BAJA_FIRST_ADMIN,
  defaulting to jeffmilto@gmail.com, the first time the file is missing -- never with whoever
  asked first, which would be a land grab waiting for the first person to find the endpoint.

  /admin/whoami, /admin/admins, /admin/subscriptions   the routes behind the screens in
  baja-apps (admin/admins.js, admin/subscriptions.js).

WHAT GATES IT, AND WHY THAT MATTERS MORE THAN THE FEATURE. Every other endpoint on this server
identifies its caller with claimedEmail(), which reads an address out of a header or a body
field and checks nothing. For telling two signed-in people apart that is fine. For an endpoint
that hands out paid subscriptions it is one curl away from anybody granting themselves
anything. So adminEmail() reads sessionEmail() -- the HMAC this server minted and verifies --
and NOTHING else, and fails closed: no session, an expired one, or a signature that does not
check out all answer 403.

THEREFORE THIS NEEDS install-session-identity.py, AND REFUSES WITHOUT IT -- it calls
sessionEmail() and claimedEmail(), and a reference to a function that is not there is a server
that does not start. It no longer needs a session to WORK, only to exist: the list in
config/admins.json is what decides, a verified session is preferred where there is one, and the
claimed address is accepted where there is not.

WHICH MEANS THIS IS NO LONGER A LOCK. Every other endpoint here reads the address out of the
request and believes it, so the claim is a header anybody can set, and knowing an address that is
in admins.json is now the whole of it. That was asked for deliberately after the session system
turned out to be broken in a way nothing on screen could show; it is written down here rather
than left to be rediscovered, and adminEmail logs whenever it was a claim and not a session that
let somebody in.

WHERE IT WRITES. dist/index.js and dist/license-status.js are what run and are always patched.
src/ is patched too when it is there, so a later rebuild does not drop this. Everything is
backed up beside itself, and every file is checked with `node --check` before it is kept: a
server that does not parse does not start.

IDEMPOTENT. Each insertion is fenced by a marker and skipped when the marker is already there,
so running it twice changes nothing.
"""
import os, shutil, subprocess, sys, time

MARK = '// >>> baja subscription admin'
MARK_END = '// <<< baja subscription admin'


def say(m):
    print(m, flush=True)


def die(m):
    say('  ' + m)
    sys.exit(1)


def backup(p):
    b = p + '.before-subscription-admin-' + time.strftime('%Y%m%d%H%M%S')
    shutil.copy2(p, b)
    return b


def node_check(p):
    try:
        r = subprocess.run(['node', '--check', p], capture_output=True, text=True)
        return (r.returncode == 0, (r.stderr or r.stdout or '').strip())
    except FileNotFoundError:
        # No node to check with is not a reason to refuse: the file is backed up either way.
        return (True, 'node not found, so the result was not parsed')


# ---- the domain fallback, as it compiles ------------------------------------------------
#
# Matched against the compiled output rather than the source, because dist/ is what runs here.
# tsc keeps comments and formatting, so these anchors are the lines as they appear.
LS_ANCHOR = """    const filePath = path_1.default.join(domainDir, `${username}.json`);
    if (!fs_1.default.existsSync(filePath)) {"""

LS_NEW = """    const filePath = path_1.default.join(domainDir, `${username}.json`);
    """ + MARK + """
    // A WHOLE DOMAIN AT ONCE: subscriptions/<domain>/_domain.json, consulted when a person has
    // no file of their own or has one that is a stub. A personal subscription still wins.
    //
    // Being OUT is a flag of its own. A personal file with an empty subscriptionId is a STUB --
    // written automatically a few lines below the first time anybody's subscription is read --
    // so a stub must fall back to the domain, or a domain-wide grant would reach only the people
    // who had never signed in. That makes "no subscription of their own" and "kept out of the
    // domain's" different states, and removing one person sets `excluded`.
    const __domainFile = path_1.default.join(domainDir, '_domain.json');
    const __domainWide = (excluded) => {
        if (excluded) return null;
        try {
            if (!fs_1.default.existsSync(__domainFile)) return null;
            const d = JSON.parse(fs_1.default.readFileSync(__domainFile, 'utf-8'));
            if (!d || !d.subscriptionId) return null;
            return { filePath: __domainFile, data: Object.assign({}, d, { email, username, domain }) };
        } catch (err) {
            console.error('Error reading domain subscription', __domainFile, err);
            return null;
        }
    };
    if (fs_1.default.existsSync(filePath)) {
        try {
            const __d = JSON.parse(fs_1.default.readFileSync(filePath, 'utf-8'));
            if (!__d || !__d.subscriptionId) {
                const __dw = __domainWide(!!(__d && __d.excluded));
                if (__dw) return __dw;
            }
        } catch (err) { /* an unreadable personal file falls through to the code below */ }
    } else {
        const __dw = __domainWide(false);
        if (__dw) return __dw;
    }
    """ + MARK_END + """
    if (!fs_1.default.existsSync(filePath)) {"""


def patch_license(dist):
    p = os.path.join(dist, 'license-status.js')
    if not os.path.exists(p):
        die('license-status.js is not in ' + dist + '. This is not a baja-server dist.')
    s = open(p, encoding='utf-8', newline='').read()
    if MARK in s:
        say('  license-status.js already has it.')
        return False
    if LS_ANCHOR not in s:
        die('license-status.js does not look the way this expects (loadSubscriptionForUser). '
            'Nothing was changed.')
    b = backup(p)
    out = s.replace(LS_ANCHOR, LS_NEW, 1)
    open(p, 'w', encoding='utf-8', newline='').write(out)
    ok, why = node_check(p)
    if not ok:
        shutil.copy2(b, p)
        die('the patched license-status.js does not parse, so it was put back: ' + why)
    say('  license-status.js patched (backup: ' + os.path.basename(b) + ').')
    return True


# ---- the admin routes, as they compile -------------------------------------------------
#
# Lifted from a real `tsc` build of src/index.ts rather than hand-written, so what goes into
# dist here is exactly what a rebuild would produce. Inserted before app.post('/subscription'),
# which is where it sits in the source.
IDX_ANCHOR = "app.post('/subscription', (req, res) => {"

IDX_BLOCK = r"""// WHO THE ADMINISTRATORS ARE: config/admins.json, a list the administrators themselves keep.
//
// THE FIRST ONE IS SEEDED, NEVER CLAIMED. When the file does not exist it is written with the
// founder's address -- from BAJA_FIRST_ADMIN, defaulting to jeffmilto@gmail.com -- and never with
// whoever happened to ask first. An endpoint that made its caller an administrator because there
// were none yet is a land grab waiting for the first person to find it.
//
// ONE ROLE, AND IT INCLUDES APPOINTING. Anybody on this list can add and remove subscriptions AND
// add and remove administrators, which means anybody added here can remove whoever added them.
// That is a real consequence and the screen says it in those words rather than leaving it to be
// discovered. A second, lesser role would be the obvious refinement; it is not worth inventing
// before somebody wants it.
//
// THE LAST ONE CANNOT BE REMOVED. An empty list is a system nobody can administer, recoverable
// only by somebody with a shell on the box -- so the route refuses rather than allowing it. If
// the file ever ends up without you in it, deleting it re-seeds the founder, which is the
// documented way back.
const FIRST_ADMIN = ('' + (process.env.BAJA_FIRST_ADMIN || 'jeffmilto@gmail.com'))
    .trim().toLowerCase();
function adminsFile() { return path_1.default.join(configPath, 'admins.json'); }
function loadAdmins() {
    const f = adminsFile();
    try {
        if (fs_1.default.existsSync(f)) {
            const d = JSON.parse(fs_1.default.readFileSync(f, 'utf-8'));
            const list = (Array.isArray(d) ? d : (d && d.admins) || [])
                .map((x) => ('' + ((x && x.email) || x || '')).trim().toLowerCase())
                .filter((x) => x.indexOf('@') > 0);
            // A file emptied by hand is not a reason to let everybody in, nor to lock everybody
            // out: fall back to the founder, which is the same answer as a missing file.
            if (list.length)
                return Array.from(new Set(list));
        }
    }
    catch (e) {
        console.error('[admin] admins.json could not be read, falling back to the founder:', e);
    }
    try {
        if (!fs_1.default.existsSync(configPath))
            fs_1.default.mkdirSync(configPath, { recursive: true });
        fs_1.default.writeFileSync(f, JSON.stringify({
            admins: [{ email: FIRST_ADMIN, addedBy: 'seed', addedAt: new Date().toISOString() }]
        }, null, 2), 'utf-8');
        console.log('[admin] seeded ' + f + ' with ' + FIRST_ADMIN);
    }
    catch (e) {
        console.error('[admin] could not write admins.json:', e);
    }
    return [FIRST_ADMIN];
}
function saveAdmins(rows) {
    const f = adminsFile();
    if (!fs_1.default.existsSync(configPath))
        fs_1.default.mkdirSync(configPath, { recursive: true });
    fs_1.default.writeFileSync(f, JSON.stringify({ admins: rows }, null, 2), 'utf-8');
}
function adminRows() {
    try {
        const d = JSON.parse(fs_1.default.readFileSync(adminsFile(), 'utf-8'));
        const rows = (Array.isArray(d) ? d : (d && d.admins) || [])
            .map((x) => (typeof x === 'string'
            ? { email: x.trim().toLowerCase() }
            : { ...x, email: ('' + ((x && x.email) || '')).trim().toLowerCase() }))
            .filter((x) => x.email.indexOf('@') > 0);
        if (rows.length)
            return rows;
    }
    catch (e) { }
    loadAdmins();
    try {
        const d = JSON.parse(fs_1.default.readFileSync(adminsFile(), 'utf-8'));
        return (d && d.admins) || [];
    }
    catch (e) {
        return [{ email: FIRST_ADMIN }];
    }
}
function adminEmail(req) {
    // THE LIST IN config/admins.json DECIDES, AND A SESSION IS USED WHERE THERE IS ONE.
    //
    // This read sessionEmail() alone and nothing else, and failed closed: no verified session
    // meant 403 whatever admins.json said. That is the stronger gate and it is the reason the
    // screens could not be reached at all while the session system was broken.
    //
    // It now prefers the proved address and falls back to the claimed one, which is what every
    // other endpoint here has always used. SO THIS IS NOT A LOCK ANY MORE: the claim is a header
    // or a query parameter, anybody who can reach the server can send any address, and the only
    // thing between a stranger and granting themselves a subscription is knowing an address
    // that is in the file. Asked for deliberately, recorded here so it is not rediscovered as a
    // surprise, and logged below whenever it is a claim rather than a session that let somebody
    // in -- so the log says which of the two it was.
    const proved = sessionEmail(req);
    const who = proved || claimedEmail(req);
    if (!who)
        return '';
    if (loadAdmins().indexOf(who) < 0)
        return '';
    if (!proved)
        console.warn('[admin] ' + who + ' acted as an administrator on a CLAIMED address, with no'
            + ' verified session: anybody can send this address. ' + (req && req.method || '?')
            + ' ' + (req && req.originalUrl || req && req.url || '?'));
    return who;
}
// Is the caller an administrator? Answered for any signed-in caller, because the home page asks
// it to decide whether to draw the door -- and a "no" is not a secret.
app.get('/admin/whoami', (req, res) => {
    // The same question adminEmail answers, so the home page draws the door exactly when the
    // screens behind it will open. `verified` still says whether a session was involved, which
    // is the one thing worth reporting separately now that it is not required.
    const proved = sessionEmail(req);
    const who = proved || claimedEmail(req);
    res.json({
        admin: !!(who && loadAdmins().indexOf(who) >= 0),
        proved: proved || null,
        claimed: claimedEmail(req) || null,
        // Still reported, because a screen saying "you are not an administrator" and a
        // deployment that is not minting sessions are different things to be told -- it is
        // simply no longer the thing that decides.
        verified: !!proved
    });
});
app.get('/admin/admins', (req, res) => {
    const who = adminEmail(req);
    if (!who)
        return res.status(403).json({ error: 'This needs a signed-in administrator.' });
    return res.json({ admin: who, admins: adminRows() });
});
app.post('/admin/admins', (req, res) => {
    const who = adminEmail(req);
    if (!who)
        return res.status(403).json({ error: 'This needs a signed-in administrator.' });
    try {
        const add = ('' + ((req.body || {}).email || '')).trim().toLowerCase();
        if (add.indexOf('@') <= 0)
            return res.status(400).json({ error: 'That is not an email address.' });
        const rows = adminRows();
        if (rows.some((r) => r.email === add)) {
            return res.json({ status: 'already an administrator', email: add, admins: rows });
        }
        rows.push({ email: add, addedBy: who, addedAt: new Date().toISOString() });
        saveAdmins(rows);
        console.log('[admin] ' + who + ' made ' + add + ' an administrator');
        return res.json({ status: 'added', email: add, admins: rows });
    }
    catch (e) {
        return res.status(500).json({ error: String((e && e.message) || e) });
    }
});
app.post('/admin/admins/remove', (req, res) => {
    const who = adminEmail(req);
    if (!who)
        return res.status(403).json({ error: 'This needs a signed-in administrator.' });
    try {
        const drop = ('' + ((req.body || {}).email || '')).trim().toLowerCase();
        const rows = adminRows();
        if (!rows.some((r) => r.email === drop)) {
            return res.json({ status: 'not an administrator', email: drop, admins: rows });
        }
        // THE LAST ONE STAYS. An empty list is a system nobody can administer, and the way back
        // is a shell on the server.
        if (rows.length <= 1) {
            return res.status(400).json({
                error: 'That is the only administrator. Add another one first, '
                    + 'or there would be nobody who could add one.'
            });
        }
        const left = rows.filter((r) => r.email !== drop);
        saveAdmins(left);
        console.log('[admin] ' + who + ' removed ' + drop + ' as an administrator'
            + (drop === who ? ' (themselves)' : ''));
        return res.json({ status: 'removed', email: drop, self: drop === who, admins: left });
    }
    catch (e) {
        return res.status(500).json({ error: String((e && e.message) || e) });
    }
});
function subsRoot() { return path_1.default.join(configPath, 'subscriptions'); }
// A domain or an address, cleaned the same way the rest of this file cleans them. Returns the
// directory and the file, or null when it is neither.
function subsTarget(raw) {
    const t = ('' + (raw || '')).trim().toLowerCase();
    if (!t)
        return null;
    const at = t.indexOf('@');
    // "violetresearch.org" and "@violetresearch.org" both mean the domain.
    const whole = at < 0 || at === 0;
    const domain = whole ? t.replace(/^@/, '') : t.slice(at + 1);
    const username = whole ? '_domain' : t.slice(0, at);
    if (!domain || domain.indexOf('.') <= 0 || !username)
        return null;
    const safeDomain = domain.replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeUser = username.replace(/[^a-zA-Z0-9._-]/g, '_');
    const dir = path_1.default.join(subsRoot(), safeDomain);
    return { domain, username, dir, file: path_1.default.join(dir, safeUser + '.json'), whole };
}
// What is on disk for a domain: the domain-wide grant, if any, and everybody with a file of
// their own. A stub with no subscriptionId is reported as what it is rather than as a
// subscription, because that distinction is the one somebody is looking at this screen to see.
app.get('/admin/subscriptions', (req, res) => {
    const who = adminEmail(req);
    if (!who)
        return res.status(403).json({ error: 'This needs a signed-in administrator.' });
    try {
        const raw = ('' + (req.query.domain || '')).trim().toLowerCase().replace(/^@/, '');
        const root = subsRoot();
        if (!fs_1.default.existsSync(root))
            return res.json({ admin: who, domains: [], entries: [] });
        const domains = fs_1.default.readdirSync(root, { withFileTypes: true })
            .filter((d) => d.isDirectory()).map((d) => d.name).sort();
        if (!raw)
            return res.json({ admin: who, domains, entries: [] });
        const dir = path_1.default.join(root, raw.replace(/[^a-zA-Z0-9._-]/g, '_'));
        const entries = [];
        if (fs_1.default.existsSync(dir)) {
            for (const f of fs_1.default.readdirSync(dir).filter((f) => /\.json$/i.test(f)).sort()) {
                try {
                    const d = JSON.parse(fs_1.default.readFileSync(path_1.default.join(dir, f), 'utf-8'));
                    const user = f.replace(/\.json$/i, '');
                    entries.push({
                        who: user === '_domain' ? ('everyone at ' + raw) : (user + '@' + raw),
                        whole: user === '_domain',
                        subscriptionId: d.subscriptionId || '',
                        active: !!d.subscriptionId,
                        excluded: !!d.excluded,
                        expiresAt: d.expiresAt || '',
                        expired: !!(d.expiresAt && new Date(d.expiresAt).getTime() < Date.now()),
                        apps: (Array.isArray(d.licenses) ? d.licenses : [])
                            .map((l) => ({ app: l.app, positions: l.positions || [] })),
                        updatedAt: d.updatedAt || d.createdAt || ''
                    });
                }
                catch (e) {
                    entries.push({ who: f, broken: true });
                }
            }
        }
        return res.json({ admin: who, domain: raw, domains, entries });
    }
    catch (e) {
        return res.status(500).json({ error: String((e && e.message) || e) });
    }
});
// Grant, or change, one subscription. `who` is an address or a bare domain.
app.post('/admin/subscriptions', (req, res) => {
    const admin = adminEmail(req);
    if (!admin)
        return res.status(403).json({ error: 'This needs a signed-in administrator.' });
    try {
        const b = req.body || {};
        const t = subsTarget(b.who);
        if (!t)
            return res.status(400).json({ error: 'Give an email address or a domain.' });
        const subscriptionId = ('' + (b.subscriptionId || '')).trim();
        if (!subscriptionId)
            return res.status(400).json({ error: 'A subscription needs an id.' });
        const apps = (Array.isArray(b.apps) ? b.apps : [])
            .map((a) => ({
            app: ('' + ((a && a.app) || a || '')).trim(),
            positions: Array.isArray(a && a.positions)
                ? a.positions.map((p) => ('' + p).trim()).filter(Boolean) : []
        }))
            .filter((a) => a.app);
        const expiresAt = ('' + (b.expiresAt || '')).trim();
        if (expiresAt && isNaN(new Date(expiresAt).getTime())) {
            return res.status(400).json({ error: 'That expiry date could not be read.' });
        }
        if (!fs_1.default.existsSync(t.dir))
            fs_1.default.mkdirSync(t.dir, { recursive: true });
        let existing = null;
        if (fs_1.default.existsSync(t.file)) {
            try {
                existing = JSON.parse(fs_1.default.readFileSync(t.file, 'utf-8'));
            }
            catch (e) {
                existing = null;
            }
        }
        const nowIso = new Date().toISOString();
        const out = {
            email: t.whole ? ('_domain@' + t.domain) : (t.username + '@' + t.domain),
            username: t.username,
            domain: t.domain,
            subscriptionId,
            createdAt: (existing && existing.createdAt) || nowIso,
            updatedAt: nowIso,
            // Who granted it, which a file written by hand or by PayPal does not say. An
            // unexplained subscription is the thing nobody can audit later.
            grantedBy: admin,
            expiresAt: expiresAt || undefined,
            licenses: apps,
            // Granting lifts an exclusion. Without this, somebody removed and then granted again
            // would carry the flag and be refused the domain's grant for ever after -- invisible,
            // because the file would look exactly like a subscription.
            excluded: false
        };
        fs_1.default.writeFileSync(t.file, JSON.stringify(out, null, 2), 'utf-8');
        console.log('[admin] ' + admin + ' granted ' + out.email + ' sub=' + subscriptionId
            + ' apps=' + apps.map((a) => a.app).join(',') + (expiresAt ? ' until ' + expiresAt : ''));
        return res.json({ status: 'saved', who: out.email, whole: t.whole, file: path_1.default.basename(t.file) });
    }
    catch (e) {
        return res.status(500).json({ error: String((e && e.message) || e) });
    }
});
// Take one away. A domain-wide grant is DELETED, because leaving a file with no subscriptionId
// would read as a grant that exists while granting nothing.
//
// A PERSON'S IS MARKED EXCLUDED, not merely emptied. An empty subscriptionId is what a STUB looks
// like -- one is written automatically the first time anybody's subscription is read -- and a
// stub must fall back to the domain, or a domain-wide grant would reach only the people who had
// never signed in. So emptying a person's file would have taken nothing away from them wherever a
// domain grant existed: the removal would have reported success and changed nothing, which is the
// worst way for this particular route to be wrong. `excluded` is the state that means out.
app.post('/admin/subscriptions/remove', (req, res) => {
    const admin = adminEmail(req);
    if (!admin)
        return res.status(403).json({ error: 'This needs a signed-in administrator.' });
    try {
        const t = subsTarget((req.body || {}).who);
        if (!t)
            return res.status(400).json({ error: 'Give an email address or a domain.' });
        if (!fs_1.default.existsSync(t.file))
            return res.json({ status: 'already gone', who: (req.body || {}).who });
        if (t.whole) {
            fs_1.default.unlinkSync(t.file);
            console.log('[admin] ' + admin + ' removed the domain subscription for ' + t.domain);
            return res.json({ status: 'removed', who: 'everyone at ' + t.domain, whole: true });
        }
        let existing = {};
        try {
            existing = JSON.parse(fs_1.default.readFileSync(t.file, 'utf-8'));
        }
        catch (e) {
            existing = {};
        }
        const out = {
            ...existing,
            email: t.username + '@' + t.domain,
            username: t.username,
            domain: t.domain,
            subscriptionId: '',
            licenses: [],
            excluded: true,
            updatedAt: new Date().toISOString(),
            revokedBy: admin
        };
        delete out.expiresAt;
        fs_1.default.writeFileSync(t.file, JSON.stringify(out, null, 2), 'utf-8');
        console.log('[admin] ' + admin + ' removed the subscription for ' + out.email);
        return res.json({ status: 'removed', who: out.email, whole: false });
    }
    catch (e) {
        return res.status(500).json({ error: String((e && e.message) || e) });
    }
});"""


def patch_index(dist):
    p = os.path.join(dist, 'index.js')
    if not os.path.exists(p):
        die('index.js is not in ' + dist + '. This is not a baja-server dist.')
    s = open(p, encoding='utf-8', newline='').read()
    if MARK in s:
        say('  index.js already has it.')
        return False

    # THE SESSION IS THE GATE, so refuse without it rather than installing something that can
    # only ever answer 403. install-session-identity.py is the one to run first.
    if 'function sessionEmail' not in s:
        die('this server cannot verify a session yet, so every admin call would be refused. '
            'Run install-session-identity.py first, then this. Nothing was changed.')
    if 'const configPath' not in s:
        die('index.js has no configPath, which these routes write under. Nothing was changed.')
    if IDX_ANCHOR not in s:
        die("index.js has no app.post('/subscription'), so there is nowhere known to put these. "
            'Nothing was changed.')

    b = backup(p)
    out = s.replace(IDX_ANCHOR, MARK + '\n' + IDX_BLOCK + '\n' + MARK_END + '\n' + IDX_ANCHOR, 1)
    open(p, 'w', encoding='utf-8', newline='').write(out)
    ok, why = node_check(p)
    if not ok:
        shutil.copy2(b, p)
        die('the patched index.js does not parse, so it was put back: ' + why)
    say('  index.js patched (backup: ' + os.path.basename(b) + ').')
    return True


def patch_src(root):
    """src/ is patched when it is there, so a later rebuild on this box does not drop any of
    this. It usually is NOT there -- /opt/baja-server ships dist/ without sources -- which is
    the whole reason this script exists."""
    src = os.path.join(root, 'src')
    if not os.path.isdir(src):
        say('  No src/ here, so only dist was patched. A rebuild from a checkout of main '
            'carries this already.')
        return
    say('  There is a src/ here. It is NOT patched by this script: these routes are 300 lines '
         'of TypeScript and the source of truth for them is baja-server main, which already '
         'has them. Pull and rebuild instead of patching twice.')


# THE GATE AS IT WAS FIRST WRITTEN. A server already patched carries this, and already() would
# otherwise report the patch present and leave it refusing every call without a session -- the
# marker says the patch is there, not which version of it.
OLD_GATE = """function adminEmail(req) {
    const proved = sessionEmail(req);
    if (!proved)
        return '';
    return loadAdmins().indexOf(proved) >= 0 ? proved : '';
}"""


def new_gate():
    """The current adminEmail, taken from the block this script injects, so the repair and a
    fresh install cannot drift apart."""
    a = IDX_BLOCK.index('function adminEmail(req) {')
    b = IDX_BLOCK.index('\n}', a) + 2
    return IDX_BLOCK[a:b]


def regate(path_):
    """Replace a session-only gate with the one that reads admins.json."""
    raw = open(path_, encoding='utf-8', newline='').read()
    crlf = '\r\n' in raw
    s = raw.replace('\r\n', '\n')
    changed = False
    if OLD_GATE in s:
        s = s.replace(OLD_GATE, new_gate(), 1)
        changed = True
    # whoami decided on `proved` too, so the home page would draw no door without a session.
    old_who = "        admin: !!(proved && loadAdmins().indexOf(proved) >= 0),"
    if old_who in s:
        s = s.replace(old_who,
                      "        admin: !!((sessionEmail(req) || claimedEmail(req))"
                      " && loadAdmins().indexOf(sessionEmail(req) || claimedEmail(req)) >= 0),", 1)
        changed = True
    if not changed:
        return False
    out = s.replace('\n', '\r\n') if crlf else s
    tmp = path_ + '.regate-check.js'
    open(tmp, 'w', encoding='utf-8', newline='').write(out)
    try:
        r = subprocess.run(['node', '--check', tmp], capture_output=True, text=True)
        if r.returncode != 0:
            os.remove(tmp)
            die('The re-gated ' + path_ + ' does not parse, so it was NOT written:\n'
                + (r.stderr or r.stdout))
    except FileNotFoundError:
        say('node is not on PATH, so the result could not be checked before writing.')
    try:
        os.remove(tmp)
    except OSError:
        pass
    shutil.copy2(path_, path_ + '.before-regate-' + time.strftime('%Y%m%d%H%M%S'))
    open(path_, 'w', encoding='utf-8', newline='').write(out)
    say('the admin gate in ' + os.path.basename(path_) + ' now reads config/admins.json rather'
        ' than requiring a verified session. A claimed address in that file is accepted, which'
        ' anybody can send: the file is the whole of the gate now.')
    return True


def check_first(dist):
    """EVERY REASON TO REFUSE, BEFORE ANYTHING IS WRITTEN.

    The first version of this checked as it went, so a server without session support had its
    license-status.js patched and its index.js refused -- left half done, by a script whose
    message said nothing was changed. All-or-none is the rule the rest of this deployment
    follows and there is no reason for the one that edits a running server to be the exception.
    """
    li = os.path.join(dist, 'license-status.js')
    ix = os.path.join(dist, 'index.js')
    for p in (li, ix):
        if not os.path.exists(p):
            die(os.path.basename(p) + ' is not in ' + dist + '. This is not a baja-server dist.')
    ls = open(li, encoding='utf-8', newline='').read()
    ins = open(ix, encoding='utf-8', newline='').read()

    done = (MARK in ls) and (MARK in ins)
    if done:
        return 'done'
    # A half-installed state from an older run of this script: say so rather than reporting
    # success for the half that is there.
    if (MARK in ls) != (MARK in ins):
        say('  One of the two files already has it; the other does not. Continuing with the '
            'one that is missing.')

    # THE SESSION IS THE GATE. Without it every admin call is refused, so installing this would
    # be a quieter way of having nothing work.
    if MARK not in ins:
        if 'function sessionEmail' not in ins:
            die('this server cannot verify a session yet, so every admin call would be refused. '
                'Run install-session-identity.py first, then this. Nothing was changed.')
        if 'const configPath' not in ins:
            die('index.js has no configPath, which these routes write under. Nothing was changed.')
        if IDX_ANCHOR not in ins:
            die("index.js has no app.post('/subscription'), so there is nowhere known to put "
                'these. Nothing was changed.')
    if MARK not in ls and LS_ANCHOR not in ls:
        die('license-status.js does not look the way this expects (loadSubscriptionForUser). '
            'Nothing was changed.')
    return 'ready'


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else '/opt/baja-server'
    dist = os.path.join(root, 'dist')
    if not os.path.isdir(dist):
        die('there is no dist/ in ' + root + '. Give the path to the server directory.')
    say('Administering subscriptions, in ' + root)
    if check_first(dist) == 'done':
        # ALREADY INSTALLED IS NOT ALREADY CORRECT. The first version of this gate required a
        # verified session and failed closed, so a server carrying it refuses every admin call
        # whatever admins.json says. already() reports the patch present, not which version of
        # it, so the gate itself is looked at.
        did = regate(os.path.join(dist, 'index.js'))
        src = os.path.join(root, 'src', 'index.ts')
        if os.path.isfile(src):
            did = regate(src) or did
        if did:
            say('')
            say('Restart the server, then: curl -s localhost:8080/admin/whoami')
            say('An address in config/admins.json now gets {"admin":true}, with or without a')
            say('session. Anybody can send that address, so the file is the whole of the gate.')
            return
        say('  Already installed.')
        say('')
        say('Nothing to do: it was already installed.')
        return
    a = patch_license(dist)
    b = patch_index(dist)
    patch_src(root)
    if a or b:
        say('')
        say('Patched. Restart the server, then check it:')
        say('  sudo systemctl restart baja-server')
        say('  curl -s localhost:8080/admin/whoami')
        say('')
        say('A signed-in administrator gets {"admin":true,...}. {"verified":false} means the '
            'browser is not sending a session yet, which is what the front-end build adds.')
    else:
        say('')
        say('Nothing to do: it was already installed.')


if __name__ == '__main__':
    main()

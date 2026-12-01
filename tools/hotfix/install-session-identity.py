#!/usr/bin/env python3
"""
baja-server: the server learns who is calling.

    sudo python3 install-session-identity.py /opt/baja-server && sudo systemctl restart baja-server
    curl -s localhost:8080/session/whoami

WHAT IT IS FOR. Every endpoint on this server takes the caller's address out of the request
and believes it -- claimedEmail is named for what it does -- and /save-user-data picks which
account's folder to write into from req.body.user. So anyone willing to edit a request can
read or write in any account's files. That is a documented posture rather than an oversight,
but it means any permission system layered on top of it is a lock fitted to an open door.

WHAT IT DOES. /oidc/token is the one moment the address is trustworthy: this server sends the
authorization code and its own client secret to the provider's token endpoint over TLS, and
the id_token comes back in that response, from Google or Apple rather than from whoever is
holding the browser. The address is verified ONCE there, by where it came from, and is then
carried in a token this server signs with HMAC-SHA256. No JWKS fetch, no per-provider
signature check, and no new npm package -- which matters, because this installer patches a
compiled file and cannot install one.

NOTHING IS ENFORCED. This mints the token, verifies it, adds /session/whoami, and logs a line
whenever a verified session disagrees with the claimed address. Authorization still goes by
the claim, exactly as before, so no client is locked out by a token it is not yet sending.
Enforcement is a later change, once those lines have gone quiet.

A BEARER TOKEN RATHER THAN A COOKIE: CORS here is origin '*' with credentials true, which
browsers refuse for credentialed requests, and the API is configured on a different origin
from the app, so a cookie would never be sent. Authorization is already an allowed header.

WHERE IT WRITES. dist/index.js is what runs and is always patched. src/index.ts is patched as
well when it is there, so a later rebuild on this box does not drop it. Both are backed up
beside themselves, and dist is checked with `node --check` before it is kept: a server that
does not parse does not start.
"""
import os, re, shutil, subprocess, sys, time

MARK_A = '// >>> baja session identity'
MARK_B = '// <<< baja session identity'

TS_BLOCK = "const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;\n\n// The signing key. From the environment when it is set; otherwise generated once and kept in\n// a file, because a key that changed on every restart would sign everybody out on every\n// deploy -- which would read as the session system being broken rather than as a restart.\nlet __sessionKey: Buffer | null = null;\nfunction sessionKey(): Buffer {\n    if (__sessionKey) return __sessionKey;\n    const fromEnv = ('' + (process.env.BAJA_SESSION_SECRET || '')).trim();\n    if (fromEnv) { __sessionKey = Buffer.from(fromEnv, 'utf8'); return __sessionKey; }\n    try {\n        const keyFile = ('' + (process.env.BAJA_SESSION_KEY_FILE || '')).trim()\n            || require('path').join(__dirname, '..', '.baja-session-key');\n        if (fs.existsSync(keyFile)) {\n            const raw = ('' + fs.readFileSync(keyFile, 'utf8')).trim();\n            if (raw.length >= 32) { __sessionKey = Buffer.from(raw, 'utf8'); return __sessionKey; }\n        }\n        const made = require('crypto').randomBytes(48).toString('base64url');\n        fs.writeFileSync(keyFile, made, { mode: 0o600 });\n        try { fs.chmodSync(keyFile, 0o600); } catch { }\n        console.log('[session] generated a signing key at ' + keyFile\n            + ' (set BAJA_SESSION_SECRET to control it)');\n        __sessionKey = Buffer.from(made, 'utf8');\n        return __sessionKey;\n    } catch (e) {\n        // A key that cannot be persisted is still better than no sessions at all; it just\n        // means a restart ends them. Said out loud rather than discovered later.\n        console.warn('[session] could not persist a signing key, using a per-process one: ' + e);\n        __sessionKey = require('crypto').randomBytes(48);\n        return __sessionKey;\n    }\n}\n\nfunction sessionSign(body: string): string {\n    return require('crypto').createHmac('sha256', sessionKey()).update(body).digest('base64url');\n}\n\n// email -> \"<payload>.<signature>\"\nfunction mintSession(email: string): string {\n    const who = ('' + (email || '')).trim().toLowerCase();\n    if (who.indexOf('@') <= 0) return '';\n    const now = Date.now();\n    const payload = Buffer.from(JSON.stringify({ e: who, iat: now, exp: now + SESSION_TTL_MS }), 'utf8')\n        .toString('base64url');\n    return payload + '.' + sessionSign(payload);\n}\n\n// The address a request has PROVED, or '' when it has proved nothing. Compared in constant\n// time: a signature check that returns early on the first wrong byte tells an attacker how\n// much of a guess was right.\nfunction sessionEmail(req: any): string {\n    try {\n        const raw = ('' + ((req.headers && (req.headers.authorization || req.headers['x-baja-session'])) || '')).trim();\n        const tok = raw.replace(/^Bearer\\s+/i, '').trim();\n        if (!tok || tok.indexOf('.') <= 0) return '';\n        const [payload, sig] = tok.split('.');\n        if (!payload || !sig) return '';\n        const want = Buffer.from(sessionSign(payload), 'utf8');\n        const got = Buffer.from(sig, 'utf8');\n        if (want.length !== got.length) return '';\n        if (!require('crypto').timingSafeEqual(want, got)) return '';\n        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));\n        if (!claims || !claims.e) return '';\n        if (!(+claims.exp > Date.now())) return '';\n        const who = ('' + claims.e).trim().toLowerCase();\n        return who.indexOf('@') > 0 ? who : '';\n    } catch { return ''; }\n}\n\n// What every endpoint should ask once this is enforced: the proved address, falling back to\n// the claimed one while the rollout is still watching rather than refusing.\nfunction callerEmail(req: any): string {\n    return sessionEmail(req) || claimedEmail(req);\n}\n\n// Is the session system actually working for this caller? Used to check a deploy without\n// reading logs, and by the client to tell a signed-in-and-proved session from a merely\n// signed-in one.\napp.get(['/session/whoami', '/api/session/whoami'], (req: any, res: any) => {\n    const proved = sessionEmail(req);\n    const claimed = claimedEmail(req);\n    res.json({\n        proved: proved || null,\n        claimed: claimed || null,\n        verified: !!proved,\n        agrees: !!proved && !!claimed && proved === claimed,\n        enforcing: false,\n    });\n});\n\n"

JS_BLOCK = "const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;\n// The signing key. From the environment when it is set; otherwise generated once and kept in\n// a file, because a key that changed on every restart would sign everybody out on every\n// deploy -- which would read as the session system being broken rather than as a restart.\nlet __sessionKey = null;\nfunction sessionKey() {\n    if (__sessionKey)\n        return __sessionKey;\n    const fromEnv = ('' + (process.env.BAJA_SESSION_SECRET || '')).trim();\n    if (fromEnv) {\n        __sessionKey = Buffer.from(fromEnv, 'utf8');\n        return __sessionKey;\n    }\n    try {\n        const keyFile = ('' + (process.env.BAJA_SESSION_KEY_FILE || '')).trim()\n            || require('path').join(__dirname, '..', '.baja-session-key');\n        if (fs.existsSync(keyFile)) {\n            const raw = ('' + fs.readFileSync(keyFile, 'utf8')).trim();\n            if (raw.length >= 32) {\n                __sessionKey = Buffer.from(raw, 'utf8');\n                return __sessionKey;\n            }\n        }\n        const made = require('crypto').randomBytes(48).toString('base64url');\n        fs.writeFileSync(keyFile, made, { mode: 0o600 });\n        try {\n            fs.chmodSync(keyFile, 0o600);\n        }\n        catch { }\n        console.log('[session] generated a signing key at ' + keyFile\n            + ' (set BAJA_SESSION_SECRET to control it)');\n        __sessionKey = Buffer.from(made, 'utf8');\n        return __sessionKey;\n    }\n    catch (e) {\n        // A key that cannot be persisted is still better than no sessions at all; it just\n        // means a restart ends them. Said out loud rather than discovered later.\n        console.warn('[session] could not persist a signing key, using a per-process one: ' + e);\n        __sessionKey = require('crypto').randomBytes(48);\n        return __sessionKey;\n    }\n}\nfunction sessionSign(body) {\n    return require('crypto').createHmac('sha256', sessionKey()).update(body).digest('base64url');\n}\n// email -> \"<payload>.<signature>\"\nfunction mintSession(email) {\n    const who = ('' + (email || '')).trim().toLowerCase();\n    if (who.indexOf('@') <= 0)\n        return '';\n    const now = Date.now();\n    const payload = Buffer.from(JSON.stringify({ e: who, iat: now, exp: now + SESSION_TTL_MS }), 'utf8')\n        .toString('base64url');\n    return payload + '.' + sessionSign(payload);\n}\n// The address a request has PROVED, or '' when it has proved nothing. Compared in constant\n// time: a signature check that returns early on the first wrong byte tells an attacker how\n// much of a guess was right.\nfunction sessionEmail(req) {\n    try {\n        const raw = ('' + ((req.headers && (req.headers.authorization || req.headers['x-baja-session'])) || '')).trim();\n        const tok = raw.replace(/^Bearer\\s+/i, '').trim();\n        if (!tok || tok.indexOf('.') <= 0)\n            return '';\n        const [payload, sig] = tok.split('.');\n        if (!payload || !sig)\n            return '';\n        const want = Buffer.from(sessionSign(payload), 'utf8');\n        const got = Buffer.from(sig, 'utf8');\n        if (want.length !== got.length)\n            return '';\n        if (!require('crypto').timingSafeEqual(want, got))\n            return '';\n        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));\n        if (!claims || !claims.e)\n            return '';\n        if (!(+claims.exp > Date.now()))\n            return '';\n        const who = ('' + claims.e).trim().toLowerCase();\n        return who.indexOf('@') > 0 ? who : '';\n    }\n    catch {\n        return '';\n    }\n}\n// What every endpoint should ask once this is enforced: the proved address, falling back to\n// the claimed one while the rollout is still watching rather than refusing.\nfunction callerEmail(req) {\n    return sessionEmail(req) || claimedEmail(req);\n}\n// Is the session system actually working for this caller? Used to check a deploy without\n// reading logs, and by the client to tell a signed-in-and-proved session from a merely\n// signed-in one.\napp.get(['/session/whoami', '/api/session/whoami'], (req, res) => {\n    const proved = sessionEmail(req);\n    const claimed = claimedEmail(req);\n    res.json({\n        proved: proved || null,\n        claimed: claimed || null,\n        verified: !!proved,\n        agrees: !!proved && !!claimed && proved === claimed,\n        enforcing: false,\n    });\n});\n"

# The anchor each insertion goes against. Found by text that both the source and the compiled
# file carry, because a line number would be wrong on the next release.
ANCHOR_FUNCS = 'function claimedEmail(req'

MINT_FIND = 'if (who)\n                clearForcedSignOut(who);'
MINT_FIND_ALT = 'if (who) clearForcedSignOut(who);'
MINT_ADD = """
            // THE SESSION IS MINTED HERE AND NOWHERE ELSE: the only point in the application
            // where the address came from the provider rather than from the client. A
            // provider that issues no id_token (GitHub, Facebook) leaves `who` empty and
            // mints nothing, so those sign-ins carry on unproved rather than pretending.
            if (who && who.indexOf('@') > 0) {
                const __t = mintSession(who);
                if (__t)
                    json.baja_session = __t;
            }"""

WATCH_FIND = 'const who = claimedEmail(req);'
WATCH_ADD = """
    // WATCHING BEFORE ENFORCING. A request carrying a proved session AND claiming a different
    // address is either a bug in a client or somebody editing requests, and there is no way to
    // tell which from here. Nothing is refused on account of it yet: a 403 today would lock out
    // every client that has not started sending the token.
    try {
        const __proved = sessionEmail(req);
        if (__proved && who && __proved !== who) {
            console.warn('[session] claim does not match the session: claimed=' + who
                + ' proved=' + __proved + ' ' + req.method + ' ' + req.path);
        }
    }
    catch (e) { }"""


def say(m):
    print('  ' + m)


def already(text):
    return MARK_A in text


def wrap(block):
    return MARK_A + '\n' + block.rstrip('\n') + '\n' + MARK_B + '\n\n'


# THE KEY FILE, AS IT WAS FIRST WRITTEN AND AS IT HAS TO BE.
#
# The first version of this patch called path.join(path.dirname(path.resolve(userData))).
# In dist/index.js there is no bare `path` -- TypeScript emits
# const path_1 = __importDefault(require("path")) -- and no bare `userData` either, so
# sessionKey() threw ReferenceError on its first line on every call. It is caught, and the
# fallback is a PER-PROCESS random key: sessions worked, looked entirely normal, and every
# one of them was invalidated by the next restart. Thirty-eight restarts in a day, each
# silently signing everybody out, with nothing on screen to say so.
#
# It is written now with require('path') and __dirname, which exist in the compiled module
# and in src/ alike, so one line is correct in both and there is no emitted identifier to
# guess at. __dirname is dist/ at runtime either way, so the key lands beside the server
# rather than inside the directory a deploy replaces.
BROKEN_KEYFILE = "const keyFile = path.join(path.dirname(path.resolve(userData)), '.baja-session-key');"
FIXED_KEYFILE = ("const keyFile = ('' + (process.env.BAJA_SESSION_KEY_FILE || '')).trim()\n"
                 "            || require('path').join(__dirname, '..', '.baja-session-key');")


def repair(path_, is_js):
    """A FILE ALREADY PATCHED WITH THE BROKEN LINE IS NOT LEFT ALONE.

    already() was the only question asked, so a server carrying the first version of this
    patch would be told it already had it and left throwing on every call -- the marker says
    the patch is present, not that it works. This repairs that one line in place.
    """
    raw = open(path_, encoding='utf-8', newline='').read()
    crlf = '\r\n' in raw
    s = raw.replace('\r\n', '\n')
    if BROKEN_KEYFILE not in s:
        return False
    s = s.replace(BROKEN_KEYFILE, FIXED_KEYFILE)
    out = s.replace('\n', '\r\n') if crlf else s
    if is_js and not parses(path_, out):
        sys.exit('The repaired ' + path_ + ' does not parse, so it was NOT written.')
    shutil.copy2(path_, path_ + '.before-keyfix-' + time.strftime('%Y%m%d%H%M%S'))
    open(path_, 'w', encoding='utf-8', newline='').write(out)
    say('repaired the signing key path in ' + os.path.basename(path_)
        + ' -- it was throwing ReferenceError and using a per-process key, so every restart '
        + 'signed everybody out. Existing sessions end once more, and then stop ending.')
    return True


def parses(path_, text):
    """A SERVER THAT DOES NOT PARSE DOES NOT START. Checked before the real file is replaced."""
    tmp = path_ + '.session-check.js'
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


def apply_to(path_, block, is_js):
    raw = open(path_, encoding='utf-8', newline='').read()
    crlf = '\r\n' in raw
    s = raw.replace('\r\n', '\n')

    if already(s):
        if repair(path_, is_js):
            return True
        say(os.path.basename(path_) + ' already has it; left alone.')
        return False

    # EVERY ANCHOR OR NOTHING. A half-applied patch is a file that declares mintSession and
    # never calls it: the server starts, sign-in looks normal, and no session is ever issued.
    # That is worse than refusing, because nothing about it looks wrong.
    if ANCHOR_FUNCS not in s:
        sys.exit(path_ + ' has no ' + ANCHOR_FUNCS + ', so this is not the file with the'
                 ' identity helpers in it. Nothing was changed.')
    mint_at = MINT_FIND if MINT_FIND in s else (MINT_FIND_ALT if MINT_FIND_ALT in s else None)
    if not mint_at:
        sys.exit(path_ + ' has no clearForcedSignOut(who) call, which is where a session is'
                 ' minted. Nothing was changed.')
    if WATCH_FIND not in s:
        sys.exit(path_ + ' has no "' + WATCH_FIND + '", which is the middleware this watches'
                 ' from. Nothing was changed.')

    s = s.replace(ANCHOR_FUNCS, wrap(block) + ANCHOR_FUNCS, 1)
    s = s.replace(mint_at, mint_at + MINT_ADD, 1)
    s = s.replace(WATCH_FIND, WATCH_FIND + WATCH_ADD, 1)

    stamp = time.strftime('%Y%m%d%H%M%S')
    shutil.copy2(path_, path_ + '.before-session-' + stamp)
    out = s.replace('\n', '\r\n') if crlf else s

    if is_js:
        # A SERVER THAT DOES NOT PARSE DOES NOT START. Checked before the real file is
        # replaced, not after.
        tmp = path_ + '.session-check.js'
        open(tmp, 'w', encoding='utf-8', newline='').write(out)
        try:
            r = subprocess.run(['node', '--check', tmp], capture_output=True, text=True)
            if r.returncode != 0:
                os.remove(tmp)
                sys.exit('The patched ' + path_ + ' does not parse, so it was NOT written:\n'
                         + (r.stderr or r.stdout))
        except FileNotFoundError:
            say('node is not on PATH, so the result could not be checked before writing.')
        try:
            os.remove(tmp)
        except OSError:
            pass

    open(path_, 'w', encoding='utf-8', newline='').write(out)
    say('patched ' + os.path.basename(path_) + ' (previous copy kept beside it)')
    return True


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else '/opt/baja-server'
    dist = os.path.join(root, 'dist', 'index.js')
    src = os.path.join(root, 'src', 'index.ts')
    if not os.path.isfile(dist):
        sys.exit('Not found: ' + dist + '  (pass the baja-server directory as the first argument)')

    print('The server learns who is calling')
    changed = apply_to(dist, JS_BLOCK, True)
    if os.path.isfile(src):
        apply_to(src, TS_BLOCK, False)
    else:
        say('no src/index.ts here, so only the compiled file was patched.')

    if changed:
        say('Restart the server, then: curl -s localhost:8080/session/whoami')
        say('Set BAJA_SESSION_SECRET to control the signing key; otherwise one is generated')
        say('and kept beside the data directory, so restarts do not sign everybody out.')
    return 0


if __name__ == '__main__':
    sys.exit(main())

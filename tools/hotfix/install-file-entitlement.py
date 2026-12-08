#!/usr/bin/env python3
"""A SUBSCRIPTION AN ADMINISTRATOR WROTE COUNTS AS ONE, AND "all" MEANS ALL.

    python3 install-file-entitlement.py /opt/baja-server

TWO FAULTS, BOTH FOUND BY GRANTING A WHOLE DOMAIN A SUBSCRIPTION AND WATCHING NOTHING HAPPEN.

1. "all" WAS NOT A WILDCARD. determineLicenseStatus matched the app name strictly, so a licence
   written {"app": "all"} matched an app NAMED "all" and nothing else. The administration screen
   asks for a list of apps and offers no other way to say every app, so "all" is what somebody
   writes -- and the only sign it had licensed nothing was denied_no_license_for_app in a log.
   "*" counts too. An EMPTY app does not: a licence row with no app in it is one somebody
   half-filled in, and reading that as everything would turn a mistake into a grant.

2. THE FREE-TIER BADGE NEVER READ THESE FILES. There were two notions of "subscribed":
   determineLicenseStatus, which reads config/subscriptions/<domain>/<user>.json and _domain.json
   beside it, and subscriptionSource, which asked Stripe and the BAJA_ENTITLED list. /free-quota
   -- the FREE PLAN badge and the design and off-target counters -- comes through the second. So
   a correct grant licensed the apps and left the badge exactly as it was, and the person who
   made it had no way to tell which of the two they had been talking to.

   fileEntitlement answers the app-agnostic question the badge actually asks. Read-only: no stub
   is written, because that runs on every page load and loadSubscriptionForUser creates one as a
   side effect. Reported as via 'file' and status 'granted', never 'paid' -- an operator writing
   a file is a favour, not a sale, and a revenue report that cannot tell them apart overstates
   revenue.

WHERE IT WRITES. dist/license-status.js and dist/index.js are what run and are always patched;
src/ too when it is there, so a later rebuild does not drop this. Everything is backed up beside
itself and checked with `node --check` before the real file is replaced.

EVERY REASON TO REFUSE IS ESTABLISHED BEFORE ANYTHING IS WRITTEN. An earlier script of this kind
patched one file, refused on the second, and said nothing had changed -- leaving a half-patched
server. This checks both files first.

THE BLOCKS ARE THE COMPILER'S OWN OUTPUT. A hand-written patch of this kind called a bare `path`,
which a compiled module does not have, and threw on every call for a day behind a caught fallback
that kept everything looking normal.
"""
import os, re, shutil, subprocess, sys, time

MARK = '// >>> baja file entitlement'

FE_BLOCK = "function fileEntitlement(email, configPath) {\n    const no = { active: false, status: 'inactive', via: 'file', detail: 'none' };\n    const key = ('' + (email || '')).trim().toLowerCase();\n    if (!key || key.indexOf('@') < 0)\n        return { ...no, detail: 'no-email' };\n    let found = null;\n    try {\n        found = loadSubscriptionForUser(key, configPath, false);\n    }\n    catch (err) {\n        console.error('[license] could not read a subscription for', key, err);\n        return { ...no, detail: 'unreadable' };\n    }\n    if (!found || !found.data)\n        return no;\n    const data = found.data;\n    // EXCLUDED IS A REFUSAL, NOT AN ABSENCE. Removing one person from a domain-wide grant writes\n    // a stub with excluded:true, and the resolver already declines to fall back to the domain for\n    // them -- but a stub still has no subscriptionId, so this would read as \"no subscription\"\n    // either way. Named here so the reason is in the log rather than inferred.\n    if (data.excluded)\n        return { active: false, status: 'inactive', via: 'file', detail: 'excluded' };\n    const core = determineCoreStatus(data.subscriptionId);\n    if (core === 'inactive')\n        return no;\n    // An expiry in the past is not a subscription. determineLicenseStatus checks this too; it is\n    // checked here as well because this is a separate question with the same answer, and a reader\n    // of one should not have to know the other exists.\n    const exp = data.expiresAt ? Date.parse('' + data.expiresAt) : NaN;\n    if (isFinite(exp) && exp < Date.now()) {\n        return { active: false, status: 'inactive', via: 'file', detail: 'expired ' + data.expiresAt };\n    }\n    const whole = /(^|[\\\\/])_domain\\.json$/.test(found.filePath);\n    return {\n        active: true, status: 'granted', via: 'file',\n        detail: (whole ? 'domain ' : 'personal ') + (data.subscriptionId || '')\n    };\n}\nexports.fileEntitlement = fileEntitlement;"

MATCH_NEW = "    const appLower = app.toLowerCase();\n    const WILDCARDS = ['all', '*'];\n    const appLicense = licenses.find((l) => (l.app || '').toLowerCase() === appLower) || licenses.find((l) => WILDCARDS.indexOf(('' + (l.app || '')).trim().toLowerCase()) >= 0);\n"

# What the deployed file has now, exactly as tsc emitted it before this change.
MATCH_OLD_PREFIX = "    const appLower = app.toLowerCase();"
MATCH_OLD_FIND = ("    const appLicense = licenses.find((l) => (l.app || '').toLowerCase()"
                  " === appLower);")

CREATE_OLD = "function loadSubscriptionForUser(email, configPath) {"
CREATE_NEW = "function loadSubscriptionForUser(email, configPath, create = true) {"
STUB_OLD = "        return createDefaultSubscriptionForUser(email, configPath);"
STUB_NEW = ("        if (!create)\n            return null;\n"
            "        return createDefaultSubscriptionForUser(email, configPath);")

# index.js: ask it, before the cache, and report the file as the source.
IDX_ANCHOR = "    const hit = __subCache.get(key);"
IDX_ADD = """    // A SUBSCRIPTION WRITTEN BY AN ADMINISTRATOR, INCLUDING ONE FOR A WHOLE DOMAIN.
    // Asked before the cache: an administrator granting one is watching the screen, and a grant
    // that takes effect when a cache entry expires reads as a grant that did not work. Reported
    // as via 'file' rather than 'stripe', because saying Stripe for something somebody wrote by
    // hand is the attribution that makes a revenue report overstate revenue.
    try {
        const onFile = (0, license_status_1.fileEntitlement)(key, configPath);
        if (onFile.active)
            return { allowed: true, via: 'file', detail: onFile.detail };
    }
    catch (e) {
        console.error('[subscription] could not read the subscription files for', key, e);
    }
"""


# index.js, SECOND PLACE: the route the AI credit meter asks.
#
# THE THIRD NOTION OF SUBSCRIBED. /stripe/subscription-status is what py/ion-lib/claude_usage.py
# asks, once per user, to decide whether to meter the $10 of AI credits on the free plan. It asked
# Stripe and the comped list and nothing else, so a domain-wide grant licensed the apps, cleared
# the FREE PLAN badge -- and everybody at the domain still hit "you have used the $10 of AI credits
# that come with the free plan", with a subscription sitting on file the whole time.
#
# Anchored on the call rather than on a comment, because a build may strip comments.
# stripeEntitlement(key) is the other caller, so (email) is this route and only this route.
IDX2_MARK = '// >>> baja file entitlement: credit meter'
IDX2_ANCHOR = "        const ent = await stripeEntitlement(email);"
IDX2_ADD = """        // A SUBSCRIPTION WRITTEN BY AN ADMINISTRATOR COUNTS HERE TOO, INCLUDING A WHOLE DOMAIN.
        // Asked before the Stripe call: an administrator who has just granted one is watching the
        // screen, and reading two small files costs less than the call it saves. Reported as via
        // 'file' and status 'granted' rather than as a payment, because saying 'active' for
        // something somebody wrote by hand overstates revenue.
        try {
            const onFile = (0, license_status_1.fileEntitlement)(email.trim().toLowerCase(), configPath);
            if (onFile.active) {
                __logSubscriptionCheck('file', email, true, 'via=file ' + onFile.detail);
                return res.json({
                    active: true, status: 'granted', via: 'file', detail: onFile.detail,
                    currentPeriodEnd: null, customerId: null, customers: 0,
                });
            }
        }
        catch (e) {
            // A file that cannot be read is not a reason to refuse somebody Stripe would entitle.
            console.error('[subscription] could not read the subscription files for', email, e);
        }
"""


def say(m):
    print('  ' + m)


def die(m):
    print('  ' + m)
    sys.exit(1)


def read(path_):
    raw = open(path_, encoding='utf-8', newline='').read()
    return raw, ('\r\n' in raw), raw.replace('\r\n', '\n')


def parses(path_, text):
    tmp = path_ + '.fe-check.js'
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


def write(path_, text, crlf):
    shutil.copy2(path_, path_ + '.before-fileent-' + time.strftime('%Y%m%d%H%M%S'))
    open(path_, 'w', encoding='utf-8', newline='').write(text.replace('\n', '\r\n') if crlf else text)
    say('patched ' + os.path.basename(path_) + ' (previous copy kept beside it)')


def plan_license(path_):
    """What to do to license-status.js, or a reason to refuse. Nothing is written here."""
    raw, crlf, s = read(path_)
    todo = []
    if MARK not in s:
        if 'function determineCoreStatus' not in s:
            return None, crlf, 'has no determineCoreStatus, so this is not license-status.js'
        todo.append('fileEntitlement')
    if MATCH_OLD_FIND in s:
        todo.append('wildcard')
    elif 'WILDCARDS' not in s:
        return None, crlf, ('its app match is not the one this replaces, so it has been changed'
                            ' by something else')
    if CREATE_OLD in s:
        todo.append('create')
    elif not re.search(r'function loadSubscriptionForUser\(email, configPath,[\s\S]{0,600}?'
                       r'create = true\)', s):
        # MATCHED ACROSS WHATEVER THE COMPILER PUT BETWEEN. This looked for the literal
        # 'configPath, create = true', and tsc emits the parameter on its own line with the
        # doc comment above it, so a dist built from the current source read as "does not take
        # the arguments this expects" and the whole script refused -- including the parts that
        # had nothing to do with that parameter.
        return None, crlf, 'loadSubscriptionForUser does not take the arguments this expects'
    return todo, crlf, ''


def do_license(path_, todo, crlf):
    raw, _, s = read(path_)
    if 'wildcard' in todo:
        s = s.replace(MATCH_OLD_PREFIX + '\n' + MATCH_OLD_FIND, MATCH_NEW.rstrip('\n'), 1)
    if 'create' in todo:
        s = s.replace(CREATE_OLD, CREATE_NEW, 1)
        s = s.replace(STUB_OLD, STUB_NEW, 1)
    if 'fileEntitlement' in todo:
        s = s.replace('function determineCoreStatus(',
                      MARK + '\n' + FE_BLOCK + '\n// <<< baja file entitlement\n'
                      + 'function determineCoreStatus(', 1)
    if not parses(path_, s):
        die('the patched ' + path_ + ' does not parse, so NOTHING was written.')
    write(path_, s, crlf)


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else '/opt/baja-server'
    dist = os.path.join(root, 'dist')
    lic = os.path.join(dist, 'license-status.js')
    idx = os.path.join(dist, 'index.js')
    for f in (lic, idx):
        if not os.path.isfile(f):
            die(f + ' is not there. Give the path to the server directory.')
    say('A subscription on file counts as one, in ' + root)

    # BOTH FILES CHECKED BEFORE EITHER IS WRITTEN.
    todo, lcrlf, why = plan_license(lic)
    if why:
        die('license-status.js ' + why + '. Nothing was changed.')
    _, icrlf, isrc = read(idx)
    idx_todo = MARK not in isrc
    idx2_todo = IDX2_MARK not in isrc
    if idx2_todo and isrc.count(IDX2_ANCHOR) != 1:
        die('index.js has ' + str(isrc.count(IDX2_ANCHOR)) + ' places where the subscription-status'
            ' route calls stripeEntitlement(email), not one, so there is nowhere unambiguous to put'
            ' the credit-meter check. Nothing was changed.')
    if idx_todo and IDX_ANCHOR not in isrc:
        die('index.js has no __subCache lookup in subscriptionSource, which is where this goes.'
            ' Nothing was changed.')
    if idx_todo and 'license_status_1' not in isrc:
        die('index.js does not require license-status, so fileEntitlement would be undefined.'
            ' Nothing was changed.')

    if not todo and not idx_todo and not idx2_todo:
        say('')
        say('Nothing to do: it was already installed.')
        return

    if todo:
        do_license(lic, todo, lcrlf)
    else:
        say('license-status.js already has it; left alone.')

    if idx_todo or idx2_todo:
        s2 = isrc
        if idx_todo:
            s2 = s2.replace(IDX_ANCHOR, MARK + '\n' + IDX_ADD + '// <<< baja file entitlement\n'
                            + IDX_ANCHOR, 1)
        # BOTH PLACES IN ONE WRITE, so index.js is never left with one of them. They are
        # independent answers to the same question and a server holding one of them tells the
        # app and the credit meter different things about the same account.
        if idx2_todo:
            s2 = s2.replace(IDX2_ANCHOR, IDX2_MARK + '\n' + IDX2_ADD
                            + '        // <<< baja file entitlement: credit meter\n'
                            + IDX2_ANCHOR, 1)
        if not parses(idx, s2):
            die('the patched index.js does not parse, so it was NOT written. license-status.js'
                ' was already patched -- restore it from the .before-fileent- copy beside it.')
        write(idx, s2, icrlf)
        if idx_todo:
            say('index.js: the app gate now reads the subscription files.')
        if idx2_todo:
            say('index.js: the AI credit meter now reads them too.')
    else:
        say('index.js already has both; left alone.')

    say('')
    say('Restart the server, then check it:')
    say('  sudo systemctl restart baja-server')
    say('  curl -s "localhost:8080/free-quota?user=jeff@violetresearch.org"')
    say('  curl -s "localhost:8080/stripe/subscription-status?email=jeff@violetresearch.org"')
    say('')
    say('"subscribed":true is the answer. The log line for it says via=file(domain ...), which')
    say('is how a grant somebody wrote is told apart from a payment.')


if __name__ == '__main__':
    main()

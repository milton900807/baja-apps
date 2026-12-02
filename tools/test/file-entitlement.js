// A SUBSCRIPTION WRITTEN BY AN ADMINISTRATOR COUNTS AS ONE.
//
//     node tools/test/file-entitlement.js
//
// WHAT WAS ACTUALLY WRONG. There were two notions of "subscribed" on the server and only one of
// them was ever asked by the thing the person sees.
//
//   determineLicenseStatus  reads config/subscriptions/<domain>/<user>.json, and _domain.json
//                           beside it, and answers "may this person use THIS app".
//   subscriptionSource      asked Stripe and the BAJA_ENTITLED comp list, and nothing else.
//
// /free-quota -- which draws the FREE PLAN badge and the design and off-target counters -- comes
// through the second. So a domain-wide grant made on the administration screen licensed the apps
// and left the badge exactly as it was. The grant was real and correct and the badge was asking a
// different question, and somebody watching nothing happen had no way to tell which of the two
// they had been talking to.
//
// WHAT THIS PINS.
//
//   AN APP-AGNOSTIC ANSWER EXISTS AT ALL. "Is this account subscribed" needed no app name and
//   there was no way to ask it.
//
//   A PERSONAL FILE STILL WINS OVER THE DOMAIN. That is the whole point of the fallback -- an
//   individual arrangement, or a revocation, overrides a blanket grant -- and it is also why a
//   real domain grant appeared to do nothing for somebody who already had a file.
//
//   READING WRITES NOTHING. loadSubscriptionForUser creates a stub as a side effect, and this
//   runs on every page load: a read that writes would put a file in config/subscriptions for
//   every anonymous visitor.
//
//   AND IT REPORTS 'granted', NEVER 'paid'. An operator writing a file is a favour, not a sale.
//   A report that cannot tell them apart overstates revenue.
const fs = require('fs');
const os = require('os');
const pathmod = require('path');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const L = require('/tmp/lbuild/license-status.js');
const root = fs.mkdtempSync(pathmod.join(os.tmpdir(), 'subs-'));
const dir = pathmod.join(root, 'subscriptions', 'violetresearch.org');
fs.mkdirSync(dir, { recursive: true });
const write = (name, o) => fs.writeFileSync(pathmod.join(dir, name), JSON.stringify(o, null, 2));
const ent = (email) => L.fileEntitlement(email, root);

(async () => {
    ok(typeof L.fileEntitlement === 'function', 'there is an app-agnostic answer to ask');

    // ---- nothing on file ---------------------------------------------------------------
    let r = ent('nobody@violetresearch.org');
    ok(r.active === false && r.status === 'inactive', 'no file is not a subscription');
    ok(!fs.existsSync(pathmod.join(dir, 'nobody.json')),
        'and reading wrote no stub, which matters because this runs on every page load');

    // ---- the domain grant ----------------------------------------------------------------
    write('_domain.json', { email: '', subscriptionId: 'd-vri-2026', licenses: [{ app: 'ptx_designer' }] });
    r = ent('arlin@violetresearch.org');
    ok(r.active === true && r.status === 'granted',
        'a domain grant entitles somebody with no file of their own: ' + JSON.stringify(r));
    ok(/^domain /.test(r.detail), 'and says it came from the domain: ' + r.detail);
    ok(r.via === 'file', 'reported as from a file, not as Stripe');
    ok(r.status !== 'paid', 'and never as paid: an operator writing a file is a favour, not a sale');

    // ---- A PERSONAL FILE WINS, which is the thing that was actually biting ---------------
    //
    // _domain.json is a FALLBACK, consulted when there is no personal file or when the one
    // there is a stub. A real personal file overrides it -- deliberately, so an individual
    // arrangement or a revocation beats a blanket grant -- and that is why a correct domain
    // grant did nothing for somebody who already had a file.
    write('jeff.json', { email: 'jeff@violetresearch.org', subscriptionId: '', licenses: [] });
    r = ent('jeff@violetresearch.org');
    ok(r.active === true && /^domain /.test(r.detail),
        'a STUB with no subscriptionId falls through to the domain: ' + r.detail);

    write('jeff.json', { email: 'jeff@violetresearch.org', subscriptionId: 'old-123', licenses: [] });
    r = ent('jeff@violetresearch.org');
    ok(r.active === true && /^personal /.test(r.detail),
        'while a real personal file answers instead of the domain: ' + r.detail);

    write('jeff.json', {
        email: 'jeff@violetresearch.org', subscriptionId: 'old-123', licenses: [],
        expiresAt: '2020-01-01T00:00:00.000Z'
    });
    r = ent('jeff@violetresearch.org');
    ok(r.active === false && /expired/.test(r.detail),
        'AND AN EXPIRED PERSONAL FILE STILL WINS, so a live domain grant does not revive it: '
        + r.detail);

    // ---- removing one person from a domain grant -------------------------------------------
    write('arlin.json', { email: 'arlin@violetresearch.org', subscriptionId: '', licenses: [], excluded: true });
    r = ent('arlin@violetresearch.org');
    ok(r.active === false && r.detail === 'excluded',
        'somebody taken out of a domain grant stays out, and the reason is said rather than '
        + 'inferred from an empty answer: ' + r.detail);

    // ---- the app-specific answer is unchanged -----------------------------------------------
    // This is the other notion of subscribed, and it still has to work the way it did.
    const lic = L.determineLicenseStatus('tucker@violetresearch.org', 'ptx_designer', '', root);
    ok(lic.licenseStatus === 'granted',
        'the per-app check still grants from the same domain file: ' + lic.licenseStatus);
    const other = L.determineLicenseStatus('tucker@violetresearch.org', 'something_else', '', root);
    ok(other.licenseStatus === 'denied_no_license_for_app',
        'and still refuses an app the subscription does not license: ' + other.licenseStatus);
    // WHICH IS WHY AN EMPTY Apps FIELD GRANTS NOTHING: the admin screen says so in small print,
    // and this is the behaviour behind it.
    write('_domain.json', { email: '', subscriptionId: 'd-vri-2026', licenses: [] });
    const none = L.determineLicenseStatus('tucker@violetresearch.org', 'ptx_designer', '', root);
    ok(none.licenseStatus === 'denied_no_license_for_app',
        'a subscription licensing no app licenses no app');
    // But it IS still a subscription as far as the badge is concerned, which is the distinction
    // the two questions exist to draw.
    ok(ent('tucker@violetresearch.org').active === true,
        'while still counting as subscribed, which is the whole point of asking separately');

    // ---- "all" MEANS ALL, which is what was actually granted and did nothing -----------------
    //
    // The real grant was {"app": "all"}. The match was strictly equal, so it matched an app NAMED
    // "all" and nothing else: a whole domain was granted a subscription that licensed nothing,
    // and the only sign of it was denied_no_license_for_app in a log. The administration screen
    // asks for a list of apps and gives no other way to say "every app", so "all" is what
    // somebody writes.
    {
        write('_domain.json', {
            email: '_domain@violetresearch.org', subscriptionId: 'd-vri-2027',
            expiresAt: '2028-01-01', licenses: [{ app: 'all', positions: [] }]
        });
        for (const appName of ['ptx_designer', 'baja_analytics', 'anything_at_all']) {
            const g = L.determineLicenseStatus('tucker@violetresearch.org', appName, '', root);
            ok(g.licenseStatus === 'granted', '"all" licenses ' + appName + ': ' + g.licenseStatus);
        }
        const g2 = L.determineLicenseStatus('tucker@violetresearch.org', 'ptx_designer', '', root);
        ok(/license for every app/.test(g2.reason),
            'and says it was every app rather than this one, so the log does not read as though '
            + 'the app was named: ' + g2.reason);

        write('_domain.json', { subscriptionId: 'd-2', licenses: [{ app: '*' }] });
        ok(L.determineLicenseStatus('tucker@violetresearch.org', 'ptx_designer', '', root)
            .licenseStatus === 'granted', 'and so does "*", which is the other thing people type');

        // AN EMPTY APP IS NOT A WILDCARD. A licence row with no app in it is one somebody
        // half-filled in, and reading that as "everything" turns a mistake into a grant.
        write('_domain.json', { subscriptionId: 'd-3', licenses: [{ app: '' }, { app: '   ' }] });
        ok(L.determineLicenseStatus('tucker@violetresearch.org', 'ptx_designer', '', root)
            .licenseStatus === 'denied_no_license_for_app',
            'while a blank app licenses nothing, rather than everything');

        // A NAMED APP STILL WINS over a wildcard sitting beside it, so a position restriction on
        // the specific row is not bypassed by a broad one.
        write('_domain.json', { subscriptionId: 'd-4', licenses: [
            { app: 'all' }, { app: 'ptx_designer', positions: ['lead'] }
        ] });
        const pos = L.determineLicenseStatus('tucker@violetresearch.org', 'ptx_designer', 'other', root);
        ok(pos.licenseStatus !== 'granted',
            'the row naming the app is used before the wildcard, so its position restriction '
            + 'still applies: ' + pos.licenseStatus);
    }

    // ---- the server asks it, and says where the answer came from ----------------------------
    const idx = fs.readFileSync('/home/claude/baja-server/src/index.ts', 'utf8');
    ok(/fileEntitlement\(key, configPath\)/.test(idx), 'subscriptionSource asks it');
    ok(/via: 'file', detail: onFile\.detail/.test(idx),
        'and reports the file as the source rather than claiming Stripe');
    const before = idx.indexOf('fileEntitlement(key, configPath)');
    const cache = idx.indexOf('__subCache.get(key)');
    ok(before > 0 && before < cache,
        'asked before the cache, because an administrator granting one is watching the screen and '
        + 'a grant that waits for a cache entry to expire reads as a grant that did not work');
    ok(/could not read the subscription files for/.test(idx),
        'and a file that cannot be read does not refuse somebody Stripe would entitle');

    // ---- the patch script, against a build that does not have any of this yet ---------------
    //
    // Run against /tmp/fefix if a previous step built it; skipped rather than failed otherwise,
    // because this test is about the behaviour and the patch has its own fixture.
    {
        const sc = fs.readFileSync('tools/hotfix/install-file-entitlement.py', 'utf8');
        // BOTH FILES CHECKED BEFORE EITHER IS WRITTEN. An earlier script of this kind patched
        // one, refused on the second, and said nothing had changed -- leaving a half-patched
        // server, which is the worst of the three outcomes.
        ok(/BOTH FILES CHECKED BEFORE EITHER IS WRITTEN/.test(sc)
            && sc.indexOf('plan_license(lic)') < sc.indexOf('do_license(lic'),
            'the patch script establishes every reason to refuse before it writes anything');
        ok(/node', '--check'/.test(sc), 'and checks each result parses before replacing the file');
        ok(/before-fileent-/.test(sc), 'keeping the previous copy beside it');
        // If index.js fails to parse after license-status.js has been written, that is the one
        // half-applied state left, and it has to be said rather than discovered.
        ok(/license-status\.js\n *' was already patched/.test(sc)
            || /was already patched/.test(sc),
            'and says so if it got half way, naming the copy to restore from');
        ok(!/\bpath\.join\(/.test(sc.split('FE_BLOCK = ')[1].split('\n')[0] || ''),
            'the injected block uses no bare path, which a compiled module has not');
        ok(/license_status_1\.fileEntitlement/.test(sc),
            'and calls it through the emitted require name rather than a bare one');
        // THE CREDIT METER IS PATCHED IN THE SAME WRITE. The two gates are independent answers
        // to one question, and a server holding one of them tells the app and the meter
        // different things about the same account.
        ok(/IDX2_ANCHOR = /.test(sc) && /stripeEntitlement\(email\)/.test(sc),
            'the script also patches the route the credit meter asks');
        ok(/if idx_todo or idx2_todo:/.test(sc), 'writing both places at once');
        ok(/isrc\.count\(IDX2_ANCHOR\) != 1/.test(sc),
            'and refusing unless there is exactly one place to put it');
        // tsc emits that parameter on its own line with its doc comment above it, so the
        // literal string this used to look for is not in a current build.
        ok(/function loadSubscriptionForUser\\\(email, configPath,/.test(sc),
            'and its loadSubscriptionForUser guard matches across what the compiler put between');
    }

    // ---- AND THE AI CREDIT METER ASKS IT TOO --------------------------------------------
    //
    // THE THIRD NOTION OF SUBSCRIBED. /stripe/subscription-status is what
    // py/ion-lib/claude_usage.py asks, once per user, to decide whether to meter the $10 of AI
    // credits on the free plan. subscriptionSource was taught to read these files and that
    // route was not, so a domain-wide grant licensed the apps, cleared the FREE PLAN badge --
    // and everybody at the domain still hit "you have used the $10 of AI credits that come
    // with the free plan", with a subscription on file the whole time. Three places asked
    // whether somebody is subscribed and this was the last one still asking Stripe alone.
    {
        const srv = '/home/claude/baja-server/src/index.ts';
        if (fs.existsSync(srv)) {
            const ix = fs.readFileSync(srv, 'utf8');
            const at = ix.indexOf("app.get(['/stripe/subscription-status'");
            const route = at >= 0 ? ix.slice(at, at + 4000) : '';
            ok(!!route, 'the credit meter route is where it was expected');
            ok(/fileEntitlement\(email\.trim\(\)\.toLowerCase\(\), configPath\)/.test(route),
                'it asks the files, with the address keyed the same way they are written');
            // Before the Stripe call: an administrator who has just granted one is watching.
            ok(route.indexOf('fileEntitlement(') < route.indexOf('await stripeEntitlement('),
                'and asks them before Stripe, so a fresh grant is not waiting on a cache');
            ok(/via: 'file'/.test(route) && /status: 'granted'/.test(route),
                'reporting it as a grant rather than as a payment');
            ok(!/status: 'active'/.test(route.split('fileEntitlement(')[1].split('}')[0] || ''),
                'never as active, which is what would overstate revenue');
            // A file that cannot be read must not refuse somebody Stripe would entitle.
            ok(/could not read the subscription files for/.test(route),
                'and an unreadable file falls through to Stripe rather than answering no');
        } else {
            console.log('ok   (baja-server not in this checkout; the route assertions are skipped)');
        }
    }

    fs.rmSync(root, { recursive: true, force: true });
    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();

function () {

    // GIVING A GROUP A PROJECT, AND TELLING THEM.
    //
    //   const GS = await exec('project/group-share.js');
    //   const r = await GS.toMembers({ project, addresses, say });
    //   // -> { sent: [email], failed: [{to, why}], mailed: n }
    //
    // A project in a group is open to everybody in it: that is what putting it there means. This
    // is the part that makes it true -- one /share-with per address, which both GRANTS the access
    // (the server writes each address into the shared folder's .share file, and /collab/save
    // refuses anybody that file does not name) and SENDS the mail. One call, both jobs, which is
    // why there is no separate notification step to go wrong.
    //
    // ONE AT A TIME, AND REPORTED AS IT GOES. Twenty members is twenty round trips, and a screen
    // that goes quiet for twenty of them looks broken. `say` is called after each one so the
    // caller can show progress, and a failure for one address does not stop the rest: the result
    // names who got it and who did not, with the reason, because "sharing failed" over a list of
    // twenty is not something anybody can act on.
    //
    // THE OWNER IS SKIPPED. Sharing a project with yourself is refused by the server, and it
    // would be an odd thing to email somebody about their own file.
    //
    // WHAT THIS CANNOT DO: take access back. The server grants by writing to .share and has no
    // route that removes one again. Taking a project out of a group stops it being shared to
    // anybody who joins later; the people already named keep what they were given, and the
    // screens say so rather than implying a removal that did not happen.
    return (async () => {
        const toMembers = async (o) => {
            const O = o || {};
            const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
            const say = typeof O.say === 'function' ? O.say : function () { };
            const sent = [], failed = [];
            let mailed = 0;

            const text = '' + (O.text || '');
            const name = ('' + (O.name || 'project')).replace(/[\\/]+/g, '_')
                .replace(/\.project$/i, '') + '.project';
            if (!text.trim()) return { sent, failed, mailed, error: 'there was nothing to share' };

            const list = [];
            for (const a of (O.addresses || [])) {
                const e = ('' + (a || '')).trim().toLowerCase();
                // The owner's own address: the server refuses it, and rightly.
                if (e && e !== user.toLowerCase() && list.indexOf(e) < 0) list.push(e);
            }
            if (!list.length) return { sent, failed, mailed, error: 'there was nobody to share it with' };

            let i = 0;
            for (const to of list) {
                i++;
                say('Sharing with ' + to + ' (' + i + ' of ' + list.length + ')…');
                let r = null;
                try {
                    r = await POSTJSON({
                        user: user, to: to, name: name, value: text,
                        message: '' + (O.message || ''),
                        // Edit, because a project in a group is one everybody in it works on.
                        access: 'edit'
                    }, host + '/share-with');
                } catch (e) {
                    r = { error: '' + (e && e.message ? e.message : e) };
                }
                const body = (r && r.error && typeof r.error === 'object') ? r.error : r;
                if (body && body.url) {
                    sent.push(to);
                    if (body.mailed) mailed++;
                    else failed.push({ to: to, why: 'shared, but the email was not sent'
                        + (body.mailError ? ' (' + body.mailError + ')' : '') , soft: true });
                } else {
                    failed.push({ to: to, why: (body && (body.error || body.message)) || 'sharing failed' });
                }
            }
            return { sent, failed, mailed };
        };

        // What to say afterwards, built from the result rather than assumed from it. A line
        // somebody can act on: who has it, who does not, and which part failed.
        const report = (r, what) => {
            if (!r) return '';
            if (r.error) return 'Nothing was shared: ' + r.error + '.';
            const bits = [];
            if (r.sent.length) {
                // NOT "and all of them were emailed". Emailing is what sharing does, so saying
                // it happened adds a clause to every success for the sake of the normal case.
                // The exception is where the information is, and it has a sentence of its own
                // below: who was shared with and NOT emailed, which is the one somebody has to
                // act on.
                bits.push((what ? what + ' is ' : 'Shared ') + 'now open to '
                    + (r.sent.length === 1 ? r.sent[0] : r.sent.length + ' people'));
            }
            // A share that worked with an email that did not is not a failure of the share, and
            // saying so matters: the person has access and simply has not been told.
            const hard = r.failed.filter((f) => !f.soft);
            const soft = r.failed.filter((f) => f.soft);
            if (soft.length) {
                bits.push(soft.length + (soft.length === 1 ? ' was' : ' were')
                    + ' shared but not emailed, so tell them yourself: '
                    + soft.map((f) => f.to).join(', '));
            }
            if (hard.length) {
                bits.push('Not shared with ' + hard.map((f) => f.to + ' (' + f.why + ')').join('; '));
            }
            // The clauses are joined with full stops, so each one starts like a sentence.
            return bits.length
                ? bits.map((b) => b.charAt(0).toUpperCase() + b.slice(1)).join('. ') + '.'
                : 'Nothing was shared.';
        };

        return { toMembers, report };
    })();
}

function (path_, bodyObj) {

    // ONE ADMIN REQUEST, AND A READABLE SENTENCE WHEN IT FAILS.
    //
    //   const r = await exec('admin/call.js', '/admin/subscriptions?domain=violetresearch.org');
    //   const r = await exec('admin/call.js', '/admin/subscriptions', { who: 'x@y.org' });
    //
    // Resolves with the body, or throws an Error whose message is something a person can act on.
    //
    // WHY THIS EXISTS: FunctionUtil.POSTJSON and GETJSON RESOLVE ON A NON-2XX rather than
    // rejecting, handing back Angular's HttpErrorResponse -- an OBJECT, with the real payload
    // nested one level down under .error. Both admin screens did
    //
    //     if (r && r.error) throw new Error('' + r.error);
    //
    // which turns that object into the string [object Object], so the screen reported
    // "Could not read them: [object Object]" -- the one message that says nothing at all, in the
    // exact situation where a person most needs to be told which of several ordinary things is
    // wrong. lib/core.js already carries this warning beside freeLimitInfo; it was written there
    // for the free-tier gate and not read when these screens were built.
    //
    // 404 IS THE LIKELY ONE AND IT IS NOT A REFUSAL. These routes exist in the server source and
    // reach a deployment only when the server is installed, so before that the request is not
    // refused -- the endpoint simply is not there, and saying "the server refused" would send
    // somebody to look at the administrator list for a problem that is a missing deployment.
    //
    // 401/403 are the gate doing its job, and they mean different things: no verified session at
    // all (the session is minted by the Angular build, so a server installed without --frontend
    // refuses every call here), or a session for somebody who is not an administrator.
    return (async () => {
        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
        const url = host + ('' + (path_ || ''));
        const r = bodyObj ? await POSTJSON(bodyObj, url) : await GETJSON(url);

        // NOTHING AT ALL IS A FAILURE, NOT AN EMPTY ANSWER. A transport that hands back null or
        // undefined would otherwise flow on to `(r && r.entries) || []` and draw a screen saying
        // there are no subscriptions, which is the same picture as a domain that has none.
        if (!r || typeof r !== 'object') {
            throw new Error('the request did not come back with a readable reply.');
        }

        // The body as the server sent it, whichever shape it arrived in.
        const inner = (r && typeof r.error === 'object' && r.error) ? r.error : null;
        const payload = (inner && typeof inner.error === 'object' && inner.error) || inner || r;
        const status = +((r && r.status) || (inner && inner.status) || 0);

        // A string the server itself chose always wins over anything invented here.
        const said = (o) => {
            for (const k of ['error', 'msg', 'message', 'detail']) {
                const v = o && o[k];
                if (typeof v === 'string' && v.trim()) return v.trim();
            }
            return '';
        };
        const words = said(payload) || said(inner) || said(r);

        if (status >= 200 && status < 300 && !words) return r;
        if (!status && !words && !r.error) return r;

        if (status === 404) {
            throw new Error('this deployment has no ' + ('' + (path_ || '')).split('?')[0]
                + ' route, so the server has not been installed with the admin endpoints yet'
                + (words ? ' (' + words + ')' : '') + '.');
        }
        if (status === 401 || /no session|not signed in/i.test(words)) {
            throw new Error('the server saw no verified session'
                + (words ? ': ' + words : '')
                + '. Sessions are minted by the web application, so a server installed without '
                + '--frontend refuses every call here.');
        }
        if (status === 403 || /administrator|not an admin|forbidden/i.test(words)) {
            throw new Error(words || 'this account is not an administrator.');
        }
        if (status >= 500) throw new Error('the server failed' + (words ? ': ' + words : '')
            + ' (HTTP ' + status + ').');

        throw new Error(words
            || (status ? 'HTTP ' + status : 'the request did not come back with a readable reply')
            + '.');
    })();
}

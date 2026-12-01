function (opts) {

    // THE FILES IN AN ACCOUNT THAT MATCH SOMETHING.
    //
    //   const r = await exec('project/find-files.js', { match: /\.(baja|design)$/i });
    //   r.files   [{ path, name, folder, lastEdited, size }]
    //   r.whole   false when a cap stopped the walk before it had seen everything
    //
    // lastEdited and size come from the listing itself -- /get-nodes stats every entry anyway
    // -- so showing when a file was last saved costs nothing extra. There is no AUTHOR there:
    // a file system records when, not who, and a chooser must not invent one.
    //
    // ONE WALK. The projects screen needed every .project in the account; the design chooser
    // needs every .baja and .design. Both are the same question with a different filter, and
    // two copies of a bounded recursive walk is two places for the cap, the de-duplication and
    // the ordering to drift apart.
    //
    // ANYWHERE, NOT A DESIGNATED FOLDER. People save files where the work is: beside the
    // design, in a folder named after the programme. A chooser that read one folder would
    // quietly leave out everything not in it, and nothing about the list would say which.
    //
    // BOUNDED, AND HONEST WHEN IT STOPS. Each folder costs one request, so a deep drive is a
    // lot of them. Breadth first, so a cap cuts off the far corners of a drive rather than
    // everything below the first deep folder, and `whole` says plainly whether the answer is
    // complete so a caller can tell the reader rather than presenting a short list as the whole
    // truth.
    return (async () => {
        const O = opts || {};
        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
        const user = ('' + (O.user || (typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const match = O.match || /./;
        const MAX_FOLDERS = +O.maxFolders || 400;
        const MAX_DEPTH = +O.maxDepth || 8;

        if (!user) return { files: [], whole: true };

        // /get-nodes is what the file browser itself lists from, so this is the same view of a
        // folder as everywhere else files are seen.
        const nodesIn = async (folder) => {
            try {
                const url = host + '/get-nodes?key=user&path=' + encodeURIComponent(folder);
                const rs = await GETJSON(url, { 'x-user-id': user });
                const vals = (rs && (rs.values || rs.nodes)) || [];
                return Array.isArray(vals) ? vals : [];
            } catch (e) { return []; }
        };

        // THE FOLDER AS SOMEBODY WOULD SAY IT. A path begins with the account's folder id,
        // which is the signed-in address encoded: forty characters of hex, the same on every
        // row, telling the reader nothing. What is worth showing is where inside the account it
        // is, so the root segment goes.
        const shortFolder = (full) => {
            const s = '' + (full || '');
            const dir = s.slice(0, s.lastIndexOf('/'));
            const parts = dir.split('/').filter(Boolean);
            if (parts.length) parts.shift();
            return parts.join('/');
        };

        const out = [];
        const seenFile = {};
        const seenDir = {};
        let queue = [{ path: '/' + user, depth: 0 }];
        let visited = 0;
        let whole = true;

        while (queue.length) {
            // A rank of folders at a time, in parallel: the server answers them independently,
            // and a hundred folders one after another is a hundred round trips the person waits
            // through.
            const batch = queue.splice(0, 12);
            const listings = await Promise.all(batch.map(async (f) => ({ f: f, nodes: await nodesIn(f.path) })));
            visited += batch.length;

            const next = [];
            for (const got of listings) {
                for (const n of got.nodes) {
                    const nm = '' + ((n && n.name) || '');
                    const q = '' + ((n && n.path) || '');
                    if (!q) continue;
                    if (n && n.isFolder) {
                        if (seenDir[q]) continue;
                        seenDir[q] = true;
                        if (got.f.depth + 1 > MAX_DEPTH) { whole = false; continue; }
                        next.push({ path: q, depth: got.f.depth + 1 });
                        continue;
                    }
                    if (!match.test(nm)) continue;
                    if (seenFile[q]) continue;
                    seenFile[q] = true;
                    out.push({
                        path: q, name: nm, folder: shortFolder(q),
                        // Whatever the listing knew. Absent on an older server, which is why
                        // every reader of these treats them as optional.
                        lastEdited: (n && (n.lastEdited || n.mtime)) || '',
                        size: (n && n.size != null) ? +n.size : null
                    });
                }
            }

            const room = Math.max(0, MAX_FOLDERS - visited - queue.length);
            if (next.length > room) { whole = false; queue = queue.concat(next.slice(0, room)); }
            else { queue = queue.concat(next); }
        }

        // MOST RECENTLY SAVED FIRST. An account holds years of files and the one being looked
        // for is nearly always one of the last few touched. Alphabetical put ACVR1 at the top of
        // fifty-seven rows for ever, and the design somebody saved ten minutes ago wherever its
        // name happened to fall.
        //
        // Anything with no date sorts to the bottom rather than the top: an unknown date is not
        // a recent one, and a server that does not report mtime should not reorder the list.
        const stamp = (f) => { const t = Date.parse('' + (f.lastEdited || '')); return isFinite(t) ? t : -Infinity; };
        out.sort((a, b) => (stamp(b) - stamp(a)) || ('' + a.name).localeCompare('' + b.name));

        return { files: out, whole: whole, shortFolder: shortFolder };
    })();
}

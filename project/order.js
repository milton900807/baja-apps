function () {

    // THE ORDER SOMEBODY PUT THEIR PROJECTS IN.
    //
    //   const OR = await exec('project/order.js');
    //   const o = await OR.load(user);        // { kind:'project-order', paths:[...] }
    //   OR.apply(o, rows)                     // rows, in that order
    //   await OR.save(user, OR.moved(o, rows, i, -1));
    //
    // A LIST OF PATHS, NOT POSITIONS. Numbering projects means every number is wrong the moment
    // one is deleted, and a project this screen did not find would hold a number nothing can see.
    // A path that is no longer there is simply skipped, and a project the order has never heard
    // of -- one made on another machine, one just created -- goes to the top, which is where a
    // new project belongs and where it will be seen rather than buried.
    //
    // WHERE IT LIVES: the same place and the same shape as project/groups.js, which is to say
    // '/myfiles/...' and not a path with an address in it. /load-file with key:'user' substitutes
    // the caller's real folder for '/myfiles/', and the account's own folder is named by an
    // AES-encoded address a client cannot compute -- the bug that made a group vanish the moment
    // it was saved was exactly this, so it is written once here rather than worked out again.
    //
    // A FAILED SAVE IS NOT SILENT. The order is a preference, not the work, so a screen may carry
    // on without it -- but it has to say so, or dragging a row up and finding it back down after
    // a refresh is a fault with nothing to look at.
    return (async () => {
        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
        const FOLDER = 'projects';
        const FILE = 'order.json';
        const path = () => '/myfiles/' + FOLDER + '/' + FILE;

        const EMPTY = () => ({ kind: 'project-order', paths: [], sort: '' });

        // /load-file hands back the parsed document AS the body; a refusal arrives wrapper-shaped
        // and a missing file IS a refusal, which is the ordinary first run.
        const docOf = (rs) => {
            try {
                if (!rs) return null;
                if (typeof rs === 'string') return JSON.parse(rs);
                if (rs.kind === 'project-order') return rs;
                if (typeof rs.value === 'string') return JSON.parse(rs.value);
                return null;
            } catch (e) { return null; }
        };

        const clean = (d) => {
            const o = EMPTY();
            if (!d) return o;
            const seen = {};
            for (const p of (Array.isArray(d.paths) ? d.paths : [])) {
                const t = ('' + (p || '')).trim();
                if (!t || seen[t]) continue;
                seen[t] = true;
                o.paths.push(t);
            }
            o.paths = o.paths.slice(0, 500);
            o.sort = ('' + (d.sort || '')).trim();
            return o;
        };

        const load = async (user) => {
            const u = ('' + (user || '')).trim();
            if (!u) return EMPTY();
            try {
                const rs = await POSTJSON({ path: path(), key: 'user', user: u }, host + '/load-file');
                return clean(docOf(rs));
            } catch (e) { return EMPTY(); }
        };

        const save = async (user, d) => {
            const u = ('' + (user || '')).trim();
            if (!u) throw new Error('nobody is signed in');
            const out = clean(d);
            out.updated = new Date().toISOString();
            const rs = await POSTJSON({
                name: FILE, key: 'user', user: u, spath: FOLDER, value: JSON.stringify(out)
            }, host + '/save-user-data');
            if (!rs || !(rs.status === 'saved' || rs.path)) {
                throw new Error((rs && (rs.error || rs.msg || rs.status)) || 'the order was not saved');
            }
            return out;
        };

        // Rows in the saved order. Anything the order has not heard of keeps the order it
        // arrived in, ahead of everything it has: a project made a minute ago is the one most
        // likely to be wanted, and putting it last would hide it under years of finished work.
        const apply = (o, rows) => {
            const want = (o && Array.isArray(o.paths)) ? o.paths : [];
            if (!want.length) return rows.slice();
            const at = {};
            want.forEach((p, i) => { at[p] = i; });
            return rows.slice().map((r, i) => ({ r: r, i: i }))
                .sort((a, b) => {
                    const x = at[a.r.path], y = at[b.r.path];
                    const ax = (x == null) ? -1 : x, by = (y == null) ? -1 : y;
                    if (ax !== by) return ax - by;
                    return a.i - b.i;
                })
                .map((w) => w.r);
        };

        // The order after one row has moved by one place, read back off the rows as they are
        // now on screen. Taking it from the screen rather than editing the stored list is what
        // makes this work while a project the order has never seen is sitting in the middle of
        // it: what somebody sees is what gets written.
        const moved = (o, rows, i, by) => {
            const out = clean(o);
            const paths = rows.map((r) => r.path);
            const j = i + by;
            if (i < 0 || i >= paths.length || j < 0 || j >= paths.length) return out;
            const t = paths[i]; paths[i] = paths[j]; paths[j] = t;
            out.paths = paths;
            return out;
        };

        return { load, save, apply, moved, EMPTY, path };
    })();
}

function () {

    // NAMED LISTS OF PEOPLE, SO AN ADDRESS IS TYPED ONCE.
    //
    //   const G = await exec('project/groups.js');
    //   const doc = await G.load(user);                       // every group, with doc.error set
    //   await G.add(user, 'Screening team');                  // -> the group, or throws (taken)
    //   await G.addMember(user, slug, 'sam@lab.org');          // -> '' or why it was refused
    //   await G.addProject(user, slug, path, name, owner);
    //
    // WHAT A GROUP IS HERE.
    //
    // A list of email addresses under a name, and nothing else. Sharing a project with a group
    // shares it with every address in it; WHICH KIND of sharing that is gets chosen per project,
    // in project/share-how.js -- one project everybody edits, or a copy each.
    //
    // WHAT THE LIST CAN AND CANNOT DO. The server does check it: /share-with writes each
    // member's address into the shared folder's .share file, and /collab/save refuses a caller
    // the list does not name. So it is a real lock on a real file.
    //
    // What it cannot do is prove who is at the door. The only identity a request carries is the
    // address it claims -- /save-user-data reads req.body.user, and /session/whoami answers
    // enforcing:false -- so somebody who knows a member's address could present it. It is a
    // lock that accepts a name rather than a key.
    //
    // No screen says this to the user any more; it was on project/share-how.js and the owner
    // asked for it off, which is his to decide. It stays written here, where the member lists
    // are actually built, so nobody working on this reads a members array and concludes it is
    // proof of anything. Verifying the session is the change that turns the name into a key, and
    // these same lists are what it would then be checked against.
    //
    // THE GROUPS ARE GLOBAL, AND THE NAME IS THE IDENTITY.
    //
    // They were each person's own file in their own folder -- /myfiles/groups/groups.json -- so
    // Jeff's "VRI" and Sarah's "VRI" were two unrelated address book pages, and a project Sarah
    // assigned to hers was invisible in his. "A group contains ALL the projects assigned to it"
    // cannot be true of a per-person list: it is one group or it is not.
    //
    // So they live on the server now, one file per group under config/groups/<slug>.json, and
    // the filesystem is the uniqueness constraint: two groups cannot share a name because two
    // files cannot share a path.
    //
    // WHAT COUNTS AS THE SAME NAME: case, surrounding space, repeated space, and which separator
    // was used. "VRI", "vri" and " VRI " are one group; so are "Screening team", "Screening-team"
    // and "Screening  team", because every run of non-alphanumerics becomes one dash. Different
    // letters are a different group, so "V.R.I." slugs to v-r-i and is NOT the same as VRI -- that
    // is deliberate: collapsing punctuation away entirely would make "no-vri" and "novri" one
    // group, which is a surprise in the other direction. The display name is kept as first typed,
    // because that is what somebody wrote.
    //
    // THE ID IS THE SLUG. There are no generated ids any more: a group that is global and named
    // does not need a second name only this file knows.
    //
    // EVERY CHANGE IS A SERVER CALL, so there is no load-mutate-save here and no save() to
    // forget. A mutator that edited a local document and left the saving to its caller is a
    // change that silently did not happen when the caller moved on, which is the failure that
    // made a group vanish the moment it was created.
    //
    // ANYBODY IN A GROUP MAY CHANGE IT; only whoever made it may delete it. A group is a working
    // list rather than a possession, and a member who cannot add the project they are working on
    // has a list that stays wrong until its owner gets round to it.
    //
    // STILL NOT A LOCK. The caller is whoever the request says it is, here as everywhere else, so
    // anybody who can reach the server can present any address. What actually guards a shared
    // project is /share-with and /collab/save reading the folder's own .share list.
    return (async () => {
        const FOLDER = 'groups';
        const FILE = 'groups.json';
        const MAX_GROUPS = 40;
        const MAX_MEMBERS = 200;

        // Deliberately loose. A validator that refuses a real address is worse than one that
        // lets a typo through: the typo gets a bounced email and the person tries again, while
        // a refusal leaves them unable to type their colleague's address at all.
        const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
        const cleanEmail = (v) => ('' + (v || '')).trim().toLowerCase();
        const isEmail = (v) => EMAIL.test(cleanEmail(v));

        const EMPTY = () => ({ kind: 'groups', v: 1, groups: [], updated: '' });

        const docOf = (rs) => {
            if (!rs) return null;
            try {
                if (typeof rs === 'string') return JSON.parse(rs);
                if (rs.kind === 'groups') return rs;
                // /load-file returns the parsed document AS the body; a refusal arrives shaped
                // like a wrapper ({msg:'You do not have access...'}), which is why the wrapper
                // fields are still read and why a wrapper without a document is not one.
                const raw = (rs.value != null) ? rs.value : rs.data;
                if (raw == null) return null;
                return (typeof raw === 'string') ? JSON.parse(raw) : raw;
            } catch (e) { return null; }
        };

        // A GROUP AS THIS APPLICATION READS ONE, whatever shape it arrived in. The server sends
        // what it has; an older per-person file sends something close but not the same. Both end
        // up here so no screen has to know which it was looking at.
        //
        // `id` IS THE SLUG. A global name needs no second identifier, and keeping the field name
        // means the screens that address a group by id did not all have to change at once.
        const slugOf = (name) => ('' + (name || '')).toLowerCase().replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '').slice(0, 48);

        const oneGroup = (g) => {
            if (!g || typeof g !== 'object') return null;
            const name = ('' + (g.name || '')).trim().slice(0, 80);
            if (!name) return null;
            const slug = ('' + (g.slug || '')).trim() || slugOf(name);
            if (!slug) return null;
            const members = [];
            for (const m of (Array.isArray(g.members) ? g.members : [])) {
                const e = cleanEmail(m);
                // WHAT CANNOT BE AN ADDRESS IS NOT A MEMBER. A file edited by hand, or written
                // by an older version, can carry anything; keeping it would make the group report
                // a number of people one of whom can never be sent anything.
                if (e && isEmail(e) && members.indexOf(e) < 0) members.push(e);
                if (members.length >= MAX_MEMBERS) break;
            }
            // THE PROJECTS THE GROUP WORKS ON -- ALL OF THEM, assigned by anybody in it. That is
            // what a group is for and what being global buys: a project Sarah put in VRI is in
            // VRI, not in Sarah's copy of a list called VRI.
            //
            // Each one carries WHOSE it is. A project lives in its owner's folder and the path
            // begins with their encoded address, which no other member can compute, so without
            // the owner the row names a file nobody else can reach.
            const projects = [];
            for (const x of (Array.isArray(g.projects) ? g.projects : []).slice(0, MAX_PROJECTS)) {
                if (!x || typeof x !== 'object') continue;
                const pth = ('' + (x.path || '')).trim();
                if (!pth || projects.some((y) => y.path === pth)) continue;
                projects.push({
                    path: pth,
                    name: ('' + (x.name || (pth.split('/').pop()) || 'project')).slice(0, 120),
                    owner: cleanEmail(x.owner || x.by),
                    at: '' + (x.at || ''), by: cleanEmail(x.by)
                });
            }
            return {
                id: slug, slug: slug, name: name, members: members, projects: projects,
                createdBy: cleanEmail(g.createdBy), created: '' + (g.created || ''),
                updated: '' + (g.updated || ''),
                // Whether the signed-in person is in it. The server works this out; a group
                // read from an old local file is by definition the reader's own.
                mine: (g.mine === undefined) ? true : !!g.mine
            };
        };

        const clean = (d) => {
            const out = EMPTY();
            if (!d || typeof d !== 'object') return out;
            out.updated = '' + (d.updated || '');
            const seen = {};
            for (const g of (Array.isArray(d.groups) ? d.groups : []).slice(0, MAX_GROUPS)) {
                const one = oneGroup(g);
                // TWO GROUPS CANNOT SHARE A NAME, so two rows with the same slug are one group
                // read twice. The server cannot produce that -- one file per slug -- but an old
                // local file can, and merging them silently would report members of one group as
                // members of another.
                if (!one || seen[one.slug]) continue;
                seen[one.slug] = true;
                out.groups.push(one);
            }
            return out;
        };

        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;

        // The server reports its own failures as an ordinary reply with an `error` field, and
        // GETJSON/POSTJSON resolve rather than reject on a non-2xx, handing back Angular's
        // HttpErrorResponse with the body nested under .error. So the words are dug out of
        // whichever shape they arrived in, and a call that failed throws rather than returning
        // something that reads like an empty answer.
        const said = (r) => {
            for (const o of [r, r && r.error]) {
                if (!o || typeof o !== 'object') continue;
                for (const k of ['error', 'msg', 'message']) {
                    if (typeof o[k] === 'string' && o[k].trim()) return o[k].trim();
                }
            }
            return '';
        };
        // THE ADDRESS GOES ON EVERY CALL, because that is the only identity a request carries
        // here: the server reads it to decide whether the caller is in the group. On a GET it
        // has to be a query parameter, there being no body to put it in.
        const get = async (path_, user) => {
            const r = await GETJSON(host + path_ + '?user=' + encodeURIComponent('' + (user || '')));
            return answer(r);
        };
        const post = async (path_, body) => answer(await POSTJSON(body, host + path_));
        const answer = (r) => {
            const words = said(r);
            if (words) {
                const e = new Error(words);
                // A NAME ALREADY TAKEN IS NOT A FAULT, it is the thing a global namespace does.
                // Flagged so a screen can offer to join that group instead of only reporting it.
                try {
                    const body = (r && r.taken !== undefined) ? r : (r && r.error) || {};
                    e.taken = !!body.taken;
                    e.slug = '' + (body.slug || '');
                    e.youAreIn = !!body.youAreIn;
                } catch (e2) { }
                throw e;
            }
            if (!r || typeof r !== 'object') throw new Error('the server gave no answer');
            return r;
        };

        const byId = (d, id) => (d && Array.isArray(d.groups) ? d.groups : [])
            .filter((g) => g.id === id)[0] || null;

        // ---- the groups themselves, which live on the server -----------------------------
        //
        // Every one of these is a call. There is no local document to mutate and no save() to
        // forget: a mutator that edited a copy and left the saving to its caller is a change that
        // silently did not happen when the caller moved on, which is what made a group vanish the
        // moment it was created.
        //
        // Each returns the group as the server now holds it, so a screen redraws from the answer
        // rather than from what it hoped the answer would be.
        const load = async (user) => {
            const u = ('' + (user || '')).trim();
            if (!u) return EMPTY();
            try {
                const r = await get('/groups', u);
                return clean({ groups: (r && r.groups) || [] });
            } catch (e) {
                // NO GROUPS AND A SERVER THAT CANNOT BE ASKED ARE DIFFERENT THINGS, and a screen
                // drawing an empty list for the second is a screen saying something false. The
                // error is attached so the caller can say which.
                const out = EMPTY();
                out.error = '' + ((e && e.message) || e);
                return out;
            }
        };

        const add = async (user, name) => {
            const nm = ('' + (name || '')).trim().slice(0, 80);
            if (!nm) throw new Error('type a name first');
            if (!slugOf(nm)) throw new Error('a name needs a letter or a number in it');
            const r = await post('/groups', { user: user, name: nm });
            return oneGroup(r && r.group);
        };

        // Only whoever made it. A member removing a group removes it for everybody and frees the
        // name for somebody else to take.
        const remove = async (user, slug) => {
            await post('/groups/delete', { user: user, slug: '' + (slug || '') });
        };

        // NO RENAME. The name IS the identity: renaming is making a different group, and a rename
        // that moved the file would leave every project row pointing at a slug that is gone while
        // freeing the old name for somebody else to take in the meantime. Make the new one and
        // delete the old one, which is what a rename would have to do anyway, visibly.

        const addMember = async (user, slug, text) => {
            const { good, bad } = parse(text);
            if (!good.length) {
                return bad.length
                    ? ('that does not look like an email address: ' + bad.join(', '))
                    : 'type an email address first';
            }
            const added = [];
            const failed = [];
            // ONE AT A TIME, because one refusal should not lose the others: a box holding five
            // addresses where the third is already in the group has four that belong in it.
            for (const e of good) {
                try {
                    const r = await post('/groups/members', { user: user, slug: slug, email: e });
                    if (r && r.status === 'added') added.push(e);
                } catch (err) { failed.push(e + ' (' + ((err && err.message) || err) + ')'); }
            }
            if (failed.length) return 'added ' + added.length + '; refused: ' + failed.join('; ');
            if (bad.length) return 'added ' + added.length + '; could not read: ' + bad.join(', ');
            if (!added.length) return 'already in this group';
            return '';
        };

        const removeMember = async (user, slug, email) => {
            await post('/groups/members', {
                user: user, slug: slug, email: cleanEmail(email), remove: true
            });
        };

        // ONE BOX, SEVERAL ADDRESSES. People paste a line out of a mail client, and that line is
        // comma-separated, or semicolon-separated, or "Name <addr>" repeated. Refusing all of
        // that and asking for one address at a time is the kind of correctness nobody wants.
        // Returns what could not be read, so the screen can say which part failed rather than
        // reporting that something, somewhere, was wrong.
        const parse = (text) => {
            const good = [], bad = [];
            for (const part of ('' + (text || '')).split(/[,;\n\r]+/)) {
                const t = part.trim();
                if (!t) continue;
                // "Sam Okafor <sam@lab.org>" -- take what is in the brackets.
                const m = /<([^>]+)>/.exec(t);
                const e = cleanEmail(m ? m[1] : t);
                if (!e) continue;
                if (isEmail(e)) { if (good.indexOf(e) < 0) good.push(e); }
                else bad.push(t.slice(0, 60));
            }
            return { good: good, bad: bad };
        };

        // ---- the projects a group works on -----------------------------------------------
        //
        // A project in a group is open to everybody in it, which is the whole point of putting it
        // there. These keep the LIST; granting the access and sending the mail is one call per
        // member to /share-with, which the screens do, because it takes seconds and somebody
        // should be watching it happen.
        const MAX_PROJECTS = 60;

        const hasProject = (g, p) => !!(g && Array.isArray(g.projects)
            && g.projects.some((x) => x.path === ('' + (p || '')).trim()));

        const addProject = async (user, slug, p, name, owner) => {
            const r = await post('/groups/projects', {
                user: user, slug: slug, path: '' + (p || ''),
                projectName: '' + (name || ''),
                // WHOSE PROJECT IT IS, which defaults to whoever is assigning it: a project is
                // nearly always put in a group by the person whose folder it is in. Passed
                // explicitly where that is not so, because the path begins with the owner's
                // encoded address and no other member can work out whose it was.
                owner: cleanEmail(owner || user)
            });
            return oneGroup(r && r.group);
        };

        // TAKING A PROJECT OUT OF A GROUP DOES NOT TAKE BACK THE ACCESS, and this is the one
        // place to be unambiguous about it. The server grants a share by writing the member's
        // address into the shared folder's .share file, and it has no route that removes one
        // again -- nothing the client can call will un-grant it. So this removes the project from
        // the group's list, which stops it being shared to anybody who joins later, and the
        // screen says in plain words that the people already named keep their access. Saying
        // "removed" and leaving it open would be the worst outcome available.
        const removeProject = async (user, slug, p) => {
            const r = await post('/groups/projects', {
                user: user, slug: slug, path: '' + (p || ''), remove: true
            });
            return oneGroup(r && r.group);
        };

        // ---- the groups somebody already had, before they were global --------------------
        //
        // The old store was one file per person: /myfiles/groups/groups.json. Somebody with a
        // group in it would otherwise open this screen after the change and find it empty, which
        // is indistinguishable from the groups having been deleted.
        //
        // THE PATH THE SERVER UNDERSTANDS, WHICH IS NOT ONE WITH AN EMAIL IN IT. This is what it
        // has to be read through, and the reason is the bug that once made a group vanish the
        // moment it was saved: an account's folder is named by encodeEmail(), AES with a
        // server-side key, so a client cannot compute it. /load-file with key:'user' SUBSTITUTES
        // -- a path containing '/myfiles/' has that replaced with the caller's real folder. A
        // path with the address in it names no folder that exists, and a missing file answers
        // refusal-shaped, which reads exactly like having no groups.
        //
        // So the old file is read once and whatever is in it is created on the server. Run on
        // every load and safe to: a name already taken answers 409 and is skipped, and the rows
        // that were already imported are exactly the ones that then collide. Nothing is deleted
        // from the old file -- it stays as it was, which is what makes this safe to run twice and
        // what leaves a way back if the import reads something wrongly.
        //
        // A NAME THAT COLLIDES WITH SOMEBODY ELSE'S GROUP IS REPORTED, NOT MERGED. Two people
        // with a group called VRI now mean one group called VRI, and tipping one person's members
        // and projects into another person's group because the names matched is not a migration,
        // it is a leak. The name is returned as taken and the screen says so.
        const importOld = async (user) => {
            const u = ('' + (user || '')).trim();
            if (!u) return { brought: [], taken: [], error: '' };
            let old = null;
            try {
                const rs = await POSTJSON({ path: '/myfiles/' + FOLDER + '/' + FILE, key: 'user', user: u },
                    host + '/load-file');
                old = docOf(rs);
            } catch (e) { old = null; }
            const groups = (old && Array.isArray(old.groups)) ? old.groups : [];
            if (!groups.length) return { brought: [], taken: [], error: '' };

            const brought = [], taken = [];
            for (const g of groups.slice(0, MAX_GROUPS)) {
                const one = oneGroup(g);
                if (!one) continue;
                try {
                    await add(u, one.name);
                } catch (e) {
                    // Already there: either this import has run before, or the name is somebody
                    // else's. Either way nothing of this group is written into it.
                    if (e && e.taken) { taken.push(one.name); continue; }
                    continue;
                }
                // The members and the projects go in only when the group was just created by
                // this call, so a second run adds nothing to a group that already exists.
                for (const m of one.members) {
                    if (m === u) continue;
                    try { await post('/groups/members', { user: u, slug: one.slug, email: m }); }
                    catch (e) { }
                }
                for (const pr of one.projects) {
                    try {
                        await post('/groups/projects', {
                            user: u, slug: one.slug, path: pr.path,
                            projectName: pr.name, owner: pr.owner || u
                        });
                    } catch (e) { }
                }
                brought.push(one.name);
            }
            return { brought: brought, taken: taken, error: '' };
        };

        // Which groups a project is in, for a screen that has a project and wants to say so.
        const groupsWith = (doc, p) => (doc && Array.isArray(doc.groups) ? doc.groups : [])
            .filter((g) => hasProject(g, p));

        return {
            MAX_GROUPS, MAX_MEMBERS, MAX_PROJECTS,
            EMPTY, clean, oneGroup, slugOf, load, byId, add, remove,
            addMember, removeMember, parse, isEmail, cleanEmail,
            addProject, removeProject, hasProject, groupsWith, importOld
        };
    })();
}

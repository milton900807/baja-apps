// MOVING A TRACK ON ONE AXIS, AND DUPLICATING ONE FROM THE TRACK MENU.
//
//     node tools/test/track-move-and-duplicate.js
//
// Two things were asked for on the track menu: Duplicate at the top level, and Move as a
// submenu offering vertically, horizontally and free form.
//
// The axis rule is run here rather than described, because the way it can be wrong is silent:
// a drag that holds the wrong coordinate still moves the track, and a drag that holds nothing
// looks exactly like free form until somebody is trying to line two tracks up. The menu and
// the drag both read their choices from this one module, so a menu saying "Vertically" cannot
// run the handler that moves sideways.
const fs = require('fs');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const core = fs.readFileSync('lib/core.js', 'utf8');
global.window = { env: { apiUrl: '' }, location: { origin: '' } };
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f };
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

(async () => {
    const MV = await load('baja/manchester/menu/move-axis.js');
    const start = { xi: 100, yi: 40 };

    // ---- the three choices ---------------------------------------------------------
    ok(Array.isArray(MV.AXES) && MV.AXES.length === 3, 'three ways to move');
    ok(MV.AXES.map((a) => a.label).join(', ') === 'Vertically, Horizontally, Free form',
       'named as asked: ' + MV.AXES.map((a) => a.label).join(', '));

    // ---- vertically holds x -----------------------------------------------------------
    {
        const p = MV.applyAxis('y', start, { dx: 17, dy: -8 });
        ok(p.xi === 100, 'moving vertically holds the horizontal position');
        ok(p.yi === 32, 'and moves the vertical one by the drag');
    }

    // ---- horizontally holds y ---------------------------------------------------------
    {
        const p = MV.applyAxis('x', start, { dx: 17, dy: -8 });
        ok(p.yi === 40, 'moving horizontally holds the vertical position');
        ok(p.xi === 117, 'and moves the horizontal one by the drag');
    }

    // ---- free form moves both, as Move track always did ---------------------------------
    {
        const p = MV.applyAxis(null, start, { dx: 17, dy: -8 });
        ok(p.xi === 117 && p.yi === 32, 'free form moves both, which is what Move track did');
    }

    // ---- THE HELD AXIS IS RETURNED, NOT OMITTED -----------------------------------------
    //
    // Returning only the coordinate that changed would leave the other one to whatever last
    // wrote it, so a rescale or a layer arriving mid-drag could slide the track on the very
    // axis the user asked to hold.
    {
        for (const axis of ['x', 'y', null]) {
            const p = MV.applyAxis(axis, start, { dx: 5, dy: 5 });
            ok(typeof p.xi === 'number' && typeof p.yi === 'number',
               'both coordinates come back for axis ' + (axis === null ? 'free' : axis));
        }
    }

    // ---- a drag of nothing moves nothing -------------------------------------------------
    {
        for (const axis of ['x', 'y', null]) {
            const p = MV.applyAxis(axis, start, { dx: 0, dy: 0 });
            ok(p.xi === 100 && p.yi === 40, 'a zero drag leaves the track where it was (' + axis + ')');
        }
    }

    // ---- rubbish in does not move the track to NaN ----------------------------------------
    {
        const p = MV.applyAxis(null, null, null);
        ok(p.xi === 0 && p.yi === 0, 'missing start and delta give numbers, not NaN');
        const q = MV.applyAxis(null, start, { dx: undefined, dy: 'x' });
        ok(isFinite(q.xi) && isFinite(q.yi), 'and a bad delta does not produce NaN either');
    }

    // ---- where the two items sit on the menu ------------------------------------------------
    //
    // Both were reachable before: Move track and Copy to new track, two steps in under Edit
    // track. What was asked for is that they be on the track menu itself, so the ordering
    // table and the grouping table are what this checks.
    {
        const src = fs.readFileSync('baja/manchester/menu/mouse-over-highlight.js', 'utf8');
        ok(/label: 'Duplicate'/.test(src), 'Duplicate is an item');
        ok(src.indexOf("label: 'Move \\u25b8'") >= 0, 'and Move opens a submenu');
        ok(src.indexOf("__trackItemLabels = ['Duplicate', 'Move \\u25b8'") >= 0,
           'both are ordered first among the track items, so they are not below the fold');

        // A LABEL NAMED IN A GROUP IS PULLED INTO IT. Leaving either in the Edit track group
        // would put it back two steps in while the menu still looked right in the source.
        // DELETE TRACK, top level and LAST. It was in the Edit track group, two steps in,
        // the same place Duplicate and Move were. It is ordered at the end of the track items
        // rather than beside them: it is the one action on this menu that cannot be undone by
        // looking away, so it does not sit where a hand goes for Duplicate.
        const labels = src.slice(src.indexOf('__trackItemLabels = ['),
                                 src.indexOf('];', src.indexOf('__trackItemLabels = [')));
        ok(labels.indexOf("'Delete track'") >= 0, 'Delete track is a top-level track item');
        ok(labels.lastIndexOf("'Delete track'") > labels.lastIndexOf("'Duplicate'"),
           'and is ordered after Duplicate, not beside it');
        ok(/'Properties', 'Delete track'\]/.test(labels) || labels.trim().endsWith("'Delete track'"),
           'and is last, so the destructive one is at the bottom');

        // A FULL SECOND OF NOTHING. Pressing Delete used to do nothing visible for 1000ms and
        // then put up a question, by which time the hand had moved on. The wait was standing
        // in for closing the menu.
        // The window has to REACH the code it judges. At 1400 characters it stopped inside
        // the comment above the timer and reported a pass whatever the timer said.
        const delStart = src.indexOf("label: 'Delete track'");
        const delBlock = src.slice(delStart, delStart + 2400);
        ok(/}, 0\)/.test(delBlock), 'the delete confirm is deferred by a tick, not a second');
        ok(!/}, 1000\)/.test(delBlock),
           'and asks at once rather than after a second of nothing');
        ok(/Delete ' \+ name \+ '\? Undo puts it back\./.test(src),
           'and the question names the track and says it can be undone');

        const g = src.indexOf("const __groups = [");
        const groups = src.slice(g, src.indexOf("];", g));
        ok(!/'Duplicate'/.test(groups), 'Duplicate is not claimed by a group');
        ok(!/'Delete track'/.test(groups),
           'nor is Delete track, which would put it back inside Edit track');
        ok(groups.indexOf("'Move \\u25b8'") < 0 && !/'Move track'/.test(groups),
           'nor is Move, and the old Move track entry is gone from Edit track');
        ok(/'Copy to new track'/.test(groups),
           'while Copy to new track stays where it was, for anyone who knows it by that name');

        ok(/exec\('baja\/manchester\/menu\/move-axis\.js'\)/.test(src),
           'the drag reads its axis rule from the module tested above');
        ok(/exec\('baja\/bio\/copy-track\.js'/.test(src),
           'and Duplicate uses the copy module rather than a copy of its own');
    }

    // ---- and the old copy no longer shares the original's arrays -----------------------------
    //
    // Object.assign copies the FIELDS, so the copy's annotations, oligos, variants and
    // structures were the original's own lists: cutting the copy down cut the original down
    // with it, which is the one thing copying a track is for. The orf had been noticed and
    // nulled for exactly this reason; nothing else had such a line.
    {
        const ed = fs.readFileSync('baja/manchester/menu/edit-current-track.js', 'utf8');
        ok(!/Object\.assign\(new Track\(\), selectedTrack\)/.test(ed),
           'Copy to new track no longer shallow-copies the track');
        ok(/exec\('baja\/bio\/copy-track\.js'/.test(ed),
           'and makes the same copy Duplicate makes');
    }

    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    process.exit(fails ? 1 : 0);
})();

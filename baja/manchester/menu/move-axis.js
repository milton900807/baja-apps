function () {
    // WHICH WAY A TRACK IS ALLOWED TO MOVE.
    //   const { applyAxis } = await exec('baja/manchester/menu/move-axis.js');
    //   const p = applyAxis('y', { xi: 100, yi: 40 }, { dx: 17, dy: -8 });   // { xi: 100, yi: 32 }
    //
    // Moving a track used to be free on both axes, and the usual reason to move one is to
    // line it up with another: that means changing ONE of the two and holding the other
    // still, which is the fiddly part to do by hand. The axis becomes the menu choice and
    // the drag cannot then drift off it.
    //
    // THE HELD AXIS IS RE-ASSERTED, NOT LEFT ALONE. Returning only the axis that moved would
    // hold the other one until something else nudged it mid-drag -- a rescale, a resize, a
    // layer arriving -- and the track would then slide on the axis the user had just said to
    // hold. Both coordinates come back on every call, one of them equal to where the drag
    // started.
    //
    // Here rather than inside the menu item so the rule can be run on its own. Three copies
    // of a drag handler is three places for this to differ.
    // A COORDINATE THAT IS NOT A NUMBER PUTS THE TRACK NOWHERE. (x || 0) only catches an
    // absent value: anything truthy and non-numeric goes through and arrives as NaN, and a
    // track at NaN does not draw at all and cannot be dragged back, so the drag that caused
    // it is not undoable by hand. Every value is checked for being finite, not merely present.
    const num = (v) => { const n = +v; return isFinite(n) ? n : 0; };

    const applyAxis = (axis, start, delta) => {
        const sx = num(start && start.xi);
        const sy = num(start && start.yi);
        const dx = num(delta && delta.dx);
        const dy = num(delta && delta.dy);
        return {
            // 'y' means move vertically, so x is held; 'x' means horizontally, so y is held;
            // anything else is free form, which is what Move track did before it had a choice.
            xi: (axis === 'y') ? sx : sx + dx,
            yi: (axis === 'x') ? sy : sy + dy
        };
    };

    // What each choice is called and how it reads in the message, in one place so the menu
    // and anything else that offers the choice cannot name them differently.
    const AXES = [
        { key: 'y', label: 'Vertically', how: 'up and down only' },
        { key: 'x', label: 'Horizontally', how: 'left and right only' },
        { key: null, label: 'Free form', how: 'both directions' }
    ];

    return { applyAxis, AXES };
}

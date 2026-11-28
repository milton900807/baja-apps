function () {

    // addEventListener THAT KEEPS ITS OPTIONS, IN AN ANGULAR PAGE.
    //   const raw = await exec('baja/lib/raw-listener.js');
    //   raw.add(window, 'pointerdown', onPress, { capture: true, passive: false });
    //
    // zone.js patches EventTarget.prototype.addEventListener so Angular can run change
    // detection after a handler. Its patch does not pass the options object through
    // faithfully: a listener registered with { capture: true, passive: false } is
    // installed as a plain capture listener, the browser applies its own default for
    // passive, and preventDefault inside the handler does nothing but warn --
    //
    //     Unable to preventDefault inside passive event listener invocation.
    //
    // which is what the console has been full of. The options were written correctly,
    // read correctly, and discarded in between. That is worth saying plainly because the
    // symptom points at the call site, where there is nothing wrong.
    //
    // zone.js keeps the original method on the same object under __zone_symbol__ names,
    // which is the supported way to ask for the real one. Registering through it also
    // means Angular does NOT run change detection for these events, which for canvas
    // handlers that repaint themselves is what you want anyway.
    //
    // Everything degrades: no zone, no patch, nothing to work around, and add() is then
    // addEventListener with the options it was given.

    const ZADD = '__zone_symbol__addEventListener';
    const ZREMOVE = '__zone_symbol__removeEventListener';

    const add = (target, type, fn, options) => {
        if (!target || !type || typeof fn !== 'function') return false;
        try {
            const raw = target[ZADD];
            if (typeof raw === 'function') { raw.call(target, type, fn, options); return true; }
        } catch (e) { }
        try { target.addEventListener(type, fn, options); return true; } catch (e) { }
        return false;
    };

    const remove = (target, type, fn, options) => {
        if (!target || !type || typeof fn !== 'function') return false;
        try {
            const raw = target[ZREMOVE];
            if (typeof raw === 'function') { raw.call(target, type, fn, options); return true; }
        } catch (e) { }
        try { target.removeEventListener(type, fn, options); return true; } catch (e) { }
        return false;
    };

    // Whether the patch is in the way at all, for anything that wants to say so.
    const patched = () => {
        try { return typeof window.EventTarget.prototype[ZADD] === 'function'; }
        catch (e) { return false; }
    };

    return { add: add, remove: remove, patched: patched };
}

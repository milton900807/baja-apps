function (text, what) {

    // PUT TEXT ON THE CLIPBOARD, AND SAY WHETHER IT WENT.
    //   const r = await exec('baja/lib/copy-text.js', seq, 'peptide');
    //   if (!r.ok) say('Could not copy: ' + r.why);
    //
    // navigator.clipboard.writeText is the right call and it fails in more situations than
    // most callers allow for: a page that is not a secure context, a document that does not
    // have focus, a permission the browser declined, a Safari that wanted the write to
    // happen synchronously inside the gesture. Every one of those rejects a promise that
    // the callers around this app were dropping, so the copy quietly did nothing and the
    // only way to find out was to paste.
    //
    // So: try the real API, fall back to a hidden textarea and execCommand, and RETURN WHAT
    // HAPPENED rather than a boolean. The caller reports it, because the caller is the one
    // that knows what was being copied.
    return (async () => {
        const s = (text == null) ? '' : ('' + text);
        const label = what || 'text';
        if (!s.length) return { ok: false, n: 0, how: null, why: 'there was nothing to copy', what: label };

        try {
            if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(s);
                return { ok: true, n: s.length, how: 'clipboard', why: null, what: label };
            }
        } catch (e) {
            // Fall through. The reason is kept in case the fallback fails too, so the
            // message names the first failure rather than the second, which is usually the
            // less informative of the two.
            var first = (e && e.message) ? e.message : ('' + e);
        }

        // THE OLD WAY, which still works where the new one is refused: a textarea off
        // screen, selected, copied, removed. It must be IN the document to be selectable,
        // and it is taken out again in a finally so a failure does not leave one behind.
        let ta = null;
        try {
            ta = document.createElement('textarea');
            ta.value = s;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.top = '-1000px';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, s.length);
            const done = document.execCommand && document.execCommand('copy');
            if (done) return { ok: true, n: s.length, how: 'execCommand', why: null, what: label };
            return {
                ok: false, n: s.length, how: null, what: label,
                why: (typeof first === 'string' && first) ? first : 'the browser refused the copy'
            };
        } catch (e2) {
            return {
                ok: false, n: s.length, how: null, what: label,
                why: (typeof first === 'string' && first) ? first : ((e2 && e2.message) ? e2.message : ('' + e2))
            };
        } finally {
            try { if (ta && ta.parentNode) ta.parentNode.removeChild(ta); } catch (e3) { }
        }
    })();
}

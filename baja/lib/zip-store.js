function () {

    // A ZIP FILE, WRITTEN HERE, WITH NOTHING INSTALLED.
    //   const Z = await exec('baja/lib/zip-store.js');
    //   const blob = Z.zip([{ name: 'README.md', text: '...' },
    //                       { name: 'data/x.csv', text: '...' }]);
    //
    // Handing someone a folder of files through a browser means one of three things: a
    // download per file, which arrives as litter in Downloads and loses the layout; a
    // server round trip to build the archive, which puts the user's data on a wire for
    // no reason; or writing the archive here. This writes it here.
    //
    // STORED, NOT DEFLATED. The zip format allows entries to be copied in uncompressed,
    // and that is the whole of what this does: no deflate implementation, no dependency,
    // about a hundred lines. The cost is size, and the things that go in this one are CSV
    // and Python, which the person unzips once. If that ever stops being true the answer
    // is CompressionStream, not a library.
    //
    // The parts a reader needs to know are: every entry appears twice, once as a local
    // header before its bytes and once in the central directory at the end, the two must
    // agree exactly, and the end record says where the directory starts. A zip that is
    // subtly wrong opens on one machine and not another, so the offsets are written from
    // the same running total that produced them rather than recomputed.

    const te = new TextEncoder();

    // CRC-32, table built once. The archive is rejected without it.
    let TABLE = null;
    const table = () => {
        if (TABLE) return TABLE;
        TABLE = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            TABLE[n] = c >>> 0;
        }
        return TABLE;
    };
    const crc32 = (bytes) => {
        const t = table();
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    };

    // MS-DOS date and time, which is what a zip stores. Nobody reads it closely; a zip
    // with a zero date shows 1980 in every file manager, which looks like corruption.
    const dosTime = (d) => {
        const dt = d || new Date();
        const time = ((dt.getHours() & 31) << 11) | ((dt.getMinutes() & 63) << 5)
            | ((Math.floor(dt.getSeconds() / 2)) & 31);
        const date = (((dt.getFullYear() - 1980) & 127) << 9) | (((dt.getMonth() + 1) & 15) << 5)
            | (dt.getDate() & 31);
        return { time: time, date: date };
    };

    const u16 = (v) => [v & 0xFF, (v >>> 8) & 0xFF];
    const u32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];

    const zip = (files, options) => {
        const o = options || {};
        const when = dosTime(o.date);
        const parts = [];        // what the blob is made of, in order
        const dir = [];          // central directory entries, built as we go
        let offset = 0;          // running total: the offset each entry is written at

        for (const f of (files || [])) {
            if (!f || !f.name) continue;
            // A path with a backslash or a leading slash in it unpacks somewhere nobody
            // asked for, and ".." unpacks outside the folder entirely.
            const name = ('' + f.name).replace(/\\/g, '/').replace(/^\/+/, '')
                .split('/').filter((s) => s && s !== '.' && s !== '..').join('/');
            if (!name) continue;
            const bytes = (f.bytes instanceof Uint8Array) ? f.bytes : te.encode('' + (f.text || ''));
            const nameBytes = te.encode(name);
            const crc = crc32(bytes);

            const local = new Uint8Array(30 + nameBytes.length);
            local.set([0x50, 0x4B, 0x03, 0x04], 0);          // local file header
            local.set(u16(20), 4);                            // version needed: 2.0
            local.set(u16(0), 6);                             // flags
            local.set(u16(0), 8);                             // method 0 = stored
            local.set(u16(when.time), 10);
            local.set(u16(when.date), 12);
            local.set(u32(crc), 14);
            local.set(u32(bytes.length), 18);                 // compressed size
            local.set(u32(bytes.length), 22);                 // uncompressed size, the same
            local.set(u16(nameBytes.length), 26);
            local.set(u16(0), 28);                            // extra field length
            local.set(nameBytes, 30);

            parts.push(local, bytes);
            dir.push({ name: nameBytes, crc: crc, size: bytes.length, offset: offset });
            offset += local.length + bytes.length;
        }

        const dirStart = offset;
        for (const e of dir) {
            const c = new Uint8Array(46 + e.name.length);
            c.set([0x50, 0x4B, 0x01, 0x02], 0);               // central directory header
            c.set(u16(20), 4);                                 // version made by
            c.set(u16(20), 6);                                 // version needed
            c.set(u16(0), 8);
            c.set(u16(0), 10);                                 // stored
            c.set(u16(when.time), 12);
            c.set(u16(when.date), 14);
            c.set(u32(e.crc), 16);
            c.set(u32(e.size), 20);
            c.set(u32(e.size), 24);
            c.set(u16(e.name.length), 28);
            c.set(u16(0), 30);                                 // extra
            c.set(u16(0), 32);                                 // comment
            c.set(u16(0), 34);                                 // disk number
            c.set(u16(0), 36);                                 // internal attributes
            c.set(u32(0), 38);                                 // external attributes
            c.set(u32(e.offset), 42);                          // where its local header is
            c.set(e.name, 46);
            parts.push(c);
            offset += c.length;
        }

        const end = new Uint8Array(22);
        end.set([0x50, 0x4B, 0x05, 0x06], 0);                  // end of central directory
        end.set(u16(0), 4);
        end.set(u16(0), 6);
        end.set(u16(dir.length), 8);
        end.set(u16(dir.length), 10);
        end.set(u32(offset - dirStart), 12);                   // directory size
        end.set(u32(dirStart), 16);                            // directory offset
        end.set(u16(0), 20);                                   // comment length
        parts.push(end);

        return new Blob(parts, { type: 'application/zip' });
    };

    // Handing it to the person, which is the only reason any of the above exists.
    const download = (files, filename, options) => {
        const blob = zip(files, options);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = ('' + (filename || 'archive.zip')).replace(/[^A-Za-z0-9_.-]+/g, '_');
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) { } }, 0);
        return blob.size;
    };

    return { zip: zip, download: download, crc32: crc32 };
}

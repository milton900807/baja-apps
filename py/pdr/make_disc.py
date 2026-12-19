#!/usr/bin/env python3
"""A video or audio file in, a printable PDR-1 disc out.

    python3 make_disc.py IMG_3124.MOV --start 29 --length 2.25 -o my_record.3mf

One step for what used to be two commands and some arithmetic: cut the clip, encode it to
Opus at the best bitrate that still fits on the disc, and build the mesh. Beside the model
it writes the exact clip that is on the disc (my_record.opus, so it can be listened to
before anything is printed) and a picture of the dot pattern (my_record.png).

    --start S        seconds into the file to begin (default 0)
    --length S       seconds of audio to put on the disc (default: to the end of the file)
    -o OUT           the model, .3mf or .stl (default: the input's name with .3mf)
    --bitrate K      force a bitrate in kb/s instead of choosing one
    --max-bitrate K  ceiling for the chosen bitrate (default 128)
    --channels       auto, 1 or 2. auto is stereo from 32 kb/s up and mono below, because
                     under that there are not enough bits for two channels to sound better
                     than one
    --keep-metadata  leave the source file's tags in the clip (see below)
    --codec          opus (default), neural or mucodec. The last two store codes for a learned
                     model of sound (neural.py): far longer, rougher, and a disc that only a
                     player with that model can read. They also take SEVERAL input files and
                     make a disc with that many tracks. neural is DAC, 0.86 to 7.75 kb/s, and
                     --codebooks N (1..9) forces its detail level. mucodec is 0.35 kb/s, needs
                     a graphics card and MuCodec set up (PDR_MUCODEC_DIR, PDR_MUCODEC_PYTHON).
                     The sidecar files are .pdrn (the codes) and one .wav per track of what
                     the player will make of it.
    --profile        record, test, or record-hd and test-hd: the same discs with a finer grid
                     and 2.1 times the room. Five 3.5-minute songs with mucodec need record-hd.

    python3 make_disc.py 1.wav 2.wav 3.wav 4.wav 5.wav --codec mucodec --profile record-hd -o side_a.3mf

THE CLIP'S TAGS ARE STRIPPED, AND THE RESULT IS CHECKED FOR THEM. A phone video carries
where and when it was shot, and ffmpeg copies those tags into the Opus file unless told not
to. The Opus file is the payload, so they would be printed into the plastic and anyone who
photographs the disc could read them. The first disc made from this kit had its GPS
position on it for exactly that reason. So the tags are dropped, the finished clip is
searched for the usual ones anyway, and a clip that still has any is not built.

THE BITRATE IS FOUND BY ENCODING, NOT BY DIVIDING. Capacity over duration gives the bitrate
of the audio packets alone; the Ogg container adds page headers and lacing on top, by an
amount that depends on the packet count. So the clip is encoded, measured, and encoded
again a little lower until the file itself fits.

Needs ffmpeg with libopus on the PATH, plus numpy, scipy and pillow.
"""
import argparse, hashlib, os, shutil, subprocess, sys, tempfile
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import pdr

MIN_BITRATE = 6000          # below this libopus refuses, and it is speech-only long before
STEREO_FROM = 32000


def opus_tags(data):
    """The comment keys in an Ogg Opus file's OpusTags header, lower-cased.

    Read from the header itself rather than by searching the file for words: twenty
    kilobytes of compressed audio contain every short word sooner or later, and a search
    for "gps" would refuse about one clip in a hundred for no reason.
    """
    i = data.find(b'OpusTags')
    if i < 0:
        raise MakeError("the encoder did not write an Ogg Opus file (no OpusTags header)")
    p = i + 8
    def u32():
        nonlocal p
        v = int.from_bytes(data[p:p + 4], 'little'); p += 4
        return v
    n = u32()                               # the vendor string
    p += n
    keys = []
    for _ in range(min(u32(), 256)):
        n = u32()
        keys.append(data[p:p + n].split(b'=', 1)[0].decode('utf-8', 'replace').lower())
        p += n
    return keys


class MakeError(Exception):
    pass


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise MakeError((r.stderr or r.stdout or 'failed').strip().split('\n')[-1])
    return r.stdout


def audio_seconds(path):
    """Length of the first audio track, or raise if there is none."""
    probe = shutil.which('ffprobe')
    if not probe or not shutil.which('ffmpeg'):
        raise MakeError("ffmpeg and ffprobe have to be installed and on the PATH")
    out = run([probe, '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name:format=duration',
               '-of', 'default=nw=1', str(path)])
    if 'codec_name=' not in out:
        raise MakeError(f"{path} has no audio track")
    for line in out.split('\n'):
        if line.startswith('duration='):
            try:
                return float(line.split('=', 1)[1])
            except ValueError:
                pass
    raise MakeError(f"could not tell how long {path} is")


def encode_once(src, dst, start, length, bitrate, channels, keep_metadata):
    cmd = ['ffmpeg', '-v', 'error', '-y', '-ss', f'{start:.3f}', '-i', str(src), '-t', f'{length:.3f}', '-vn', '-sn', '-dn']
    if not keep_metadata:
        # No tags from the file, none from its streams, no chapters, and bitexact so the
        # muxer does not add its own version string in their place.
        cmd += ['-map_metadata', '-1', '-map_metadata:s:a', '-1', '-map_chapters', '-1',
                '-fflags', '+bitexact', '-flags:a', '+bitexact']
    if channels:
        cmd += ['-ac', str(channels)]
    cmd += ['-c:a', 'libopus', '-b:a', str(int(bitrate)), '-vbr', 'off', str(dst)]
    run(cmd)
    return Path(dst).read_bytes()


def make_clip(src, start=0.0, length=None, profile='record', bitrate=None, max_bitrate=128000,
              channels='auto', keep_metadata=False, log=print):
    """Cut and encode. Returns (opus bytes, info). Raises MakeError when it cannot fit."""
    cap = pdr.capacity(profile)
    total = audio_seconds(src)
    if start < 0 or start >= total:
        raise MakeError(f"--start {start:g} is outside the file, which is {total:.2f} s long")
    if length is None:
        length = total - start
    if length <= 0:
        raise MakeError("--length has to be more than zero")
    length = min(length, total - start)

    def chans(b):
        return None if channels == 'auto' and b >= STEREO_FROM else (1 if channels == 'auto' else int(channels))

    # How long a clip the disc could hold at all, said in the error because "does not fit"
    # is not something anybody can act on and "the longest that fits is 29 s" is.
    longest = cap * 8 / MIN_BITRATE
    tries = []
    with tempfile.TemporaryDirectory() as d:
        dst = Path(d, 'clip.opus')
        if bitrate:
            b = int(bitrate)
            data = encode_once(src, dst, start, length, b, chans(b), keep_metadata)
            tries.append((b, len(data)))
            if len(data) > cap:
                raise MakeError(f"at {b / 1000:g} kb/s the clip is {len(data):,} bytes and the {profile} disc holds {cap:,}. "
                                f"Leave --bitrate off to have one chosen, or shorten the clip.")
        else:
            b = int(min(max_bitrate, cap * 8 / length))
            data = None
            for _ in range(14):
                if b < MIN_BITRATE:
                    break
                got = encode_once(src, dst, start, length, b, chans(b), keep_metadata)
                tries.append((b, len(got)))
                if len(got) <= cap:
                    data = got
                    break
                # Size is close to linear in bitrate plus a fixed container cost, so aim
                # straight at the capacity, a shade under, rather than stepping blindly.
                b = int(b * min(.97, cap / len(got) * .995))
            if data is None:
                raise MakeError(f"{length:.2f} s does not fit on the {profile} disc ({cap:,} bytes) even at "
                                f"{MIN_BITRATE // 1000} kb/s, the lowest Opus goes. The longest clip that can fit is about "
                                f"{longest * .93:.0f} s, and it will sound rough; for clean audio stay near {cap * 8 / 72000:.1f} s.")
    if not keep_metadata:
        # NOTHING BUT THE ENCODER'S OWN NAME MAY BE LEFT. Not a list of tags to look for:
        # a list is only ever as long as the cameras somebody has thought of.
        found = sorted(k for k in opus_tags(data) if k != 'encoder')
        if found:
            raise MakeError("the encoded clip still carries tags from the source (" + ', '.join(found[:6]) + "), which would be "
                            "printed onto the disc. Nothing was built. Pass --keep-metadata if that is intended.")
    head = data.find(b'OpusHead')
    ch = data[head + 9] if head >= 0 else (chans(b) or 0)      # what the file itself says
    info = {'seconds': round(length, 3), 'start': start, 'bitrate': b, 'channels': ch,
            'bytes': len(data), 'capacity': cap, 'tries': tries, 'sha256': hashlib.sha256(data).hexdigest()}
    return data, info


def make_neural_clip(srcs, start=0.0, length=None, profile='record', codebooks=None, codec='neural', log=print, **_):
    """Cut and encode one or more files with a neural codec.
    Returns (payload bytes, info, [preview WAV bytes per track])."""
    import neural
    cid = neural.CODEC_MUCODEC if codec == 'mucodec' else neural.CODEC_DAC44
    c = neural.CODECS[cid]
    cap = pdr.capacity(profile)
    srcs = [srcs] if isinstance(srcs, (str, Path)) else list(srcs)
    if len(srcs) > 1 and (start or length):
        raise MakeError("--start and --length cut one file; with several songs each is used whole")
    if len(srcs) > neural.MAX_TRACKS:
        raise MakeError(f"a disc holds at most {neural.MAX_TRACKS} tracks")
    spans = []
    for src in srcs:
        total = audio_seconds(src)
        if start < 0 or start >= total:
            raise MakeError(f"--start {start:g} is outside {src}, which is {total:.2f} s long")
        ln = min(length if length else total - start, total - start)
        if ln <= 0:
            raise MakeError("--length has to be more than zero")
        spans.append(ln)
    frames = [neural.track_frames(ln, cid) for ln in spans]
    whole = sum(spans)

    # WHAT FITS IS WORKED OUT BEFORE ANYTHING IS ENCODED, from the lengths alone. Encoding five
    # songs takes minutes, and the answer to "do they fit" does not depend on what is in them.
    fit = 0
    for n in range(c['max_codebooks'], 0, -1):
        if neural.tracks_bytes(cid, frames, n) <= cap:
            fit = n
            break
    if fit < 1:
        need = neural.tracks_bytes(cid, frames, 1)
        holds = (cap - neural.HEADER2.size - neural.TRACK.size * len(srcs)) * 8 / c['bits'] * c['hop'] / c['rate']
        hint = ''
        if profile in ('record', 'test') and need <= pdr.capacity(profile + '-hd'):
            hint = f" It does fit on --profile {profile}-hd ({pdr.capacity(profile + '-hd'):,} bytes)."
        elif cid == neural.CODEC_DAC44:
            hint = " --codec mucodec stores about two and a half times as long in the same space."
        raise MakeError(f"{len(srcs)} track(s), {whole / 60:.1f} minutes, need {need:,} bytes with {c['name']} and the {profile} disc "
                        f"holds {cap:,}: about {holds / 60:.1f} minutes.{hint}")
    if codebooks is not None:
        # A forced detail level that does not fit is refused, the same as a forced bitrate.
        if not 1 <= codebooks <= c['max_codebooks']:
            raise MakeError(f"--codebooks has to be 1 to {c['max_codebooks']} for {c['name']}")
        if codebooks > fit:
            raise MakeError(f"{codebooks} codebooks for {whole:.1f} s is {neural.tracks_bytes(cid, frames, codebooks):,} "
                            f"bytes and the {profile} disc holds {cap:,}. At most {fit} fit; leave --codebooks off to use that.")
    n = codebooks or fit
    try:
        wavs = [neural.read_audio(src, start, ln, cid) for src, ln in zip(srcs, spans)]
        if len(srcs) == 1 and cid == neural.CODEC_DAC44:
            data = neural.encode(wavs[0], n)                 # one DAC track keeps the version-1 payload
        else:
            data = neural.encode_tracks(cid, wavs, n)
        heard = [neural.wav_bytes(w, rate) for w, rate in neural.decode_tracks(data)]
    except neural.NeuralError as e:
        raise MakeError(str(e))
    if len(data) > cap:
        raise MakeError(f"the encoded disc is {len(data):,} bytes and the disc holds {cap:,}")
    d = neural.describe(data)
    info = {'codec': c['name'], 'seconds': d['seconds'], 'start': start, 'codebooks': d['codebooks'], 'of': c['max_codebooks'],
            'tracks': d['tracks'], 'track_seconds': d['track_seconds'], 'bitrate': int(d['kbps'] * 1000),
            'bytes': len(data), 'capacity': cap, 'sha256': hashlib.sha256(data).hexdigest()}
    return data, info, heard


def make_disc(src, out, preview=None, clip_out=None, log=print, codec='opus', **kw):
    """The whole thing. Returns info. Writes the model, the clip and the preview picture."""
    out = Path(out)
    if out.suffix.lower() not in ('.3mf', '.stl'):
        raise MakeError("the output has to end in .3mf or .stl")
    profile = kw.get('profile', 'record')
    heard = None
    if codec in ('neural', 'mucodec'):
        data, info, heard = make_neural_clip(src, codec=codec, log=log, **kw)
        kind, ext = 3, '.pdrn'
        log(f"disc: {info['tracks']} track(s), {info['seconds'] / 60:.1f} minutes, {info['codec']}, "
            f"{info['codebooks']} of {info['of']} codebook(s) ({info['bitrate'] / 1000:.2f} kb/s), "
            f"{info['bytes']:,} of {info['capacity']:,} bytes ({100 * info['bytes'] / info['capacity']:.0f}% of the disc)")
    else:
        if not isinstance(src, (str, Path)):
            if len(src) != 1:
                raise MakeError("an Opus disc holds one clip. Several songs need --codec neural or --codec mucodec.")
            src = src[0]
        kw.pop('codebooks', None)
        data, info = make_clip(src, log=log, **kw)
        kind, ext = 1, '.opus'
        log(f"clip: {info['seconds']:g} s from {info['start']:g} s, {info['bitrate'] / 1000:.1f} kb/s, "
            f"{'mono' if info['channels'] == 1 else 'stereo' if info['channels'] == 2 else str(info['channels']) + ' channels'}, "
            f"{info['bytes']:,} of {info['capacity']:,} bytes ({100 * info['bytes'] / info['capacity']:.0f}% of the disc)")

    pixels, mark = pdr.encode(data, kind, profile)
    back, got_kind, fixed = pdr.decode_grid(pixels, profile)
    if back != data or got_kind != kind or fixed != 0:
        raise MakeError("the dot pattern did not decode back to the clip; nothing was written")

    preview = Path(preview) if preview else out.with_suffix('.png')
    clip_out = Path(clip_out) if clip_out else out.with_suffix(ext)
    pdr.render(pixels, mark, profile, str(preview), scale=10)
    # THE PICTURE IS READ BACK THE WAY A PHONE'S WOULD BE. decode_grid above proves the bits;
    # this proves the geometry, through the fiducials and the perspective fit, which is the
    # path the player takes and the one a layout mistake would break.
    seen, _, _ = pdr.read_photo(str(preview), profile)
    if seen != data:
        raise MakeError("the rendered disc did not read back as the clip; nothing else was written")
    clip_out.write_bytes(data)
    if heard is not None:
        # WHAT THE DISC WILL SOUND LIKE, decoded from the very codes that were just packed.
        # With Opus the clip file is itself playable. Codes are not, and at one or two
        # codebooks the result is far enough from the source that it has to be heard
        # before forty minutes of printing, not after.
        names = [out.with_suffix('.wav')] if len(heard) == 1 else [out.with_suffix(f'.track{i + 1}.wav') for i in range(len(heard))]
        for nm, wav in zip(names, heard):
            nm.write_bytes(wav)
        info['heard'] = [str(nm) for nm in names]

    import build                      # the kit's mesh builder, used as it is
    v, f, vol = build.mesh(pixels, mark, profile)
    (build.write_3mf if out.suffix.lower() == '.3mf' else build.write_stl)(str(out), v, f)
    info.update(model=str(out), clip=str(clip_out), preview=str(preview), triangles=int(len(f)),
                grams=round(1.24 * vol / 1000, 1), model_bytes=out.stat().st_size)
    log(f"model:   {out}  ({info['model_bytes'] / 1e6:.1f} MB, {info['triangles']:,} triangles, about {info['grams']} g of PLA)")
    log(f"clip:    {clip_out}  (exactly what is on the disc; SHA-256 {info['sha256'][:16]}...)")
    if heard is not None:
        log(f"listen:  {', '.join(info['heard'])}  (what the player will make of it; listen before printing)")
    log(f"picture: {preview}  (the dot pattern; decodes with pdr.py or the player)")
    return info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('input', nargs='+', help='one file; or several songs with --codec neural or mucodec')
    ap.add_argument('-o', '--output')
    ap.add_argument('--start', type=float, default=0.0)
    ap.add_argument('--length', type=float)
    ap.add_argument('--profile', choices=list(pdr.PROFILES), default='record')
    ap.add_argument('--bitrate', type=float, help='kb/s')
    ap.add_argument('--max-bitrate', type=float, default=128.0, help='kb/s')
    ap.add_argument('--channels', choices=['auto', '1', '2'], default='auto')
    ap.add_argument('--keep-metadata', action='store_true')
    ap.add_argument('--preview')
    ap.add_argument('--codec', choices=['opus', 'neural', 'mucodec'], default='opus')
    ap.add_argument('--codebooks', type=int, help='neural only: 1..9')
    a = ap.parse_args()
    for f in a.input:
        if not os.path.isfile(f):
            sys.exit(f"Not found: {f}")
    out = a.output or str(Path(a.input[0]).with_suffix('.3mf'))
    try:
        make_disc(a.input if len(a.input) > 1 or a.codec != 'opus' else a.input[0], out, preview=a.preview, start=a.start, length=a.length, profile=a.profile,
                  bitrate=a.bitrate * 1000 if a.bitrate else None, max_bitrate=a.max_bitrate * 1000,
                  channels=a.channels, keep_metadata=a.keep_metadata, codec=a.codec, codebooks=a.codebooks)
    except MakeError as e:
        sys.exit(f"Not built: {e}")


if __name__ == '__main__':
    main()

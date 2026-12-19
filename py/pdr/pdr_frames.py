#!/usr/bin/env python3
"""PDR-1 multi-frame reader: photos or short videos, still or spinning disc.

Builds on pdr.py (the normative format code) without changing it. Adds:
  * video input: frames are pulled with ffmpeg and each is registered by its
    own four fiducials, so the camera or the disc may move between frames;
  * frame combining: per-cell brightness is averaged over all registered
    frames, which suppresses noise and moving glare;
  * local thresholding for uneven lighting;
  * rolling-shutter correction for a disc that turns while the sensor reads
    out. The image is modeled as  pixel = H * R(theta(row)) * disc_mm  with
    theta(row) = twist * (row/height - 1/2). "twist" (radians of disc rotation
    between the first and last sensor row) is found by a 1-D search that
    maximizes how cleanly the sampled cells split into dark and light.

Every result still has to pass Reed-Solomon, CRC-32 and SHA-256 in pdr.py.

CLI:  python3 pdr_frames.py decode clip.mov out.opus [--profile auto] [--spin auto]
"""
import argparse, hashlib, io, json, shutil, subprocess, tempfile, time
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage
import pdr

OFFSETS = [(0, 0), (-.055, 0), (.055, 0), (0, -.055), (0, .055)]   # mm, for the 0.34 mm dot; scaled for others
# Tried in this order when the profile is not given. The 12-inch pair share their fiducials,
# as do the 90 mm pair, so a picture cannot say which of a pair it is: both are tried, and
# only one of them can pass the checksums.
ALL_PROFILES = ('record', 'record-hd', 'test', 'test-hd')
MAX_TWIST = 0.20          # rad over the frame height; 45 rpm with a 1/30 s readout is 0.16
MIN_PX_PER_CELL = 1.7     # below this a cell is not resolvable even with many frames
_LAYOUT = {}


class ReadError(ValueError):
    def __init__(self, message, diagnostics=None):
        super().__init__(message)
        self.diagnostics = diagnostics or {}


def grid(profile):
    """Cached geometry for a profile: cell centers in mm, data cell indexes, data mask."""
    if profile not in _LAYOUT:
        p = pdr.PROFILES[profile]
        d = p['grid']
        pitch, pip, _, _ = pdr.geom(profile)
        q = (np.arange(d) + .5 - d / 2) * pitch
        X, Y = np.meshgrid(q, q)
        spots, _, _, _, _ = pdr.layout(profile)
        mask = np.zeros(d * d, bool)
        mask[spots] = True
        rng = np.random.default_rng(7)
        sub = rng.choice(spots, min(len(spots), 20000), replace=False)
        _LAYOUT[profile] = dict(X=X, Y=Y, spots=spots, mask=mask.reshape(d, d), sub=sub, dim=d, marker=p['marker'],
                                pitch=pitch, offsets=[(dx * pip / .34, dy * pip / .34) for dx, dy in OFFSETS])
    return _LAYOUT[profile]


# THE DISC TURNS WHILE THE SENSOR READS, SO EVERY IMAGE ROW SEES IT AT ITS OWN ANGLE.
#
# A phone sensor is read out a row at a time. On a turntable the disc has moved on by the
# time the bottom row is taken, and the picture is twisted in a way no perspective transform
# describes, so the reader that only knows perspective misreads the outer dots. The row a
# cell lands on depends on its angle and its angle depends on the row, hence the few passes.
def project(H, X, Y, twist, height):
    """Disc mm -> image pixels, including disc rotation during sensor readout."""
    th = 0.0
    for _ in range(5 if twist else 1):
        c, s = np.cos(th), np.sin(th)
        a, b = c * X - s * Y, s * X + c * Y
        w = H[2, 0] * a + H[2, 1] * b + H[2, 2]
        u = (H[0, 0] * a + H[0, 1] * b + H[0, 2]) / w
        v = (H[1, 0] * a + H[1, 1] * b + H[1, 2]) / w
        if not twist:
            break
        th = twist * (v / height - .5)
    return u, v


def fit(corners, profile, twist, height):
    """Homography from the four fiducials, each taken at the rotation of its own image row."""
    m = grid(profile)['marker']
    model = np.array([[-m, -m], [m, -m], [m, m], [-m, m]], float)
    th = twist * (corners[:, 1] / height - .5)
    c, s = np.cos(th), np.sin(th)
    rotated = np.c_[c * model[:, 0] - s * model[:, 1], s * model[:, 0] + c * model[:, 1]]
    return pdr.homography(rotated, corners)


def sample(img, corners, profile, twist=0.0, subset=False):
    """Brightness at each cell center. subset=True samples ~20k data cells quickly (for the twist search)."""
    g = grid(profile)
    H = fit(corners, profile, twist, img.shape[0])
    if subset:
        u, v = project(H, g['X'].ravel()[g['sub']], g['Y'].ravel()[g['sub']], twist, img.shape[0])
        return ndimage.map_coordinates(img, [v, u], order=1, mode='constant', cval=0)
    out = []
    for dx, dy in g['offsets']:
        u, v = project(H, g['X'] + dx, g['Y'] + dy, twist, img.shape[0])
        out.append(ndimage.map_coordinates(img, [v, u], order=1, mode='constant', cval=0))
    return np.median(out, axis=0)


def eye(values):
    """How cleanly values split into two classes (higher is better)."""
    dark, light = np.percentile(values, [15, 85])
    if light - dark < 1e-6:
        return 0.0
    hi = values > (dark + light) / 2
    if hi.all() or not hi.any():
        return 0.0
    return float((values[hi].mean() - values[~hi].mean()) / (values[hi].std() + values[~hi].std() + 1e-6))


def find_twist(img, corners, profile):
    """1-D search for the rolling-shutter twist: coarse scan, then two refinements."""
    best_t, best_s = 0.0, -1.0
    lo, hi, n = -MAX_TWIST, MAX_TWIST, 81
    for _ in range(3):
        for t in np.linspace(lo, hi, n):
            try:
                s = eye(sample(img, corners, profile, float(t), subset=True))
            except Exception:
                continue
            if s > best_s:
                best_t, best_s = float(t), s
        step = (hi - lo) / (n - 1)
        lo, hi, n = best_t - step, best_t + step, 21
    return best_t, best_s


def normalize(vals, profile):
    """Scale one frame's cell values so dark is about 0 and light about 1."""
    v = vals.ravel()[grid(profile)['spots']]
    dark, light = np.percentile(v, [15, 85])
    return (vals - dark) / max(light - dark, 1e-6), float(light - dark)


def thresholds(norm, profile):
    """Candidate bit grids: one global threshold, then a local one for uneven lighting."""
    g = grid(profile)
    yield norm > .5
    # Bits are whitened, so the local mean over data cells sits midway between dark and light.
    m = g['mask'].astype(np.float32)
    size = 25
    num = ndimage.uniform_filter(np.where(g['mask'], norm, 0).astype(np.float32), size, mode='constant')
    den = ndimage.uniform_filter(m, size, mode='constant')
    local = np.where(den > .05, num / np.maximum(den, 1e-6), .5)
    yield norm > local


def try_decode(norm, profile):
    last = None
    for bits in thresholds(norm, profile):
        try:
            return pdr.decode_grid(bits, profile)
        except Exception as e:
            last = e
    raise last


# FINDING THE CORNER SQUARES IN A PICTURE THAT IS NOT CLEAN.
#
# pdr.locate_markers thresholds the picture at a fixed grey and takes the four largest white
# shapes. That is right for the reference renderings it was written against and wrong for a
# phone: an under-exposed fiducial never reaches the fixed grey, sensor noise breaks a square
# into pieces, and on the bright side of an unevenly lit disc the data dots fuse into one
# shape larger than any fiducial. So here the picture is shrunk until a dot is well under a
# pixel (which averages the noise away and turns the half-filled data area into a flat
# grey), the slow change of light across it is subtracted, and what is left standing is
# whatever is solidly brighter than its own surroundings: the squares. Only shapes that are
# roughly square count. Each is then measured again at full size, because a centre found on
# the small picture is only good to about a pixel of the large one.
def locate(img):
    """Fiducial centres (x, y) in pixels: the large one first, then clockwise."""
    h, w = img.shape
    k = max(1, int(min(h, w) // 500))
    small = img[:h // k * k, :w // k * k].reshape(h // k, k, w // k, k).mean(axis=(1, 3))
    small = ndimage.gaussian_filter(small, 1.2)
    local = small - ndimage.gaussian_filter(small, max(small.shape) / 12.0)
    top = float(local.max())
    if top < 8:
        raise ValueError("four fiducials not found")
    lab, n = ndimage.label(local > .4 * top)
    cands = []
    for i, sl in enumerate(ndimage.find_objects(lab)):
        hh, ww = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        area = int((lab[sl] == i + 1).sum())
        if area < 9 or min(hh, ww) / max(hh, ww) < .6 or area / float(hh * ww) < .4:
            continue        # a streak of glare, the rim of the disc, a table edge
        cands.append((area, sl))
    if len(cands) < 4:
        raise ValueError("four fiducials not found")
    cands.sort(key=lambda c: c[0], reverse=True)
    centres = []
    for area, sl in cands[:4]:
        pad = max(3, int(.4 * max(sl[0].stop - sl[0].start, sl[1].stop - sl[1].start)))
        y0, y1 = max(0, (sl[0].start - pad) * k), min(h, (sl[0].stop + pad) * k)
        x0, x1 = max(0, (sl[1].start - pad) * k), min(w, (sl[1].stop + pad) * k)
        crop = ndimage.gaussian_filter(img[y0:y1, x0:x1], max(1.0, k / 2.0))
        lo, hi = np.percentile(crop, [20, 99.5])
        cl, cn = ndimage.label(crop > (lo + hi) / 2)
        if not cn:
            raise ValueError("four fiducials not found")
        sizes = np.bincount(cl.ravel()); sizes[0] = 0
        cy, cx = ndimage.center_of_mass(cl == int(sizes.argmax()))
        centres.append((x0 + cx, y0 + cy, int(sizes.max())))
    centres.sort(key=lambda c: c[2], reverse=True)       # the large (north-west) square first
    xy = np.array([[c[0], c[1]] for c in centres])
    ctr = xy.mean(axis=0)
    ang = np.arctan2(xy[:, 1] - ctr[1], xy[:, 0] - ctr[0])
    return xy[np.argsort((ang - ang[0]) % (2 * np.pi))]


def find_fiducials(img):
    try:
        return locate(img)
    except Exception:
        return np.asarray(pdr.locate_markers(img), float)   # the reference method, for a clean rendering


def px_per_cell(corners, profile):
    m = grid(profile)['marker']
    side = np.mean([np.linalg.norm(corners[i] - corners[(i + 1) % 4]) for i in range(4)])
    return float(side / (2 * m) * grid(profile)['pitch'])


def sharpness(img):
    small = img[::4, ::4]
    return float(ndimage.laplace(small).var())


def read_frames(frames, profiles=ALL_PROFILES, spin='auto', corners=None, budget=90.0):
    """frames: list of 2-D grayscale arrays. Returns (payload, kind, fixed, info). Raises ReadError."""
    t0 = time.time()
    frames = [np.asarray(f, np.float32) for f in frames]
    frames.sort(key=sharpness, reverse=True)
    diag = {'frames': len(frames), 'frame_size': [int(frames[0].shape[1]), int(frames[0].shape[0])]}
    located = []
    for img in frames:
        try:
            c = np.asarray(corners, float) if corners is not None and len(frames) == 1 else find_fiducials(img)
            located.append((img, np.asarray(c, float)))
        except Exception:
            pass
    diag['frames_with_fiducials'] = len(located)
    if not located:
        raise ReadError("four white corner squares not found in any frame", diag)

    first_error = None
    for profile in profiles:
        ppc = px_per_cell(located[0][1], profile)
        diag.setdefault('px_per_cell', {})[profile] = round(ppc, 2)
        if ppc < MIN_PX_PER_CELL:
            first_error = first_error or f"disc is too small in the frame ({ppc:.1f} pixels per dot cell; need about 2.5 or more)"
            continue
        # TWO STACKS, BECAUSE WHETHER THE DISC IS TURNING IS NOT KNOWN YET. Each frame is
        # sampled as a still disc, and again with the twist the search found for it. On a
        # turntable only the second is right. On a still disc the search still returns its
        # best guess, a small twist that noise made look marginally better, and at low
        # resolution that guess is enough to put the outer cells half a dot out. No
        # threshold on the search's score separates those two cases reliably, so neither
        # is assumed: both readings are kept and each stack is tried.
        still, turned, twists = [], [], []
        for i, (img, c) in enumerate(located):
            if time.time() - t0 > budget:
                break
            try:
                norm, contrast = normalize(sample(img, c, profile), profile)
                if contrast < 30:
                    raise ValueError("poor optical contrast")
                try:
                    payload, kind, fixed = try_decode(norm, profile)
                    return payload, kind, fixed, dict(diag, profile=profile, method='single frame', twist_deg=0.0,
                                                      frames_used=1, seconds=round(time.time() - t0, 2))
                except Exception as e:
                    first_error = first_error or str(e)
                norm_t, twist = norm, 0.0
                if spin != 'off':
                    twist, _score = find_twist(img, c, profile)
                    if abs(twist) > 1e-4:
                        norm_t, _ = normalize(sample(img, c, profile, twist), profile)
                        try:
                            payload, kind, fixed = try_decode(norm_t, profile)
                            return payload, kind, fixed, dict(diag, profile=profile, method='single frame, spin corrected',
                                                              twist_deg=round(float(np.degrees(twist)), 3), frames_used=1,
                                                              seconds=round(time.time() - t0, 2))
                        except Exception:
                            pass
                still.append(norm)
                turned.append(norm_t)
                twists.append(twist)
            except Exception as e:
                first_error = first_error or str(e)
                continue
            if len(still) >= 2:
                for stack, label, tw in ((still, '', 0.0),
                                         (turned, ', spin corrected', float(np.degrees(np.median(twists))))):
                    if label and spin == 'off':
                        continue
                    try:
                        payload, kind, fixed = try_decode(np.mean(stack, axis=0), profile)
                        return payload, kind, fixed, dict(diag, profile=profile,
                                                          method=f'{len(stack)} frames combined{label}',
                                                          twist_deg=round(tw, 3), frames_used=len(stack),
                                                          seconds=round(time.time() - t0, 2))
                    except Exception:
                        pass
    diag['seconds'] = round(time.time() - t0, 2)
    msg = first_error or "could not decode"
    if any(k in msg for k in ("RS ", "PDR header", "integrity")):
        msg = f"found the disc, but too many dots were misread for error correction to recover it ({msg})"
    raise ReadError(msg, diag)


# ---------- input handling ----------

def probe_video(path):
    ffprobe = shutil.which('ffprobe')
    if not ffprobe:
        return None
    r = subprocess.run([ffprobe, '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                        'stream=width,height,duration,avg_frame_rate:format=duration', '-of', 'json', str(path)],
                       capture_output=True, text=True, timeout=30)
    try:
        j = json.loads(r.stdout)
        s = j['streams'][0]
        dur = float(s.get('duration') or j.get('format', {}).get('duration') or 0)
        num, _, den = (s.get('avg_frame_rate') or '0/1').partition('/')
        fps = float(num) / float(den or 1) if float(den or 1) else 0.0
        return {'width': int(s['width']), 'height': int(s['height']), 'duration': dur, 'fps': fps}
    except Exception:
        return None


def video_frames(path, max_frames=10, max_seconds=10.0):
    """Evenly spaced grayscale frames from the first seconds of a video (ffmpeg applies rotation)."""
    ffmpeg = shutil.which('ffmpeg')
    info = probe_video(path)
    if not ffmpeg or not info:
        raise ReadError("not an image, and not a video ffmpeg can read")
    dur = min(info['duration'] or 1.0, max_seconds)
    rate = max(max_frames / max(dur, .05), .5)
    if info.get('fps'):
        rate = min(rate, info['fps'])      # never ask for more frames than the video has
    with tempfile.TemporaryDirectory() as d:
        r = subprocess.run([ffmpeg, '-v', 'error', '-y', '-t', str(max_seconds), '-i', str(path),
                            '-vf', f'fps={rate:.4f},format=gray', '-frames:v', str(max_frames), str(Path(d, 'f_%03d.png'))],
                           capture_output=True, timeout=120)
        files = sorted(Path(d).glob('f_*.png'))
        if r.returncode != 0 or not files:
            raise ReadError("could not extract frames from the video")
        return [np.asarray(Image.open(f).convert('L')) for f in files], info


def load_frames(data: bytes):
    """bytes of a photo or a video -> (frames, source, video_info)."""
    try:
        im = Image.open(io.BytesIO(data))
        return [np.asarray(im.convert('L'))], 'photo', None
    except Exception:
        pass
    with tempfile.NamedTemporaryFile(suffix='.bin') as f:
        f.write(data)
        f.flush()
        frames, info = video_frames(f.name)
    return frames, 'video', info


def read_bytes(data, profile='auto', spin='auto', corners=None):
    frames, source, vinfo = load_frames(data)
    profiles = ALL_PROFILES if profile == 'auto' else (profile,)
    payload, kind, fixed, info = read_frames(frames, profiles, spin, corners)
    info['source'] = source
    if vinfo:
        info['video_seconds'] = round(vinfo['duration'], 2)
    return payload, kind, fixed, info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest='cmd', required=True)
    d = sp.add_parser('decode')
    d.add_argument('input'); d.add_argument('output')
    d.add_argument('--profile', choices=['auto'] + list(ALL_PROFILES), default='auto')
    d.add_argument('--spin', choices=['auto', 'off'], default='auto')
    a = ap.parse_args()
    try:
        payload, kind, fixed, info = read_bytes(Path(a.input).read_bytes(), a.profile, a.spin)
    except ReadError as e:
        raise SystemExit(f"FAILED: {e}  {e.diagnostics}")
    Path(a.output).write_bytes(payload)
    print(f"Recovered {len(payload)} bytes, type={kind}, corrected {fixed} RS symbols, "
          f"SHA-256={hashlib.sha256(payload).hexdigest()}\n{info}")


if __name__ == '__main__':
    main()

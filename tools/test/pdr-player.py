"""
THE PDR PLAYER, WITHOUT A PRINTER, A PHONE OR A SERVER.

    python3 tools/test/pdr-player.py

A PDR-1 disc stores a file as raised white dots, and the player (py/pdr) reads it back from
a picture. Nothing here has a real disc to photograph, so the pictures are drawn: the disc
is rendered from the format code, then pushed through what a camera does to it. What is
checked is that each thing the reader claims to cope with is something it copes with, and
that each one FAILS when the part that copes with it is taken out. A reader that passed
all of these with its spin correction switched off would be telling us the pictures were
too easy, not that the correction works.

Six parts:
  1. the reader     still disc, turning disc, frames that only decode together, uneven light
  2. the service    the access code, the read slots, the upload limit
  3. the route      set-pdr-route.py against nginx files in a temp directory, with a
                    stand-in nginx that can be told to refuse the result
  4. the deploy     the player's install_group markers, including the two files
                    check-deploy-markers.sh does not look at (.html and .txt)

  5. making a disc  make_disc.py from a video with a phone's tags on it: the clip fits,
                    the tags are gone, and the result reads back. Needs ffmpeg; without
                    it this part is skipped and says so.
  6. neural audio   the codes-on-a-disc payload: packing, what fits, refusing a damaged
                    payload, and the service's handling of it with a stand-in decoder.
                    The real model (torch and 300 MB of weights) is only exercised when
                    it is installed, and this part says which of the two it did.

Needs numpy, scipy, pillow and fastapi, which are what the player itself needs.
"""
import asyncio
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile

import numpy as np
from scipy import ndimage

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'py', 'pdr'))
sys.dont_write_bytecode = True
import pdr                      # noqa: E402
import pdr_frames as pf         # noqa: E402

FAILS = []


def ok(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        FAILS.append(msg)


# ---- a camera ---------------------------------------------------------------------------
TEXT = b"the dots are the data, and this sentence came off the plastic"
PIXELS, MARK = pdr.encode(TEXT, 2, 'test')
_tmp = tempfile.mkdtemp()
REF = np.asarray(pdr.render(PIXELS, MARK, 'test', os.path.join(_tmp, 'ref.png'), scale=6).convert('L'), np.float32)


def shot(w=1400, h=1050, px=960, angle=0.0, twist=0.0, tilt=(0, 0), blur=0.6, noise=3.0,
         gain=1.0, gradient=0.0, haze=0.0, seed=0):
    """One frame from a rolling-shutter camera. twist is how far (rad) the disc turns
    between the first sensor row and the last; tilt skews the view like an off-axis phone."""
    n = REF.shape[0]
    v, u = np.mgrid[0:h, 0:w].astype(np.float32)
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], float)
    dst = src + np.array([[tilt[0], tilt[1]], [-tilt[1], 0], [0, 0], [0, -tilt[0]]], float)
    Hi = pdr.homography(dst, src)
    den = Hi[2, 0] * u + Hi[2, 1] * v + Hi[2, 2]
    iu = (Hi[0, 0] * u + Hi[0, 1] * v + Hi[0, 2]) / den
    iv = (Hi[1, 0] * u + Hi[1, 1] * v + Hi[1, 2]) / den
    th = angle + twist * (v / h - .5)
    x, y = iu - w / 2, iv - h / 2
    c, s = np.cos(-th), np.sin(-th)
    out = ndimage.map_coordinates(REF, [(s * x + c * y) * n / px + n / 2, (c * x - s * y) * n / px + n / 2],
                                  order=1, mode='constant', cval=64)
    if blur:
        out = ndimage.gaussian_filter(out, blur)
    out = out * gain
    if gradient:
        out = out * (1 + gradient * (u / w - .5) * 2)
    if haze:
        out = out + haze * (u / w)          # stray light: brightens darks and lights alike
    if noise:
        out = out + np.random.default_rng(seed).normal(0, noise, out.shape)
    return np.clip(out, 0, 255).astype(np.uint8)


def reads(frames, **kw):
    """(payload or None, info or the error's diagnostics, error text)."""
    try:
        payload, kind, fixed, info = pf.read_frames(frames, profiles=('test',), **kw)
        return payload, info, ''
    except pf.ReadError as e:
        return None, e.diagnostics, str(e)


# ---- 1: the reader ----------------------------------------------------------------------
print("-- the reader")
got, info, err = reads([shot(angle=.4, tilt=(25, 12))])
ok(got == TEXT, "a still disc, rotated and seen off axis, reads back exactly  " + err)
ok(info.get('method') == 'single frame' and info.get('twist_deg') == 0.0,
   "and it is read as a still disc, with no spin correction applied  (%s)" % info.get('method'))

# A turning disc. 0.10 rad over the frame is 33 1/3 rpm with a 29 ms sensor readout.
spin = shot(angle=1.1, twist=0.10, tilt=(20, 10))
got_off, _, _ = reads([spin], spin='off')
got_on, info_on, err = reads([spin])
ok(got_off is None, "a turning disc does NOT read when spin correction is off (so the picture is a real test)")
ok(got_on == TEXT, "the same picture reads with spin correction on  " + err)
ok(abs(info_on.get('twist_deg', 0) - np.degrees(0.10)) < 0.25,
   "and the twist it measured is the twist that was put in  (%.3f against %.3f deg)"
   % (info_on.get('twist_deg', 0), np.degrees(0.10)))
got_neg, info_neg, err = reads([shot(angle=2.0, twist=-0.13, tilt=(10, 25))])
ok(got_neg == TEXT and info_neg.get('twist_deg', 0) < -7,
   "a disc turning the other way reads too, with a twist of the other sign  " + err)

# THE TWIST HAS TO COME FROM THE PICTURE, NOT FROM A HABIT OF FINDING ONE. On a still disc a
# search that always returns its best guess would return some small non-zero twist and then
# sample every cell slightly off. The reader only believes a twist that clearly sharpens
# the cells, and this is the case that rule is for: noisy, still, and no single frame good.
noisy = [shot(angle=.01 * i, tilt=(15, 8), noise=60, gain=.55, blur=1.0, seed=20 + i) for i in range(8)]
singles = sum(1 for f in noisy if reads([f])[0] == TEXT)
got_many, info_many, err = reads(noisy)
ok(singles == 0, "eight noisy frames: not one of them reads alone  (%d did)" % singles)
ok(got_many == TEXT, "the eight read together  " + err)
ok('combined' in str(info_many.get('method')) and info_many.get('frames_used', 0) >= 2,
   "and the result says it took several frames  (%s)" % info_many.get('method'))
ok('spin' not in str(info_many.get('method')) and info_many.get('twist_deg') == 0.0,
   "as a still disc: no twist was applied to a disc that was not turning")

# The same, on a turntable: noisy AND turning, so frames have to be untwisted before they
# are added together, each by its own measure.
whirl = [shot(angle=.35 * i, twist=.09, tilt=(15, 8), noise=60, gain=.55, blur=1.0, seed=60 + i) for i in range(8)]
singles = sum(1 for f in whirl if reads([f])[0] == TEXT)
got_whirl, info_whirl, err = reads(whirl)
ok(singles == 0, "eight noisy frames of a TURNING disc: none reads alone  (%d did)" % singles)
ok(got_whirl == TEXT and 'combined, spin corrected' in str(info_whirl.get('method')),
   "they read together, untwisted first  (%s)  %s" % (info_whirl.get('method'), err))
ok(abs(info_whirl.get('twist_deg', 0) - np.degrees(.09)) < .5,
   "and the twist reported for the clip is the one put in  (%.2f against %.2f deg)"
   % (info_whirl.get('twist_deg', 0), np.degrees(.09)))
got_whirl_off, _, _ = reads(whirl, spin='off')
ok(got_whirl_off is None, "with spin correction off those frames do not read, alone or together")

# Uneven light. A dim exposure with stray light rising across the frame, so that a black
# cell on the bright side is BRIGHTER than a white dot on the dark side. No single grey
# level separates the two anywhere on the disc.
lit = shot(angle=.2, gain=.4, haze=200, tilt=(15, 5))
got_lit, _, err = reads([lit])
ok(got_lit == TEXT, "a dim disc with stray light across it reads  " + err)
norm, _ = pf.normalize(pf.sample(np.asarray(lit, np.float32), pf.find_fiducials(np.asarray(lit, np.float32)), 'test'), 'test')
try:
    pdr.decode_grid(norm > .5, 'test')
    one_threshold = True
except Exception:
    one_threshold = False
ok(not one_threshold, "and it does NOT read with one threshold for the whole disc (so the local one is doing it)")

# The corner squares in that same picture. The format's own locator wants a fiducial to
# reach a fixed grey, and here the lit side's data dots pass it and the dim side's squares
# may not, so it either gives up or picks four shapes that are not the squares.
try:
    ref_xy = np.asarray(pdr.locate_markers(lit), float)
except Exception:
    ref_xy = None
truth = pf.locate(np.asarray(shot(angle=.2, tilt=(15, 5), noise=0), np.float32))
mine = pf.locate(np.asarray(lit, np.float32))
ok(np.abs(mine - truth).max() < 1.0, "the corner squares are found in it to within a pixel  (%.2f px)" % np.abs(mine - truth).max())
ok(ref_xy is None or np.abs(ref_xy - truth).max() > 5,
   "which the fixed-grey locator cannot do (so the new one is what found them)")
# Something white and bigger than a corner square, beside the disc: the edge of a sheet of
# paper, a strip of window light. It is the largest bright shape in the frame.
strip = shot(angle=.3, tilt=(10, 10))
strip[60:990, 30:75] = 250
got_strip, _, err = reads([strip])
ok(got_strip == TEXT, "a white strip beside the disc is not taken for a corner square  " + err)
clean = shot(angle=.4, tilt=(25, 12), noise=0)
ok(np.abs(pf.locate(np.asarray(clean, np.float32)) - np.asarray(pdr.locate_markers(clean), float)).max() < .25,
   "and on a clean picture the two locators agree to a quarter of a pixel")

# Too small to read is said as too small, with the number, not as a failed checksum.
_, diag, err = reads([shot(w=420, h=320, px=280, blur=.3)])
ok('too small' in err and diag.get('px_per_cell', {}).get('test', 9) < pf.MIN_PX_PER_CELL,
   "a disc too small in the frame is reported as too small  (%s)" % err[:60])
_, diag, err = reads([np.full((300, 400), 40, np.uint8)])
ok('corner squares' in err, "a picture with no disc in it says the corner squares were not found")

# ---- 2: the service ---------------------------------------------------------------------
print("-- the service")
import io                        # noqa: E402
from PIL import Image            # noqa: E402


def png(arr):
    b = io.BytesIO()
    Image.fromarray(arr).save(b, 'PNG')
    return b.getvalue()


def load_server(**env):
    for k in ('PDR_TOKEN', 'PDR_MAX_UPLOAD_MB', 'PDR_MAX_READS'):
        os.environ.pop(k, None)
    os.environ.update(env)
    sys.modules.pop('server', None)
    import server
    return server


def call(server, method, path, body=b'', headers=None, query='', declare=True):
    """Drive the ASGI app directly: no socket, no client library. declare=False sends no
    Content-Length, as a chunked upload does; an integer sends that number instead."""
    hdrs = [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
    if declare is True:
        hdrs.append((b'content-length', str(len(body)).encode()))
    elif declare is not False:
        hdrs.append((b'content-length', str(declare).encode()))
    scope = {'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1', 'method': method,
             'path': path, 'raw_path': path.encode(), 'query_string': query.encode(), 'headers': hdrs,
             'scheme': 'http', 'server': ('test', 80), 'client': ('test', 1), 'root_path': ''}
    sent = {'status': None, 'body': b'', 'headers': {}}
    state = {'done': False}

    async def receive():
        if not state['done']:
            state['done'] = True
            return {'type': 'http.request', 'body': body, 'more_body': False}
        await asyncio.sleep(3600)

    async def send(m):
        if m['type'] == 'http.response.start':
            sent['status'] = m['status']
            sent['headers'] = {k.decode(): v.decode() for k, v in m.get('headers', [])}
        elif m['type'] == 'http.response.body':
            sent['body'] += m.get('body', b'')

    asyncio.run(server.app(scope, receive, send))
    return sent['status'], sent['body'], sent['headers']


DISC = png(shot(angle=.3, tilt=(10, 10)))

srv = load_server()
st, body, _ = call(srv, 'POST', '/api/decode', DISC, query='profile=test&format=file')
ok(st == 200 and body == TEXT, "open service: a posted picture comes back as the text on the disc  (HTTP %s)" % st)
st, body, _ = call(srv, 'POST', '/api/decode', b'this is not a picture', query='profile=test')
ok(st == 422 and b'detail' in body, "something that is not a picture is a 422 with a reason, not a 500  (HTTP %s)" % st)
st, body, _ = call(srv, 'GET', '/')
ok(st == 200 and re.search(rb"fetch\(\s*['\"]api/decode", body) and not re.search(rb"['\"]/api/", body),
   "the page is served, and calls the API by a relative path so it works under /pdr/")

srv = load_server(PDR_TOKEN='open-sesame')
st, _, _ = call(srv, 'POST', '/api/decode', DISC, query='profile=test')
ok(st == 401, "with an access code set, a request without it is refused  (HTTP %s)" % st)
st, _, _ = call(srv, 'POST', '/api/decode', DISC, {'X-PDR-Token': 'open-sesam'}, query='profile=test')
ok(st == 401, "and so is one with the wrong code  (HTTP %s)" % st)
st, body, _ = call(srv, 'POST', '/api/decode', DISC, {'X-PDR-Token': 'open-sesame'}, query='profile=test&format=file')
ok(st == 200 and body == TEXT, "and the right code is let in  (HTTP %s)" % st)
st, body, _ = call(srv, 'GET', '/api/health')
ok(st == 200 and b'open-sesame' not in body and b'"token_required":true' in body,
   "the health answer says a code is required and does not say what it is")

srv = load_server(PDR_MAX_READS='2')
srv._reading = 2
st, body, hd = call(srv, 'POST', '/api/decode', DISC, query='profile=test')
ok(st == 503 and hd.get('retry-after') == '5', "with every read slot taken, the next upload is told to come back  (HTTP %s)" % st)
srv._reading = 1
st, body, _ = call(srv, 'POST', '/api/decode', DISC, query='profile=test&format=file')
ok(st == 200 and body == TEXT, "and with one slot free it is read  (HTTP %s)" % st)
ok(srv._reading == 1, "a finished read gives its slot back  (%d held)" % srv._reading)
st, _, _ = call(srv, 'POST', '/api/decode', b'not a picture', query='profile=test')
ok(srv._reading == 1, "and so does a read that failed  (%d held)" % srv._reading)

srv = load_server(PDR_MAX_UPLOAD_MB='1')
# Two separate refusals, and each is tested where the other cannot help it. An upload that
# SAYS it is too large is turned away on its header, before a byte of it is read. An upload
# that says nothing (or lies) is counted as it arrives and cut off at the limit.
st, _, _ = call(srv, 'POST', '/api/decode', b'small', query='profile=test', declare=5 * 1024 * 1024)
ok(st == 413, "an upload that declares itself over the limit is a 413 on the header alone  (HTTP %s)" % st)
st, _, _ = call(srv, 'POST', '/api/decode', b'x' * (1024 * 1024 + 1), query='profile=test', declare=False)
ok(st == 413, "an upload that declares nothing is counted, and is a 413 when it passes the limit  (HTTP %s)" % st)

# ---- 3: the route -----------------------------------------------------------------------
print("-- the route")
ROUTE = os.path.join(ROOT, 'tools', 'ops', 'set-pdr-route.py')

SITE = """# the challenge stub
server {
    listen 80;
    server_name gene.clinic www.gene.clinic;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl;
    server_name gene.clinic www.gene.clinic;
    root /eln;
    client_max_body_size 5m;
    location ~* \\.(js|css|png)$ { expires 1h; }
    location / { try_files $uri /index.html; }
}
"""
OTHER = """server {
    listen 443 ssl;
    server_name example.org;
    root /srv/other;
}
"""


def sandbox(nginx_ok=True, site=SITE):
    d = tempfile.mkdtemp()
    conf = os.path.join(d, 'nginx', 'sites-enabled')
    os.makedirs(conf)
    open(os.path.join(conf, 'gene'), 'w').write(site)
    open(os.path.join(conf, 'other'), 'w').write(OTHER)
    open(os.path.join(conf, 'gene.bak'), 'w').write(site)        # somebody's backup: must not be edited
    bindir = os.path.join(d, 'bin')
    os.makedirs(bindir)
    fake = os.path.join(bindir, 'nginx')
    # -t passes or fails as told; -s reload always works. Every call is logged.
    open(fake, 'w').write('#!/bin/sh\necho "$@" >> "%s/calls"\n[ "$1" = "-t" ] && { echo "nginx: test"; exit %d; }\nexit 0\n'
                          % (d, 0 if nginx_ok else 1))
    os.chmod(fake, os.stat(fake).st_mode | stat.S_IEXEC)
    return d


def route(d, *args):
    env = dict(os.environ, PATH=os.path.join(d, 'bin') + os.pathsep + os.environ['PATH'])
    r = subprocess.run([sys.executable, ROUTE, '--nginx-dir', os.path.join(d, 'nginx'),
                        '--backup-dir', os.path.join(d, 'backups')] + list(args),
                       capture_output=True, text=True, env=env)
    return r.returncode, r.stdout + r.stderr


def conf(d, name='gene'):
    return open(os.path.join(d, 'nginx', 'sites-enabled', name)).read()


d = sandbox()
rc, out = route(d)
t = conf(d)
https = t[t.index('listen 443'):]
stub = t[:t.index('listen 443')]
ok(rc == 0 and 'location ^~ /pdr/' in https and 'proxy_pass http://127.0.0.1:8765/;' in https,
   "the route is written into the block that serves the site  " + out.strip().split('\n')[-1])
ok('/pdr' not in stub, "and not into the port-80 block that only answers the certificate challenge")
ok(conf(d, 'other') == OTHER and conf(d, 'gene.bak') == SITE, "another site and a leftover backup are untouched")
ok('client_max_body_size 100m' in https and 'proxy_request_buffering off' in https,
   "it carries its own upload limit, above the 5m the site sets for everything else")
ok(open(os.path.join(d, 'backups', 'gene.before-pdr')).read() == SITE and not os.path.exists(
    os.path.join(d, 'nginx', 'sites-enabled', 'gene.before-pdr')),
   "the original is kept, and kept OUTSIDE the directory nginx includes")
calls = open(os.path.join(d, 'calls')).read().split('\n')
ok(calls[0] == '-t' and '-s reload' in calls[1], "nginx tested the result before it was asked to reload")
rc2, out2 = route(d)
ok(rc2 == 0 and conf(d) == t and 'Nothing to change' in out2, "running it again changes nothing and says so")
rc3, _ = route(d, '--port', '9001')
t3 = conf(d)
ok(rc3 == 0 and '127.0.0.1:9001/' in t3 and '8765' not in t3 and t3.count('location ^~ /pdr/') == 1,
   "a new port replaces the old route rather than adding a second one")
rc4, out4 = route(d, '--show')
ok(rc4 == 0 and 'http://127.0.0.1:9001/' in out4, "--show reports where /pdr/ goes")
rc5, _ = route(d, '--remove')
ok(rc5 == 0 and conf(d) == SITE, "--remove puts the file back byte for byte")
shutil.rmtree(d)

d = sandbox(nginx_ok=False)
rc, out = route(d)
ok(rc != 0 and conf(d) == SITE and 'put back' in out, "when nginx refuses the result the file is put back exactly as it was")
ok('reload' not in open(os.path.join(d, 'calls')).read(), "and nginx is not reloaded")
shutil.rmtree(d)

d = sandbox(site=SITE.replace('    location / { try_files', '    location /pdr/ { return 418; }\n    location / { try_files'))
before = conf(d)
rc, out = route(d)
ok(rc != 0 and conf(d) == before and 'did not write it' in out,
   "a /pdr location somebody else wrote is left alone, and the script stops")
shutil.rmtree(d)

d = sandbox(site=SITE.replace('    root /eln;\n', ''))
rc, out = route(d)
ok(rc != 0 and conf(d) == SITE.replace('    root /eln;\n', '') and 'none has a root' in out,
   "a site with no serving block is not edited, and that is an error rather than a quiet success")
shutil.rmtree(d)

# ---- 4: the deploy ----------------------------------------------------------------------
print("-- the deploy")
deploy = open(os.path.join(ROOT, 'tools', 'ops', 'deploy-all.sh')).read()
m = re.search(r'install_group "the PDR player[^"]*" \\\n((?:\s+"[^"\n]+"(?: \\)?\n)+)', deploy)
ok(bool(m), "deploy-all.sh has an install_group for the player")
pairs = re.findall(r'"([^":]+):([^"\n]+)"', m.group(1)) if m else []
listed = [p for p, _ in pairs]
for path, marker in pairs:
    full = os.path.join(ROOT, path)
    ok(os.path.isfile(full) and marker in open(full, encoding='utf-8').read(),
       "marker present in %s" % path)
# setup-pdr.sh refuses to start without these. Each has to be something the group installs,
# or the setup would demand a file that no deploy ever delivers.
setup = open(os.path.join(ROOT, 'tools', 'ops', 'setup-pdr.sh')).read()
need = re.search(r'for f in ([^;]+); do\n\s+\[\[ -f "\$PDR_DIR/\$f" \]\]', setup)
needed = need.group(1).split() if need else []
ok(len(needed) >= 4 and all(('py/pdr/' + f) in listed for f in needed),
   "every file setup-pdr.sh insists on is one the group installs  (%s)" % ' '.join(needed))
# And everything the service imports from its own directory is in the group too.
local = set()
for f in ('server.py', 'pdr_frames.py', 'build.py'):
    for mod in re.findall(r'^(?:import|from)\s+(pdr\w*)', open(os.path.join(ROOT, 'py', 'pdr', f)).read(), flags=re.M):
        local.add('py/pdr/%s.py' % mod)
ok(local and all(p in listed for p in local), "every local module the player imports is in the group  (%s)" % ' '.join(sorted(local)))
# run-pdr-gpu.sh runs the same files from a checkout. Anything it insists on has to exist.
gpu = open(os.path.join(ROOT, 'tools', 'ops', 'run-pdr-gpu.sh')).read()
gneed = re.search(r'for f in ([^;]+); do\n\s+\[\[ -f "\$PDR_DIR/\$f" \]\]', gpu)
gneeded = gneed.group(1).split() if gneed else []
ok(len(gneeded) >= 5 and all(os.path.isfile(os.path.join(ROOT, 'py', 'pdr', f)) for f in gneeded) and 'neural.py' in gneeded,
   "every file run-pdr-gpu.sh insists on exists in py/pdr  (%s)" % ' '.join(gneeded))
win = [l for l in gpu.split('\n') if re.search(r'netsh |NetFirewallRule', l) and not l.lstrip().startswith('#')]
ok(re.search(r'uvicorn server:app --host 0\.0\.0\.0', gpu) and len(win) >= 4 and all(l.lstrip().startswith('say "') for l in win),
   "it listens on the network, and every Windows network command in it is printed, none run  (%d lines)" % len(win))
unit = re.search(r'ExecStart=\S+ -m uvicorn (\w+):app', setup)
ok(bool(unit) and ('py/pdr/%s.py' % unit.group(1)) in listed, "the unit starts a module the group installs")

# ---- 5: making a disc -------------------------------------------------------------------
print("-- making a disc")
if not (shutil.which('ffmpeg') and shutil.which('ffprobe')):
    print("SKIPPED: ffmpeg is not installed here, so NOTHING about make_disc.py was checked")
else:
    import make_disc as md       # noqa: E402
    quiet = lambda *a, **k: None
    work = tempfile.mkdtemp()
    mov = os.path.join(work, 'IMG_0001.MOV')
    # A phone video in miniature: a picture track, a stereo sound track, and the tags an
    # iPhone writes, including where it was shot. The position and time are made up.
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12:sample_rate=48000',
                    '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=5:duration=12', '-ac', '2', '-c:a', 'aac', '-c:v', 'mpeg4',
                    '-movflags', 'use_metadata_tags',
                    '-metadata', 'com.apple.quicktime.location.ISO6709=+00.0000+000.0000+000.000/',
                    '-metadata', 'creation_time=2001-02-03T04:05:06Z', mov], check=True)

    # The premise first: left to itself, ffmpeg DOES carry the location across. If it did
    # not, every check below that the tags are gone would pass without proving anything.
    raw, _ = md.make_clip(mov, start=1, length=1.0, profile='record', keep_metadata=True, log=quiet)
    ok(b'ISO6709' in raw and any('location' in k for k in md.opus_tags(raw)),
       "premise: an unstripped clip does carry the phone's location tag")

    data, info = md.make_clip(mov, start=1, length=1.0, profile='record', log=quiet)
    ok(md.opus_tags(data) in ([], ['encoder']) and b'ISO6709' not in data and b'2001-02-03' not in data,
       "the clip that goes on the disc has no tags from the source  (%s)" % md.opus_tags(data))
    ok(info['channels'] == 2 and info['bitrate'] == 128000,
       "a short clip gets the ceiling bitrate in stereo, not more  (%s b/s, %s ch)" % (info['bitrate'], info['channels']))

    # Capacity over duration says 18.0 kb/s for ten seconds on the 12-inch disc. The container
    # costs more than that leaves, so the first attempt has to come out too big and a later
    # one has to fit, close under the limit.
    data20, info20 = md.make_clip(mov, start=0, length=10.0, profile='record', log=quiet)
    ok(len(data20) <= pdr.capacity('record'), "ten seconds is fitted onto the 12-inch disc  (%d of %d bytes)" % (len(data20), pdr.capacity('record')))
    ok(len(info20['tries']) >= 2 and info20['tries'][0][1] > pdr.capacity('record'),
       "by encoding and measuring: the first, arithmetic bitrate came out too big  (%s)" % info20['tries'])
    ok(len(data20) > .93 * pdr.capacity('record'), "and what it settled on uses the disc, within 7%%  (%.0f%%)" % (100.0 * len(data20) / pdr.capacity('record')))
    ok(info20['channels'] == 1, "at that bitrate it goes mono  (%s ch)" % info20['channels'])

    try:
        md.make_clip(mov, start=0, length=12.0, profile='test', log=quiet)
        refused = ''
    except md.MakeError as e:
        refused = str(e)
    ok('does not fit' in refused and 'longest clip that can fit' in refused,
       "a clip that cannot fit is refused, with the longest length that could  (%s)" % refused[:48])
    try:
        md.make_clip(mov, start=0, length=10.0, profile='record', bitrate=64000, log=quiet)
        forced = ''
    except md.MakeError as e:
        forced = str(e)
    ok('64 kb/s' in forced, "a forced bitrate that does not fit is refused rather than quietly lowered")

    # The whole thing, on the small disc so the mesh is quick.
    out = os.path.join(work, 'disc.stl')
    made = md.make_disc(mov, out, start=2, length=1.0, profile='test', log=quiet)
    clip = open(os.path.join(work, 'disc.opus'), 'rb').read()
    ok(os.path.getsize(out) == 84 + 50 * made['triangles'] and made['triangles'] > 100000,
       "the model is written, and is the size its triangle count says  (%d triangles)" % made['triangles'])
    try:
        seen, _, _, _ = pf.read_bytes(open(os.path.join(work, 'disc.png'), 'rb').read(), 'test')
    except pf.ReadError as e:
        seen = str(e)
    ok(seen == clip, "the player reads the disc's picture back to exactly the clip written beside it")
    dur = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0',
                          os.path.join(work, 'disc.opus')], capture_output=True, text=True).stdout.strip()
    ok(dur and abs(float(dur) - 1.0) < .1, "and that clip is one second of playable Opus  (%s s)" % dur)

    # The tag check itself, on a file with tags in it: it must refuse, and name them.
    real = md.encode_once
    md.encode_once = lambda src, dst, start, length, bitrate, channels, keep: real(src, dst, start, length, bitrate, channels, True)
    try:
        md.make_clip(mov, start=1, length=1.0, profile='record', log=quiet)
        caught = ''
    except md.MakeError as e:
        caught = str(e)
    md.encode_once = real
    ok('still carries tags' in caught and 'location' in caught,
       "if the stripping ever stops working, the clip is refused and the tags are named  (%s)" % caught[:40])

    # A neural disc from the same video, with a stand-in for the model: what is checked is
    # the choice of detail level and that the result is a kind-3 disc the reader returns.
    import neural as nn_         # noqa: E402
    real_enc, real_dec = nn_.encode, nn_.decode
    asked = []
    def fake_encode(wav, codebooks=9, progress=None):
        asked.append(codebooks)
        fr = int(np.ceil(len(wav) / nn_.HOP))
        return nn_.pack(np.random.default_rng(5).integers(0, 1024, (codebooks, fr)), len(wav))
    nn_.encode = fake_encode
    nn_.decode = lambda payload, progress=None: (np.zeros(nn_.unpack(payload)[1], np.float32), nn_.SAMPLE_RATE)
    try:
        nout = os.path.join(work, 'ndisc.stl')
        nmade = md.make_disc(mov, nout, start=1, length=4.0, profile='test', codec='neural', log=quiet)
        cap_t = pdr.capacity('test')
        ok(asked[-1] == nmade['codebooks'] == nn_.codebooks_that_fit(4.0, cap_t) and 1 <= asked[-1] < 9,
           "a neural clip uses as many codebooks as fit and no more  (%d for 4 s on the small disc)" % asked[-1])
        ok(nn_.payload_bytes(nn_.frames_for(4.0), asked[-1] + 1) > cap_t >= nmade['bytes'],
           "one more codebook would not have fitted  (%d of %d bytes used)" % (nmade['bytes'], cap_t))
        seen_n, kind_n, _, _ = pf.read_bytes(open(os.path.join(work, 'ndisc.png'), 'rb').read(), 'test')
        ok(kind_n == 3 and seen_n == open(os.path.join(work, 'ndisc.pdrn'), 'rb').read(),
           "the disc reads back as a neural payload, identical to the codes written beside it")
        ok(os.path.getsize(os.path.join(work, 'ndisc.wav')) > 44 + 2 * 3.9 * 44100,
           "and a WAV of what it will sound like is written to listen to first")
        for bad, why in ((dict(length=11.9), 'does not fit'), (dict(length=4.0, codebooks=9), 'At most')):
            try:
                md.make_disc(mov, nout, start=0, profile='test', codec='neural', log=quiet, **bad)
                said = ''
            except md.MakeError as e:
                said = str(e)
            ok(why in said, "neural: %s is refused with a reason  (%s)" % (bad, said[:44]))
    finally:
        nn_.encode, nn_.decode = real_enc, real_dec
    shutil.rmtree(work, ignore_errors=True)

# ---- 6: neural audio --------------------------------------------------------------------
print("-- neural audio")
import neural                    # noqa: E402
rng6 = np.random.default_rng(6)
for ncb, fr in ((1, 1), (2, 87), (9, 300), (3, 1001)):
    codes = rng6.integers(0, 1024, (ncb, fr))
    codes[0, 0], codes[-1, -1] = 1023, 0                 # the extremes, at the two ends
    smp = fr * neural.HOP - 37 if fr > 1 else 400
    blob = neural.pack(codes, smp)
    back, bsmp = neural.unpack(blob)
    ok(np.array_equal(back, codes) and bsmp == smp and len(blob) == neural.payload_bytes(fr, ncb),
       "codes survive packing: %d codebook(s) x %d frames in %d bytes" % (ncb, fr, len(blob)))
good = neural.pack(rng6.integers(0, 1024, (3, 50)), 50 * neural.HOP)
def refuses(blob):
    try:
        neural.unpack(blob)
        return ''
    except neural.NeuralError as e:
        return str(e)
ok('header describes' in refuses(good[:-1]), "a payload one byte short is refused, not padded out with silence")
ok('header describes' in refuses(good + b'\0'), "and so is one a byte too long")
ok(refuses(b'OggS' + good[4:]) != '', "a payload that is not neural audio is refused")
ok(refuses(good[:4] + bytes([9]) + good[5:]) != '', "a version this player does not know is refused")
# Built so the LENGTH agrees with the header, or the length check would refuse them first
# and the codebook check would never be reached.
ten = neural.HEADER.pack(neural.MAGIC, 1, neural.CODEC_DAC44, 10, 10, 4, 4 * neural.HOP) + bytes(50)
none = neural.HEADER.pack(neural.MAGIC, 1, neural.CODEC_DAC44, 0, 10, 4, 4 * neural.HOP)
ok('not sane' in refuses(ten) and 'not sane' in refuses(none), "ten codebooks, or none, is refused even when the length adds up")
hdr = neural.HEADER.unpack_from(good)
ok(refuses(neural.HEADER.pack(*hdr[:6], 51 * neural.HOP) + good[neural.HEADER.size:]) != '',
   "a sample count that does not go with the frame count is refused")
cap = pdr.capacity('record')
ok([neural.codebooks_that_fit(sec, cap) for sec in (10, 23, 30, 60, 100, 200, 209)] == [9, 9, 6, 3, 2, 1, 0],
   "what fits on the 12-inch disc: 9 codebooks to 23 s, 3 at a minute, 1 at 200 s, nothing at 209 s  (%s)"
   % [neural.codebooks_that_fit(sec, cap) for sec in (10, 23, 30, 60, 100, 200, 209)])
ok(all(neural.payload_bytes(neural.frames_for(sec), neural.codebooks_that_fit(sec, cap)) <= cap for sec in (1, 23.2, 59.9, 104, 208)),
   "and whatever it says fits, does")
ok(205 < neural.longest_seconds(cap) < 209, "the longest neural clip the disc holds is about 208 s  (%.1f)" % neural.longest_seconds(cap))

# The service, with a stand-in for the model.
ndisc_codes = rng6.integers(0, 1024, (2, 60))
npayload = neural.pack(ndisc_codes, 60 * neural.HOP)
npx, nmk = pdr.encode(npayload, 3, 'test')
NDISC = png(np.asarray(pdr.render(npx, nmk, 'test', os.path.join(tempfile.mkdtemp(), 'n.png'), scale=6).convert('L')))
srv = load_server()
calls = []
def stand_in(payload, progress=None):
    calls.append(len(payload))
    c, smp = neural.unpack(payload)
    return (0.2 * np.sin(np.arange(smp) * 0.06)).astype(np.float32), neural.SAMPLE_RATE
real_decode, srv.neural.decode, srv.FFMPEG = neural.decode, stand_in, None
st, body, hd = call(srv, 'POST', '/api/decode', NDISC, query='profile=test&format=file')
ok(st == 200 and hd.get('content-type') == 'audio/wav' and body[:4] == b'RIFF' and len(body) == 44 + 2 * 60 * neural.HOP,
   "a neural disc posted to the service comes back as audio of the right length  (HTTP %s, %d bytes)" % (st, len(body)))
ok(calls == [len(npayload)], "the decoder was handed exactly the payload that was on the disc")
st, body2, _ = call(srv, 'POST', '/api/decode', NDISC, query='profile=test&format=file')
ok(st == 200 and body2 == body and len(calls) == 1, "the same disc again is answered from memory, not decoded twice  (%d decodes)" % len(calls))
st, jbody, _ = call(srv, 'POST', '/api/decode', NDISC, query='profile=test')
ok(st == 200 and b'"kind":"neural audio"' in jbody and b'"codebooks":2' in jbody, "and the JSON answer says it was neural audio and at what detail")
ok(b'"device":' in jbody, "and which processor decoded it, so a slow answer can be told from a card that was not used")
ok(srv._reading == 0, "the read slot is given back after a neural disc  (%d held)" % srv._reading)

def no_model(payload, progress=None):
    raise neural.ModelMissing("torch is not installed")
srv = load_server()
srv.neural.decode = no_model
st, body, _ = call(srv, 'POST', '/api/decode', NDISC, query='profile=test')
ok(st == 503 and b'the disc was read' in body and b'setup-pdr.sh --neural' in body,
   "a server without the model says the disc was read and what to install  (HTTP %s)" % st)
ok(srv._reading == 0, "and gives its slot back  (%d held)" % srv._reading)
other_px, other_mk = pdr.encode(b'something else', 7, 'test')
ODISC = png(np.asarray(pdr.render(other_px, other_mk, 'test', os.path.join(tempfile.mkdtemp(), 'o.png'), scale=6).convert('L')))
st, body, _ = call(srv, 'POST', '/api/decode', ODISC, query='profile=test')
ok(st == 422 and b'payload type (7)' in body, "a payload type the player does not know is said to be that, not shown as text  (HTTP %s)" % st)
srv.neural.decode = real_decode

ready, why = neural.available()
if not ready:
    print("SKIPPED: the real model was NOT run (%s). The codec itself is unchecked by this run." % why)
else:
    tt = np.arange(2 * neural.SAMPLE_RATE) / neural.SAMPLE_RATE
    tone = sum(a * np.sin(2 * np.pi * f * tt) for a, f in ((.3, 220), (.2, 277.2), (.2, 329.6), (.1, 880))).astype(np.float32)
    tone *= (0.6 + 0.4 * np.sign(np.sin(2 * np.pi * 2 * tt))).astype(np.float32)
    full = neural.encode(tone, 9)
    def spectrum(a):
        f = np.abs(np.fft.rfft(np.lib.stride_tricks.sliding_window_view(a, 2048)[::512] * np.hanning(2048), axis=1))
        return np.log10(f[:, 5:400] + 1e-3)
    ref = spectrum(neural.normalize_level(tone))
    dist = {}
    for ncb in (9, 3, 1):
        cc, smp = neural.unpack(full)
        y, rate = neural.decode(neural.pack(cc[:ncb], smp))
        dist[ncb] = float(np.sqrt(((spectrum(y) - ref) ** 2).mean()))
        ok(len(y) == len(tone) and rate == 44100 and np.isfinite(y).all() and 0.02 < float(np.sqrt((y ** 2).mean())) < 0.5,
           "real model, %d codebook(s): decodes to audio of the right length and a sane level" % ncb)
    ok(dist[9] < dist[3] < dist[1], "real model: more codebooks is closer to the input  (%s)" % {k: round(v, 3) for k, v in dist.items()})
    import torch                 # noqa: E402
    ok(neural.device() == ('cuda' if torch.cuda.is_available() else 'cpu'),
       "real model: left to choose, it runs on the card when there is one  (%s)" % neural.device())
    def chosen(value):
        old = os.environ.get('PDR_DEVICE')
        os.environ['PDR_DEVICE'] = value
        try:
            return neural.pick_device()
        except neural.ModelMissing as e:
            return 'refused: ' + str(e)
        finally:
            os.environ.pop('PDR_DEVICE', None)
            if old is not None:
                os.environ['PDR_DEVICE'] = old
    ok(chosen('cpu') == 'cpu', "real model: PDR_DEVICE=cpu means the CPU")
    ok(chosen('gpu').startswith('refused'), "real model: a device name it does not know is refused")
    if not torch.cuda.is_available():
        ok(chosen('cuda').startswith('refused') and 'CUDA' in chosen('cuda'),
           "real model: asking for a card that is not there is an error, not a quiet run on the CPU")
    else:
        ok(chosen('cuda') == 'cuda', "real model: PDR_DEVICE=cuda is honoured where there is a card")
    c9, _ = neural.unpack(full)
    ok(np.array_equal(neural.unpack(neural.encode(tone, 2))[0], c9[:2]),
       "real model: the first codebooks of a 9-codebook encode ARE the 2-codebook encode")

shutil.rmtree(_tmp, ignore_errors=True)
print()
if FAILS:
    print("%d FAILED" % len(FAILS))
    sys.exit(1)
print("all passed")

#!/usr/bin/env python3
"""
Give the PDR player a path on the site: https://gene.clinic/pdr/ -> the service on localhost.

    sudo python3 set-pdr-route.py                    # gene.clinic/pdr/ -> 127.0.0.1:8765
    sudo python3 set-pdr-route.py --show             # what is set now
    sudo python3 set-pdr-route.py --remove           # take it out again
    sudo python3 set-pdr-route.py --host baja.bio --port 8765

The player (py/pdr/server.py) is its own service on a local port. A phone can only use the
camera from an https page, and the site already has the certificate, so the player is
reached as a path under the site rather than on a port of its own.

WHAT IS WRITTEN, between two marker lines so --remove can find exactly it and nothing else:

    location = /pdr  { return 301 /pdr/; }
    location ^~ /pdr/ { proxy_pass http://127.0.0.1:PORT/; ... }

THE ^~ IS NOT DECORATION. Most site configurations carry a regex location for static files,
something like ~* \\.(js|css|png)$, and nginx prefers a matching regex over a plain prefix.
Without ^~ a request for /pdr/ that happened to end in one of those extensions would be
answered from the site's own root, as a 404, by a block that has never heard of the player.

THE READ TIMEOUT IS LONG ON PURPOSE. A neural disc decodes at roughly the speed it plays,
so a three-minute disc holds the request open for minutes, and nginx's default of 60 s
would cut it off with a 504 while the service was still working.

THE UPLOAD LIMIT IS SET HERE AS WELL AS IN THE SERVICE. nginx refuses a body over 1 MB by
default, with a 413 of its own that never reaches the service, and a single phone photo is
several times that. The service's limit is the one that means something; this one only has
to be no smaller.

Like set-home-redirect.py, which this follows: it edits the server block that actually
serves the site (the one for that server_name with a root, not the port-80 challenge stub),
`nginx -t` has to pass before anything is reloaded, the original is put straight back if it
does not, and the backup goes under /var/backups/baja/nginx/ rather than beside the file,
where a wildcard include would load it as a second server block.
"""
import os, re, shutil, subprocess, sys

BEGIN = '# PDR player begin (set-pdr-route.py)'
END = '# PDR player end (set-pdr-route.py)'

args = sys.argv[1:]
show = '--show' in args
remove = '--remove' in args
host = 'gene.clinic'
port = '8765'
conf_dirs = ['/etc/nginx']
backups = '/var/backups/baja/nginx'
for flag in ('--host', '--port', '--nginx-dir', '--backup-dir'):
    if flag in args:
        i = args.index(flag)
        if i + 1 >= len(args):
            sys.exit(flag + ' needs a value.')
        v = args[i + 1]
        if flag == '--host': host = v
        elif flag == '--port': port = v
        elif flag == '--nginx-dir': conf_dirs = [v]
        else: backups = v
        del args[i:i + 2]

if not re.fullmatch(r'[0-9]{2,5}', port) or not 1 <= int(port) <= 65535:
    sys.exit('--port has to be a port number.')


def route():
    return ('\n    ' + BEGIN + '\n'
            '    location = /pdr { return 301 /pdr/; }\n'
            '    location ^~ /pdr/ {\n'
            '        proxy_pass http://127.0.0.1:' + port + '/;\n'
            '        proxy_set_header Host $host;\n'
            '        proxy_set_header X-Forwarded-Proto $scheme;\n'
            '        client_max_body_size 100m;\n'
            '        proxy_request_buffering off;\n'
            '        proxy_read_timeout 900s;\n'
            '    }\n'
            '    ' + END + '\n')


# Everything this script wrote, and only that: from its first marker line to its last.
WRITTEN = re.compile(r'\n[^\n]*' + re.escape(BEGIN) + r'.*?' + re.escape(END) + r'[^\n]*\n', flags=re.S)
# A /pdr location of any spelling: exact, prefix, ^~ or regex.
OWN_LOCATION = re.compile(r'^\s*location\s+(?:=\s*|\^~\s*|~\*?\s*)?\^?/pdr(?:/|\b)', flags=re.M)


def files():
    out = []
    for d in conf_dirs:
        for root, _dirs, names in os.walk(d):
            for n in names:
                p = os.path.join(root, n)
                if os.path.islink(p) or not os.path.isfile(p):
                    continue
                # A backup, someone's editor leftover, a disabled site: not the live
                # configuration, and editing one would be editing nothing.
                if re.search(r'\.(bak|orig|save|swp|disabled|before-[a-z0-9]+)$|~$|\.dpkg-|\.ucf-', n):
                    continue
                try:
                    if os.path.getsize(p) > 2 * 1024 * 1024:
                        continue
                    t = open(p, encoding='utf-8', errors='replace').read()
                except OSError:
                    continue
                if re.search(r'^\s*server_name\s[^;]*\b' + re.escape(host) + r'\b', t, flags=re.M):
                    out.append((p, t))
    return out


def blocks(text):
    """Every server { ... } in the file, as (start, end) over the braces."""
    out = []
    for m in re.finditer(r'^\s*server\s*\{', text, flags=re.M):
        i = text.index('{', m.start())
        depth, j = 0, i
        while j < len(text):
            if text[j] == '{': depth += 1
            elif text[j] == '}':
                depth -= 1
                if depth == 0:
                    out.append((m.start(), j + 1))
                    break
            j += 1
    return out


def serving_block(text):
    """The block for this host that actually serves the site, not the challenge stub."""
    best = None
    for a, b in blocks(text):
        body = text[a:b]
        if not re.search(r'^\s*server_name\s[^;]*\b' + re.escape(host) + r'\b', body, flags=re.M):
            continue
        if not re.search(r'^\s*root\s+\S+;', body, flags=re.M):
            continue        # the port-80 certbot block has no root of its own
        if best is None or len(body) > len(text[best[0]:best[1]]):
            best = (a, b)
    return best


found = files()
if not found:
    sys.exit('No nginx file mentions server_name ' + host + '. Nothing was changed.')

if show:
    for p, t in found:
        for a, b in blocks(t):
            body = t[a:b]
            if host not in body:
                continue
            has_root = re.search(r'^\s*root\s+(\S+);', body, flags=re.M)
            print('%s  %s' % (p, 'serves the site from ' + has_root.group(1) if has_root
                              else '(no root: a redirect or challenge block)'))
            got = WRITTEN.search(body)
            if got:
                to = re.search(r'proxy_pass\s+([^;]+);', got.group(0))
                print('    /pdr/  -> ' + (to.group(1) if to else '(written by this script, no proxy_pass found)'))
            elif OWN_LOCATION.search(body):
                print('    /pdr/  has a location this script did not write')
            elif has_root:
                print('    /pdr/  not set: the player is not reachable from outside')
    sys.exit(0)

changed = []
for p, t in found:
    orig = t
    if remove:
        t = WRITTEN.sub('\n', t)
    else:
        blk = serving_block(t)
        if not blk:
            continue
        a, b = blk
        body = t[a:b]
        got = WRITTEN.search(body)
        if got:
            # Replace what this script wrote before, so a changed port takes effect.
            new_body = body[:got.start()] + route() + body[got.end():]
        else:
            # REFUSE A /pdr LOCATION THIS SCRIPT DID NOT WRITE. Two locations for one path is
            # a configuration nginx rejects outright, and somebody put the other one there
            # on purpose.
            if OWN_LOCATION.search(body):
                sys.exit('That server block already has its own location for /pdr and this did not write it.'
                         ' Nothing was changed; edit it by hand or remove it first.')
            at = re.search(r'^\s*server_name\s[^;]*;\s*$', body, flags=re.M)
            ins = at.end() if at else body.index('{') + 1
            new_body = body[:ins] + route().rstrip('\n') + body[ins:]
        t = t[:a] + new_body + t[b:]
    if t != orig:
        changed.append((p, orig, t))

if not changed:
    if remove:
        sys.exit('Nothing to change: no route from this script was there.')
    if any(WRITTEN.search(t) for _p, t in found):
        print('Nothing to change: /pdr/ already goes to 127.0.0.1:' + port + '.')
        sys.exit(0)
    sys.exit('Nothing was changed: no server block for ' + host + ' serves the site (none has a root).')

for p, orig, new in changed:
    try:
        os.makedirs(backups, exist_ok=True)
        keep = os.path.join(backups, os.path.basename(p) + '.before-pdr')
        if not os.path.exists(keep):
            shutil.copyfile(p, keep)
            print('Kept the original at ' + keep)
    except OSError as e:
        sys.exit('Could not write a backup (' + str(e) + '). Nothing was changed.')
    open(p, 'w', encoding='utf-8').write(new)
    print(('Updated ' if not remove else 'Cleared ') + p)

r = subprocess.run(['nginx', '-t'], capture_output=True, text=True)
if r.returncode != 0:
    for p, orig, _new in changed:
        open(p, 'w', encoding='utf-8').write(orig)
    print((r.stderr or r.stdout or '').strip())
    sys.exit('nginx refused the result, so every file was put back exactly as it was.')
print((r.stderr or r.stdout or '').strip().split('\n')[-1])
rl = subprocess.run(['nginx', '-s', 'reload'], capture_output=True, text=True)
if rl.returncode != 0:
    rl = subprocess.run(['systemctl', 'reload', 'nginx'], capture_output=True, text=True)
print('Reloaded.' if rl.returncode == 0 else 'Written, but the reload did not run: reload nginx yourself.')
print('https://' + host + '/pdr/  ' + ('is gone.' if remove else 'now reaches the player on port ' + port + '.'))

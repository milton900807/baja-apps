#!/usr/bin/env bash
# =============================================================================
#  setup-pdr.sh: stand the PDR player up as a service of its own, once.
#
#  Run it ON the server, AFTER a deploy-all.sh at the same commit has put the
#  player's files in place:
#
#      curl -fsSL https://raw.githubusercontent.com/milton900807/baja-apps/REF/tools/ops/setup-pdr.sh -o setup-pdr.sh
#      sudo env REF=<that commit> bash setup-pdr.sh
#
#  The player reads a PDR-1 printed disc from a phone photo or short video and
#  plays what is on it: py/pdr/server.py, with the page at https://<site>/pdr/.
#
#  WHY IT IS NOT PART OF baja-server. It is python with numpy and scipy, it holds
#  hundreds of megabytes while it reads a 4K clip, and nothing in the editor calls
#  it. Inside the API it would share that process's memory and its restarts. On its
#  own it has its own venv, its own unit with a memory ceiling and a low priority,
#  and a fault in it takes down a record player and nothing else.
#
#  WHAT THIS DOES, each step safe to run again:
#    1. checks the player's files are in $APPS_DIR/py/pdr (deploy-all.sh owns the
#       list of them; this script does not keep a second copy of that list);
#    2. installs ffmpeg and python3-venv if they are missing (apt);
#    3. builds a venv in $PDR_HOME and installs py/pdr/requirements.txt into it;
#    4. asks for an access code and writes it to $PDR_HOME/pdr.env, root-only;
#    5. writes and starts the pdr-api systemd unit on 127.0.0.1:$PDR_PORT;
#    6. PROVES IT READS A DISC: draws a calibration disc, posts the picture to the
#       running service and checks the text that comes back;
#    7. gives it the path /pdr/ on the site (set-pdr-route.py, which tests the
#       nginx configuration and puts the file back if nginx refuses it).
#
#  After this, deploy-all.sh keeps the files current and bounces pdr-api when one
#  of them changes. This script is only needed again to change the code or port.
#
#  THE ACCESS CODE. Without one, anybody who finds the address can post 100 MB
#  uploads at this machine. It is asked for with the echo off and never printed.
#  A phone is asked for it once and remembers it. An empty answer means open, and
#  the script says so in as many words.
#
#  NEURAL DISCS (--neural). A disc can hold its clip as codes for a learned model of
#  sound instead of as Opus: several times longer, rougher, and unreadable without the
#  model (py/pdr/neural.py). Decoding those needs torch (about 200 MB, CPU build) and
#  the model's weights (300 MB, from the codec's GitHub release, checked against a
#  pinned hash). That is a lot to put on a server for a record player, so it is asked
#  for, not assumed. Without it the player still reads such a disc and says plainly
#  that it cannot decode it. Once installed it stays installed: later runs of this
#  script notice the weights and keep neural on without the flag.
#  It decodes on the CPU, at about the speed the audio plays. On a server that HAS an
#  NVIDIA card, pass TORCH_INDEX=https://pypi.org/simple with --neural to get the CUDA
#  build instead; the player uses the card when torch can see one (PDR_DEVICE overrides).
#  To run the player on a workstation with a card, see run-pdr-gpu.sh.
#
#  Options:
#      --neural           also install torch and the neural codec's weights
#      --code-file PATH   read the access code from a file instead of asking
#      --keep-code        leave an existing pdr.env exactly as it is (the default
#                         when one exists and there is no terminal to ask on)
#      --open             no access code
#      --no-apt           do not install packages; stop if one is missing
#      --no-nginx         do not touch nginx; the service is left on localhost
#      --remove           stop and remove the service and its route (files stay)
#      APPS_DIR=/opt/baja-apps  PDR_HOME=/opt/pdr  PDR_PORT=8765  HOST=gene.clinic
#      TORCH_INDEX=<pip index for torch, default the CPU-only builds>
#      REF=<git sha of baja-apps>
# =============================================================================
set -euo pipefail

APPS_DIR="${APPS_DIR:-/opt/baja-apps}"
PDR_HOME="${PDR_HOME:-/opt/pdr}"
PDR_PORT="${PDR_PORT:-8765}"
HOST="${HOST:-gene.clinic}"
RAW="${RAW:-https://raw.githubusercontent.com/milton900807/baja-apps}"
# A pin cannot name the commit that sets it, so there is no default sha here to go stale:
# pass REF=<the commit you deployed>. It is only used to fetch set-pdr-route.py.
REF="${REF:-main}"
UNIT="${UNIT_DIR:-/etc/systemd/system}/pdr-api.service"
TORCH_INDEX="${TORCH_INDEX:-https://download.pytorch.org/whl/cpu}"
CODE_FILE=""; KEEP_CODE=0; OPEN=0; DO_APT=1; DO_NGINX=1; DO_REMOVE=0; NEURAL=0

while [[ $# -gt 0 ]]; do case "$1" in
  --code-file) CODE_FILE="${2:-}"; shift 2 ;;
  --keep-code) KEEP_CODE=1; shift ;;
  --open)      OPEN=1; shift ;;
  --neural)    NEURAL=1; shift ;;
  --no-apt)    DO_APT=0; shift ;;
  --no-nginx)  DO_NGINX=0; shift ;;
  --remove)    DO_REMOVE=1; shift ;;
  -h|--help)   sed -n '2,/^# ====/p' "$0"; exit 0 ;;
  *) echo "Unknown option: $1" >&2; exit 2 ;;
esac; done

say()  { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
die()  { printf '%s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run this with sudo: it writes a systemd unit and an nginx route."
command -v curl >/dev/null || die "curl is not installed."
command -v python3 >/dev/null || die "python3 is not installed."
command -v systemctl >/dev/null || die "systemctl is not here; this sets up a systemd service."
[[ "$PDR_PORT" =~ ^[0-9]{2,5}$ ]] || die "PDR_PORT has to be a port number."

TMP="$(mktemp -d)"; chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT INT TERM

fetch_route_script() {
  curl -fsSL "$RAW/$REF/tools/ops/set-pdr-route.py" -o "$TMP/route.py" \
    || die "Could not download set-pdr-route.py at $REF. Pass REF=<the commit you deployed>."
}

if [[ $DO_REMOVE -eq 1 ]]; then
  step "Removing the PDR player service"
  if [[ $DO_NGINX -eq 1 ]] && command -v nginx >/dev/null; then
    fetch_route_script
    python3 "$TMP/route.py" --remove --host "$HOST" || true
  fi
  systemctl disable --now pdr-api 2>/dev/null || true
  rm -f "$UNIT"; systemctl daemon-reload
  say "The unit is gone. $PDR_HOME (the venv and the access code) and $APPS_DIR/py/pdr were left alone."
  exit 0
fi

PDR_DIR="$APPS_DIR/py/pdr"

# ---- 1: the files ----------------------------------------------------------------------
#
# THIS DOES NOT FETCH THEM. deploy-all.sh installs the player's files as one all-or-none
# group, and that group is the only list of what the player is made of. A second list here
# would be the one that is forgotten the day a file is added, and the service would start
# from a half-installed directory and fail on an import nobody is looking at.
step "The player's files"
for f in server.py pdr.py pdr_frames.py web/index.html requirements.txt; do
  [[ -f "$PDR_DIR/$f" ]] || die "Not found: $PDR_DIR/$f
The player's files are installed by deploy-all.sh. Run that first, at the same commit:
    sudo env REF=\"$REF\" bash ~/deploy-all.sh
and then this again."
done
say "  in $PDR_DIR"

# ---- 2: what it needs from the system --------------------------------------------------
step "System packages"
need=()
command -v ffmpeg >/dev/null || need+=(ffmpeg)
python3 -c 'import venv, ensurepip' 2>/dev/null || need+=(python3-venv)
if [[ ${#need[@]} -gt 0 ]]; then
  [[ $DO_APT -eq 1 ]] || die "Missing: ${need[*]}. Install them, or run without --no-apt."
  command -v apt-get >/dev/null || die "Missing: ${need[*]}, and there is no apt-get here to install them with."
  say "  installing: ${need[*]}"
  DEBIAN_FRONTEND=noninteractive apt-get install -y "${need[@]}" >"$TMP/apt.log" 2>&1 \
    || { tail -20 "$TMP/apt.log"; die "apt-get could not install ${need[*]}."; }
else
  say "  ffmpeg and python3-venv are here"
fi
# Without ffmpeg the service still reads photos, but it cannot open a video at all and it
# hands back Ogg Opus instead of WAV. That is a different product, so it is not optional.
command -v ffmpeg >/dev/null || die "ffmpeg is still not on the PATH."

# ---- 3: its own python -----------------------------------------------------------------
step "The venv"
mkdir -p "$PDR_HOME"
[[ -x "$PDR_HOME/venv/bin/python" ]] || python3 -m venv "$PDR_HOME/venv"
"$PDR_HOME/venv/bin/python" -m pip install -q --upgrade pip >"$TMP/pip.log" 2>&1 || true
"$PDR_HOME/venv/bin/python" -m pip install -q -r "$PDR_DIR/requirements.txt" >>"$TMP/pip.log" 2>&1 \
  || { tail -20 "$TMP/pip.log"; die "pip could not install the player's requirements."; }
"$PDR_HOME/venv/bin/python" -c 'import numpy, scipy, PIL, fastapi, uvicorn' \
  || die "The venv is missing a package it was just asked to install. See above."
say "  $PDR_HOME/venv"

# ---- 3b: the neural codec, if asked for or already here --------------------------------
#
# ONCE ON, IT STAYS ON. The weights being present is what says neural was chosen, so a
# later run without --neural (a new access code, a new port) does not quietly write a unit
# that has forgotten where the model is. That would turn every neural disc into "cannot
# decode" on a server that decoded it yesterday.
MODEL_DIR="$PDR_HOME/models"
[[ ! -f "$MODEL_DIR/dac_44khz_8kbps.pth" ]] || NEURAL=1
if [[ $NEURAL -eq 1 ]]; then
  step "The neural codec"
  [[ -f "$PDR_DIR/neural.py" && -f "$PDR_DIR/requirements-neural.txt" ]] \
    || die "Not found: $PDR_DIR/neural.py. Run deploy-all.sh at this commit first."
  if "$PDR_HOME/venv/bin/python" -c 'import torch' 2>/dev/null; then
    say "  torch is already in the venv"
  else
    say "  installing torch (CPU build) into the venv; this is a large download"
    # The CPU-only builds, from PyTorch's own index. The default wheel carries a GPU
    # runtime several gigabytes in size that this server would never use.
    "$PDR_HOME/venv/bin/python" -m pip install -q --index-url "$TORCH_INDEX" -r "$PDR_DIR/requirements-neural.txt" >>"$TMP/pip.log" 2>&1 \
      || { tail -20 "$TMP/pip.log"; die "pip could not install torch from $TORCH_INDEX."; }
  fi
  mkdir -p "$MODEL_DIR"
  ( cd "$PDR_DIR" && PYTHONDONTWRITEBYTECODE=1 PDR_MODEL_DIR="$MODEL_DIR" "$PDR_HOME/venv/bin/python" neural.py fetch >"$TMP/fetch.log" 2>&1 ) \
    || { tail -5 "$TMP/fetch.log"; die "The model weights could not be fetched or did not match their pinned hash."; }
  chmod -R o+rX "$MODEL_DIR"
  say "  weights in $MODEL_DIR, hash checked"
fi

# ---- 4: the access code ----------------------------------------------------------------
step "The access code"
ENV_FILE="$PDR_HOME/pdr.env"
write_env() {   # write_env "<code or empty>"
  local t="$ENV_FILE.new.$$"
  ( umask 077; : > "$t" )
  chmod 600 "$t"
  [[ -z "$1" ]] || printf 'PDR_TOKEN=%s\n' "$1" > "$t"
  mv "$t" "$ENV_FILE"
}
if [[ $OPEN -eq 1 ]]; then
  write_env ""
  say "  NO ACCESS CODE: anybody who finds https://$HOST/pdr/ can upload to this machine."
elif [[ $KEEP_CODE -eq 1 && -f "$ENV_FILE" ]]; then
  say "  kept as it was"
else
  CODE=""
  if [[ -n "$CODE_FILE" ]]; then
    [[ -r "$CODE_FILE" ]] || die "Cannot read $CODE_FILE"
    CODE="$(tr -d ' \t\r\n' < "$CODE_FILE")"
  elif [[ -r /dev/tty ]]; then
    # From the terminal rather than stdin, so a piped-in script cannot answer this, and
    # with the echo off so the code never appears on screen or in a scrollback.
    if [[ -f "$ENV_FILE" ]]; then
      printf 'Access code for the player (Enter keeps the current one; it will not be shown): ' > /dev/tty
    else
      printf 'Access code for the player (Enter for none; it will not be shown): ' > /dev/tty
    fi
    IFS= read -rs CODE < /dev/tty || true
    printf '\n' > /dev/tty
    CODE="$(printf '%s' "$CODE" | tr -d ' \t\r\n')"
    if [[ -z "$CODE" && -f "$ENV_FILE" ]]; then KEEP_CODE=1; fi
  elif [[ -f "$ENV_FILE" ]]; then
    KEEP_CODE=1
  else
    die "No terminal to ask for an access code on. Use --code-file PATH, or --open for none."
  fi
  if [[ $KEEP_CODE -eq 1 ]]; then
    say "  kept as it was"
  elif [[ -z "$CODE" ]]; then
    write_env ""
    say "  NO ACCESS CODE: anybody who finds https://$HOST/pdr/ can upload to this machine."
  else
    # systemd reads this file as NAME=value, and a quote, a backslash or a dollar in the
    # value means something to it. Letters, digits and . _ - mean nothing, so those only.
    [[ "$CODE" =~ ^[A-Za-z0-9._-]{4,64}$ ]] \
      || die "The access code has to be 4 to 64 characters of letters, digits, dot, underscore or hyphen. Nothing was written."
    write_env "$CODE"
    say "  set (${#CODE} characters)"
  fi
  unset CODE
fi
chown root:root "$ENV_FILE" 2>/dev/null || true

# ---- 5: the unit -----------------------------------------------------------------------
step "The service"
# A PORT SOMETHING ELSE HOLDS IS FOUND NOW. Started regardless, the unit would fail to bind
# and restart in a loop while the health check below talked, quite successfully, to
# whatever the other thing is.
if ! systemctl is-active --quiet pdr-api 2>/dev/null; then
  if python3 - "$PDR_PORT" <<'PY'
import socket, sys
s = socket.socket()
s.settimeout(1)
sys.exit(0 if s.connect_ex(('127.0.0.1', int(sys.argv[1]))) == 0 else 1)
PY
  then
    die "Something is already listening on 127.0.0.1:$PDR_PORT and it is not pdr-api. Set PDR_PORT= to another port."
  fi
fi
# WHO IT RUNS AS. It parses images and video that strangers upload, so it gets an account
# that owns nothing: systemd makes one up for the life of the process (DynamicUser), which
# cannot write the editor's files, read a home directory or keep anything. That only works
# if the player's files and the venv are readable by an account that owns nothing, so that
# is tried first, as nobody. Where they are not (a tree closed to other users), it falls
# back to the files' owner and says so. It never runs as root.
RUN_LINES="DynamicUser=yes"
if command -v runuser >/dev/null \
   && runuser -u nobody -- test -r "$PDR_DIR/server.py" 2>/dev/null \
   && runuser -u nobody -- test -r "$PDR_DIR/web/index.html" 2>/dev/null \
   && runuser -u nobody -- test -x "$PDR_HOME/venv/bin/python" 2>/dev/null; then
  say "  runs as a throwaway account that owns nothing"
else
  OWNER="$(stat -c '%U' "$PDR_DIR")"
  [[ -n "$OWNER" && "$OWNER" != "UNKNOWN" && "$OWNER" != "root" ]] \
    || die "$PDR_DIR is not readable by an unprivileged account and is owned by root, and this will not run the player as root.
Make it readable:  sudo chmod -R o+rX $PDR_DIR $PDR_HOME/venv   (and o+x on the directories above them)"
  RUN_LINES="User=$OWNER"
  say "  $PDR_DIR is closed to other accounts, so the player runs as its owner, $OWNER"
fi
# The neural model is about 800 MB resident once loaded, on top of a 4K read.
if [[ $NEURAL -eq 1 ]]; then
  NEURAL_ENV="Environment=PDR_MODEL_DIR=$MODEL_DIR"; MEM_MAX=2500M
  if command -v runuser >/dev/null && ! runuser -u nobody -- test -r "$MODEL_DIR/dac_44khz_8kbps.pth" 2>/dev/null; then
    [[ "$RUN_LINES" != "DynamicUser=yes" ]] || die "$MODEL_DIR is not readable by an unprivileged account. sudo chmod -R o+rX $PDR_HOME"
  fi
else
  NEURAL_ENV="# neural audio not installed (setup-pdr.sh --neural)"; MEM_MAX=1500M
fi
cat > "$TMP/unit" <<UNIT_EOF
[Unit]
Description=PDR-1 player (reads a printed disc from a photo or video)
After=network.target

[Service]
$RUN_LINES
WorkingDirectory=$PDR_DIR
EnvironmentFile=-$ENV_FILE
Environment=PYTHONDONTWRITEBYTECODE=1
$NEURAL_ENV
ExecStart=$PDR_HOME/venv/bin/python -m uvicorn server:app --host 127.0.0.1 --port $PDR_PORT
Restart=on-failure
RestartSec=3
# It shares the machine with the editor, and the editor comes first.
Nice=10
MemoryMax=$MEM_MAX
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
UNIT_EOF
if [[ -f "$UNIT" ]] && cmp -s "$TMP/unit" "$UNIT"; then
  say "  unit already current"
else
  install -m 644 "$TMP/unit" "$UNIT"
  say "  wrote $UNIT"
fi
systemctl daemon-reload
systemctl enable pdr-api >/dev/null 2>&1 || true
systemctl restart pdr-api

HEALTH=""
for _ in $(seq 1 30); do
  HEALTH="$(curl -fsS "http://127.0.0.1:$PDR_PORT/api/health" 2>/dev/null || true)"
  [[ -z "$HEALTH" ]] || break
  sleep 1
done
if [[ -z "$HEALTH" ]] || ! systemctl is-active --quiet pdr-api; then
  journalctl -u pdr-api -n 25 --no-pager 2>/dev/null || true
  die "pdr-api did not come up on 127.0.0.1:$PDR_PORT. The log is above."
fi
# The answer has to be the PLAYER'S. Any web server answers a GET with something.
printf '%s' "$HEALTH" | grep -q '"format":"PDR1"' \
  || die "Something answered on 127.0.0.1:$PDR_PORT but it is not the player: $HEALTH"
say "  running on 127.0.0.1:$PDR_PORT"

# ---- 6: prove it reads a disc ----------------------------------------------------------
#
# "The service is up" and "the service can read a disc" are different claims, and only the
# second is the point. A venv with a broken scipy, an ffmpeg the unit cannot see, an access
# code the unit did not load: each of those leaves a healthy-looking service that fails the
# first real upload. So a calibration disc is drawn here, posted through the front door
# with the access code, and the text read off it is compared with the text put on it.
step "Reading a test disc through the running service"
PROOF="PDR player self-test $(date +%s)"
( cd "$PDR_DIR" && PYTHONDONTWRITEBYTECODE=1 "$PDR_HOME/venv/bin/python" - "$PROOF" "$TMP/disc.png" <<'PY'
import sys
import pdr
pixels, mark = pdr.encode(sys.argv[1].encode(), 2, 'test')
pdr.render(pixels, mark, 'test', sys.argv[2], scale=10)
PY
) || die "Could not draw the test disc."
chmod 600 "$TMP/disc.png"
# The code goes to curl in a config file only root can read, not on the command line,
# where it would sit in the process list for the length of the request.
( umask 077; : > "$TMP/curl.cfg" )
if [[ -s "$ENV_FILE" ]]; then
  sed -n 's/^PDR_TOKEN=\(.*\)$/header = "X-PDR-Token: \1"/p' "$ENV_FILE" > "$TMP/curl.cfg"
fi
GOT="$(curl -sS -K "$TMP/curl.cfg" -X POST -H 'Content-Type: image/png' --data-binary "@$TMP/disc.png" \
        "http://127.0.0.1:$PDR_PORT/api/decode?profile=test&format=file" 2>&1 || true)"
if [[ "$GOT" == "$PROOF" ]]; then
  say "  read back exactly what was written"
else
  say "  wrote:    $PROOF"
  say "  got back: ${GOT:0:300}"
  die "The service is running but did not read the test disc. It was left running; nginx was not touched."
fi
# And the lock is tried from the outside of it: with a code set, a request without one
# has to be refused. A code that is written but not enforced is worse than none.
if [[ -s "$ENV_FILE" ]]; then
  CODE_HTTP="$(curl -s -o /dev/null -w '%{http_code}' -X POST --data-binary "@$TMP/disc.png" \
               "http://127.0.0.1:$PDR_PORT/api/decode?profile=test" || true)"
  [[ "$CODE_HTTP" == "401" ]] \
    || die "An access code is set but a request without it got HTTP $CODE_HTTP, not 401. nginx was not touched."
  say "  and a request without the access code is refused"
fi

# ---- 6b: and a neural disc, end to end ------------------------------------------------
#
# The same proof for the other payload: a second of a tone is ENCODED here with the model,
# drawn as a disc, posted through the front door and has to come back as audio. It is the
# service's own process that decodes it, with its own account and its own environment, so
# this is the step that catches weights the unit cannot read or a path it was not given.
if [[ $NEURAL -eq 1 ]]; then
  step "Reading a neural test disc through the running service"
  ( cd "$PDR_DIR" && PYTHONDONTWRITEBYTECODE=1 PDR_MODEL_DIR="$MODEL_DIR" "$PDR_HOME/venv/bin/python" - "$TMP/ndisc.png" <<'PY'
import sys
import numpy as np
import pdr, neural
t = np.arange(neural.SAMPLE_RATE) / neural.SAMPLE_RATE
data = neural.encode((0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32), 2)
pixels, mark = pdr.encode(data, 3, 'test')
pdr.render(pixels, mark, 'test', sys.argv[1], scale=10)
PY
  ) >"$TMP/nenc.log" 2>&1 || { tail -5 "$TMP/nenc.log"; die "Could not encode the neural test disc."; }
  chmod 600 "$TMP/ndisc.png"
  NHEAD="$(curl -sS -K "$TMP/curl.cfg" -X POST -H 'Content-Type: image/png' --data-binary "@$TMP/ndisc.png" \
           -o "$TMP/ndisc.out" -D - --max-time 300 "http://127.0.0.1:$PDR_PORT/api/decode?profile=test&format=file" 2>&1 || true)"
  if printf '%s' "$NHEAD" | grep -qi '^content-type: audio/' && [[ "$(stat -c %s "$TMP/ndisc.out" 2>/dev/null || echo 0)" -gt 2000 ]]; then
    say "  encoded here, decoded by the service, came back as audio"
  else
    say "  the service answered:"
    printf '%s\n' "$NHEAD" | head -3
    head -c 400 "$TMP/ndisc.out" 2>/dev/null || true; echo
    die "The service did not decode the neural test disc. Opus discs still work; nginx was not touched."
  fi
fi

# ---- 7: a path on the site -------------------------------------------------------------
if [[ $DO_NGINX -eq 1 ]]; then
  step "The route"
  if command -v nginx >/dev/null; then
    fetch_route_script
    python3 "$TMP/route.py" --host "$HOST" --port "$PDR_PORT" \
      || die "The route was not set (the reason is above). The service itself is running on 127.0.0.1:$PDR_PORT."
    OUT="$(curl -fsS --max-time 15 "https://$HOST/pdr/api/health" 2>/dev/null || true)"
    if printf '%s' "$OUT" | grep -q '"format":"PDR1"'; then
      say "  https://$HOST/pdr/ answers from the player"
    else
      say "  The route is written, but https://$HOST/pdr/api/health did not answer from this machine."
      say "  That can be this box not resolving its own public name. Try the address from a phone."
    fi
  else
    say "  nginx is not on this machine, so no route was written. Proxy /pdr/ to"
    say "  http://127.0.0.1:$PDR_PORT/ in whatever does serve the site, with a 100 MB body limit."
  fi
fi

say ""
say "Done. On the phone: https://$HOST/pdr/"

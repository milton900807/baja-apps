#!/usr/bin/env bash
# =============================================================================
#  run-pdr-gpu.sh: run the PDR player on a machine with a graphics card, for the
#  phones and computers on the same network.
#
#  Run it ON that machine (in WSL, on a workstation with an NVIDIA card):
#
#      cd ~/baja-apps && git pull --rebase origin main
#      bash tools/ops/run-pdr-gpu.sh
#
#  WHY A SECOND PLACE TO RUN IT. gene.clinic decodes a neural disc on a couple of
#  CPU cores, at about the speed the audio plays: a three-minute disc is three
#  minutes of waiting. The decoder is all convolutions, which is what a graphics
#  card is for. This runs the same player (py/pdr/server.py, nothing forked) on a
#  machine that has one, listening on the local network instead of behind nginx.
#
#  WHAT IT DOES, each step skipped when it is already done:
#    1. builds a venv in ~/.pdr and installs the player's requirements and torch
#       (the default Linux wheel, which is the CUDA build);
#    2. fetches the neural codec's weights (300 MB, checked against a pinned hash);
#    3. MEASURES how fast this machine decodes and prints it, on the card and, for
#       comparison, on the CPU. That number is the reason to run this at all, so
#       it is measured here and not quoted from somewhere;
#    4. asks for an access code (kept in ~/.pdr/pdr.env, readable only by you);
#    5. starts the player on 0.0.0.0:8765 and prints the address to open.
#
#  It runs in the foreground: Ctrl-C stops it, and closing the terminal stops it.
#  It does not install a service, open a firewall port or change Windows. Under
#  WSL it PRINTS the two Windows commands that let other devices reach it, for
#  you to run in an administrator PowerShell, because those change the machine's
#  network settings and are yours to decide.
#
#  THE ACCESS CODE STILL MATTERS ON A HOME NETWORK. Everything on the Wi-Fi can
#  reach this port, and it accepts 100 MB uploads and runs a model on them. The
#  code travels in the clear here (this is http, not https), which is acceptable
#  on a network you control and not on one you do not.
#
#  Options:
#      --check            do steps 1 to 4 and stop; do not start the player
#      --code-file PATH   read the access code from a file instead of asking
#      --keep-code        keep the access code already in ~/.pdr/pdr.env
#      --open             no access code
#      --cpu              run on the CPU even if there is a card
#      PDR_HOME=~/.pdr   PDR_PORT=8765   PDR_DIR=<folder holding server.py>
# =============================================================================
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PDR_HOME="${PDR_HOME:-$HOME/.pdr}"
PDR_PORT="${PDR_PORT:-8765}"
# In the repository this file is tools/ops/ and the player is py/pdr/. In the standalone kit
# it sits beside server.py.
if [[ -z "${PDR_DIR:-}" ]]; then
  if [[ -f "$HERE/server.py" ]]; then PDR_DIR="$HERE"; else PDR_DIR="$(cd "$HERE/../.." && pwd)/py/pdr"; fi
fi
CHECK=0; CODE_FILE=""; KEEP_CODE=0; OPEN=0; FORCE_CPU=0

while [[ $# -gt 0 ]]; do case "$1" in
  --check)     CHECK=1; shift ;;
  --code-file) CODE_FILE="${2:-}"; shift 2 ;;
  --keep-code) KEEP_CODE=1; shift ;;
  --open)      OPEN=1; shift ;;
  --cpu)       FORCE_CPU=1; shift ;;
  -h|--help)   sed -n '2,/^# ====/p' "$0"; exit 0 ;;
  *) echo "Unknown option: $1" >&2; exit 2 ;;
esac; done

say()  { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
die()  { printf '%s\n' "$*" >&2; exit 1; }

[[ $EUID -ne 0 ]] || die "Run this as yourself, not with sudo: it only writes under $PDR_HOME."
[[ "$PDR_PORT" =~ ^[0-9]{2,5}$ ]] || die "PDR_PORT has to be a port number."
for f in server.py pdr.py pdr_frames.py neural.py mucodec_tool.py web/index.html requirements.txt; do
  [[ -f "$PDR_DIR/$f" ]] || die "Not found: $PDR_DIR/$f  (set PDR_DIR= to the folder that holds server.py)"
done
command -v python3 >/dev/null || die "python3 is not installed."
command -v ffmpeg >/dev/null || die "ffmpeg is not installed, and the player needs it for video and for audio a phone can play.
    sudo apt install ffmpeg"
python3 -c 'import venv, ensurepip' 2>/dev/null || die "python3 cannot make a venv here.
    sudo apt install python3-venv"

# ---- 1: its own python -----------------------------------------------------------------
step "The venv"
mkdir -p "$PDR_HOME"; chmod 700 "$PDR_HOME"
PY="$PDR_HOME/venv/bin/python"
[[ -x "$PY" ]] || python3 -m venv "$PDR_HOME/venv"
LOG="$PDR_HOME/install.log"
if ! "$PY" -c 'import numpy, scipy, PIL, fastapi, uvicorn' 2>/dev/null; then
  say "  installing the player's requirements"
  "$PY" -m pip install -q --upgrade pip >"$LOG" 2>&1 || true
  "$PY" -m pip install -q -r "$PDR_DIR/requirements.txt" >>"$LOG" 2>&1 || { tail -15 "$LOG"; die "pip could not install the requirements."; }
fi
if ! "$PY" -c 'import torch' 2>/dev/null; then
  say "  installing torch with CUDA support; this is a download of a few gigabytes"
  "$PY" -m pip install -q torch >>"$LOG" 2>&1 || { tail -15 "$LOG"; die "pip could not install torch."; }
fi
say "  $PDR_HOME/venv"

# ---- 2: the model ----------------------------------------------------------------------
step "The neural codec's weights"
export PDR_MODEL_DIR="$PDR_HOME/models"
export PYTHONDONTWRITEBYTECODE=1
( cd "$PDR_DIR" && "$PY" neural.py fetch ) >/dev/null || die "The weights could not be fetched or did not match their pinned hash."
say "  $PDR_MODEL_DIR, hash checked"

# ---- 3: how fast is this machine -------------------------------------------------------
#
# MEASURED, BECAUSE THE WHOLE POINT IS A NUMBER. Whether torch can see the card depends on
# the driver, on WSL's GPU passthrough and on which wheel pip chose, and a player that had
# quietly fallen back to the CPU would look exactly like one that had not, only slower.
step "Decoding speed on this machine"
HAS_CUDA="$("$PY" -c 'import torch; print(1 if torch.cuda.is_available() else 0)' 2>/dev/null || echo 0)"
if [[ "$HAS_CUDA" == "1" && $FORCE_CPU -eq 0 ]]; then
  say "  card: $("$PY" -c 'import torch; print(torch.cuda.get_device_name(0))' 2>/dev/null || echo unknown)"
  ( cd "$PDR_DIR" && PDR_DEVICE=cuda "$PY" neural.py speed ) | sed 's/^/  /' || die "The model did not run on the card."
  ( cd "$PDR_DIR" && PDR_DEVICE=cpu "$PY" neural.py speed ) | sed 's/^/  /' || true
  export PDR_DEVICE=cuda
else
  if [[ $FORCE_CPU -eq 1 ]]; then
    say "  --cpu was given, so the card is not used"
  else
    say "  TORCH CANNOT SEE A GRAPHICS CARD HERE, so this will run on the CPU and be no faster"
    say "  than the server. Check that nvidia-smi works in this shell; under WSL that needs a"
    say "  current NVIDIA driver on the Windows side."
  fi
  ( cd "$PDR_DIR" && PDR_DEVICE=cpu "$PY" neural.py speed ) | sed 's/^/  /' || die "The model did not run."
  export PDR_DEVICE=cpu
fi

# ---- 3b: MuCodec, if it has been set up -------------------------------------------------
#
# The five-song discs use a second codec that lives in its own environment
# (setup-mucodec.sh). If it is there the player is told where; if not, it plays every other
# kind of disc and says plainly that it cannot decode that one.
if [[ -f "$PDR_HOME/mucodec.env" ]]; then . "$PDR_HOME/mucodec.env"; fi
MU_STATE="$( cd "$PDR_DIR" && "$PY" -c 'import neural; ok, why = neural.mucodec_available(); print("ready" if ok else why)' 2>/dev/null || echo "could not be checked" )"
say "  MuCodec (five-song discs): $MU_STATE"

# ---- 4: the access code ----------------------------------------------------------------
step "The access code"
ENV_FILE="$PDR_HOME/pdr.env"
write_env() { ( umask 077; : > "$ENV_FILE.new" ); [[ -z "$1" ]] || printf 'PDR_TOKEN=%s\n' "$1" > "$ENV_FILE.new"; mv "$ENV_FILE.new" "$ENV_FILE"; }
if [[ $OPEN -eq 1 ]]; then
  write_env ""; say "  NO ACCESS CODE: anything on this network can upload to this machine."
elif [[ $KEEP_CODE -eq 1 && -f "$ENV_FILE" ]]; then
  say "  kept as it was"
else
  CODE=""; KEPT=0
  if [[ -n "$CODE_FILE" ]]; then
    [[ -r "$CODE_FILE" ]] || die "Cannot read $CODE_FILE"
    CODE="$(tr -d ' \t\r\n' < "$CODE_FILE")"
  elif [[ -r /dev/tty && -w /dev/tty ]] && { : > /dev/tty; } 2>/dev/null; then
    if [[ -f "$ENV_FILE" ]]; then printf 'Access code (Enter keeps the current one; it will not be shown): ' > /dev/tty
    else printf 'Access code (Enter for none; it will not be shown): ' > /dev/tty; fi
    IFS= read -rs CODE < /dev/tty || true; printf '\n' > /dev/tty
    CODE="$(printf '%s' "$CODE" | tr -d ' \t\r\n')"
    if [[ -z "$CODE" && -f "$ENV_FILE" ]]; then KEPT=1; fi
  elif [[ -f "$ENV_FILE" ]]; then KEPT=1
  else die "No terminal to ask for an access code on. Use --code-file PATH, or --open for none."
  fi
  if [[ $KEPT -eq 1 ]]; then say "  kept as it was"
  elif [[ -z "$CODE" ]]; then write_env ""; say "  NO ACCESS CODE: anything on this network can upload to this machine."
  else
    [[ "$CODE" =~ ^[A-Za-z0-9._-]{4,64}$ ]] || die "The access code has to be 4 to 64 characters of letters, digits, dot, underscore or hyphen."
    write_env "$CODE"; say "  set (${#CODE} characters)"
  fi
  unset CODE
fi

if [[ $CHECK -eq 1 ]]; then
  say ""; say "Checked. Run it again without --check to start the player."
  exit 0
fi

# ---- 5: start it -----------------------------------------------------------------------
step "Starting the player"
if "$PY" - "$PDR_PORT" <<'PY'
import socket, sys
s = socket.socket(); s.settimeout(1)
sys.exit(0 if s.connect_ex(('127.0.0.1', int(sys.argv[1]))) == 0 else 1)
PY
then die "Something is already listening on port $PDR_PORT. Stop it, or set PDR_PORT= to another port."; fi

if grep -qi microsoft /proc/version 2>/dev/null; then
  WSL_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  say "  On this computer:   http://localhost:$PDR_PORT/"
  say ""
  say "  THIS IS WSL, AND WSL SITS BEHIND WINDOWS. A phone on the Wi-Fi cannot reach it until"
  say "  Windows forwards the port and lets it through the firewall. Once, in an"
  say "  ADMINISTRATOR PowerShell on Windows:"
  say ""
  say "    netsh interface portproxy add v4tov4 listenport=$PDR_PORT listenaddress=0.0.0.0 connectport=$PDR_PORT connectaddress=$WSL_IP"
  say "    New-NetFirewallRule -DisplayName 'PDR player' -Direction Inbound -Protocol TCP -LocalPort $PDR_PORT -Action Allow -Profile Private"
  say ""
  say "  Then, from a phone on the same network:  http://<this PC's address>:$PDR_PORT/"
  say "  (ipconfig on Windows shows the address, under IPv4 Address). WSL's own address"
  say "  ($WSL_IP) changes when Windows restarts; if phones stop reaching it, run the netsh"
  say "  line again with the address this script prints then. To undo both:"
  say "    netsh interface portproxy delete v4tov4 listenport=$PDR_PORT listenaddress=0.0.0.0"
  say "    Remove-NetFirewallRule -DisplayName 'PDR player'"
else
  for ip in $(hostname -I 2>/dev/null); do say "  http://$ip:$PDR_PORT/"; done
fi
say ""
say "  Decoding on: $PDR_DEVICE.   Ctrl-C stops it."
say ""
set -a; [[ ! -s "$ENV_FILE" ]] || . "$ENV_FILE"; set +a
cd "$PDR_DIR"
exec "$PY" -m uvicorn server:app --host 0.0.0.0 --port "$PDR_PORT"

#!/usr/bin/env bash
# =============================================================================
#  setup-mucodec.sh: put MuCodec on a workstation with a graphics card, so that
#  make_disc.py --codec mucodec and the player can use it.
#
#      bash tools/ops/setup-mucodec.sh
#
#  THIS SCRIPT HAS NEVER BEEN RUN. It was written on a machine with no graphics
#  card and no route to the weights, from MuCodec's repository as read. Expect it
#  to stop somewhere the first time; it is written so that where it stops and why
#  is the last thing on the screen. Send that back and the step can be fixed.
#
#  WHAT MUCODEC IS. A generative music codec (https://github.com/xuyaoxun/MuCodec)
#  that stores music at 0.35 kb/s: five 3.5-minute songs in the 46 KB an HD disc
#  holds. It is ten gigabytes of weights and needs a CUDA card.
#
#  THREE THINGS TO KNOW BEFORE THE DOWNLOAD:
#    * THE WEIGHTS ARE NON-COMMERCIAL (CC-BY-NC 4.0). The code is MIT. Discs made
#      with it are fine to make and give away and not fine to sell.
#    * The published checkpoint was trained on one dataset only and its authors
#      say it is weaker than their demo. Listen before deciding anything.
#    * Its own requirements pin torch 2.2 for CUDA 11.8, which cannot drive a
#      current card (an RTX 50-series needs a much newer torch). So this installs
#      a CURRENT torch and the rest of MuCodec's stack around it. That
#      combination is the part most likely to need adjusting.
#
#  WHAT IT DOES:
#    1. clones MuCodec at the commit mucodec_tool.py was written against;
#    2. makes a python 3.10 environment for it, apart from the player's (its
#       encoder loads through fairseq, which does not install on newer pythons);
#    3. downloads the three weight files from Hugging Face;
#    4. writes ~/.pdr/mucodec.env, which run-pdr-gpu.sh reads, and which
#       `source ~/.pdr/mucodec.env` gives to make_disc.py;
#    5. encodes and decodes twenty seconds of MuCodec's own sample and writes
#       what came out, to be listened to.
#
#  Needs: git, ffmpeg, an NVIDIA card with a working driver (nvidia-smi), about
#  25 GB of disk, and either `uv` or a python3.10 on the PATH.
#      PDR_HOME=~/.pdr
# =============================================================================
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PDR_HOME="${PDR_HOME:-$HOME/.pdr}"
MU="$PDR_HOME/mucodec"
COMMIT=128f91be6c1457fd4b8822042ec5994d6d58a70b
if [[ -f "$HERE/neural.py" ]]; then PDR_DIR="$HERE"; else PDR_DIR="$(cd "$HERE/../.." && pwd)/py/pdr"; fi

say()  { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
die()  { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

case "${1:-}" in -h|--help) sed -n '2,/^# ====/p' "$0"; exit 0 ;; esac
[[ $EUID -ne 0 ]] || die "Run this as yourself, not with sudo."
[[ -f "$PDR_DIR/neural.py" && -f "$PDR_DIR/mucodec_tool.py" ]] || die "neural.py and mucodec_tool.py are not in $PDR_DIR"
for c in git ffmpeg; do command -v "$c" >/dev/null || die "$c is not installed (sudo apt install $c)"; done
command -v nvidia-smi >/dev/null && nvidia-smi >/dev/null 2>&1 \
  || die "nvidia-smi does not work in this shell, so there is no card for MuCodec to use. Under WSL that needs a current NVIDIA driver on the Windows side."
say "Card: $(nvidia-smi --query-gpu=name,memory.total --format=csv,noheader | head -1)"
say "MuCodec's weights are CC-BY-NC 4.0: non-commercial use only."
mkdir -p "$PDR_HOME"

step "1. MuCodec's code"
if [[ -d "$MU/.git" ]]; then
  say "  already at $MU"
else
  git clone https://github.com/xuyaoxun/MuCodec "$MU" || die "could not clone MuCodec"
fi
( cd "$MU" && git fetch -q origin "$COMMIT" 2>/dev/null; git checkout -q "$COMMIT" ) \
  || die "could not check out MuCodec at $COMMIT, the commit mucodec_tool.py was written against"
say "  at ${COMMIT:0:12}"

step "2. A python 3.10 environment for it"
PY="$MU/.venv/bin/python"
if [[ ! -x "$PY" ]]; then
  if command -v uv >/dev/null; then
    uv venv --python 3.10 --seed "$MU/.venv" || die "uv could not make a python 3.10 environment"
  elif command -v python3.10 >/dev/null; then
    python3.10 -m venv "$MU/.venv" || die "python3.10 could not make a venv (sudo apt install python3.10-venv)"
  else
    die "MuCodec needs python 3.10 and there is neither uv nor python3.10 here. Install uv (https://docs.astral.sh/uv/) and run this again."
  fi
fi
LOG="$PDR_HOME/mucodec-install.log"
# fairseq 0.12.2 declares its omegaconf requirement in a form newer pips refuse to read.
"$PY" -m pip install -q "pip<24.1" >"$LOG" 2>&1 || { tail -15 "$LOG"; die "could not prepare pip (log: $LOG)"; }
say "  torch (current, so that it can drive this card)"
"$PY" -m pip install -q torch torchaudio >>"$LOG" 2>&1 || { tail -15 "$LOG"; die "pip could not install torch (log: $LOG)"; }
"$PY" -c 'import torch,sys; sys.exit(0 if torch.cuda.is_available() else 1)' \
  || die "torch installed but cannot see the card: $("$PY" -c 'import torch; print(torch.__version__)')"
say "  the rest of what MuCodec imports"
"$PY" -m pip install -q "numpy==1.26.4" "diffusers==0.27.2" "transformers==4.42.4" "huggingface_hub==0.23.4" "accelerate==0.30.1" \
     "safetensors" "einops" "librosa" "soundfile" "omegaconf" "nnAudio" "pyyaml" "scipy" "tqdm" "fairseq==0.12.2" >>"$LOG" 2>&1 \
  || { tail -25 "$LOG"; die "pip could not install MuCodec's dependencies around a current torch. This is the step most likely to need changing (log: $LOG)"; }
"$PY" -c 'import torch; print("  torch", torch.__version__, "on", torch.cuda.get_device_name(0))'

step "3. The weights (about 10 GB)"
fetch() {   # fetch <hf repo> <file in repo> <destination>
  [[ -s "$3" ]] && { say "  $(basename "$3") is already here"; return 0; }
  mkdir -p "$(dirname "$3")"
  say "  downloading $2 from $1"
  "$PY" - "$1" "$2" "$3" <<'PY' || return 1
import shutil, sys
from huggingface_hub import hf_hub_download
shutil.copyfile(hf_hub_download(sys.argv[1], sys.argv[2]), sys.argv[3])
PY
}
fetch yaoxunxu/mucodec mucodec.pt "$MU/ckpt/mucodec.pt" || die "could not download mucodec.pt"
fetch yaoxunxu/mucodec muq.pt "$MU/muq_dev/muq.pt" || die "could not download muq.pt"
fetch haoheliu/audioldm_48k audioldm_48k.pth "$MU/tools/audioldm_48k.pth" || die "could not download audioldm_48k.pth"

step "4. Telling the player where it is"
( umask 077; printf 'export PDR_MUCODEC_DIR=%q\nexport PDR_MUCODEC_PYTHON=%q\n' "$MU" "$PY" > "$PDR_HOME/mucodec.env" )
say "  $PDR_HOME/mucodec.env"

step "5. Does it work: twenty seconds, encoded and decoded"
SAMPLE="$(ls "$MU"/test_wav/*.wav "$MU"/test_wav/*.flac "$MU"/test_wav/*.mp3 2>/dev/null | head -1 || true)"
[[ -n "$SAMPLE" ]] || die "MuCodec's own sample is not in $MU/test_wav. The setup is otherwise done; try: neural.py mucodec-check <a song> out.wav"
OUT="$PDR_HOME/mucodec-check.wav"
( cd "$PDR_DIR" && PYTHONDONTWRITEBYTECODE=1 PDR_MUCODEC_DIR="$MU" PDR_MUCODEC_PYTHON="$PY" "$PY" neural.py mucodec-check "$SAMPLE" "$OUT" ) \
  || die "MuCodec is installed but the round trip failed. The lines above are what it said."

say ""
say "Done. LISTEN to $OUT against $SAMPLE before making a disc."
say "To make a five-song disc:"
say "    source $PDR_HOME/mucodec.env"
say "    $PDR_HOME/venv/bin/python $PDR_DIR/make_disc.py 1.wav 2.wav 3.wav 4.wav 5.wav --codec mucodec --profile record-hd -o side_a.3mf"
say "(that python is the player's, made by run-pdr-gpu.sh; any python with numpy, scipy and pillow will do)"
say "The player started by run-pdr-gpu.sh picks MuCodec up from that same file."

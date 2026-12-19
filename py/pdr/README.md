# PDR player

Reads a PDR-1 printed disc from a phone photo or a short video and plays what is on it.

A PDR-1 disc is a 3D-printed record whose data is stored as raised white dots on a black
surface: a 0.5 mm grid, one dot per 1 bit, four white corner squares to line a picture up
by, Reed-Solomon RS(255,191) across the lot. The 12-inch disc holds 22,492 bytes, which is
about 2.5 seconds of 72 kb/s Opus. `pdr.py` is the format and is the reference for it.

This is a service of its own, not part of baja-server. Nothing in the editor calls it.

## Files

| File | What it is |
|---|---|
| `pdr.py` | The format: layout, whitening, Reed-Solomon, the reference single-photo reader |
| `pdr_frames.py` | The reader the service uses: video, frame combining, uneven light, turning discs |
| `server.py` | The HTTP API (FastAPI) and the phone page |
| `neural.py` | Neural audio: clips as codes for a learned model of sound, one track or several |
| `mucodec_tool.py` | The adapter to MuCodec, run in MuCodec's own python; never imported |
| `web/index.html` | The phone page: take a photo or record a clip, upload, play |
| `make_disc.py` | A video or audio file in, a printable disc out. Not used by the service |
| `build.py` | The mesh builder `make_disc.py` uses: a payload in, 3MF or STL out |
| `requirements.txt` | What the service's venv is built from |
| `requirements-neural.txt` | The extra the venv needs to decode neural discs (torch) |

## Making a disc

```bash
python3 make_disc.py IMG_3124.MOV --start 29 --length 2.25 -o my_record.3mf
```

Cuts the clip, encodes it to Opus at the highest bitrate that still fits (found by encoding
and measuring, since the Ogg container costs more than capacity divided by duration
allows for), and builds the mesh. It writes three files: the model, `my_record.opus` (the
exact clip on the disc, to listen to before printing) and `my_record.png` (the dot pattern,
which the player can read). Needs ffmpeg with libopus.

The source file's tags are stripped and the result is checked for any that survived. A
phone video carries where it was shot, ffmpeg copies that into the Opus file by default,
and the Opus file is what gets printed.

On the 12-inch disc: about 2.5 s at 72 kb/s stereo, 10 s at 17 kb/s mono, and at most
about 28 s at 6 kb/s, which is the lowest Opus goes and sounds rough. `--profile test`
makes the 90 mm calibration size, which holds 1,291 bytes.

## Neural audio

```bash
python3 neural.py fetch                 # once: the model weights, 300 MB, hash checked
python3 make_disc.py song.wav --length 60 --codec neural -o my_record.3mf
```

An Opus disc holds the sound. A neural disc holds codes for a model that has learned what
sound is like in general (the Descript Audio Codec, 44.1 kHz), so the disc only carries
what is particular to the clip. The codes are layered: one codebook is a rough sketch at
0.86 kb/s, and each of the other eight adds detail and another 0.86 kb/s. `make_disc.py`
uses as many as fit:

| Clip length | Codebooks | Bitrate |
|---|---|---|
| up to 23 s | 9 | 7.75 kb/s |
| 30 s | 6 | 5.17 kb/s |
| 60 s | 3 | 2.58 kb/s |
| 100 s | 2 | 1.72 kb/s |
| up to 208 s | 1 | 0.86 kb/s |

Besides the model and the codes (`.pdrn`) it writes a `.wav` of what the player will make
of them. Listen to that before printing: at one or two codebooks the decoder is rebuilding
plausible sound from a sketch, and nobody has yet listened to what this codec does to
music at those settings.

What it costs:

- The disc is not self-contained. Codes mean nothing without these exact weights, which
  live on the server. An Opus disc needs no model.
- Mono, with the level normalized.
- Slow to decode on a CPU: about the speed of the audio itself on two cores. The service
  keeps the last few decoded discs, so the second play is immediate. It uses a graphics
  card when torch can see one (`PDR_DEVICE=auto|cpu|cuda`), and `python3 neural.py speed`
  says how fast a given machine is.
- The server needs torch and the weights: `sudo bash setup-pdr.sh --neural --keep-code`.
  Without them the player still reads the disc and says it cannot decode it.

`neural.py` re-states the codec's inference path in plain torch so the server needs torch
and nothing else. It was checked against Descript's published classes: identical codes,
and decoded audio equal to within 2e-7. Architecture and weights are (c) Descript, MIT.

## Five songs on a side

```bash
bash tools/ops/setup-mucodec.sh          # once, on the machine with the graphics card
source ~/.pdr/mucodec.env
python3 make_disc.py 1.wav 2.wav 3.wav 4.wav 5.wav --codec mucodec --profile record-hd -o side_a.3mf
```

Two changes multiply together to get there:

| | Original | For five songs | Gain |
|---|---|---|---|
| Codec | DAC, 0.86 kb/s at its lowest | MuCodec, 0.35 kb/s | 2.5x |
| Disc | `record`, 22,492 bytes | `record-hd`, 47,771 bytes | 2.1x |

`record-hd` holds 18.2 minutes of MuCodec audio: five songs averaging 3.6 minutes.

**The HD disc** is the same 12-inch disc with the same corner squares. The grid is 0.38 mm
(was 0.50) with a 0.26 mm dot (was 0.34), data runs from 12 to 148 mm radius (was 18 to
140), and each block carries 48 parity bytes (was 64), so it corrects 24 damaged bytes in
255 where the original corrects 32. The model is about 4.8 million triangles, twice the
original. `test-hd` is the 90 mm calibration size in the same format: print that first. A
0.26 mm dot with a 0.12 mm gap is at or past what a 0.2 mm nozzle does cleanly, and
whether it prints is not something the software can tell you.

**MuCodec** (https://github.com/xuyaoxun/MuCodec) is a generative codec: it rebuilds a
song from one 14-bit code every 1/25 of a second. Know before using it:

- Its weights are CC-BY-NC 4.0, non-commercial. Its code is MIT.
- It needs a CUDA graphics card and about ten gigabytes of weights. gene.clinic cannot
  decode these discs; the player started by `run-pdr-gpu.sh` can.
- The published checkpoint was trained on one dataset and its authors say it is weaker
  than their demo.
- It runs as a separate program in its own python 3.10 environment, set by
  `PDR_MUCODEC_DIR` and `PDR_MUCODEC_PYTHON`, because its dependencies cannot share an
  environment with the player.
- Decoding starts from random noise. It is seeded, so the per-track `.wav` files
  `make_disc.py` writes are what the player will produce on the same machine.

**Nothing on the MuCodec side has been run.** `mucodec_tool.py` and `setup-mucodec.sh`
were written from MuCodec's code on a machine without a graphics card or the weights. The
tests drive everything on this side of the boundary against a stand-in program with
MuCodec's interface. `python3 neural.py mucodec-check song.wav out.wav` is the first real
run, and `setup-mucodec.sh` ends with it.

Several songs also work with `--codec neural` (DAC), with no extra setup: the HD disc holds
about 7.4 minutes at one codebook.

## On the server

Two steps, the second only once:

1. `deploy-all.sh` installs the files above into `/opt/baja-apps/py/pdr` as one group, and
   restarts `pdr-api` when one of them changes.
2. `tools/ops/setup-pdr.sh` builds a venv in `/opt/pdr`, asks for an access code, writes and
   starts the `pdr-api` unit on `127.0.0.1:8765`, reads a test disc through it, and gives it
   the path `/pdr/` on the site (`tools/ops/set-pdr-route.py`).

`sudo bash setup-pdr.sh --neural --keep-code` adds the neural codec to an existing setup.
`sudo bash setup-pdr.sh --remove` takes the service and the route out again.
`sudo python3 set-pdr-route.py --show` says where `/pdr/` currently goes.

## On a workstation with a graphics card

```bash
cd ~/baja-apps && git pull --rebase origin main
bash tools/ops/run-pdr-gpu.sh
```

Runs the same player on the machine it is started on, for phones and computers on the same
network. It builds a venv in `~/.pdr`, installs torch with CUDA, fetches the weights,
measures and prints the decoding speed on the card and on the CPU, asks for an access
code, and starts listening on port 8765. It runs in the foreground and changes nothing
outside `~/.pdr`. Under WSL it prints the two Windows commands (a port forward and a
firewall rule) that let other devices reach it; those are for you to run.

This is http, not https, so it is for a network you control.

## The API

All paths are relative, so the same service works at `/` and behind `/pdr/`.

| | |
|---|---|
| `GET /` | the phone page |
| `GET /api/health` | status |
| `POST /api/decode` | body = the raw bytes of a photo (JPEG, PNG, HEIC) or a video (MOV, MP4) |

Query parameters for `/api/decode`:

- `profile=auto|record|record-hd|test|test-hd`: which disc. `auto` tries each.
- `format=json|file`: `json` returns what was read and how, with the audio as base64. A
  disc with several songs also has `tracks`, one entry per song. `file` returns the audio
  (or the text) itself, for a caller that just wants to play it; several songs come back
  joined into one file.
- `spin=auto|off`: `auto` also tries the correction for a turning disc.
- `corners=x1,y1,...,x4,y4`: the four corner squares by hand, NW NE SE SW, single photo only.

Answers: 401 without the access code (header `X-PDR-Token`, or `Authorization: Bearer`),
413 over the upload limit (100 MB), 503 when both read slots are taken or when the disc
holds neural audio and this server has no model for it, 422 when the disc could not be
read. A 422 says why in `detail` and carries `diagnostics`: frame size, how
many frames had corner squares in them, pixels per dot cell.

```bash
curl -X POST -H "X-PDR-Token: $CODE" --data-binary @photo.jpg \
  "https://gene.clinic/pdr/api/decode?format=file" -o clip.wav
```

Nothing is written unless it passed Reed-Solomon, CRC-32 and SHA-256. A read that fails
returns nothing rather than something that sounds nearly right.

## From an iPhone

Nothing to install. Open `https://gene.clinic/pdr/` in Safari. It asks for the access code
once and remembers it on that phone.

Or, without a browser, in the Shortcuts app:

1. Take Photo (or Take Video)
2. Convert Image to JPEG (photos only)
3. Get Contents of URL: `https://gene.clinic/pdr/api/decode?format=file`, method POST,
   header `X-PDR-Token`, request body File
4. Play Sound

## What video adds, and what it needs

- Each frame is tried alone, sharpest first.
- If none reads, the frames are lined up by their own corner squares and averaged, which
  beats noise and glare that moves between frames.
- A disc turning on a record player: a phone sensor reads a row at a time, so the picture of
  a turning disc is twisted. The reader measures the twist and removes it. This applies to a
  single photo as well.

The 12-inch record needs about 2.5 image pixels per dot cell. 4K video with the disc filling
the frame height gives about 3.4; 1080p gives about 1.7 and is marginal. The calibration
disc is fine at 1080p. A page in Safari only ever receives the still image of a Live Photo.

The twist is corrected. Motion blur is not: at 33 1/3 rpm the outer dots move at about
490 mm/s, so the shutter has to be near 1/5000 s, which means direct sun or a very strong
light.

## Tests

```bash
python3 tools/test/pdr-player.py
```

Everything it reads is a drawn picture pushed through a simulated camera. No real print, no
real phone and no real lens has been through this code: the simulations have no lens
distortion and no print defects, and the dot size is at the limit of a 0.2 mm nozzle. The
90 mm calibration disc is the first thing to print and photograph.

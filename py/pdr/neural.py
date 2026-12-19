#!/usr/bin/env python3
"""Neural audio on a PDR disc: a learned model of sound holds the general part, the disc
holds only what is particular to the clip.

    python3 neural.py encode song.wav tokens.pdrn [--seconds 60] [--codebooks 3]
    python3 neural.py decode tokens.pdrn out.wav
    python3 neural.py fetch                       # download the model weights

An Opus clip at its lowest setting is 6 kb/s, so a 12-inch disc holds 30 seconds. The
codec here is the Descript Audio Codec (DAC, 44.1 kHz): a network that turns sound into a
stream of small integers ("codes") and back. Its codes are layered. The first codebook
alone is a rough sketch of the sound at 0.86 kb/s; each further one, up to nine, adds
detail and another 0.86 kb/s. So the same disc holds 3.5 minutes at one codebook or 23
seconds at all nine, and the encoder simply uses as many as fit.

WHAT THAT COSTS, because it is not free:
  * The disc is no longer self-contained. Its payload is codes, and codes mean nothing
    without these exact weights (about 300 MB, on the server). Opus discs need no model.
  * At one or two codebooks the decoder is rebuilding plausible sound from a sketch. It is
    recognizably the recording, and it is not the recording.
  * Mono, and the level is normalized. Stereo would double the size for little gain here.

THE PAYLOAD (kind 3 in a PDR header), 16 bytes then the codes:
    4s  magic  b'PDRN'
    B   version (1)
    B   codec  (1 = DAC 44.1 kHz, weights release 0.0.1)
    B   codebooks used, 1..9
    B   bits per code (10)
    I   frames
    I   samples in the decoded clip (the last frame is usually partial)
    ... frames x codebooks codes, 10 bits each, most significant bit first, frame by frame

THE MODEL below is a re-statement of DAC's inference path in plain torch, so that the
server needs torch and nothing else: the published package pulls in an audio toolkit, a
training harness and a plotting stack to do the same arithmetic. Architecture and weights
are (c) Descript, MIT licence: https://github.com/descriptinc/descript-audio-codec
tools/test/pdr-player.py checks this file's packing and fitting without torch; the port
itself was checked against the published classes code for code (see the commit message).
"""
import hashlib, math, os, struct, sys, urllib.request
from pathlib import Path

import numpy as np

MAGIC = b'PDRN'
HEADER = struct.Struct('>4sBBBBII')
BITS = 10
CODEC_DAC44 = 1
SAMPLE_RATE = 44100
HOP = 512                                   # samples per frame: 2 x 4 x 8 x 8
MAX_CODEBOOKS = 9
FRAMES_PER_SECOND = SAMPLE_RATE / HOP       # 86.13
WEIGHTS_URL = 'https://github.com/descriptinc/descript-audio-codec/releases/download/0.0.1/weights.pth'
WEIGHTS_SHA256 = 'a88eed82a7024ccc1facdb1e605c4c2f99281c8118c22c9895ffa846d8fb61aa'
WEIGHTS_NAME = 'dac_44khz_8kbps.pth'
CHUNK_FRAMES = 128                          # about 1.5 s at a time, to bound memory on a small server
MARGIN_FRAMES = 16                          # context either side of a chunk, thrown away after


class NeuralError(Exception):
    pass


class ModelMissing(NeuralError):
    """torch or the weights are not here. Not a fault in the disc."""


# ---- the payload: no torch needed for any of this ---------------------------------------

def frames_for(seconds):
    return int(math.ceil(seconds * SAMPLE_RATE / HOP))


def payload_bytes(frames, codebooks):
    return HEADER.size + int(math.ceil(frames * codebooks * BITS / 8))


def codebooks_that_fit(seconds, capacity):
    """The most codebooks (1..9) a clip of this length can use within capacity, or 0."""
    frames = frames_for(seconds)
    for n in range(MAX_CODEBOOKS, 0, -1):
        if payload_bytes(frames, n) <= capacity:
            return n
    return 0


def longest_seconds(capacity, codebooks=1):
    return (capacity - HEADER.size) * 8 // (BITS * codebooks) * HOP / SAMPLE_RATE


def pack(codes, samples):
    """codes: integer array [codebooks, frames] with values below 1024 -> payload bytes."""
    codes = np.asarray(codes)
    if codes.ndim != 2 or not 1 <= codes.shape[0] <= MAX_CODEBOOKS:
        raise NeuralError("codes have to be [codebooks, frames] with 1 to 9 codebooks")
    if codes.min() < 0 or codes.max() >= 1 << BITS:
        raise NeuralError("a code is outside 0..1023")
    n, frames = codes.shape
    flat = codes.T.reshape(-1).astype(np.uint16)                 # frame by frame
    bits = ((flat[:, None] >> np.arange(BITS - 1, -1, -1)) & 1).astype(np.uint8).reshape(-1)
    return HEADER.pack(MAGIC, 1, CODEC_DAC44, n, BITS, frames, int(samples)) + np.packbits(bits).tobytes()


def unpack(payload):
    """payload bytes -> (codes [codebooks, frames], samples). Refuses anything malformed."""
    if len(payload) < HEADER.size or payload[:4] != MAGIC:
        raise NeuralError("not a neural audio payload")
    magic, version, codec, n, bits, frames, samples = HEADER.unpack_from(payload)
    if version != 1 or codec != CODEC_DAC44 or bits != BITS:
        raise NeuralError(f"neural payload version {version}, codec {codec}, {bits} bits is not one this player knows")
    if not 1 <= n <= MAX_CODEBOOKS or frames < 1:
        raise NeuralError("neural payload header is not sane")
    need = payload_bytes(frames, n)
    # THE LENGTH HAS TO MATCH THE HEADER EXACTLY. A short body would be padded with zeros by
    # the unpacking below and decode as a clip that ends in whatever code 0 sounds like.
    if len(payload) != need:
        raise NeuralError(f"neural payload is {len(payload)} bytes and its header describes {need}")
    if not (frames - 1) * HOP < samples <= frames * HOP:
        raise NeuralError("neural payload's sample count does not match its frame count")
    raw = np.unpackbits(np.frombuffer(payload, np.uint8, offset=HEADER.size))[:frames * n * BITS]
    flat = (raw.reshape(-1, BITS).astype(np.int64) << np.arange(BITS - 1, -1, -1)).sum(1)
    return flat.reshape(frames, n).T.copy(), samples


def describe(payload):
    codes, samples = unpack(payload)
    n, frames = codes.shape
    return {'codec': 'DAC 44.1 kHz', 'codebooks': int(n), 'frames': int(frames),
            'seconds': round(samples / SAMPLE_RATE, 2),
            'kbps': round(n * BITS * FRAMES_PER_SECOND / 1000, 2)}


# ---- the weights ------------------------------------------------------------------------

def model_dir():
    return Path(os.environ.get('PDR_MODEL_DIR') or Path.home() / '.cache' / 'pdr')


def weights_path():
    return model_dir() / WEIGHTS_NAME


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def fetch_weights(log=print):
    """Download the weights if they are not here, and check them either way."""
    p = weights_path()
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix('.part')
        log(f"downloading the model weights (about 300 MB) to {p}")
        try:
            with urllib.request.urlopen(WEIGHTS_URL, timeout=60) as r, open(tmp, 'wb') as f:
                while True:
                    block = r.read(1 << 20)
                    if not block:
                        break
                    f.write(block)
        except Exception as e:
            tmp.unlink(missing_ok=True)
            raise ModelMissing(f"could not download the model weights: {e}")
        tmp.replace(p)
    # A PINNED HASH, BECAUSE THIS FILE IS UNPICKLED. torch.load on a weights file runs a
    # restricted unpickler, and restricted is not the same as safe on every torch version.
    # More to the point, codes written with one set of weights are noise under another.
    got = sha256_file(p)
    if got != WEIGHTS_SHA256:
        raise ModelMissing(f"{p} is not the model this disc format was written against "
                           f"(SHA-256 {got[:16]}..., expected {WEIGHTS_SHA256[:16]}...). Delete it and fetch again.")
    return p


# ---- the model (torch from here on) -----------------------------------------------------

_MODEL = None
_DEVICE = None


# WHERE THE MODEL RUNS. On two CPU cores it decodes at about the speed the audio plays, so a
# three-minute disc is three minutes of waiting. The network is all convolutions, which is
# the work a graphics card is built for, so one is used when there is one. PDR_DEVICE can
# force the choice: "cpu", "cuda", "cuda:1", or "auto" (the default).
#
# ASKING FOR A CARD THAT IS NOT THERE IS AN ERROR, NOT A QUIET FALL BACK TO THE CPU. Somebody
# who set PDR_DEVICE=cuda and got CPU speed would spend the afternoon on the wrong problem.
def pick_device():
    import torch
    want = (os.environ.get('PDR_DEVICE') or 'auto').strip().lower()
    if want == 'auto':
        return 'cuda' if torch.cuda.is_available() else 'cpu'
    if want == 'cpu':
        return 'cpu'
    if want.startswith('cuda'):
        if not torch.cuda.is_available():
            raise ModelMissing(f"PDR_DEVICE is {want} but this torch cannot see a CUDA device "
                               f"(CPU-only build, or no driver). Use PDR_DEVICE=cpu or install a CUDA build of torch.")
        return want
    raise ModelMissing(f"PDR_DEVICE is {want!r}; it has to be auto, cpu or cuda")


def device():
    """The device the loaded model is on, or None if it has not been loaded."""
    return _DEVICE


def available():
    """(ready, reason). Cheap: does not load the model."""
    try:
        import torch  # noqa: F401
    except Exception:
        return False, "torch is not installed"
    if not weights_path().exists():
        return False, f"the model weights are not at {weights_path()}"
    return True, ''


def _build():
    import torch
    from torch import nn
    import torch.nn.functional as F

    class Snake(nn.Module):
        def __init__(self, ch):
            super().__init__()
            self.alpha = nn.Parameter(torch.ones(1, ch, 1))

        def forward(self, x):
            return x + (self.alpha + 1e-9).reciprocal() * torch.sin(self.alpha * x).pow(2)

    class ResidualUnit(nn.Module):
        def __init__(self, dim, dilation):
            super().__init__()
            self.block = nn.Sequential(
                Snake(dim), nn.Conv1d(dim, dim, 7, dilation=dilation, padding=3 * dilation),
                Snake(dim), nn.Conv1d(dim, dim, 1))

        def forward(self, x):
            return x + self.block(x)

    class EncoderBlock(nn.Module):
        def __init__(self, dim, stride):
            super().__init__()
            self.block = nn.Sequential(
                ResidualUnit(dim // 2, 1), ResidualUnit(dim // 2, 3), ResidualUnit(dim // 2, 9), Snake(dim // 2),
                nn.Conv1d(dim // 2, dim, 2 * stride, stride=stride, padding=math.ceil(stride / 2)))

        def forward(self, x):
            return self.block(x)

    class Encoder(nn.Module):
        def __init__(self, d=64, strides=(2, 4, 8, 8)):
            super().__init__()
            layers = [nn.Conv1d(1, d, 7, padding=3)]
            for s in strides:
                d *= 2
                layers.append(EncoderBlock(d, s))
            layers += [Snake(d), nn.Conv1d(d, d, 3, padding=1)]
            self.block = nn.Sequential(*layers)

        def forward(self, x):
            return self.block(x)

    class DecoderBlock(nn.Module):
        def __init__(self, cin, cout, stride):
            super().__init__()
            self.block = nn.Sequential(
                Snake(cin), nn.ConvTranspose1d(cin, cout, 2 * stride, stride=stride, padding=math.ceil(stride / 2)),
                ResidualUnit(cout, 1), ResidualUnit(cout, 3), ResidualUnit(cout, 9))

        def forward(self, x):
            return self.block(x)

    class Decoder(nn.Module):
        def __init__(self, cin=1024, ch=1536, rates=(8, 8, 4, 2)):
            super().__init__()
            layers = [nn.Conv1d(cin, ch, 7, padding=3)]
            for i, s in enumerate(rates):
                layers.append(DecoderBlock(ch // 2 ** i, ch // 2 ** (i + 1), s))
            out = ch // 2 ** len(rates)
            layers += [Snake(out), nn.Conv1d(out, 1, 7, padding=3), nn.Tanh()]
            self.model = nn.Sequential(*layers)

        def forward(self, x):
            return self.model(x)

    class VQ(nn.Module):
        def __init__(self, dim=1024, size=1024, cdim=8):
            super().__init__()
            self.in_proj = nn.Conv1d(dim, cdim, 1)
            self.out_proj = nn.Conv1d(cdim, dim, 1)
            self.codebook = nn.Embedding(size, cdim)

        def encode(self, z):
            e = F.normalize(self.in_proj(z).transpose(1, 2), dim=-1)          # [B, T, cdim]
            idx = (e @ F.normalize(self.codebook.weight, dim=-1).t()).argmax(-1)   # nearest by cosine
            return idx, self.out_proj(self.codebook(idx).transpose(1, 2))

        def decode(self, idx):
            return self.out_proj(self.codebook(idx).transpose(1, 2))

    class RVQ(nn.Module):
        def __init__(self, n=MAX_CODEBOOKS):
            super().__init__()
            self.quantizers = nn.ModuleList([VQ() for _ in range(n)])

    class DAC(nn.Module):
        def __init__(self):
            super().__init__()
            self.encoder, self.quantizer, self.decoder = Encoder(), RVQ(), Decoder()

        def to_codes(self, x):
            """audio [1, 1, T] -> codes [9, frames]. Each codebook quantizes what the last left over."""
            residual = self.encoder(x)
            out = []
            for q in self.quantizers_list():
                idx, zq = q.encode(residual)
                residual = residual - zq
                out.append(idx[0])
            return torch.stack(out)

        def from_codes(self, codes):
            """codes [n, frames] -> audio [T]. Any number of leading codebooks."""
            z = 0
            for i in range(codes.shape[0]):
                z = z + self.quantizer.quantizers[i].decode(codes[i][None])
            return self.decoder(z)[0, 0]

        def quantizers_list(self):
            return list(self.quantizer.quantizers)

    return DAC()


def load_model():
    """The model, loaded once. Raises ModelMissing if torch or the weights are absent."""
    global _MODEL, _DEVICE
    if _MODEL is not None:
        return _MODEL
    try:
        import torch
    except Exception:
        raise ModelMissing("torch is not installed, so neural audio cannot be encoded or decoded here")
    p = weights_path()
    if not p.exists():
        raise ModelMissing(f"the model weights are not at {p}. Run: python3 neural.py fetch")
    fetch_weights(log=lambda *a: None)                       # verifies the hash
    dev = pick_device()
    # mmap: the file is paged in as it is read rather than copied whole, which matters on a
    # server where this process has a memory ceiling and the file is 300 MB.
    blob = torch.load(str(p), map_location='cpu', weights_only=True, mmap=True)
    raw = blob['state_dict']
    # The published weights are stored weight-normalized: a direction (weight_v) and a length
    # (weight_g) per output channel. Multiplied out once here, they are ordinary convolutions.
    # Each tensor is copied into the model as it is read and nothing else is kept, so loading
    # costs one copy of the model in memory and not three.
    model = _build()
    target = dict(model.named_parameters())
    seen = set()
    with torch.no_grad():
        for k in list(raw.keys()):
            if k.endswith('weight_g'):
                continue
            if k.endswith('weight_v'):
                v = raw[k]
                name, value = k[:-8] + 'weight', raw[k[:-1] + 'g'] * v / v.norm(dim=(1, 2), keepdim=True)
            else:
                name, value = k, raw[k]
            if name not in target or target[name].shape != value.shape:
                raise ModelMissing(f"the weights file has a layer this model does not ({name}); it is not the DAC 44.1 kHz release")
            target[name].copy_(value)
            seen.add(name)
    # EVERY LAYER HAS TO HAVE BEEN FILLED. A layer left at its random start would not raise
    # anything: it would decode every disc to confident noise.
    missing = sorted(set(target) - seen)
    if missing:
        raise ModelMissing(f"the weights file is missing {len(missing)} layers (first: {missing[0]})")
    del raw, blob
    model.eval()
    for prm in model.parameters():
        prm.requires_grad_(False)
    model.to(dev)
    _MODEL, _DEVICE = model, dev
    return model


def normalize_level(wav):
    """Bring a clip to the level the codec was trained at; it is poor on very quiet input."""
    wav = np.asarray(wav, np.float32)
    rms = float(np.sqrt(np.mean(wav ** 2)) + 1e-9)
    gain = 10 ** (-20 / 20) / rms
    peak = float(np.abs(wav).max() + 1e-9)
    return wav * min(gain, 0.95 / peak)


def encode(wav, codebooks=MAX_CODEBOOKS, progress=None):
    """wav: mono float samples at 44.1 kHz -> payload bytes using `codebooks` codebooks."""
    import torch
    if not 1 <= codebooks <= MAX_CODEBOOKS:
        raise NeuralError("codebooks has to be 1 to 9")
    model = load_model()
    wav = normalize_level(wav)
    samples = len(wav)
    if samples < HOP:
        raise NeuralError("the clip is too short to encode")
    frames = int(math.ceil(samples / HOP))
    x = np.zeros(frames * HOP, np.float32)
    x[:samples] = wav
    out = np.zeros((MAX_CODEBOOKS, frames), np.int64)
    with torch.no_grad():
        for a in range(0, frames, CHUNK_FRAMES):
            b = min(frames, a + CHUNK_FRAMES)
            lo, hi = max(0, a - MARGIN_FRAMES), min(frames, b + MARGIN_FRAMES)
            codes = model.to_codes(torch.from_numpy(x[lo * HOP:hi * HOP])[None, None].to(_DEVICE))
            out[:, a:b] = codes[:, a - lo:a - lo + (b - a)].cpu().numpy()
            if progress:
                progress(b / frames)
    return pack(out[:codebooks], samples)


def decode(payload, progress=None):
    """payload bytes -> (mono float32 samples, sample rate)."""
    import torch
    codes, samples = unpack(payload)
    model = load_model()
    n, frames = codes.shape
    t = torch.from_numpy(codes).to(_DEVICE)
    out = np.zeros(frames * HOP, np.float32)
    with torch.no_grad():
        for a in range(0, frames, CHUNK_FRAMES):
            b = min(frames, a + CHUNK_FRAMES)
            lo, hi = max(0, a - MARGIN_FRAMES), min(frames, b + MARGIN_FRAMES)
            y = model.from_codes(t[:, lo:hi]).cpu().numpy()
            out[a * HOP:b * HOP] = y[(a - lo) * HOP:(a - lo) * HOP + (b - a) * HOP]
            if progress:
                progress(b / frames)
    return out[:samples], SAMPLE_RATE


def wav_bytes(samples, rate):
    """16-bit mono WAV."""
    pcm = (np.clip(samples, -1, 1) * 32767).astype('<i2').tobytes()
    return (b'RIFF' + struct.pack('<I', 36 + len(pcm)) + b'WAVEfmt ' +
            struct.pack('<IHHIIHH', 16, 1, 1, rate, rate * 2, 2, 16) + b'data' + struct.pack('<I', len(pcm)) + pcm)


def read_audio(path, start=0.0, seconds=None):
    """Any file ffmpeg can open -> mono float32 at 44.1 kHz."""
    import shutil, subprocess
    if not shutil.which('ffmpeg'):
        raise NeuralError("ffmpeg has to be installed and on the PATH")
    cmd = ['ffmpeg', '-v', 'error', '-ss', f'{start:.3f}', '-i', str(path)]
    if seconds:
        cmd += ['-t', f'{seconds:.3f}']
    cmd += ['-vn', '-ac', '1', '-ar', str(SAMPLE_RATE), '-f', 'f32le', '-']
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0 or not r.stdout:
        raise NeuralError((r.stderr.decode('utf-8', 'replace').strip().split('\n') or ['no audio'])[-1] or 'no audio in that file')
    return np.frombuffer(r.stdout, '<f4').copy()


def main():
    import argparse
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest='cmd', required=True)
    e = sp.add_parser('encode'); e.add_argument('input'); e.add_argument('output')
    e.add_argument('--start', type=float, default=0.0); e.add_argument('--seconds', type=float)
    e.add_argument('--codebooks', type=int, default=MAX_CODEBOOKS)
    d = sp.add_parser('decode'); d.add_argument('input'); d.add_argument('output')
    sp.add_parser('fetch')
    sp.add_parser('speed', help='decode ten seconds and say how fast this machine is at it')
    a = ap.parse_args()
    try:
        if a.cmd == 'fetch':
            print(fetch_weights())
        elif a.cmd == 'speed':
            import time
            frames = frames_for(10)
            blob = pack(np.random.default_rng(0).integers(0, 1024, (MAX_CODEBOOKS, frames)), frames * HOP)
            load_model()
            decode(pack(np.zeros((1, 8), int), 8 * HOP))          # the first call pays for start-up
            t0 = time.time()
            samples, rate = decode(blob)
            took = time.time() - t0
            print(f"{device()}: decoded {len(samples) / rate:.1f} s of audio in {took:.2f} s "
                  f"({len(samples) / rate / took:.1f}x real time)")
        elif a.cmd == 'encode':
            data = encode(read_audio(a.input, a.start, a.seconds), a.codebooks)
            Path(a.output).write_bytes(data)
            print(len(data), 'bytes', describe(data))
        else:
            data = Path(a.input).read_bytes()
            samples, rate = decode(data)
            Path(a.output).write_bytes(wav_bytes(samples, rate))
            print(describe(data))
    except NeuralError as err:
        sys.exit(f"Failed: {err}")


if __name__ == '__main__':
    main()

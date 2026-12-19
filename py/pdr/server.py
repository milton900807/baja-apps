#!/usr/bin/env python3
"""PDR-1 photo decode API.

POST a photo or a short video of a PDR-1 disc, get back the verified payload
(audio or text). Serves a small phone web page at / that takes the photo or
video, uploads it and plays the recovered audio. Videos are read frame by frame
and combined; a disc turning on a record player is handled (see pdr_frames.py).

This is its own service, not part of baja-server: tools/ops/setup-pdr.sh puts it behind
nginx at /pdr/ once, and deploy-all.sh keeps these files current and bounces it after.

Run:   python3 -m uvicorn server:app --host 127.0.0.1 --port 8765
Env:   PDR_TOKEN          optional shared access code (header X-PDR-Token)
       PDR_MAX_UPLOAD_MB  upload size limit, default 100
       PDR_MAX_READS      how many discs are read at once, default 2

Endpoints (all relative, so the app can sit behind a path prefix such as /pdr/):
  GET  /                 phone web page
  GET  /api/health       status
  POST /api/decode       body = raw bytes of a photo (JPEG, PNG; HEIC if pillow-heif is installed)
                         or of a short video (MOV, MP4; needs ffmpeg)
        ?profile=auto|record|record-hd|test|test-hd    default auto (tries each)
        ?format=json|file            default json; file returns the audio/text itself
        ?spin=auto|off               default auto: also try rolling-shutter correction for a turning disc
        ?corners=x1,y1,...,x4,y4     optional fiducial centers, clockwise from NW (single photo only)
"""
import base64, hashlib, hmac, os, shutil, subprocess, tempfile, time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.concurrency import run_in_threadpool
import neural
import pdr_frames

try:  # optional: lets the server accept iPhone HEIC files directly
    import pillow_heif
    pillow_heif.register_heif_opener()
    HEIC = True
except Exception:
    HEIC = False

HERE = Path(__file__).resolve().parent
TOKEN = os.environ.get("PDR_TOKEN", "")
MAX_BYTES = int(os.environ.get("PDR_MAX_UPLOAD_MB", "100")) * 1024 * 1024
FFMPEG = shutil.which("ffmpeg")
KINDS = {1: "audio", 2: "text", 3: "neural audio"}

# A READ IS A SLOT, AND WHEN THE SLOTS ARE TAKEN THE CALLER IS TOLD SO.
#
# Reading a 4K clip holds a few hundred megabytes and a core for several seconds, on the
# machine that also serves the editor. Left to the thread pool, forty uploads would be forty
# reads at once. So there are PDR_MAX_READS slots and an upload that finds none free gets a
# 503 it can show, rather than a place in a queue that nobody can see the length of.
SLOTS = max(1, int(os.environ.get("PDR_MAX_READS", "2")))
_reading = 0

app = FastAPI(title="PDR-1 decode API", docs_url=None, redoc_url=None, openapi_url=None)


def check_token(request: Request):
    if not TOKEN:
        return
    given = request.headers.get("x-pdr-token", "")
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        given = auth[7:].strip()
    if not hmac.compare_digest(given.encode(), TOKEN.encode()):
        raise HTTPException(401, "access code required")


async def read_body(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_BYTES:
        raise HTTPException(413, f"upload larger than {MAX_BYTES // 2**20} MB")
    chunks, total = [], 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_BYTES:
            raise HTTPException(413, f"upload larger than {MAX_BYTES // 2**20} MB")
        chunks.append(chunk)
    if not total:
        raise HTTPException(400, "empty body; send the photo or video bytes as the request body")
    return b"".join(chunks)


def to_wav(opus: bytes):
    """Ogg Opus -> WAV so every phone browser can play it. None if ffmpeg is missing or fails."""
    if not FFMPEG:
        return None
    with tempfile.TemporaryDirectory() as d:
        src, dst = Path(d, "in.opus"), Path(d, "out.wav")
        src.write_bytes(opus)
        r = subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-c:a", "pcm_s16le", str(dst)],
                           capture_output=True, timeout=60)
        return dst.read_bytes() if r.returncode == 0 and dst.exists() else None


# A NEURAL DISC IS DECODED ONCE. Opus decodes in milliseconds. The neural decoder runs at
# about the speed of the audio itself on a couple of cores, so a three-minute disc is three
# minutes of a pinned CPU, and somebody showing the same disc to a second person would pay
# that again. The last few results are kept, keyed by the payload's own hash.
_HEARD = {}
HEARD_MAX = 4


def _for_phone(wav: bytes):
    """WAV -> (bytes, mime, extension) a phone can play, AAC when ffmpeg is here."""
    if FFMPEG:
        # AAC for the trip to the phone: three minutes of WAV is 16 MB, and it travels as
        # base64 inside JSON. The disc's own audio is far rougher than 96 kb/s AAC can hurt.
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d, "in.wav"), Path(d, "out.m4a")
            src.write_bytes(wav)
            r = subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-c:a", "aac", "-b:a", "96k",
                                "-movflags", "+faststart", str(dst)], capture_output=True, timeout=600)
            if r.returncode == 0 and dst.exists() and dst.stat().st_size > 0:
                return dst.read_bytes(), "audio/mp4", "m4a"
    return wav, "audio/wav", "wav"


def neural_audio(payload: bytes, sha: str):
    """Codes -> what a phone can play. Returns {"tracks": [(bytes, mime, ext, seconds)], "all": (bytes, mime, ext)}.

    A disc can hold several songs. Each comes back on its own, for a player that shows a
    track list, and joined end to end, for a caller that just wants one file to play.
    """
    if sha in _HEARD:
        _HEARD[sha] = _HEARD.pop(sha)              # most recently used last
        return _HEARD[sha]
    import numpy as np
    decoded = neural.decode_tracks(payload)
    tracks = []
    for samples, rate in decoded:
        body, mime, ext = _for_phone(neural.wav_bytes(samples, rate))
        tracks.append((body, mime, ext, round(samples.shape[-1] / rate, 2)))
    if len(decoded) == 1:
        whole = tracks[0][:3]
    else:
        whole = _for_phone(neural.wav_bytes(np.concatenate([s for s, _ in decoded], axis=-1), decoded[0][1]))
    out = {"tracks": tracks, "all": whole}
    _HEARD[sha] = out
    while len(_HEARD) > HEARD_MAX:
        _HEARD.pop(next(iter(_HEARD)))
    return out


def decode_upload(data: bytes, profile: str, spin: str, corners):
    return pdr_frames.read_bytes(data, profile, spin, corners)


@app.get("/")
def page():
    return FileResponse(HERE / "web" / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/api/health")
def health():
    return {"ok": True, "format": "PDR1", "ffmpeg": bool(FFMPEG), "heic": HEIC,
            "token_required": bool(TOKEN), "max_upload_mb": MAX_BYTES // 2**20, "max_reads": SLOTS,
            "neural": neural.available()[0],
            "mucodec": neural.mucodec_available()[0],
            # Which processor decodes neural discs. None until the first one has been decoded,
            # because the model is only loaded when a neural disc actually arrives.
            "neural_device": neural.device()}


@app.post("/api/decode")
async def decode(request: Request, profile: str = "auto", format: str = "json", spin: str = "auto", corners: str = ""):
    check_token(request)
    if profile != "auto" and profile not in pdr_frames.ALL_PROFILES:
        raise HTTPException(400, "profile must be auto or one of: " + ", ".join(pdr_frames.ALL_PROFILES))
    if format not in ("json", "file"):
        raise HTTPException(400, "format must be json or file")
    if spin not in ("auto", "off"):
        raise HTTPException(400, "spin must be auto or off")
    xy = None
    if corners:
        try:
            import numpy as np
            vals = [float(v) for v in corners.split(",")]
            assert len(vals) == 8
            xy = np.array(vals).reshape(4, 2)
        except Exception:
            raise HTTPException(400, "corners must be eight numbers: x,y for NW, NE, SE, SW")
    data = await read_body(request)
    global _reading
    if _reading >= SLOTS:
        return JSONResponse({"detail": "the player is busy reading other discs; try again in a few seconds"},
                            status_code=503, headers={"Retry-After": "5"})
    t0 = time.time()
    _reading += 1
    try:
        try:
            payload, kind, fixed, read = await run_in_threadpool(decode_upload, data, profile, spin, xy)
        except pdr_frames.ReadError as e:
            return JSONResponse({"detail": f"could not read the disc: {e}", "diagnostics": e.diagnostics}, status_code=422)
        except Exception as e:
            raise HTTPException(422, f"could not read the disc: {e}")
        sha = hashlib.sha256(payload).hexdigest()
        info = {"ok": True, "profile": read["profile"], "kind": KINDS.get(kind, str(kind)), "bytes": len(payload),
                "sha256": sha, "corrected_symbols": int(fixed), "read": read}
        if kind == 1:
            wav = await run_in_threadpool(to_wav, payload)
            body, mime, ext = (wav, "audio/wav", "wav") if wav else (payload, "audio/ogg", "opus")
        elif kind == 3:
            # The slot is still held: this is the expensive half of a neural disc, not the cheap one.
            heard = None
            try:
                info["neural"] = neural.describe(payload)
                heard = await run_in_threadpool(neural_audio, payload, sha)
                body, mime, ext = heard["all"]
            except neural.ModelMissing as e:
                # THE DISC WAS READ. What is missing is on this side, and the answer says which
                # side and what would fix it, which is not the same for the two codecs.
                mu = str((info.get("neural") or {}).get("codec", "")).startswith("MuCodec")
                fix = ("MuCodec needs a machine with a graphics card: play this disc through the player started by "
                       "run-pdr-gpu.sh on one that has MuCodec set up" if mu
                       else "On the server: sudo bash setup-pdr.sh --neural --keep-code")
                return JSONResponse({"detail": "the disc was read, and it holds neural audio, but this server cannot decode it: "
                                               f"{e}. {fix}", "neural": info.get("neural")}, status_code=503)
            except neural.NeuralError as e:
                return JSONResponse({"detail": f"the disc was read but its neural audio payload is not valid: {e}"}, status_code=422)
        elif kind == 2:
            text = payload.decode("utf-8", "replace")
            if format == "file":
                return Response(text, media_type="text/plain; charset=utf-8")
            info["text"] = text
            info["seconds"] = round(time.time() - t0, 2)
            return JSONResponse(info)
        else:
            return JSONResponse({"detail": f"the disc was read, but its payload type ({kind}) is not one this player knows"},
                                status_code=422)
        info["seconds"] = round(time.time() - t0, 2)
        if kind == 3:
            info["neural"]["device"] = neural.device()
        if format == "file":
            return Response(body, media_type=mime, headers={
                "Content-Disposition": f'inline; filename="pdr1.{ext}"',
                "X-PDR-SHA256": sha, "X-PDR-Corrected": str(fixed)})
        if kind == 3 and heard and len(heard["tracks"]) > 1:
            # Several songs: each on its own for the track list, and "audio" stays the first
            # one so a client written for single clips still plays something.
            info["tracks"] = [{"mime": m, "b64": base64.b64encode(b).decode(), "seconds": sec} for b, m, _e, sec in heard["tracks"]]
            body, mime = heard["tracks"][0][0], heard["tracks"][0][1]
        info["audio"] = {"mime": mime, "b64": base64.b64encode(body).decode()}
        return JSONResponse(info)
    finally:
        _reading -= 1

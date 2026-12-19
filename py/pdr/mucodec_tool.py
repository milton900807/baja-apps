#!/usr/bin/env python3
"""The one place this kit touches MuCodec. Run by neural.py, never imported by it.

    PDR_MUCODEC_PYTHON mucodec_tool.py encode  in0.f32 codes0.npy  [in1.f32 codes1.npy ...]
    PDR_MUCODEC_PYTHON mucodec_tool.py decode  codes0.npy out0.f32 [codes1.npy out1.f32 ...]

with the working directory set to a checkout of https://github.com/xuyaoxun/MuCodec that
has its three weight files in place (ckpt/mucodec.pt, muq_dev/muq.pt, tools/audioldm_48k.pth).

WHY A SEPARATE PROGRAM. MuCodec's code loads its encoder through fairseq with paths relative
to its own directory, pins a torch that predates current graphics cards, and brings a few
hundred other packages. None of that can share an environment with the player, and none of
it should be able to break the player by failing to import. So it gets its own python and
its own process, and what crosses the boundary is files: raw audio one way, codes the other.

    .f32   interleaved stereo float32 at 48 kHz, little-endian (ffmpeg -f f32le -ac 2 -ar 48000)
    .npy   int32 array [1, frames], one 14-bit code per 1/25 s

THIS FILE HAS NEVER BEEN RUN AGAINST THE REAL MODEL. It was written from MuCodec's
generate.py (commit 128f91b) on a machine with no graphics card and without the weights.
What it calls is their published interface, sound2code and code2sound, and nothing inside it.
`python3 neural.py mucodec-check song.wav out.wav` is the first thing to run on a machine
that has the model; until that has worked once, treat this as untested.

It is written for an old python on purpose (MuCodec asks for 3.8): no f-strings with
nested quotes, no walrus, no match.
"""
import os
import sys

SEED = 20261218


def die(msg):
    sys.stderr.write(msg + "\n")
    sys.exit(1)


def load():
    import torch
    if not torch.cuda.is_available():
        # Their code wraps inference in torch.autocast(device_type="cuda") unconditionally,
        # and a ten-gigabyte flow-matching model on a CPU would take hours per song.
        die("MuCodec needs a CUDA graphics card and this python's torch cannot see one "
            "(torch %s). Check nvidia-smi, and that this torch build supports the card." % torch.__version__)
    sys.path.insert(0, os.getcwd())
    try:
        from generate import MuCodec
    except Exception as e:
        die("could not import MuCodec's generate.py from %s: %s: %s" % (os.getcwd(), type(e).__name__, e))
    ckpt = os.path.join(os.getcwd(), "ckpt", "mucodec.pt")
    # layer_num=7 is the value their own entry point uses for the released 0.35 kb/s checkpoint.
    return torch, MuCodec(model_path=ckpt, layer_num=7, load_main_model=True, device="cuda:0")


def main():
    import numpy as np
    if len(sys.argv) < 4 or sys.argv[1] not in ("encode", "decode") or len(sys.argv) % 2 != 0:
        die(__doc__)
    mode = sys.argv[1]
    pairs = list(zip(sys.argv[2::2], sys.argv[3::2]))
    torch, model = load()
    for src, dst in pairs:
        if mode == "encode":
            a = np.fromfile(src, dtype="<f4")
            if a.size < 2 * 48000 or a.size % 2:
                die("%s is not at least a second of interleaved stereo float32" % src)
            wav = torch.from_numpy(a.reshape(-1, 2).T.copy())          # [2, T], as sound2code expects
            codes = model.sound2code(wav)                              # [1, 1, frames]
            codes = codes.detach().cpu().numpy().reshape(1, -1).astype(np.int32)
            if codes.min() < 0 or codes.max() >= 16384:
                die("MuCodec returned a code outside 0..16383; this is not the 0.35 kb/s checkpoint")
            np.save(dst, codes)
        else:
            codes = np.load(src).reshape(1, 1, -1)
            # THE SAME SEED EVERY TIME. Decoding starts from random noise, so two decodes of one
            # disc are two different performances. Seeded, the file make_disc.py writes for
            # listening is what the player will produce from the printed disc on the same machine.
            torch.manual_seed(SEED)
            torch.cuda.manual_seed_all(SEED)
            wave = model.code2sound(torch.from_numpy(codes).long(), None, duration=40.96,
                                    guidance_scale=1.5, num_steps=50, disable_progress=True)
            wave = wave.detach().cpu().float().numpy()                 # [2, T] at 48 kHz
            if wave.ndim != 2 or wave.shape[0] != 2:
                die("MuCodec returned audio of shape %s, expected [2, samples]" % (wave.shape,))
            wave.T.astype("<f4").tofile(dst)
        sys.stdout.write("%s %s -> %s\n" % (mode, src, dst))
        sys.stdout.flush()


if __name__ == "__main__":
    main()

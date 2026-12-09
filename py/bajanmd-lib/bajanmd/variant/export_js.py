"""Write the browser's copy of the model: baja/bio/variants/nmd-variant-model.js.

    python -m bajanmd.variant.export_js

The tables are copied, not re-derived, so the browser and predict.py evaluate
the same numbers. Run it after train_dms.py and commit both files together.
"""
import json
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE.parents[3] / "baja" / "bio" / "variants" / "nmd-variant-model.js"

HEAD = """function () {

    // BAJANMD-VARIANT, AS THE BROWSER READS IT. GENERATED: do not edit by hand.
    //   const M = await exec('baja/bio/variants/nmd-variant-model.js');
    //
    // Written by py/bajanmd-lib/bajanmd/variant/export_js.py from model.json, which
    // train_dms.py fitted to deep mutational scans of premature stops (Veiner et al. 2026,
    // github.com/Vejni/NMDetectiveAI, MIT). Three additive models, one per way a stop
    // escapes decay, each a base value plus one step function per feature:
    //
    //     value = base + sum over features of v[ first i with t[i] >= x ]
    //
    // and a feature that is not supplied contributes its `neutral`, its mean in training.
    // The answer is NMD efficiency as a fraction of full decay, 0 to 1.
    //
    // `validation` is what the model scored on genes, and exon lengths, it was not fitted
    // to. It travels with the tables so the number on the card is the number for THESE
    // tables and not for some earlier fit.

    return __MODEL__;
}
"""


def main():
    m = json.loads((HERE / "model.json").read_text())
    slim = {k: m[k] for k in ("name", "version", "predicts", "combine", "source", "regimes", "validation")}
    OUT.write_text(HEAD.replace("__MODEL__", json.dumps(slim, separators=(",", ":"))))
    print("wrote", OUT, round(OUT.stat().st_size / 1024, 1), "kB")


if __name__ == "__main__":
    main()

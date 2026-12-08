"""The calibration figure is written, and reports the numbers it draws."""
import pytest

pytest.importorskip("matplotlib")


def test_calibration_figure(tmp_path):
    from bajacrypt_tdp_43.plot import plot_calibration
    out = tmp_path / "ladder.png"
    m = plot_calibration(str(out))
    assert out.stat().st_size > 20000
    assert m["n"] == 80 and -0.6 < m["rho"] < -0.5 and m["mae"] < m["mae_constant"]


def test_cli_writes_the_figure(tmp_path, capsys):
    from bajacrypt_tdp_43.cli import main
    out = tmp_path / "ladder.svg"
    assert main(["calibration", "--plot", str(out)]) == 0
    assert out.exists() and "constant guess" in capsys.readouterr().out

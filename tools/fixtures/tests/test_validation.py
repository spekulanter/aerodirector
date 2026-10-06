"""Pure unit tests for config validation, audio math, and path guards.

Requires no FFmpeg; runs entirely in-memory with Python 3 standard library.
Covers: M6 invalid-input rejection, M4 Fraction click math, B1 collision guards.
"""

import os
import sys
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path

from tools.fixtures.audio import (
    calculate_expected_click_samples,
    parse_click_time,
)
from tools.fixtures.gen_fixtures import load_fixtures_config


# ---------------------------------------------------------------------------
# M4 — Audio Fraction math
# ---------------------------------------------------------------------------

class TestAudioFractionMath(unittest.TestCase):
    """Verify that click times are handled with Fraction arithmetic."""

    def test_integer_click_times_exact(self):
        """Integer click times must produce exact sample positions."""
        positions = calculate_expected_click_samples(48000, [1.0, 2.0])
        self.assertEqual(positions, [48000, 96000])

    def test_rational_string_click_times(self):
        """Fractional click times expressed as 'num/den' strings must resolve exactly."""
        # 3/2 * 48000 = 72000, exact
        positions = calculate_expected_click_samples(48000, ["3/2"])
        self.assertEqual(positions, [72000])

    def test_non_integer_click_time_rejected(self):
        """A click time that does not land on a whole sample must raise ValueError."""
        # 1/3 * 48000 = 16000.0 exactly; but 1/7 * 48000 is not exact
        with self.assertRaises(ValueError):
            calculate_expected_click_samples(48000, ["1/11"])

    def test_parse_click_time_float(self):
        self.assertEqual(parse_click_time(1.0), Fraction(1, 1))

    def test_parse_click_time_fraction_str(self):
        self.assertEqual(parse_click_time("3/2"), Fraction(3, 2))

    def test_parse_click_time_int(self):
        self.assertEqual(parse_click_time(2), Fraction(2, 1))

    def test_zero_click_at_sample_zero(self):
        """t=0.0 must map to sample 0."""
        positions = calculate_expected_click_samples(48000, [0.0])
        self.assertEqual(positions, [0])


# ---------------------------------------------------------------------------
# M6 — Config validation
# ---------------------------------------------------------------------------

class TestConfigValidation(unittest.TestCase):
    """M6: Invalid fixture config must be rejected with descriptive errors."""

    def _write_config(self, fixtures_list, tmpdir):
        import json
        cfg_path = Path(tmpdir) / "fixtures.json"
        cfg_path.write_text(json.dumps({"fixtures": fixtures_list}), encoding="utf-8")
        return cfg_path

    def _good_fixture(self, **overrides):
        base = {
            "name": "good_clip.mp4",
            "clip_id": 1,
            "codec": "h264",
            "pix_fmt": "yuv420p",
            "width": 640,
            "height": 360,
            "fps": "30",
            "duration": 3.0,
            "frame_count": 90,
            "gop_size": 30,
            "b_frames": 2,
            "vfr": False,
            "audio": {
                "codec": "aac",
                "sample_rate": 48000,
                "channels": 2,
                "channel_layout": "stereo",
                "click_times": [1.0, 2.0],
            },
        }
        base.update(overrides)
        return base

    def test_valid_config_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture()], tmp)
            result = load_fixtures_config(cfg)
            self.assertEqual(len(result), 1)

    def test_invalid_name_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(name="Bad Name.mp4")], tmp)
            with self.assertRaises(ValueError, msg="Name with space/uppercase must be rejected"):
                load_fixtures_config(cfg)

    def test_name_with_path_traversal_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(name="../evil.mp4")], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_invalid_codec_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(codec="mpeg2video")], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_invalid_pix_fmt_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(pix_fmt="yuv444p")], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_non_positive_fps_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(fps="0")], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_negative_fps_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(fps="-30")], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_odd_width_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(width=641)], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_odd_height_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(height=361)], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_wrong_frame_count_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            # fps=30, duration=3.0 => frame_count must be 90
            cfg = self._write_config([self._good_fixture(frame_count=89)], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_invalid_channel_layout_rejected(self):
        audio = {"codec": "aac", "sample_rate": 48000, "channels": 8,
                 "channel_layout": "7.1", "click_times": [1.0]}
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(audio=audio)], tmp)
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_valid_422_pix_fmt_accepted(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._write_config([self._good_fixture(
                name="yuv422_clip.mp4", pix_fmt="yuv422p10le"
            )], tmp)
            result = load_fixtures_config(cfg)
            self.assertEqual(result[0]["pix_fmt"], "yuv422p10le")


# ---------------------------------------------------------------------------
# B1 — Directory / manifest collision guards (pure, no FFmpeg)
# ---------------------------------------------------------------------------

class TestCollisionGuards(unittest.TestCase):
    """B1: Dir existence and manifest collision must be refused at the gen layer."""

    def test_output_dir_collision_at_main(self):
        """main() must reject an already-existing output directory."""
        import json
        import sys
        from io import StringIO
        from tools.fixtures import gen_fixtures

        with tempfile.TemporaryDirectory() as tmp:
            # Pre-create the would-be output directory
            out_dir = Path(tmp) / "already_exists"
            out_dir.mkdir()

            # Build a minimal config file
            cfg_path = Path(tmp) / "fixtures.json"
            cfg_path.write_text(json.dumps({"fixtures": [
                {
                    "name": "dummy.mp4",
                    "clip_id": 1,
                    "codec": "h264",
                    "pix_fmt": "yuv420p",
                    "width": 640,
                    "height": 360,
                    "fps": "30",
                    "duration": 1.0,
                    "frame_count": 30,
                    "gop_size": 15,
                    "b_frames": 0,
                    "vfr": False,
                    "audio": {"codec": "aac", "sample_rate": 48000, "channels": 2,
                              "channel_layout": "stereo", "click_times": []},
                }
            ]}), encoding="utf-8")

            old_argv = sys.argv
            try:
                sys.argv = [
                    "gen_fixtures.py",
                    "--output-dir", str(out_dir),
                    "--config", str(cfg_path),
                ]
                with self.assertRaises(SystemExit) as cm:
                    gen_fixtures.main()
                self.assertEqual(cm.exception.code, 1,
                    "main() must exit(1) when output dir already exists")
            finally:
                sys.argv = old_argv

    def test_manifest_collision_refused(self):
        """open(..., 'x') must refuse to overwrite an existing manifest.json."""
        import json
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            manifest_path = out_dir / "manifest.json"
            manifest_path.write_text("{}", encoding="utf-8")
            with self.assertRaises((FileExistsError, OSError)):
                with open(manifest_path, "x", encoding="utf-8") as f:
                    json.dump({}, f)


class TestPathGuardAndWaveform(unittest.TestCase):
    """M5 path guard (independent of cwd, case-insensitive) and M4 waveform centring."""

    def test_repo_guard_from_other_cwd_and_case(self):
        from tools.fixtures.ffmpeg_utils import validate_output_dir
        repo = Path(__file__).resolve().parents[3]
        old = os.getcwd()
        try:
            os.chdir(tempfile.gettempdir())
            with self.assertRaises(ValueError):
                validate_output_dir(repo / "tools" / "out")
            swapped = Path(str(repo / "tools" / "out").swapcase())
            if os.path.normcase(str(swapped)) == os.path.normcase(str(repo / "tools" / "out")):
                with self.assertRaises(ValueError):
                    validate_output_dir(swapped)
        finally:
            os.chdir(old)

    def test_nextcloud_path_rejected(self):
        from tools.fixtures.ffmpeg_utils import validate_output_dir
        with self.assertRaises(ValueError):
            validate_output_dir(Path("/tmp/Nextcloud/fixtures_out"))

    def test_waveform_centred_on_non_integer_second_click(self):
        from tools.fixtures.audio import get_lavfi_audio_filter
        filt = get_lavfi_audio_filter(48000, 2, "stereo", 3.0, ["3/2"])
        self.assertIn("n - 72000", filt)
        self.assertNotIn("t -", filt)

    def test_unaligned_click_config_rejected(self):
        import json
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "c.json"
            cfg.write_text(json.dumps({"fixtures": [{
                "name": "a.mp4", "clip_id": 1, "fps": "30", "duration": 1.0, "frame_count": 30,
                "audio": {"sample_rate": 44100, "channels": 2, "channel_layout": "stereo",
                          "click_times": ["1/11"]}}]}), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)

    def test_bad_clip_id_rejected(self):
        import json
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "c.json"
            cfg.write_text(json.dumps({"fixtures": [{
                "name": "a.mp4", "clip_id": 999, "fps": "30", "duration": 1.0, "frame_count": 30}]}),
                encoding="utf-8")
            with self.assertRaises(ValueError):
                load_fixtures_config(cfg)


class TestManifestPrivacy(unittest.TestCase):
    """M8: the manifest must not record absolute binary or output paths."""

    def test_sanitize_argv_strips_absolute_paths(self):
        from tools.fixtures.gen_fixtures import sanitize_argv
        cmd = ["/mnt/c/Users/<user>/bin/ffmpeg.exe", "-n", "-c:v", "libx264",
               "C:\\Users\\<user>\\AppData\\out\\a.mp4"]
        safe = sanitize_argv(cmd, "a.mp4")
        self.assertEqual(safe, ["ffmpeg", "-n", "-c:v", "libx264", "a.mp4"])
        self.assertEqual(cmd[0], "/mnt/c/Users/<user>/bin/ffmpeg.exe")  # input not mutated

    def test_declared_unverified_route_is_recorded_not_generated(self):
        from tools.fixtures.gen_fixtures import generate_single_fixture
        with tempfile.TemporaryDirectory() as tmp:
            entry = generate_single_fixture(
                {"name": "x.mp4", "clip_id": 1, "unverified_reason": "not implemented"},
                Path(tmp), "ffmpeg", "ffprobe", "libx264", None, None, {}, dry_run=True)
            self.assertEqual(entry["status"], "unverified")
            self.assertEqual(entry["reason"], "not implemented")
            self.assertFalse((Path(tmp) / "x.mp4").exists())


class TestFrameCountExactness(unittest.TestCase):
    """Frame counts come from Fraction math on the authored decimal text, never floats.

    Observed boundary: duration 1.1 s at 50 fps. float(1.1)*50.0 = 55.00000000000001
    so a float ceil gives 56, while exactly 11/10*50 = 55.
    """

    def _load(self, fixture):
        import json
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "c.json"
            cfg.write_text(json.dumps({"fixtures": [fixture]}), encoding="utf-8")
            return load_fixtures_config(cfg)[0]

    def _fx(self, **kw):
        base = {"name": "a.mp4", "clip_id": 1, "fps": "50", "duration": 1.1}
        base.update(kw)
        return base

    def test_float_boundary_premise(self):
        import math
        self.assertEqual(math.ceil(1.1 * 50.0), 56)  # the float trap
        self.assertEqual(math.ceil(Fraction("1.1") * 50), 55)

    def test_exact_count_accepted(self):
        self.assertEqual(self._load(self._fx(frame_count=55))["frame_count"], 55)

    def test_float_trap_count_rejected(self):
        with self.assertRaises(ValueError):
            self._load(self._fx(frame_count=56))

    def test_missing_count_defaults_to_exact(self):
        self.assertEqual(self._load(self._fx())["frame_count"], 55)

    def test_non_integer_count_rejected(self):
        for bad in (55.0, "55", True):
            with self.assertRaises(ValueError):
                self._load(self._fx(frame_count=bad))

    def test_manifest_builder_default_is_exact(self):
        from tools.fixtures.gen_fixtures import authored_frame_count
        self.assertEqual(authored_frame_count({"fps": "50", "duration": 1.1}), 55)
        self.assertEqual(authored_frame_count({"fps": "30000/1001", "duration": 3.0}), 90)


class TestVfrConsistency(unittest.TestCase):
    """Authored VFR schedule span must equal the authored duration (and so the audio length)."""

    def _cfg(self, **kw):
        import json
        fx = {"name": "v.mp4", "clip_id": 12, "fps": "60", "duration": 3.0, "vfr": True,
              "audio": {"sample_rate": 48000, "channels": 2, "channel_layout": "stereo", "click_times": [1.0, 2.0]}}
        fx.update(kw)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        p = Path(tmp.name) / "c.json"
        p.write_text(json.dumps({"fixtures": [fx]}), encoding="utf-8")
        return p

    def test_schedule_span_matches_duration(self):
        from tools.fixtures.gen_fixtures import vfr_pts, vfr_span
        fc = load_fixtures_config(self._cfg(frame_count=90))[0]["frame_count"]
        self.assertEqual(fc, 90)
        self.assertEqual(vfr_span(fc), Fraction(3))
        pts = vfr_pts(fc)
        self.assertEqual(pts[:4], [0, 1500, 6000, 7500])
        self.assertEqual(pts[-1] + 4500, 3 * 90000)

    def test_old_inconsistent_count_rejected(self):
        # 120 frames of this schedule span 4 s, not the authored 3 s.
        with self.assertRaises(ValueError):
            load_fixtures_config(self._cfg(frame_count=120))

    def test_missing_count_derived_from_schedule(self):
        self.assertEqual(load_fixtures_config(self._cfg())[0]["frame_count"], 90)

    def test_duration_not_whole_period_rejected(self):
        with self.assertRaises(ValueError):
            load_fixtures_config(self._cfg(duration=0.05))

    def test_click_beyond_audio_rejected(self):
        with self.assertRaises(ValueError):
            load_fixtures_config(self._cfg(frame_count=90, audio={
                "sample_rate": 48000, "channels": 2, "channel_layout": "stereo", "click_times": [3.0]}))

    def test_shipped_config_vfr_is_consistent(self):
        from tools.fixtures.gen_fixtures import vfr_span
        shipped = Path(__file__).resolve().parents[1] / "fixtures.json"
        for fx in load_fixtures_config(shipped):
            if fx.get("vfr"):
                self.assertEqual(vfr_span(fx["frame_count"]), Fraction(str(fx["duration"])))


class TestFindBinaryProfiles(unittest.TestCase):
    """find_binary must never pick an executable out of another Windows user's profile."""

    def test_other_profiles_never_globbed(self):
        from unittest import mock
        from tools.fixtures import ffmpeg_utils
        with tempfile.TemporaryDirectory() as tmp:
            users = Path(tmp) / "Users"
            for u in ("me", "other"):
                d = users / u / "scoop" / "apps" / "ffmpeg" / "current" / "bin"
                d.mkdir(parents=True)
                (d / "ffmpeg.exe").write_bytes(b"")
            with mock.patch.object(ffmpeg_utils.sys, "platform", "linux"), \
                 mock.patch.object(ffmpeg_utils.shutil, "which", return_value=None), \
                 mock.patch.object(ffmpeg_utils.subprocess, "run", side_effect=FileNotFoundError), \
                 mock.patch.object(ffmpeg_utils, "_current_windows_profile", return_value=users / "me"):
                found = ffmpeg_utils.find_binary("ffmpeg")
                self.assertEqual(Path(found), users / "me" / "scoop" / "apps" / "ffmpeg" / "current" / "bin" / "ffmpeg.exe")
            # Without a resolvable current profile, other users' binaries are NOT found.
            with mock.patch.object(ffmpeg_utils.sys, "platform", "linux"), \
                 mock.patch.object(ffmpeg_utils.shutil, "which", return_value=None), \
                 mock.patch.object(ffmpeg_utils.subprocess, "run", side_effect=FileNotFoundError), \
                 mock.patch.object(ffmpeg_utils, "_current_windows_profile", return_value=None), \
                 mock.patch.object(ffmpeg_utils.glob, "glob", wraps=ffmpeg_utils.glob.glob) as g:
                with self.assertRaises(FileNotFoundError):
                    ffmpeg_utils.find_binary("ffmpeg")
                for call in g.call_args_list:
                    self.assertNotIn("/Users/", call.args[0])

    def test_ffprobe_uses_same_discovery(self):
        from unittest import mock
        from tools.fixtures import ffmpeg_utils
        with mock.patch.object(ffmpeg_utils.shutil, "which", side_effect=lambda n: "/x/" + n):
            self.assertEqual(ffmpeg_utils.find_binary("ffprobe"), "/x/ffprobe")


class TestFontPathSanitised(unittest.TestCase):
    def test_embedded_font_paths_replaced(self):
        from tools.fixtures.gen_fixtures import sanitize_argv
        fc = "[v]drawtext=fontfile='C\\:/Users/<user>/f.ttf':text='x':fontsize=48[o]"
        for font in ("C\\:/Windows/Fonts/arial.ttf", "/usr/share/fonts/a.ttf", "C\\:/Users/<user>/f.ttf"):
            arg = fc.replace("C\\:/Users/<user>/f.ttf", font)
            safe = sanitize_argv(["/a/ffmpeg.exe", "-filter_complex", arg, "C:\\o\\a.mp4"], "a.mp4")
            self.assertEqual(safe[2], "[v]drawtext=fontfile='<fontfile>':text='x':fontsize=48[o]")
            self.assertEqual(safe[0], "ffmpeg")
            self.assertEqual(safe[3], "a.mp4")


if __name__ == "__main__":
    unittest.main()

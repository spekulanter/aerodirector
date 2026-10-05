"""Integration tests for AeroDirector synthetic fixtures generation and verification.

Generates a tiny fixture clip via FFmpeg, generates its manifest, verifies it with
verify_fixture(), and tests that deliberately dropping a frame triggers a verification failure.
"""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from tools.fixtures.audio import calculate_expected_click_samples
from tools.fixtures.ffmpeg_utils import (
    compute_sha256,
    detect_h264_encoder,
    find_binary,
    get_default_output_dir,
    get_font_file,
    probe_file_facts,
    to_windows_path,
)
from tools.fixtures.gen_fixtures import generate_single_fixture
from tools.fixtures.verify_fixture import verify_fixture


class TestFixtureIntegration(unittest.TestCase):
    """End-to-end integration test generating and verifying clips with FFmpeg."""

    @classmethod
    def setUpClass(cls):
        try:
            cls.ffmpeg_bin = find_binary("ffmpeg")
            cls.ffprobe_bin = find_binary("ffprobe")
            cls.font_file = get_font_file()
            cls.h264_enc = detect_h264_encoder(cls.ffmpeg_bin)

            if not cls.h264_enc:
                raise unittest.SkipTest("No working H.264 encoder found")
        except FileNotFoundError as e:
            raise unittest.SkipTest(f"FFmpeg or FFprobe not found: {e}")

    def setUp(self):
        # Use a temporary directory
        self.temp_dir = Path(tempfile.mkdtemp(prefix="test_fixtures_"))

    def tearDown(self):
        if self.temp_dir.exists():
            shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_generate_and_verify_tiny_clip(self):
        """Generate a tiny 1-second clip (30 frames) and verify it passes."""
        fixture_cfg = {
            "name": "test_tiny_30fps.mp4",
            "clip_id": 99,
            "codec": "h264",
            "pix_fmt": "yuv420p",
            "width": 640,
            "height": 360,
            "fps": "30",
            "duration": 1.0,
            "frame_count": 30,
            "gop_size": 15,
            "b_frames": 2,
            "vfr": False,
            "audio": {
                "codec": "aac",
                "sample_rate": 48000,
                "channels": 2,
                "channel_layout": "stereo",
                "click_times": [],  # 1s clip has no 1.0s whole click
            },
        }

        entry = generate_single_fixture(
            fixture_cfg=fixture_cfg,
            output_dir=self.temp_dir,
            ffmpeg_bin=self.ffmpeg_bin,
            ffprobe_bin=self.ffprobe_bin,
            h264_encoder=self.h264_enc,
            hevc_encoder=None,
            font_file=self.font_file,
            ffmpeg_info={"version": "1.0", "buildconf": ""},
            dry_run=False,
            verbose=False,
        )
        self.assertIsNotNone(entry)
        target_file = self.temp_dir / "test_tiny_30fps.mp4"
        self.assertTrue(target_file.exists())

        # Verify fixture passes
        ok, errors = verify_fixture(
            fixture_path=target_file,
            manifest_entry=entry,
            ffmpeg_bin=self.ffmpeg_bin,
            ffprobe_bin=self.ffprobe_bin,
        )
        self.assertTrue(ok, f"Verification failed with errors: {errors}")
        self.assertEqual(len(errors), 0)

    def test_corrupted_frame_fails_verification(self):
        """Deliberately drop a frame from the fixture; verify that verify_fixture() catches it."""
        fixture_cfg = {
            "name": "test_to_corrupt.mp4",
            "clip_id": 42,
            "codec": "h264",
            "pix_fmt": "yuv420p",
            "width": 640,
            "height": 360,
            "fps": "30",
            "duration": 1.0,
            "frame_count": 30,
            "gop_size": 15,
            "b_frames": 2,
            "vfr": False,
            "audio": {
                "codec": "aac",
                "sample_rate": 48000,
                "channels": 2,
                "channel_layout": "stereo",
                "click_times": [],
            },
        }

        entry = generate_single_fixture(
            fixture_cfg=fixture_cfg,
            output_dir=self.temp_dir,
            ffmpeg_bin=self.ffmpeg_bin,
            ffprobe_bin=self.ffprobe_bin,
            h264_encoder=self.h264_enc,
            hevc_encoder=None,
            font_file=self.font_file,
            ffmpeg_info={"version": "1.0", "buildconf": ""},
            dry_run=False,
            verbose=False,
        )
        self.assertIsNotNone(entry)
        orig_file = self.temp_dir / "test_to_corrupt.mp4"
        corrupted_file = self.temp_dir / "corrupted_drop_frame.mp4"

        # Re-encode dropping frame 10 using select filter
        drop_cmd = [
            self.ffmpeg_bin,
            "-y",
            "-i", to_windows_path(orig_file),
            "-vf", "select='not(eq(n\\,10))'",
            "-fps_mode", "vfr",
            "-c:v", self.h264_enc,
            "-an",
            to_windows_path(corrupted_file),
        ]
        res = subprocess.run(drop_cmd, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"FFmpeg drop command failed: {res.stderr}")

        # Verification must FAIL (frame 10 skipped, total frames 29 != 30)
        ok, errors = verify_fixture(
            fixture_path=corrupted_file,
            manifest_entry=entry,
            ffmpeg_bin=self.ffmpeg_bin,
            ffprobe_bin=self.ffprobe_bin,
            skip_sha=True,  # ignore sha check to test video sequence oracle specifically
        )
        self.assertFalse(ok, "Verification should have failed on corrupted file with dropped frame!")
        self.assertGreater(len(errors), 0)
        error_text = " ".join(errors)
        self.assertTrue(
            "sequence error" in error_text or "Frame count mismatch" in error_text,
            f"Expected sequence or frame count error in: {errors}"
        )

    def test_retimed_fails_verification(self):
        """Deliberately retime a fixture; verify that PTS verification catches it."""
        fixture_cfg = {
            "name": "test_to_retime.mp4",
            "clip_id": 43,
            "codec": "h264",
            "pix_fmt": "yuv420p",
            "width": 640,
            "height": 360,
            "fps": "30000/1001",
            "duration": 1.0,
            "frame_count": 30,
            "gop_size": 15,
            "b_frames": 2,
            "vfr": False,
            "audio": {
                "codec": "aac",
                "sample_rate": 48000,
                "channels": 2,
                "channel_layout": "stereo",
                "click_times": [],
            },
        }

        entry = generate_single_fixture(
            fixture_cfg=fixture_cfg,
            output_dir=self.temp_dir,
            ffmpeg_bin=self.ffmpeg_bin,
            ffprobe_bin=self.ffprobe_bin,
            h264_encoder=self.h264_enc,
            hevc_encoder=None,
            font_file=self.font_file,
            ffmpeg_info={"version": "1.0", "buildconf": ""},
            dry_run=False,
            verbose=False,
        )
        self.assertIsNotNone(entry)
        orig_file = self.temp_dir / "test_to_retime.mp4"
        corrupted_file = self.temp_dir / "corrupted_retimed.mp4"

        # Retime to exactly 30 fps
        drop_cmd = [
            self.ffmpeg_bin,
            "-y",
            "-i", to_windows_path(orig_file),
            "-vf", "setpts=N/30/TB",
            "-r", "30",
            "-c:v", self.h264_enc,
            "-an",
            to_windows_path(corrupted_file),
        ]
        res = subprocess.run(drop_cmd, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"FFmpeg retime failed: {res.stderr}")

        ok, errors = verify_fixture(
            fixture_path=corrupted_file,
            manifest_entry=entry,
            ffmpeg_bin=self.ffmpeg_bin,
            ffprobe_bin=self.ffprobe_bin,
            skip_sha=True,
        )
        self.assertFalse(ok, "Verification should have failed on retimed file!")
        self.assertGreater(len(errors), 0)
        error_text = " ".join(errors)
        self.assertTrue(
            "PTS mismatch" in error_text,
            f"Expected PTS mismatch error in: {errors}"
        )


if __name__ == "__main__":
    unittest.main()

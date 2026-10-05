"""Unit tests for barcode encoding, rendering, decoding, and robustness on synthetic in-memory frames.

Requires no FFmpeg; runs entirely in-memory with Python 3 standard library.
"""

import random
import unittest

from tools.fixtures.barcode import (
    BARCODE_MAGIC,
    BARCODE_NUM_BLOCKS,
    barcode_to_bits,
    bits_to_barcode,
    compute_checksum,
    decode_barcode_value,
    encode_barcode,
    read_barcode_from_frame,
    render_barcode_row,
)


class TestBarcodeEncoding(unittest.TestCase):
    """Test mathematical properties and value round-trips of 32-bit barcode."""

    def test_encode_decode_boundaries(self):
        cases = [
            (0, 0),
            (0, 65535),
            (255, 0),
            (255, 65535),
            (1, 1),
            (42, 1000),
            (128, 30000),
        ]
        for clip_id, frame_idx in cases:
            with self.subTest(clip_id=clip_id, frame_idx=frame_idx):
                val = encode_barcode(clip_id, frame_idx)
                # Verify 32-bit range
                self.assertGreaterEqual(val, 0)
                self.assertLessEqual(val, 0xFFFFFFFF)

                # Verify magic nibble
                magic = (val >> 28) & 0xF
                self.assertEqual(magic, BARCODE_MAGIC)

                # Decode
                dec_clip, dec_frame = decode_barcode_value(val)
                self.assertEqual(dec_clip, clip_id)
                self.assertEqual(dec_frame, frame_idx)

    def test_encode_decode_random_fuzz(self):
        rng = random.Random(42)
        for _ in range(1000):
            clip_id = rng.randint(0, 255)
            frame_idx = rng.randint(0, 65535)
            val = encode_barcode(clip_id, frame_idx)
            dec_clip, dec_frame = decode_barcode_value(val)
            self.assertEqual(dec_clip, clip_id)
            self.assertEqual(dec_frame, frame_idx)

    def test_bits_conversion_roundtrip(self):
        val = encode_barcode(42, 1234)
        bits = barcode_to_bits(val)
        self.assertEqual(len(bits), BARCODE_NUM_BLOCKS)
        roundtrip_val = bits_to_barcode(bits)
        self.assertEqual(val, roundtrip_val)

    def test_single_bit_flip_detection(self):
        """Flipping any single bit in the 32-bit word must cause decode to fail."""
        clip_id = 99
        frame_idx = 4321
        val = encode_barcode(clip_id, frame_idx)

        for bit_pos in range(32):
            corrupted = val ^ (1 << bit_pos)
            with self.assertRaises(ValueError):
                decode_barcode_value(corrupted)

    def test_invalid_ranges(self):
        with self.assertRaises(ValueError):
            encode_barcode(-1, 0)
        with self.assertRaises(ValueError):
            encode_barcode(256, 0)
        with self.assertRaises(ValueError):
            encode_barcode(0, -1)
        with self.assertRaises(ValueError):
            encode_barcode(0, 65536)


class TestBarcodeFrameRendering(unittest.TestCase):
    """Test in-memory rendering and reading of raw grayscale frames."""

    def test_render_and_read_roundtrip_1080p(self):
        width, height = 1920, 1080
        clip_id = 15
        for frame_idx in [0, 1, 2, 42, 999, 65535]:
            with self.subTest(frame_idx=frame_idx):
                barcode_bytes = render_barcode_row(clip_id, frame_idx, width=width, height=32)
                # Pad to full 1080p frame (neutral gray 128 for remaining rows)
                remaining = bytes([128] * (width * (height - 32)))
                full_frame = barcode_bytes + remaining

                dec_clip, dec_frame = read_barcode_from_frame(full_frame, width=width, height=height)
                self.assertEqual(dec_clip, clip_id)
                self.assertEqual(dec_frame, frame_idx)

    def test_different_resolutions(self):
        resolutions = [
            (1920, 1080),
            (1280, 720),
            (640, 360),
            (320, 240),
        ]
        clip_id = 7
        frame_idx = 123
        for w, h in resolutions:
            with self.subTest(resolution=f"{w}x{h}"):
                barcode_bytes = render_barcode_row(clip_id, frame_idx, width=w, height=32)
                remaining = bytes([128] * (w * (h - 32)))
                full_frame = barcode_bytes + remaining

                dec_clip, dec_frame = read_barcode_from_frame(full_frame, width=w, height=h)
                self.assertEqual(dec_clip, clip_id)
                self.assertEqual(dec_frame, frame_idx)

    def test_noise_tolerance(self):
        """Simulate DCT compression artifacts / noise (+/- 40 luminance)."""
        width, height = 1920, 1080
        clip_id = 42
        frame_idx = 500

        barcode_bytes = bytearray(render_barcode_row(clip_id, frame_idx, width=width, height=32))
        rng = random.Random(12345)

        # Inject noise into barcode rows
        for i in range(len(barcode_bytes)):
            noise = rng.randint(-40, 40)
            orig = barcode_bytes[i]
            # Clamp between 0 and 255
            barcode_bytes[i] = max(0, min(255, orig + noise))

        remaining = bytes([128] * (width * (height - 32)))
        noisy_frame = bytes(barcode_bytes) + remaining

        dec_clip, dec_frame = read_barcode_from_frame(noisy_frame, width=width, height=height)
        self.assertEqual(dec_clip, clip_id)
        self.assertEqual(dec_frame, frame_idx)

    def test_corrupted_pixels_detected(self):
        """Intentionally corrupting a block must trigger checksum/magic failure."""
        width, height = 1920, 1080
        clip_id = 10
        frame_idx = 20

        barcode_bytes = bytearray(render_barcode_row(clip_id, frame_idx, width=width, height=32))
        # Invert block 0 (magic nibble bit)
        block_width = width // BARCODE_NUM_BLOCKS
        for y in range(32):
            for x in range(block_width):
                barcode_bytes[y * width + x] ^= 255

        frame = bytes(barcode_bytes) + bytes([128] * (width * (height - 32)))
        with self.assertRaises(ValueError):
            read_barcode_from_frame(frame, width=width, height=height)

    def test_all_black_or_white_fails(self):
        width, height = 1920, 1080
        all_black = bytes([0] * (width * height))
        all_white = bytes([255] * (width * height))

        with self.assertRaises(ValueError):
            read_barcode_from_frame(all_black, width=width, height=height)
        with self.assertRaises(ValueError):
            read_barcode_from_frame(all_white, width=width, height=height)


if __name__ == "__main__":
    unittest.main()

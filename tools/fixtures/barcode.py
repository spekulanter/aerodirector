"""Barcode specification, encoding, rendering, and decoding for AeroDirector synthetic fixtures.

The barcode is a 32-bit machine-readable pattern rendered as 32 black/white blocks
across the top rows of each video frame.

Bit layout (MSB to LSB, Left to Right across the frame):
- Bits 31..28 (4 bits): Magic / sync nibble (0b1010 = 0xA = 10).
  Guarantees pattern is not all-black (0x0) or all-white (0xF) and verifies polarity.
- Bits 27..20 (8 bits): Clip ID (0..255).
- Bits 19..4  (16 bits): Frame Index (0..65535).
- Bits 3..0   (4 bits): Checksum nibble:
  (10 + clip_id + (frame_idx >> 8) + (frame_idx & 0xFF)) % 16.
"""

from typing import List, Tuple

BARCODE_NUM_BLOCKS = 32
BARCODE_MAGIC = 0xA  # 10 (0b1010)
BARCODE_HEIGHT_DEFAULT = 32


def compute_checksum(clip_id: int, frame_idx: int) -> int:
    """Compute 4-bit checksum nibble for the given clip ID and frame index.

    Calculates the sum of all 6 data nibbles plus magic modulo 16:
    (magic + c_hi + c_lo + f_n3 + f_n2 + f_n1 + f_n0) % 16.
    Every single bit flip in any nibble changes the sum by 1, 2, 4, or 8,
    which is non-zero mod 16, guaranteeing 100% single bit error detection.
    """
    c_hi = (clip_id >> 4) & 0xF
    c_lo = clip_id & 0xF
    f_n3 = (frame_idx >> 12) & 0xF
    f_n2 = (frame_idx >> 8) & 0xF
    f_n1 = (frame_idx >> 4) & 0xF
    f_n0 = frame_idx & 0xF
    return (BARCODE_MAGIC + c_hi + c_lo + f_n3 + f_n2 + f_n1 + f_n0) % 16



def encode_barcode(clip_id: int, frame_idx: int) -> int:
    """Encode clip_id and frame_idx into a 32-bit unsigned integer value."""
    if not (0 <= clip_id <= 255):
        raise ValueError(f"clip_id must be in range 0..255, got {clip_id}")
    if not (0 <= frame_idx <= 65535):
        raise ValueError(f"frame_idx must be in range 0..65535, got {frame_idx}")

    chk = compute_checksum(clip_id, frame_idx)
    val = (BARCODE_MAGIC << 28) | (clip_id << 20) | (frame_idx << 4) | chk
    return val


def decode_barcode_value(val: int) -> Tuple[int, int]:
    """Decode a 32-bit integer into (clip_id, frame_idx).

    Raises ValueError if magic or checksum is invalid.
    """
    magic = (val >> 28) & 0xF
    if magic != BARCODE_MAGIC:
        raise ValueError(f"Invalid barcode magic nibble: expected {BARCODE_MAGIC} (0x{BARCODE_MAGIC:X}), got {magic} (0x{magic:X})")

    clip_id = (val >> 20) & 0xFF
    frame_idx = (val >> 4) & 0xFFFF
    chk = val & 0xF

    expected_chk = compute_checksum(clip_id, frame_idx)
    if chk != expected_chk:
        raise ValueError(
            f"Barcode checksum mismatch for clip_id={clip_id}, frame_idx={frame_idx}: "
            f"expected {expected_chk}, got {chk}"
        )

    return clip_id, frame_idx


def barcode_to_bits(val: int) -> List[int]:
    """Convert a 32-bit barcode value to a list of 32 bits (MSB at index 0)."""
    return [(val >> (31 - i)) & 1 for i in range(BARCODE_NUM_BLOCKS)]


def bits_to_barcode(bits: List[int]) -> int:
    """Convert a list of 32 bits (MSB at index 0) to a 32-bit integer."""
    if len(bits) != BARCODE_NUM_BLOCKS:
        raise ValueError(f"Expected {BARCODE_NUM_BLOCKS} bits, got {len(bits)}")
    val = 0
    for b in bits:
        val = (val << 1) | (1 if b else 0)
    return val


def render_barcode_row(
    clip_id: int,
    frame_idx: int,
    width: int = 1920,
    height: int = BARCODE_HEIGHT_DEFAULT,
) -> bytes:
    """Render in-memory grayscale bytes for the top barcode strip of a frame.

    Each of the 32 blocks occupies `width // 32` columns across all `height` rows.
    """
    val = encode_barcode(clip_id, frame_idx)
    bits = barcode_to_bits(val)
    block_width = width // BARCODE_NUM_BLOCKS

    # Build one row
    row = bytearray(width)
    for b_idx, bit in enumerate(bits):
        color = 255 if bit else 0
        x_start = b_idx * block_width
        x_end = (b_idx + 1) * block_width if b_idx < BARCODE_NUM_BLOCKS - 1 else width
        for x in range(x_start, x_end):
            row[x] = color

    row_bytes = bytes(row)
    # Replicate row for `height` times
    return row_bytes * height


def read_barcode_from_frame(
    frame_bytes: bytes,
    width: int = 1920,
    height: int = 1080,
    barcode_height: int = BARCODE_HEIGHT_DEFAULT,
) -> Tuple[int, int]:
    """Extract and decode (clip_id, frame_idx) from raw grayscale frame bytes.

    Samples the center portion of each of the 32 blocks to ensure resilience against
    compression artifacts and chroma subsampling.
    """
    if len(frame_bytes) < width * barcode_height:
        raise ValueError(
            f"Frame buffer too small: expected at least {width * barcode_height} bytes, "
            f"got {len(frame_bytes)}"
        )

    block_width = width // BARCODE_NUM_BLOCKS
    sample_y_start = max(2, barcode_height // 4)
    sample_y_end = max(sample_y_start + 1, (barcode_height * 3) // 4)
    margin = max(1, block_width // 4)

    bits: List[int] = []
    for b in range(BARCODE_NUM_BLOCKS):
        bx_start = b * block_width + margin
        bx_end = (b + 1) * block_width - margin if b < BARCODE_NUM_BLOCKS - 1 else width - margin
        if bx_end <= bx_start:
            bx_start = b * block_width
            bx_end = (b + 1) * block_width

        total_lum = 0
        count = 0
        for y in range(sample_y_start, sample_y_end):
            row_offset = y * width
            total_lum += sum(frame_bytes[row_offset + bx_start : row_offset + bx_end])
            count += (bx_end - bx_start)

        avg_lum = total_lum / count if count > 0 else 0
        bits.append(1 if avg_lum > 128 else 0)

    val = bits_to_barcode(bits)
    return decode_barcode_value(val)


def get_lavfi_barcode_filter(
    clip_id: int,
    width: int = 1920,
    barcode_height: int = BARCODE_HEIGHT_DEFAULT,
    fps: str = "30",
    duration: float = 3.0,
) -> Tuple[str, str]:
    """Generate FFmpeg lavfi filter string that dynamically computes the barcode.

    Returns:
        filter_str: Filtergraph fragment producing [vbar] of size `width x barcode_height`.
        output_pad: Pad name '[vbar]'.
    """
    # Expression evaluated on a 32x1 strip:
    # X ranges from 0 to 31, representing the bit index from MSB to LSB.
    c_hi = (clip_id >> 4) & 0xF
    c_lo = clip_id & 0xF
    bit_expr = (
        rf"if(lte(X\, 3)\, 1 - mod(X\, 2)\,"
        rf"if(lte(X\, 11)\, bitand(trunc({clip_id} / pow(2\, 11 - X))\, 1)\,"
        rf"if(lte(X\, 27)\, bitand(trunc(N / pow(2\, 27 - X))\, 1)\,"
        rf"bitand(trunc(mod(10 + {c_hi} + {c_lo} + bitand(trunc(N/4096)\, 15) + bitand(trunc(N/256)\, 15) + bitand(trunc(N/16)\, 15) + bitand(N\, 15)\, 16) / pow(2\, 31 - X))\, 1))))"
    )


    barcode_expr = f"if({bit_expr}\\, 255\\, 0)"

    filt = (
        f"nullsrc=s=32x1:r={fps}:d={duration},"
        f"geq=lum='{barcode_expr}':cb=128:cr=128,"
        f"scale={width}:{barcode_height}:flags=neighbor[vbar]"
    )
    return filt, "[vbar]"

"""Audio click/beep generation and verification for AeroDirector synthetic fixtures.

Audio sync pattern:
A 1000 Hz cosine burst with a triangular window over a ~10 ms window centred on each
authored click sample (click times must land on a whole sample; integer sample math only). The cosine peak mathematically occurs
at t = t_click, and AAC psychoacoustic encoding preserves the peak sample with <= 1 sample error.
"""

from fractions import Fraction
import struct
from typing import List, Optional, Tuple, Union


def parse_click_time(val: Union[float, int, str]) -> Fraction:
    if isinstance(val, str) and "/" in val:
        return Fraction(val)
    return Fraction(str(val))


def calculate_expected_click_samples(
    sample_rate: int,
    click_times: List[Union[float, int, str]],
) -> List[int]:
    """Calculate the exact sample index for each click timestamp, asserting it is an exact integer."""
    samples = []
    for t_val in click_times:
        t = parse_click_time(t_val)
        sample_frac = t * sample_rate
        if sample_frac.denominator != 1:
            raise ValueError(f"Click time {t_val} at {sample_rate}Hz does not land on a whole sample (got {sample_frac})")
        samples.append(int(sample_frac))
    return samples


def get_lavfi_audio_filter(
    sample_rate: int = 48000,
    channels: int = 2,
    channel_layout: str = "stereo",
    duration: float = 3.0,
    click_times: Optional[List[Union[float, int, str]]] = None,
) -> str:
    """Generate FFmpeg lavfi audio filter string using aevalsrc.

    Produces output pad '[a]' with the requested channel layout and sample rate.
    """
    if click_times is None:
        # Default: one click per whole second (1, 2, ...) within duration
        click_times = list(range(1, int(duration)))

    if not click_times:
        # Pure silence if no clicks
        return f"aevalsrc=0:s={sample_rate}:d={duration}:channel_layout={channel_layout}[a]"

    # Integer sample math only: the burst is centred on each authored click sample
    # (sample number `n`), with a half-window of sample_rate // 200 samples (~5 ms).
    window_half = sample_rate // 200
    expr_parts = []
    for centre in calculate_expected_click_samples(sample_rate, click_times):
        part = (
            f"if(between(n\\, {centre - window_half}\\, {centre + window_half})\\, "
            f"cos(2*PI*1000*(n - {centre})/{sample_rate}) * (1 - abs(n - {centre}) / {window_half})\\, 0)"
        )
        expr_parts.append(part)

    expr = " + ".join(expr_parts)
    filt = (
        f"aevalsrc='{expr}':s={sample_rate}:d={duration}:channel_layout={channel_layout}[a]"
    )
    return filt


def verify_audio_clicks(
    pcm_bytes: bytes,
    sample_rate: int,
    channels: int,
    expected_sample_positions: List[int],
    tolerance_samples: int = 1,
) -> Tuple[bool, List[str]]:
    """Verify that decoded raw 16-bit PCM audio matches expected click sample positions.

    Args:
        pcm_bytes: Raw 16-bit signed little-endian PCM audio.
        sample_rate: Sampling frequency in Hz (e.g. 48000).
        channels: Number of channels.
        expected_sample_positions: Expected sample indices of the clicks.
        tolerance_samples: Maximum allowable sample deviation (default ±1 sample, as documented in README).

    Returns:
        (success, list_of_error_messages)
    """
    bytes_per_sample = 2 * channels
    total_samples = len(pcm_bytes) // bytes_per_sample
    errors: List[str] = []

    if total_samples == 0:
        return False, ["Audio buffer is empty (0 samples decoded)"]

    # Extract maximum absolute amplitude across channels for each sample
    sample_amps = [0] * total_samples
    for s in range(total_samples):
        offset = s * bytes_per_sample
        max_ch_amp = 0
        for ch in range(channels):
            ch_offset = offset + ch * 2
            val = struct.unpack("<h", pcm_bytes[ch_offset : ch_offset + 2])[0]
            if abs(val) > max_ch_amp:
                max_ch_amp = abs(val)
        sample_amps[s] = max_ch_amp

    global_max = max(sample_amps) if sample_amps else 0
    if not expected_sample_positions:
        # Should be silence
        if global_max > 2000:
            errors.append(f"Spurious audio detected in silent clip: max amplitude {global_max}")
        return len(errors) == 0, errors

    if global_max < 10000:
        errors.append(
            f"Audio click peak amplitude too low ({global_max} < 10000); clicks appear absent or truncated"
        )
        return False, errors

    click_threshold = global_max * 0.5
    search_radius = max(tolerance_samples * 2, int(sample_rate * 0.05))  # 50ms search window

    # Check each expected click
    detected_positions = []
    for exp_s in expected_sample_positions:
        if exp_s >= total_samples:
            errors.append(
                f"Expected click at sample {exp_s} is beyond total audio length ({total_samples} samples)"
            )
            continue

        w_start = max(0, exp_s - search_radius)
        w_end = min(total_samples, exp_s + search_radius)

        best_sample = -1
        best_amp = 0
        for s in range(w_start, w_end):
            if sample_amps[s] > best_amp:
                best_amp = sample_amps[s]
                best_sample = s

        if best_amp < click_threshold:
            errors.append(
                f"Click at sample {exp_s} missing or below threshold: peak amp={best_amp} in window [{w_start}, {w_end}]"
            )
            continue

        diff = abs(best_sample - exp_s)
        detected_positions.append((exp_s, best_sample, diff, best_amp))
        if diff > tolerance_samples:
            errors.append(
                f"Click timing mismatch: expected sample {exp_s}, detected peak at {best_sample} "
                f"(deviation {diff} samples > tolerance {tolerance_samples})"
            )

    # Check for spurious clicks outside expected positions
    exclusion_radius = int(sample_rate * 0.02)  # 20ms around each expected click
    for s in range(total_samples):
        if sample_amps[s] > click_threshold:
            # Check if within exclusion radius of any expected click
            is_expected = any(abs(s - exp_s) <= exclusion_radius for exp_s in expected_sample_positions)
            if not is_expected:
                errors.append(f"Spurious audio click detected at sample {s} (amp {sample_amps[s]})")
                break  # Report only once to avoid spam

    return len(errors) == 0, errors

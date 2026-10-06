#!/usr/bin/env python3
"""AeroDirector synthetic test-video fixture generator.

Generates deterministic synthetic video fixtures with:
(a) machine-readable 32-bit frame index + clip ID barcode across top rows
(b) human-readable burned-in frame number
(c) audio clicks at known sample positions for A/V sync measurement
(d) complete JSON manifest containing expected frames, timebase, click positions,
    ffprobe facts, and SHA-256.

Usage:
    python3 gen_fixtures.py [--output-dir DIR] [--config FILE] [--clip NAME] [--force]
"""

import argparse
from datetime import datetime, timezone
import json
import os
from fractions import Fraction
from pathlib import Path
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional

# Add parent directory to path so relative imports work when run as script
sys.path.insert(0, str(Path(__file__).resolve().parent))

from audio import calculate_expected_click_samples, get_lavfi_audio_filter
from barcode import get_lavfi_barcode_filter
from ffmpeg_utils import (
    compute_sha256,
    detect_h264_encoder,
    detect_hevc_main10_encoder,
    get_ffmpeg_version,
    find_binary,
    get_default_output_dir,
    get_font_file,
    probe_file_facts,
    to_windows_path,
    validate_output_dir,
)

try:
    import tomllib
except ImportError:
    tomllib = None


import re
import math

VFR_TIMEBASE_DEN = 90000
VFR_DURATION_PATTERN = (1500, 4500)  # alternating frame durations, in 1/90000 s ticks


def authored_duration(fixture_cfg: Dict[str, Any]) -> Fraction:
    """Authored duration as an exact Fraction (decimal text is parsed, never float-multiplied)."""
    raw = fixture_cfg.get("duration", 3.0)
    if isinstance(raw, bool):
        raise ValueError("duration must be a number")
    return Fraction(str(raw))


def vfr_pts(frame_count: int) -> List[int]:
    """Authored VFR PTS schedule (ticks of 1/90000 s): alternating 1500/4500-tick frame durations."""
    pts, cur = [], 0
    for i in range(frame_count):
        pts.append(cur)
        cur += VFR_DURATION_PATTERN[i % 2]
    return pts


def vfr_span(frame_count: int) -> Fraction:
    """Total presentation span of the VFR schedule including the last frame's duration."""
    return Fraction(sum(VFR_DURATION_PATTERN[i % 2] for i in range(frame_count)), VFR_TIMEBASE_DEN)


def authored_frame_count(fixture_cfg: Dict[str, Any]) -> int:
    """Exact frame count from authored config: CFR is ceil(duration*fps); VFR is the schedule whose span equals duration."""
    duration = authored_duration(fixture_cfg)
    if fixture_cfg.get("vfr"):
        pair = Fraction(sum(VFR_DURATION_PATTERN), VFR_TIMEBASE_DEN)
        pairs = duration / pair
        if pairs.denominator != 1:
            raise ValueError(f"VFR duration {duration} s is not a whole number of {pair} s schedule periods")
        return 2 * int(pairs)
    return math.ceil(duration * Fraction(str(fixture_cfg.get("fps", "30"))))


def load_fixtures_config(config_path: Path) -> List[Dict[str, Any]]:
    """Load declarative fixtures manifest from JSON or TOML file and validate."""
    if not config_path.exists():
        raise FileNotFoundError(f"Config file not found: {config_path}")

    text = config_path.read_text(encoding="utf-8")
    if config_path.suffix.lower() == ".toml":
        if tomllib is None:
            raise RuntimeError("tomllib is required to parse .toml configs (standard in Python 3.11+)")
        data = tomllib.loads(text)
    else:
        data = json.loads(text)

    fixtures = data.get("fixtures", [])
    if not isinstance(fixtures, list) or not fixtures:
        raise ValueError(f"No fixtures found in configuration {config_path}")

    valid_codecs = {"h264", "hevc", "h265"}
    valid_pix_fmts = {"yuv420p", "yuv420p10le", "yuv422p10le"}
    valid_channel_layouts = {"stereo", "mono", "5.1"}

    for i, f in enumerate(fixtures):
        name = f.get("name", "")
        if not re.match(r"^[a-z0-9_]+\.mp4$", name):
            raise ValueError(f"Fixture {i}: name '{name}' is invalid. Must match ^[a-z0-9_]+\\.mp4$")

        fps = str(f.get("fps", "30"))
        try:
            fps_frac = Fraction(fps)
            if fps_frac <= 0:
                raise ValueError
        except ValueError:
            raise ValueError(f"Fixture {name}: fps '{fps}' must be a positive Fraction or number")

        width = f.get("width", 1920)
        height = f.get("height", 1080)
        if not (isinstance(width, int) and isinstance(height, int) and width > 0 and height > 0 and width % 2 == 0 and height % 2 == 0):
            raise ValueError(f"Fixture {name}: width/height must be positive even integers")

        codec = f.get("codec", "h264").lower()
        if codec not in valid_codecs:
            raise ValueError(f"Fixture {name}: unsupported codec '{codec}'")

        pix_fmt = f.get("pix_fmt", "yuv420p")
        if pix_fmt not in valid_pix_fmts:
            raise ValueError(f"Fixture {name}: unsupported pix_fmt '{pix_fmt}'")

        try:
            duration_frac = authored_duration(f)
        except (ValueError, ZeroDivisionError):
            raise ValueError(f"Fixture {name}: duration must be a positive decimal or rational")
        if duration_frac <= 0:
            raise ValueError(f"Fixture {name}: duration must be positive")
        duration = f.get("duration", 3.0)

        expected_fc = authored_frame_count(f)
        provided_fc = f.get("frame_count", expected_fc)
        if isinstance(provided_fc, bool) or not isinstance(provided_fc, int) or provided_fc != expected_fc:
            if f.get("vfr"):
                raise ValueError(
                    f"Fixture {name}: frame_count {provided_fc} does not match the authored VFR schedule "
                    f"({expected_fc} frames span exactly {duration_frac} s)"
                )
            raise ValueError(f"Fixture {name}: frame_count {provided_fc} does not equal ceil(duration*fps) {expected_fc}")

        audio = f.get("audio", {})
        if audio:
            layout = audio.get("channel_layout", "stereo")
            if layout not in valid_channel_layouts:
                raise ValueError(f"Fixture {name}: unsupported audio channel layout '{layout}'")

        clip_id = f.get("clip_id")
        if not (isinstance(clip_id, int) and not isinstance(clip_id, bool) and 0 <= clip_id <= 255):
            raise ValueError(f"Fixture {name}: clip_id must be an integer in 0..255")

        if audio:
            sr = audio.get("sample_rate", 48000)
            ch = audio.get("channels", 2)
            if sr not in (44100, 48000, 96000):
                raise ValueError(f"Fixture {name}: unsupported sample_rate {sr}")
            if not (isinstance(ch, int) and 1 <= ch <= 8):
                raise ValueError(f"Fixture {name}: unsupported channel count {ch}")
            try:
                click_samples = calculate_expected_click_samples(sr, audio.get("click_times", []))
            except (ValueError, ZeroDivisionError) as e:
                raise ValueError(f"Fixture {name}: invalid click_times: {e}")
            audio_samples = duration_frac * sr
            for cs in click_samples:
                if cs < 0 or cs >= audio_samples:
                    raise ValueError(f"Fixture {name}: click at sample {cs} lies outside the {duration_frac} s audio")

        # Update the dict to strictly use valid types so we don't recalculate later poorly
        f["fps"] = fps
        f["duration"] = duration
        f["frame_count"] = provided_fc

    return fixtures


def generate_single_fixture(
    fixture_cfg: Dict[str, Any],
    output_dir: Path,
    ffmpeg_bin: str,
    ffprobe_bin: str,
    h264_encoder: Optional[str],
    hevc_encoder: Optional[str],
    font_file: Optional[str],
    ffmpeg_info: Dict[str, str],
    dry_run: bool = False,
    verbose: bool = False,
) -> Optional[Dict[str, Any]]:
    """Generate one fixture file and return its manifest metadata."""
    name = fixture_cfg["name"]
    clip_id = fixture_cfg["clip_id"]
    codec = fixture_cfg.get("codec", "h264").lower()
    pix_fmt = fixture_cfg.get("pix_fmt", "yuv420p")
    width = fixture_cfg.get("width", 1920)
    height = fixture_cfg.get("height", 1080)
    fps_str = str(fixture_cfg.get("fps", "30"))
    duration = float(authored_duration(fixture_cfg))
    frame_count = int(fixture_cfg.get("frame_count", authored_frame_count(fixture_cfg)))
    gop_size = int(fixture_cfg.get("gop_size", 60))
    b_frames = int(fixture_cfg.get("b_frames", 2))
    is_vfr = bool(fixture_cfg.get("vfr", False))
    audio_cfg = fixture_cfg.get("audio", {})

    target_file = output_dir / name
    if target_file.exists():
        print(f"[ERROR] Fixture already exists, refusing to overwrite: {name}")
        return None

    # Resolve encoder
    if codec == "h264":
        encoder = h264_encoder
        if not encoder:
            print(f"[ERROR] Cannot generate {name}: No working H.264 encoder found.")
            return {"file_name": name, "status": "unverified", "reason": "No working H.264 encoder found"}
    elif codec in ("hevc", "h265"):
        encoder = hevc_encoder
        if not encoder:
            reason = "No working HEVC Main10 encoder found"
            print(f"[UNVERIFIED] Skipping HEVC fixture '{name}': {reason}")
            return {"file_name": name, "status": "unverified", "reason": reason}
    else:
        encoder = codec

    declared_reason = fixture_cfg.get("unverified_reason")
    if declared_reason:
        # Route declared as not authorable with the installed tools: recorded, never silently passed.
        print(f"[UNVERIFIED] Not generating {name}: {declared_reason}")
        return {"file_name": name, "status": "unverified", "reason": declared_reason}

    # Build video filtergraph
    # 1. Base video (testsrc2)
    barcode_filter, barcode_pad = get_lavfi_barcode_filter(
        clip_id=clip_id,
        width=width,
        barcode_height=32,
        fps=fps_str,
        duration=duration,
    )

    if font_file is None:
        font_file = get_font_file()

    font_param = f"fontfile='{font_file}':" if font_file else ""
    drawtext_filter = (

        f"drawtext={font_param}text='FRAME %{{n}} | CLIP {clip_id} ({name})':"
        f"fontsize=48:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=10:"
        f"x=(w-text_w)/2:y=h-100"
    )

    if is_vfr:
        # VFR video: fine timebase and alternating frame durations
        video_chain = (
            f"testsrc2=s={width}x{height}:r={fps_str}:d={duration}[vbase];"
            f"{barcode_filter};"
            f"[vbase]{barcode_pad}overlay=0:0[vover];"
            f"[vover]{drawtext_filter},"
            f"settb=1/90000,setpts='if(eq(N\\,0)\\,0\\,PREV_OUTPTS + if(mod(N\\,2)\\,1500\\,4500))'[v]"
        )
    else:
        video_chain = (
            f"testsrc2=s={width}x{height}:r={fps_str}:d={duration}[vbase];"
            f"{barcode_filter};"
            f"[vbase]{barcode_pad}overlay=0:0[vover];"
            f"[vover]{drawtext_filter}[v]"
        )

    # Build audio filtergraph
    sample_rate = int(audio_cfg.get("sample_rate", 48000))
    channels = int(audio_cfg.get("channels", 2))
    channel_layout = audio_cfg.get("channel_layout", "stereo")
    click_times = audio_cfg.get("click_times", [1.0, 2.0])
    audio_chain = get_lavfi_audio_filter(
        sample_rate=sample_rate,
        channels=channels,
        channel_layout=channel_layout,
        duration=duration,
        click_times=click_times,
    )

    filter_complex = f"{video_chain};{audio_chain}"
    win_out = to_windows_path(target_file)

    fps_frac = Fraction(fps_str)
    if is_vfr:
        tb_den = 90000
    else:
        tb_den = fps_frac.numerator * 1000
        if tb_den < 10000:
            tb_den = fps_frac.numerator * 10000

    cmd = [
        ffmpeg_bin,
        "-n",
        "-filter_complex", filter_complex,
        "-map", "[v]",
        "-map", "[a]",
        "-vframes", str(frame_count),
        "-c:v", encoder,
        "-g", str(gop_size),
        "-bf", str(b_frames),
        "-pix_fmt", pix_fmt,
        "-enc_time_base", f"1/{tb_den}",
        "-video_track_timescale", str(tb_den),
        "-c:a", "aac",
    ]

    if is_vfr:
        cmd.extend(["-fps_mode", "passthrough"])

    cmd.append(win_out)

    if verbose or dry_run:
        print(f"[CMD] {' '.join(cmd)}")

    if dry_run:
        print(f"[DRY-RUN] Would generate: {target_file}")
        return None

    t0 = time.time()
    print(f"Generating fixture: {name} (codec={encoder}, {fps_str} fps, {frame_count} frames)...", end="", flush=True)
    res = subprocess.run(cmd, capture_output=True, text=True)
    elapsed = time.time() - t0

    if res.returncode != 0:
        print(" FAILED!")
        print(f"STDERR:\n{res.stderr[-1000:]}")
        print(f"[ERROR] FFmpeg failed while generating {name}")
        return {"file_name": name, "status": "failed", "reason": "FFmpeg generation failed"}

    file_size = target_file.stat().st_size
    print(f" DONE in {elapsed:.2f}s ({file_size / 1024:.1f} KiB)")

    facts = probe_file_facts(ffprobe_bin, target_file)
    sha256 = compute_sha256(target_file)

    return build_manifest_entry(
        fixture_cfg=fixture_cfg,
        encoder_used=encoder,
        facts=facts,
        sha256=sha256,
        ffmpeg_info=ffmpeg_info,
        argv=sanitize_argv(cmd, name),
    )


def sanitize_argv(cmd: List[str], output_name: str) -> List[str]:
    """Return argv safe to store in a manifest: no absolute binary or output paths."""
    safe = list(cmd)
    safe[0] = Path(safe[0].replace("\\", "/")).name.removesuffix(".exe")
    safe[-1] = output_name
    # Embedded drawtext font paths (possibly Windows drive paths with escaped colons) are machine-specific.
    safe = [re.sub(r"fontfile='[^']*'", "fontfile='<fontfile>'", a) for a in safe]
    return safe


def build_manifest_entry(
    fixture_cfg: Dict[str, Any],
    encoder_used: str,
    facts: Dict[str, Any],
    sha256: str,
    ffmpeg_info: Dict[str, str],
    argv: List[str],
) -> Dict[str, Any]:
    name = fixture_cfg["name"]
    clip_id = fixture_cfg["clip_id"]
    fps_str = str(fixture_cfg.get("fps", "30"))
    fps_frac = Fraction(fps_str)
    frame_count = int(fixture_cfg.get("frame_count", authored_frame_count(fixture_cfg)))
    is_vfr = bool(fixture_cfg.get("vfr", False))
    audio_cfg = fixture_cfg.get("audio", {})

    sample_rate = int(audio_cfg.get("sample_rate", 48000))
    click_times = audio_cfg.get("click_times", [1.0, 2.0])
    click_samples = calculate_expected_click_samples(sample_rate, click_times)

    tb_den = fps_frac.numerator * 1000
    if tb_den < 10000:
        tb_den = fps_frac.numerator * 10000
    timebase = f"1/{tb_den}"
    expected_pts = []

    if is_vfr:
        timebase = "1/90000"
        tb_den = 90000
        expected_pts = vfr_pts(frame_count)
    else:
        for i in range(frame_count):
            pts_frac = Fraction(i * tb_den, fps_frac)
            if pts_frac.denominator != 1:
                raise ValueError(f"PTS is not exactly divisible for frame {i} with fps {fps_str} and tb_den {tb_den}")
            expected_pts.append(int(pts_frac))

    return {
        "file_name": name,
        "clip_id": clip_id,
        "expected_frame_count": frame_count,
        "rational_fps": fps_str,
        "timebase": timebase,
        "codec_authored": fixture_cfg.get("codec", "h264"),
        "pix_fmt_authored": fixture_cfg.get("pix_fmt", "yuv420p"),
        "per_frame_expected_index": list(range(frame_count)),
        "per_frame_expected_pts": expected_pts,
        "click_sample_positions": click_samples,
        "expected_aac_initial_padding": audio_cfg.get("expected_initial_padding"),
        "encoder_used": encoder_used,
        "encoder_licence": "GPL" if encoder_used in ("libx264", "libx265") else "unknown",
        "ffmpeg_info": ffmpeg_info,
        "ffmpeg_argv": argv,
        "ffprobe_verified_stream_facts": facts,
        "sha256": sha256,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="AeroDirector synthetic test-video fixture generator"
    )
    parser.add_argument(
        "-o", "--output-dir",
        type=Path,
        default=None,
        help="Target output directory (default: %%LOCALAPPDATA%%\\AeroDirector\\fixtures)",
    )
    parser.add_argument(
        "-c", "--config",
        type=Path,
        default=Path(__file__).resolve().parent / "fixtures.json",
        help="Path to declarative fixture manifest (JSON or TOML)",
    )
    parser.add_argument(
        "-f", "--clip",
        type=str,
        default=None,
        help="Filter: only generate fixtures whose name or clip_id matches this string",
    )
    parser.add_argument(
        "--h264-encoder",
        type=str,
        default="auto",
        help="H.264 encoder to use (default: auto)",
    )
    parser.add_argument(
        "--hevc-encoder",
        type=str,
        default="auto",
        help="HEVC Main10 encoder to use (default: auto)",
    )

    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print planned operations without generating files",
    )
    parser.add_argument(
        "-v", "--verbose",
        action="store_true",
        help="Verbose logging",
    )

    args = parser.parse_args()

    # Determine and validate output directory
    output_dir = args.output_dir or get_default_output_dir()
    output_dir = validate_output_dir(output_dir)
    try:
        output_dir.mkdir(parents=True, exist_ok=False)
    except FileExistsError:
        print(f"[ERROR] Output directory already exists: {output_dir}")
        print("Please provide a new, non-existent directory for fixtures.")
        sys.exit(1)

    print("================================================================================")
    print("AeroDirector Synthetic Test-Video Fixture Generator")
    print(f"Output Directory: {output_dir}")
    print(f"Config File:      {args.config}")
    print("================================================================================")

    # Locate binaries
    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")
    ffmpeg_info = get_ffmpeg_version(ffmpeg_bin)
    print(f"FFmpeg binary:    {ffmpeg_bin}")
    print(f"FFprobe binary:   {ffprobe_bin}")
    print(f"FFmpeg version:   {ffmpeg_info['version']}")

    # Detect encoders
    h264_enc = detect_h264_encoder(ffmpeg_bin, args.h264_encoder)
    hevc_enc = detect_hevc_main10_encoder(ffmpeg_bin, args.hevc_encoder)
    font_file = get_font_file()
    print(f"H.264 encoder:    {h264_enc or 'NONE'}")
    print(f"HEVC encoder:     {hevc_enc or 'NONE (HEVC fixtures will be skipped)'}")
    print(f"Font file:        {font_file or 'DEFAULT'}")
    print("--------------------------------------------------------------------------------")

    fixtures = load_fixtures_config(args.config)
    if args.clip:
        fixtures = [
            f for f in fixtures
            if args.clip.lower() in f["name"].lower() or str(f["clip_id"]) == args.clip
        ]
        print(f"Filtered to {len(fixtures)} fixtures matching '{args.clip}'")

    start_total_time = time.time()
    manifest_entries: Dict[str, Any] = {}
    skipped_count = 0
    generated_count = 0

    for f_cfg in fixtures:
        entry = generate_single_fixture(
            fixture_cfg=f_cfg,
            output_dir=output_dir,
            ffmpeg_bin=ffmpeg_bin,
            ffprobe_bin=ffprobe_bin,
            h264_encoder=h264_enc,
            hevc_encoder=hevc_enc,
            font_file=font_file,
            ffmpeg_info=ffmpeg_info,
            dry_run=args.dry_run,
            verbose=args.verbose,
        )
        if entry is not None:
            manifest_entries[entry["file_name"]] = entry
            if entry.get("status") in ("unverified", "failed"):
                skipped_count += 1
            else:
                generated_count += 1
        else:
            skipped_count += 1

    total_time = time.time() - start_total_time

    if not args.dry_run and manifest_entries:
        manifest_path = output_dir / "manifest.json"
        manifest_data = {
            "version": 1,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "output_dir": ".",
            "fixtures": manifest_entries,
        }
        with open(manifest_path, "x", encoding="utf-8") as f:
            json.dump(manifest_data, f, indent=2)
        print("--------------------------------------------------------------------------------")
        print(f"Manifest written to: {manifest_path}")

    print("================================================================================")
    print(f"Summary: {generated_count} generated, {skipped_count} not generated in {total_time:.2f}s")
    unverified = {n: e for n, e in manifest_entries.items() if e.get("status") in ("unverified", "failed")}
    for n, e in unverified.items():
        print(f"  [{e['status'].upper()}] {n}: {e.get('reason')}")
    print("================================================================================")
    return 0


if __name__ == "__main__":
    sys.exit(main())

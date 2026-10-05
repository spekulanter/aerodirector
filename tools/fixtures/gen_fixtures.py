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


def load_fixtures_config(config_path: Path) -> List[Dict[str, Any]]:
    """Load declarative fixtures manifest from JSON or TOML file."""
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
    return fixtures


def generate_single_fixture(
    fixture_cfg: Dict[str, Any],
    output_dir: Path,
    ffmpeg_bin: str,
    ffprobe_bin: str,
    h264_encoder: Optional[str],
    hevc_encoder: Optional[str],
    font_file: Optional[str],
    force: bool = False,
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
    duration = float(fixture_cfg.get("duration", 3.0))
    frame_count = int(fixture_cfg.get("frame_count", int(duration * 30)))
    gop_size = int(fixture_cfg.get("gop_size", 60))
    b_frames = int(fixture_cfg.get("b_frames", 2))
    is_vfr = bool(fixture_cfg.get("vfr", False))
    audio_cfg = fixture_cfg.get("audio", {})

    target_file = output_dir / name
    if target_file.exists() and not force:
        print(f"[SKIP] Fixture exists (use --force to overwrite): {name}")
        facts = probe_file_facts(ffprobe_bin, target_file)
        sha256 = compute_sha256(target_file)
        return build_manifest_entry(
            name=name,
            clip_id=clip_id,
            frame_count=frame_count,
            fps_str=fps_str,
            encoder_used=fixture_cfg.get("encoder_used", "existing"),
            audio_cfg=audio_cfg,
            facts=facts,
            sha256=sha256,
        )

    # Resolve encoder
    if codec == "h264":
        encoder = h264_encoder
        if not encoder:
            print(f"[ERROR] Cannot generate {name}: No working H.264 encoder found.")
            return None
    elif codec in ("hevc", "h265"):
        encoder = hevc_encoder
        if not encoder:
            print(
                f"[SKIP] Skipping HEVC fixture '{name}': No working HEVC Main10 encoder found "
                "(tested hevc_nvenc, hevc_qsv, libx265, hevc_amf, hevc_mf)."
            )
            return None
    else:
        encoder = codec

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
    click_times = [float(t) for t in audio_cfg.get("click_times", [1.0, 2.0])]
    audio_chain = get_lavfi_audio_filter(
        sample_rate=sample_rate,
        channels=channels,
        channel_layout=channel_layout,
        duration=duration,
        click_times=click_times,
    )

    filter_complex = f"{video_chain};{audio_chain}"

    # Build ffmpeg command argv list
    win_out = to_windows_path(target_file)
    cmd = [
        ffmpeg_bin,
        "-y",
        "-filter_complex", filter_complex,
        "-map", "[v]",
        "-map", "[a]",
        "-vframes", str(frame_count),
        "-c:v", encoder,
        "-g", str(gop_size),
        "-bf", str(b_frames),
        "-pix_fmt", pix_fmt,
        "-c:a", "aac",
    ]

    if is_vfr:
        cmd.extend(["-fps_mode", "passthrough", "-enc_time_base", "1/90000"])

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
        raise RuntimeError(f"FFmpeg failed while generating {name}")

    file_size = target_file.stat().st_size
    print(f" DONE in {elapsed:.2f}s ({file_size / 1024:.1f} KiB)")

    facts = probe_file_facts(ffprobe_bin, target_file)
    sha256 = compute_sha256(target_file)

    return build_manifest_entry(
        name=name,
        clip_id=clip_id,
        frame_count=frame_count,
        fps_str=fps_str,
        encoder_used=encoder,
        audio_cfg=audio_cfg,
        facts=facts,
        sha256=sha256,
    )


def build_manifest_entry(
    name: str,
    clip_id: int,
    frame_count: int,
    fps_str: str,
    encoder_used: str,
    audio_cfg: Dict[str, Any],
    facts: Dict[str, Any],
    sha256: str,
) -> Dict[str, Any]:
    """Assemble a standard manifest entry for a fixture file."""
    sample_rate = int(audio_cfg.get("sample_rate", 48000))
    click_times = [float(t) for t in audio_cfg.get("click_times", [1.0, 2.0])]
    click_samples = calculate_expected_click_samples(sample_rate, click_times)

    # Derive timebase and rational fps
    video_facts = facts.get("video", {})
    timebase = video_facts.get("time_base", "1/90000")
    rational_fps = video_facts.get("r_frame_rate", fps_str)

    return {
        "file_name": name,
        "clip_id": clip_id,
        "expected_frame_count": frame_count,
        "rational_fps": rational_fps,
        "timebase": timebase,
        "per_frame_expected_index": list(range(frame_count)),
        "click_sample_positions": click_samples,
        "encoder_used": encoder_used,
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
        "--force",
        action="store_true",
        help="Overwrite existing fixtures",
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
    output_dir.mkdir(parents=True, exist_ok=True)

    print("================================================================================")
    print("AeroDirector Synthetic Test-Video Fixture Generator")
    print(f"Output Directory: {output_dir}")
    print(f"Config File:      {args.config}")
    print("================================================================================")

    # Locate binaries
    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")
    print(f"FFmpeg binary:    {ffmpeg_bin}")
    print(f"FFprobe binary:   {ffprobe_bin}")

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
            force=args.force,
            dry_run=args.dry_run,
            verbose=args.verbose,
        )
        if entry is not None:
            manifest_entries[entry["file_name"]] = entry
            generated_count += 1
        else:
            skipped_count += 1

    total_time = time.time() - start_total_time

    if not args.dry_run and manifest_entries:
        manifest_path = output_dir / "manifest.json"
        manifest_data = {
            "version": 1,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "output_dir": str(output_dir),
            "fixtures": manifest_entries,
        }
        manifest_path.write_text(json.dumps(manifest_data, indent=2), encoding="utf-8")
        print("--------------------------------------------------------------------------------")
        print(f"Manifest written to: {manifest_path}")

    print("================================================================================")
    print(f"Summary: {generated_count} processed, {skipped_count} skipped in {total_time:.2f}s")
    print("================================================================================")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""AeroDirector synthetic test-video fixture verifier and oracle.

Independent oracle for 'barcode-exact' video imports/exports:
1. Decodes video to raw 8-bit grayscale frames using FFmpeg.
2. Extracts and decodes the 32-bit machine-readable barcode from each frame.
3. Checks total frame count, clip ID, magic, checksum, and exact sequential frame order (no duplicates, no skips).
4. Decodes audio to raw PCM and verifies click sample positions against the manifest.
5. Verifies SHA-256 and stream metadata from manifest.

Exits with code 0 on PASS, non-zero on mismatch.
"""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent))

from audio import verify_audio_clicks
from barcode import read_barcode_from_frame
from ffmpeg_utils import (
    compute_sha256,
    find_binary,
    probe_file_facts,
    to_windows_path,
)


def load_manifest(manifest_path: Path) -> Dict[str, Any]:
    """Load manifest.json from disk."""
    if not manifest_path.exists():
        raise FileNotFoundError(f"Manifest not found: {manifest_path}")
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    return data.get("fixtures", {})


def verify_video_stream(
    ffmpeg_bin: str,
    file_path: Path,
    expected_clip_id: int,
    expected_indices: List[int],
    width: int = 1920,
    height: int = 1080,
    verbose: bool = False,
) -> Tuple[bool, List[str]]:
    """Decode raw grayscale video frames and verify barcode sequence."""
    win_path = to_windows_path(file_path)
    cmd = [
        ffmpeg_bin,
        "-v", "error",
        "-i", win_path,
        "-fps_mode", "passthrough",
        "-f", "rawvideo",
        "-pix_fmt", "gray",
        "-",
    ]


    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    frame_size = width * height
    decoded_count = 0
    errors: List[str] = []
    expected_total = len(expected_indices)

    while True:
        buf = proc.stdout.read(frame_size)
        if not buf:
            break
        if len(buf) < frame_size:
            errors.append(
                f"Truncated frame at index {decoded_count}: got {len(buf)} bytes, expected {frame_size}"
            )
            break

        current_frame_pos = decoded_count
        decoded_count += 1

        try:
            clip_id, frame_idx = read_barcode_from_frame(buf, width=width, height=height)
        except Exception as e:
            errors.append(f"Frame #{current_frame_pos}: barcode decode error: {e}")
            continue

        if clip_id != expected_clip_id:
            errors.append(
                f"Frame #{current_frame_pos}: clip_id mismatch (got {clip_id}, expected {expected_clip_id})"
            )

        if current_frame_pos < expected_total:
            exp_idx = expected_indices[current_frame_pos]
            if frame_idx != exp_idx:
                errors.append(
                    f"Frame #{current_frame_pos}: sequence error! Expected index {exp_idx}, got {frame_idx}"
                )
        else:
            errors.append(
                f"Unexpected extra frame at position #{current_frame_pos} with index {frame_idx}"
            )

        if verbose and decoded_count % 30 == 0:
            print(f"  Verified frame {decoded_count}/{expected_total} (barcode index {frame_idx})")

    stderr_bytes = proc.stderr.read()
    proc.stdout.close()
    proc.stderr.close()
    proc.wait()

    if proc.returncode != 0:
        stderr_text = stderr_bytes.decode("utf-8", errors="replace")
        errors.append(f"FFmpeg video decode exited with code {proc.returncode}: {stderr_text}")

    if decoded_count != expected_total:
        errors.append(
            f"Frame count mismatch: decoded {decoded_count} frames, manifest specifies {expected_total}"
        )


    return len(errors) == 0, errors


def verify_video_pts(
    ffprobe_bin: str,
    file_path: Path,
    expected_pts: List[int],
) -> Tuple[bool, List[str]]:
    """Verify exact per-frame PTS values using ffprobe."""
    win_path = to_windows_path(file_path)
    cmd = [
        ffprobe_bin,
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "frame=pts,best_effort_timestamp",
        "-of", "json",
        win_path,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        return False, [f"FFprobe PTS read failed: {res.stderr}"]

    data = json.loads(res.stdout)
    frames = data.get("frames", [])
    errors = []

    if len(frames) != len(expected_pts):
        errors.append(f"PTS count mismatch: expected {len(expected_pts)} frames, ffprobe found {len(frames)}")

    for i, (f, exp) in enumerate(zip(frames, expected_pts)):
        pts = f.get("pts")
        bet = f.get("best_effort_timestamp")

        if pts is None and bet is None:
            errors.append(f"Frame #{i}: missing pts and best_effort_timestamp")
            continue

        for label, got in (("pts", pts), ("best_effort_timestamp", bet)):
            if got is not None and int(got) != exp:
                errors.append(f"Frame #{i} PTS mismatch ({label}): expected {exp}, got {got}")

    return len(errors) == 0, errors


def verify_audio_stream(
    ffmpeg_bin: str,
    file_path: Path,
    expected_sample_positions: List[int],
    sample_rate: int = 48000,
    channels: int = 2,
    tolerance_samples: int = 5,
) -> Tuple[bool, List[str]]:
    """Decode raw audio samples and verify click positions."""
    win_path = to_windows_path(file_path)
    cmd = [
        ffmpeg_bin,
        "-v", "error",
        "-i", win_path,
        "-f", "s16le",
        "-ac", str(channels),
        "-ar", str(sample_rate),
        "-",
    ]

    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        return False, [f"FFmpeg audio decode failed: {proc.stderr.decode('utf-8', errors='replace')}"]

    return verify_audio_clicks(
        pcm_bytes=proc.stdout,
        sample_rate=sample_rate,
        channels=channels,
        expected_sample_positions=expected_sample_positions,
        tolerance_samples=tolerance_samples,
    )


def verify_fixture(
    fixture_path: Path,
    manifest_entry: Dict[str, Any],
    ffmpeg_bin: str,
    ffprobe_bin: str,
    skip_sha: bool = False,
    verbose: bool = False,
) -> Tuple[bool, List[str]]:
    """Perform full verification of one fixture against its manifest entry."""
    all_errors: List[str] = []

    if not fixture_path.exists():
        return False, [f"Fixture file does not exist: {fixture_path}"]

    # 1. SHA-256 Check
    if not skip_sha:
        expected_sha = manifest_entry.get("sha256")
        if expected_sha:
            actual_sha = compute_sha256(fixture_path)
            if actual_sha.lower() != expected_sha.lower():
                all_errors.append(
                    f"SHA-256 mismatch: expected {expected_sha}, got {actual_sha}"
                )

    # 2. Probe stream facts check
    facts = probe_file_facts(ffprobe_bin, fixture_path)
    expected_facts = manifest_entry.get("ffprobe_verified_stream_facts", {})

    video_facts = facts.get("video")
    exp_video = expected_facts.get("video", {})
    if not video_facts:
        all_errors.append("No video stream found in file")
        return False, all_errors

    width = video_facts.get("width", 1920)
    height = video_facts.get("height", 1080)
    if exp_video:
        if video_facts.get("width") != exp_video.get("width"):
            all_errors.append(f"Width mismatch: {video_facts.get('width')} != {exp_video.get('width')}")
        if video_facts.get("height") != exp_video.get("height"):
            all_errors.append(f"Height mismatch: {video_facts.get('height')} != {exp_video.get('height')}")
    if manifest_entry.get("pix_fmt_authored") and video_facts.get("pix_fmt") != manifest_entry["pix_fmt_authored"]:
        all_errors.append(f"Pixel format mismatch: {video_facts.get('pix_fmt')} != {manifest_entry['pix_fmt_authored']} (authored)")

    codec_auth = manifest_entry.get("codec_authored", "").lower()
    if codec_auth in ("hevc", "h265") and video_facts.get("profile") != "Main 10":
        all_errors.append(f"HEVC profile mismatch: {video_facts.get('profile')} != Main 10")
        
    # 3. Barcode Video Verification
    expected_clip_id = manifest_entry.get("clip_id", 0)
    expected_indices = manifest_entry.get("per_frame_expected_index", [])
    v_ok, v_errs = verify_video_stream(
        ffmpeg_bin=ffmpeg_bin,
        file_path=fixture_path,
        expected_clip_id=expected_clip_id,
        expected_indices=expected_indices,
        width=width,
        height=height,
        verbose=verbose,
    )
    if not v_ok:
        all_errors.extend(v_errs)

    expected_pts = manifest_entry.get("per_frame_expected_pts", [])
    if expected_pts:
        p_ok, p_errs = verify_video_pts(
            ffprobe_bin=ffprobe_bin,
            file_path=fixture_path,
            expected_pts=expected_pts,
        )
        if not p_ok:
            all_errors.extend(p_errs)

    # 4. Audio Click Verification
    audio_facts = facts.get("audio")
    exp_padding = manifest_entry.get("expected_aac_initial_padding")
    if exp_padding is not None:
        got_padding = (audio_facts or {}).get("initial_padding")
        if got_padding != exp_padding:
            all_errors.append(f"AAC initial_padding mismatch: expected {exp_padding}, got {got_padding}")
    click_positions = manifest_entry.get("click_sample_positions", [])
    if click_positions:
        if not audio_facts:
            all_errors.append("Audio stream expected but missing")
        else:
            sample_rate = audio_facts.get("sample_rate", 48000)
            channels = audio_facts.get("channels", 2)
            a_ok, a_errs = verify_audio_stream(
                ffmpeg_bin=ffmpeg_bin,
                file_path=fixture_path,
                expected_sample_positions=click_positions,
                sample_rate=sample_rate,
                channels=channels,
                tolerance_samples=1,
            )
            if not a_ok:
                all_errors.extend(a_errs)

    return len(all_errors) == 0, all_errors


def main() -> int:
    parser = argparse.ArgumentParser(
        description="AeroDirector synthetic fixture verifier and barcode oracle"
    )
    parser.add_argument(
        "target",
        type=Path,
        help="Path to fixture file or directory containing fixtures",
    )
    parser.add_argument(
        "-m", "--manifest",
        type=Path,
        default=None,
        help="Path to manifest.json (default: manifest.json in target directory)",
    )
    parser.add_argument(
        "--skip-sha",
        action="store_true",
        help="Skip SHA-256 check (useful for verifying downstream modified/exported files)",
    )
    parser.add_argument(
        "-e", "--fixture-name",
        type=str,
        default=None,
        help="Name of manifest entry to check against if file name differs",
    )
    parser.add_argument(
        "-v", "--verbose",
        action="store_true",
        help="Verbose frame-by-frame progress output",
    )

    args = parser.parse_args()


    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")

    target = args.target.resolve()
    if target.is_dir():
        fixtures_dir = target
        manifest_path = args.manifest or (fixtures_dir / "manifest.json")
        target_files = None
    else:
        fixtures_dir = target.parent
        manifest_path = args.manifest or (fixtures_dir / "manifest.json")
        target_files = [target]

    if not manifest_path.exists():
        print(f"[ERROR] Manifest file not found: {manifest_path}")
        return 1

    manifest = load_manifest(manifest_path)
    if not manifest:
        print(f"[ERROR] No fixtures found in manifest: {manifest_path}")
        return 1

    if target_files is None:
        target_files = [fixtures_dir / name for name in manifest.keys()]

    print("================================================================================")
    print("AeroDirector Synthetic Fixture Verifier & Barcode Oracle")
    print(f"Manifest: {manifest_path}")
    print(f"Checking: {len(target_files)} fixture file(s)")
    print("================================================================================")

    passed_count = 0
    failed_count = 0
    unverified_count = 0
    start_time = time.time()

    for f_path in target_files:
        name = f_path.name
        manifest_key = args.fixture_name if (args.fixture_name and len(target_files) == 1) else name
        manifest_entry = manifest.get(manifest_key)
        if not manifest_entry:
            print(f"[FAIL] {name}: Manifest entry '{manifest_key}' not found in manifest!")
            failed_count += 1
            continue
            
        if manifest_entry.get("status") in ("unverified", "failed"):
            print(f"[UNVERIFIED] {name}: recorded as {manifest_entry.get('status')} ({manifest_entry.get('reason')})")
            unverified_count += 1
            continue


        print(f"Verifying {name}...", end="", flush=True)
        t0 = time.time()
        ok, errors = verify_fixture(
            fixture_path=f_path,
            manifest_entry=manifest_entry,
            ffmpeg_bin=ffmpeg_bin,
            ffprobe_bin=ffprobe_bin,
            skip_sha=args.skip_sha,
            verbose=args.verbose,
        )
        elapsed = time.time() - t0

        if ok:
            print(f" PASS ({elapsed:.2f}s, {manifest_entry['expected_frame_count']} frames)")
            passed_count += 1
        else:
            print(f" FAIL ({elapsed:.2f}s)")
            failed_count += 1
            for err in errors[:10]:
                print(f"   [ERROR] {err}")
            if len(errors) > 10:
                print(f"   ... and {len(errors) - 10} more errors")

    total_elapsed = time.time() - start_time
    print("================================================================================")
    print(f"Verification Results: {passed_count} PASSED, {failed_count} FAILED, {unverified_count} UNVERIFIED in {total_elapsed:.2f}s")
    print("================================================================================")

    return 0 if failed_count == 0 else 1


if __name__ == "__main__":
    sys.exit(main())

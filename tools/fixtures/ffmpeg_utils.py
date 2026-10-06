"""FFmpeg interop utilities, binary discovery, path conversion, and encoder probing.

Rules enforced here:
1. `to_windows_path` is the ONLY function that calls `wslpath -w`.
2. All subprocess calls use argv lists, never shell=True or string concatenation.
3. Output directories are verified to never be inside the git repository and never under Nextcloud.
"""

import glob
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from typing import Any, Dict, List, Optional, Tuple


def to_windows_path(path: str | Path) -> str:
    """Convert a path to Windows format.

    This is the single canonical function in the codebase that executes `wslpath -w`.
    On native Windows (win32), it returns the normalized Windows path string.
    On WSL/Linux, it calls `wslpath -w` using subprocess with an argv list.
    """
    path_str = str(path)
    if sys.platform == "win32":
        return str(Path(path_str).resolve())

    abs_path = os.path.abspath(path_str)
    try:
        proc = subprocess.run(
            ["wslpath", "-w", abs_path],
            capture_output=True,
            text=True,
            check=True,
        )
        return proc.stdout.strip()
    except (subprocess.CalledProcessError, FileNotFoundError):
        # Fallback if wslpath is not available or path is already Windows
        if len(abs_path) >= 2 and abs_path[1] == ":":
            return abs_path
        if abs_path.startswith("/mnt/") and len(abs_path) > 6:
            drive = abs_path[5].upper()
            rest = abs_path[6:].replace("/", "\\")
            return f"{drive}:{rest}"
        return abs_path

def get_ffmpeg_version(ffmpeg_bin: str) -> Dict[str, str]:
    """Get ffmpeg version and buildconf."""
    version = ""
    buildconf = ""
    try:
        res1 = subprocess.run([ffmpeg_bin, "-version"], capture_output=True, text=True, check=True)
        version = res1.stdout.splitlines()[0] if res1.stdout else ""
        res2 = subprocess.run([ffmpeg_bin, "-buildconf"], capture_output=True, text=True, check=True)
        buildconf = res2.stdout.strip()
    except Exception:
        pass
    return {"version": version, "buildconf": buildconf}


def get_repo_root() -> Optional[Path]:
    """Find the root directory of the current git repository from this file's location."""
    try:
        res = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=str(Path(__file__).parent),
            capture_output=True,
            text=True,
            check=True,
        )
        root = res.stdout.strip()
        if root:
            return Path(root).resolve()
    except Exception:
        pass
    return None


def validate_output_dir(output_dir: Path) -> Path:
    """Validate that the output directory is safe.

    Ensures the directory is NEVER inside the git repository and NEVER under Nextcloud.
    Raises ValueError on violation.
    """
    resolved = output_dir.resolve()
    win_path = to_windows_path(resolved)

    # Case folded string paths for checking
    paths_to_check = [str(resolved).lower(), win_path.lower()]

    for p in paths_to_check:
        if "nextcloud" in p.replace("\\", "/").split("/"):
            raise ValueError(f"Security violation: Output directory cannot be located under Nextcloud: {output_dir}")

    repo_root = get_repo_root()
    if repo_root:
        repo_root_norm = os.path.normcase(str(repo_root))
        res_norm = os.path.normcase(str(resolved))
        if res_norm.startswith(repo_root_norm) and (len(res_norm) == len(repo_root_norm) or res_norm[len(repo_root_norm)] in (os.sep, os.altsep)):
            raise ValueError(
                f"Policy violation: Output directory cannot be located inside the git repository: {output_dir}"
            )

        win_repo = to_windows_path(repo_root)
        win_repo_norm = os.path.normcase(win_repo)
        win_res_norm = os.path.normcase(win_path)
        if win_res_norm.startswith(win_repo_norm) and (len(win_res_norm) == len(win_repo_norm) or win_res_norm[len(win_repo_norm)] in ("\\", "/")):
            raise ValueError(
                f"Policy violation: Output directory cannot be located inside the git repository (Windows path collision): {output_dir}"
            )

    # Also refuse any directory inside a git work tree (the target's own toplevel).
    probe = resolved
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    try:
        res = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=str(probe), capture_output=True, text=True,
        )
        if res.returncode == 0 and res.stdout.strip():
            raise ValueError(
                f"Policy violation: Output directory is inside a git work tree: {output_dir}"
            )
    except FileNotFoundError:
        pass

    return resolved


def get_default_output_dir() -> Path:
    """Determine the default output directory (%LOCALAPPDATA%\\AeroDirector\\fixtures)."""
    if sys.platform == "win32":
        local_app_data = os.environ.get("LOCALAPPDATA")
        if local_app_data:
            return Path(local_app_data) / "AeroDirector" / "fixtures"
        return Path.home() / "AppData" / "Local" / "AeroDirector" / "fixtures"

    # Running in WSL / Linux
    try:
        res = subprocess.run(
            ["cmd.exe", "/c", "echo", "%LOCALAPPDATA%"],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0 and res.stdout.strip() and not res.stdout.strip().startswith("%"):
            win_path = res.stdout.strip()
            conv = subprocess.run(
                ["wslpath", "-u", win_path],
                capture_output=True,
                text=True,
            )
            if conv.returncode == 0 and conv.stdout.strip():
                return Path(conv.stdout.strip()) / "AeroDirector" / "fixtures"
    except Exception:
        pass

    # No /mnt/c/Users glob fallback: picking another user's profile would be a privacy violation.
    raise RuntimeError(
        "Cannot determine LOCALAPPDATA: %LOCALAPPDATA% is unavailable and the default "
        "Windows profile path could not be resolved. Pass --output-dir explicitly."
    )


def _current_windows_profile() -> Optional[Path]:
    """WSL path of the current Windows user's profile (%USERPROFILE%), or None if unavailable."""
    try:
        res = subprocess.run(["cmd.exe", "/c", "echo", "%USERPROFILE%"], capture_output=True, text=True)
        win = res.stdout.strip()
        if res.returncode != 0 or not win or win.startswith("%"):
            return None
        conv = subprocess.run(["wslpath", "-u", win], capture_output=True, text=True)
        if conv.returncode == 0 and conv.stdout.strip():
            return Path(conv.stdout.strip())
    except Exception:
        pass
    return None


def find_binary(name: str) -> str:
    """Locate binary (e.g. ffmpeg, ffprobe) on Windows or WSL.

    Returns the executable path suitable for invoking via subprocess from the current environment.
    """
    # 1. Native which (e.g. /usr/bin/ffmpeg or Windows PATH)
    found = shutil.which(name)
    if found:
        return found

    if sys.platform == "win32":
        exe_name = f"{name}.exe" if not name.endswith(".exe") else name
        found = shutil.which(exe_name)
        if found:
            return found
    else:
        # 2. Check Windows interop via cmd.exe /c where <name>
        try:
            res = subprocess.run(
                ["cmd.exe", "/c", "where", name],
                capture_output=True,
                text=True,
            )
            if res.returncode == 0 and res.stdout.strip():
                win_path = res.stdout.strip().splitlines()[0].strip()
                conv = subprocess.run(
                    ["wslpath", "-u", win_path],
                    capture_output=True,
                    text=True,
                )
                if conv.returncode == 0 and conv.stdout.strip():
                    wsl_path = conv.stdout.strip()
                    if os.path.exists(wsl_path):
                        return wsl_path
        except Exception:
            pass

        # 3. Check common Windows install locations in WSL: machine-wide dirs and the
        #    CURRENT user's profile only. Never glob other users' profiles.
        exe_name = f"{name}.exe"
        common_patterns = [
            "/mnt/c/Program Files/ffmpeg/bin/" + exe_name,
            "/mnt/c/ffmpeg/bin/" + exe_name,
            "/mnt/c/ProgramData/chocolatey/bin/" + exe_name,
        ]
        profile = _current_windows_profile()
        if profile is not None:
            base = glob.escape(str(profile))
            common_patterns += [
                base + "/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_*/ffmpeg-*/bin/" + exe_name,
                base + "/scoop/apps/ffmpeg/current/bin/" + exe_name,
            ]
        for pat in common_patterns:
            matches = glob.glob(pat)
            if matches:
                return matches[0]

    raise FileNotFoundError(
        f"Could not locate {name} or {name}.exe. "
        "Ensure FFmpeg 9.0.1+ and ffprobe are installed and accessible on PATH or Windows."
    )


def get_font_file() -> Optional[str]:
    """Find a readable font file for the burned-in text.

    Returns an escaped path suitable for FFmpeg's fontfile filter parameter.
    """
    # Prefer Windows standard fonts (accessible via C:/Windows/Fonts)
    candidate_windows_fonts = [
        "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/consola.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
    ]
    for wf in candidate_windows_fonts:
        # Check in WSL if /mnt/c/Windows/Fonts exists
        wsl_path = wf.replace("C:", "/mnt/c")
        if os.path.exists(wsl_path) or sys.platform == "win32":
            # In FFmpeg filtergraphs, colon in drive letter must be escaped: C\:/Windows/Fonts/...
            return wf.replace(":", "\\:")

    # Fallback to Linux standard fonts
    linux_fonts = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for lf in linux_fonts:
        if os.path.exists(lf):
            return lf

    return None


def probe_encoder(ffmpeg_bin: str, encoder_name: str, pix_fmt: str) -> bool:
    """Test if an encoder is available and can encode a test frame with the specified pixel format."""
    cmd = [
        ffmpeg_bin,
        "-f", "lavfi",
        "-i", "nullsrc=s=320x240:d=0.1:r=10",
        "-c:v", encoder_name,
        "-pix_fmt", pix_fmt,
        "-f", "null",
        "-",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True)
        return proc.returncode == 0
    except Exception:
        return False


def detect_h264_encoder(ffmpeg_bin: str, preferred: Optional[str] = None) -> Optional[str]:
    """Detect available H.264 encoder."""
    candidates = ["libx264", "h264_nvenc", "h264_qsv", "h264_mf"]
    if preferred and preferred != "auto":
        candidates = [preferred] + [c for c in candidates if c != preferred]

    for enc in candidates:
        if probe_encoder(ffmpeg_bin, enc, "yuv420p"):
            return enc
    return None


def detect_hevc_main10_encoder(ffmpeg_bin: str, preferred: Optional[str] = None) -> Optional[str]:
    """Detect available HEVC Main10 (yuv420p10le) encoder.

    Prioritizes hardware acceleration (nvenc, qsv) and software (libx265).
    """
    candidates = ["hevc_nvenc", "hevc_qsv", "libx265", "hevc_amf", "hevc_mf"]
    if preferred and preferred != "auto":
        candidates = [preferred] + [c for c in candidates if c != preferred]

    for enc in candidates:
        if probe_encoder(ffmpeg_bin, enc, "yuv420p10le"):
            return enc
    return None


def compute_sha256(file_path: Path) -> str:
    """Calculate SHA-256 checksum of a file."""
    h = hashlib.sha256()
    with open(file_path, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def probe_file_facts(ffprobe_bin: str, file_path: Path) -> Dict[str, Any]:
    """Query ffprobe stream facts for a generated media file."""
    win_path = to_windows_path(file_path)
    cmd = [
        ffprobe_bin,
        "-v", "error",
        "-show_streams",
        "-show_format",
        "-count_frames",
        "-of", "json",
        win_path,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(res.stdout)

    facts: Dict[str, Any] = {
        "format_name": data.get("format", {}).get("format_name"),
        "duration": float(data.get("format", {}).get("duration", 0.0)),
        "size_bytes": int(data.get("format", {}).get("size", 0)),
    }

    video_streams = [s for s in data.get("streams", []) if s.get("codec_type") == "video"]
    audio_streams = [s for s in data.get("streams", []) if s.get("codec_type") == "audio"]

    if video_streams:
        vs = video_streams[0]
        nb_frames = vs.get("nb_read_frames") or vs.get("nb_frames")
        facts["video"] = {
            "codec_name": vs.get("codec_name"),
            "profile": vs.get("profile"),
            "pix_fmt": vs.get("pix_fmt"),
            "width": int(vs.get("width", 0)),
            "height": int(vs.get("height", 0)),
            "r_frame_rate": vs.get("r_frame_rate"),
            "avg_frame_rate": vs.get("avg_frame_rate"),
            "time_base": vs.get("time_base"),
            "nb_frames": int(nb_frames) if nb_frames else None,
        }

    if audio_streams:
        as_ = audio_streams[0]
        facts["audio"] = {
            "codec_name": as_.get("codec_name"),
            "sample_rate": int(as_.get("sample_rate", 0)),
            "channels": int(as_.get("channels", 0)),
            "channel_layout": as_.get("channel_layout"),
            "initial_padding": as_.get("initial_padding"),
            "start_pts": as_.get("start_pts"),
        }

    return facts

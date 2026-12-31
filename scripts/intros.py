"""Writes crates/aero-studio/intros/files.json: which files the ready-made openings have, how big they are and their
SHA-256. The program knows only this list; it fetches the files from the release `intra` when a person wants them. The
installer gets apps/desktop/installer/sizes.nsh: how many there are for each drone and how much that is.

    python scripts/intros.py [folder with <id>-4k.mp4] [--check] [--publish <folder>]

The 2K files are in crates/aero-studio/intros; newer videos have none. The 4K files are too big for the repository.
Without a folder their entries stay as they are. A video of the catalogue without any file is not shown to anybody yet. Only the biggest file of an opening is offered to people, and `--publish` copies those under
the names they have on GitHub.
"""

import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HERE = ROOT / "crates/aero-studio/intros"
LIST = HERE / "files.json"
CATALOGUE = ROOT / "crates/aero-studio/src/catalogue.rs"
SIZES = ROOT / "apps/desktop/installer/sizes.nsh"
DRONES = ["Any", "Mini3", "Mini4", "Mini5", "FimiMini", "FimiX8"]


def facts(path: Path) -> dict:
    data = path.read_bytes()
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def catalogue() -> dict[str, str]:
    """The drone of every opening and closing the program names."""
    source = CATALOGUE.read_text(encoding="utf-8").split("static INTROS")[1].split("\n];")[0]
    return {name: drone for drone, name in re.findall(r'Drone::(\w+),\s*"(\w+)"', source)}


def sizes(files: dict[str, dict], drones: dict[str, str]) -> str:
    """What the installer says beside each drone."""
    lines = ["; Written by scripts/intros.py"]
    for drone in DRONES:
        biggest = [max(files[name].items())[1]["bytes"] for name in files if drones[name] == drone]
        word = "video" if len(biggest) == 1 else "videá" if len(biggest) < 5 else "videí"
        lines.append(f'!define INTROS_{drone.lower()} "{len(biggest)} {word}, {round(sum(biggest) / 1e6)} MB"')
    return "\n".join(lines) + "\n"


def main() -> int:
    args = sys.argv[1:]
    publish = Path(args[args.index("--publish") + 1]) if "--publish" in args else None
    folders = [Path(a) for a in args if not a.startswith("--") and Path(a) != publish]
    old = json.loads(LIST.read_text(encoding="utf-8")) if LIST.exists() else {}
    drones = catalogue()
    files: dict[str, dict] = {name: {} for name in drones}
    sources: dict[tuple[str, str], Path] = {}
    for path in sorted(HERE.glob("*-2k.mp4")):
        name = path.stem[:-3]
        if name not in files:
            sys.exit(f"{path.name} is not in catalogue.rs")
        files[name]["2k"] = facts(path)
        sources[name, "2k"] = path
    for name in files:
        if "4k" in old.get(name, {}):
            files[name]["4k"] = old[name]["4k"]
        for folder in folders:
            path = folder / f"{name}-4k.mp4"
            if path.exists():
                files[name]["4k"] = facts(path)
                sources[name, "4k"] = path
    files = {name: one for name, one in files.items() if one}
    text = json.dumps(files, indent=2, sort_keys=True) + "\n"
    said = sizes(files, drones)
    if "--check" in args:
        if LIST.read_text(encoding="utf-8") != text or SIZES.read_text(encoding="utf-8") != said:
            print("files.json or sizes.nsh is not up to date: run python scripts/intros.py")
            return 1
        return 0
    LIST.write_text(text, encoding="utf-8", newline="\n")
    SIZES.write_text(said, encoding="utf-8", newline="\n")
    size = sum(f["bytes"] for one in files.values() for f in one.values())
    print(len(files), "openings and closings,", sum(len(one) for one in files.values()), "files,", size // 1_000_000, "MB")
    if publish:
        publish.mkdir(parents=True, exist_ok=True)
        for (name, quality), path in sources.items():
            if quality != max(files[name]):
                continue
            shutil.copyfile(path, publish / f"{name}-{quality}-{files[name][quality]['sha256'][:8]}.mp4")
    return 0


if __name__ == "__main__":
    sys.exit(main())

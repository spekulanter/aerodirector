"""Collect the licences of everything that ships inside the program.

    python scripts/notices.py          writes apps/desktop/THIRD_PARTY_NOTICES.txt
    python scripts/notices.py --check  fails when something ships that is not listed there

Rust: what `aerodirector` links for Windows, from the local Cargo sources.
Interface: the runtime packages of `apps/desktop/ui`. Fonts: their OFL texts.
FFmpeg is not part of the program; people install it themselves.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "apps/desktop/THIRD_PARTY_NOTICES.txt"
UI = ROOT / "apps/desktop/ui"
NAMES = re.compile(r"^(licen[cs]e|copying|notice|unlicense|copyright)", re.I)
# A licence that would ask more of the program than to name it stops here.
FINE = re.compile(
    r"^(MIT|MIT-0|Apache-2\.0|BSD-[23]-Clause|ISC|Zlib|0BSD|CC0-1\.0|Unicode-3\.0|Unlicense|MPL-2\.0|BSL-1\.0"
    r"|Apache-2\.0 WITH LLVM-exception)$"
)


def texts(folder, named=None):
    files = [p for p in sorted(folder.iterdir()) if p.is_file() and NAMES.match(p.name)]
    if named and (folder / named).is_file() and folder / named not in files:
        files.append(folder / named)
    return [p.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n").strip() for p in files]


def rust():
    told = subprocess.run(
        ["cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc"],
        cwd=ROOT, capture_output=True, check=True,
    ).stdout
    data = json.loads(told)
    nodes = {n["id"]: n for n in data["resolve"]["nodes"]}
    packages = {p["id"]: p for p in data["packages"]}
    todo, seen = [p["id"] for p in data["packages"] if p["name"] == "aerodirector"], set()
    while todo:
        one = todo.pop()
        if one in seen:
            continue
        seen.add(one)
        todo += [d["pkg"] for d in nodes[one]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
    for package in sorted((packages[i] for i in seen), key=lambda p: (p["name"].lower(), p["version"])):
        if package["source"]:
            folder = Path(package["manifest_path"]).parent
            yield (
                f"{package['name']} {package['version']}", package["license"] or "see its text",
                f"https://crates.io/crates/{package['name']}/{package['version']}", texts(folder, package["license_file"]),
            )


def npm():
    todo, seen = [(UI, name) for name in json.loads((UI / "package.json").read_text("utf-8"))["dependencies"]], {}
    while todo:
        above, name = todo.pop()
        folder = next(
            (f / "node_modules" / name for f in [above, *above.parents] if (f / "node_modules" / name).is_dir()), None
        )
        if folder is None:
            sys.exit(f"{name} is not installed; run pnpm install in apps/desktop/ui")
        folder = folder.resolve()
        if folder in seen:
            continue
        about = json.loads((folder / "package.json").read_text("utf-8"))
        seen[folder] = (
            f"{name} {about['version']}", about["license"], f"https://www.npmjs.com/package/{name}/v/{about['version']}", texts(folder)
        )
        todo += [(folder, other) for other in about.get("dependencies", {})]
    return sorted(seen.values())


def is_fine(licence):
    """Of `A OR B` one is enough, of `A AND B` both count."""
    licence = licence.replace("/", " OR ").replace("(", " ").replace(")", " ")
    return all(any(FINE.match(" ".join(one.split())) for one in part.split(" OR ")) for part in licence.split(" AND "))


def main():
    shelves = [("Rust", list(rust())), ("Interface", list(npm()))]
    odd = [f"{name}: {licence}" for _, items in shelves for name, licence, _, _ in items if not is_fine(licence)]
    if odd:
        sys.exit("A licence nobody looked at yet:\n" + "\n".join(odd))
    if "--check" in sys.argv:
        have = TARGET.read_text("utf-8")
        missing = [name for _, items in shelves for name, _, link, _ in items if link not in have]
        sys.exit("Run scripts/notices.py, these are not listed:\n" + "\n".join(missing) if missing else 0)

    numbers = {}
    out = [
        "AeroDirector: third-party notices", "",
        "AeroDirector itself is licensed under Apache-2.0 (see LICENSE). It contains the",
        "unmodified software and fonts below. The links lead to their source code, also for",
        "those under MPL-2.0. Where several licences are offered, the permissive one is used.",
        "The texts follow the lists; equal texts are printed once.", "",
    ]
    for title, items in shelves:
        out += [f"== {title} ==", ""]
        for name, licence, link, found in items:
            shown = [str(numbers.setdefault(text, len(numbers) + 1)) for text in dict.fromkeys(found) if text]
            out.append(f"{name} ({licence}) {link}" + (f" [text {', '.join(shown)}]" if shown else ""))
        out.append("")
    out += ["== Fonts (SIL Open Font License 1.1) ==", ""]
    for path in sorted((ROOT / "crates/aero-render/fonts").glob("OFL-*.txt")):
        text = path.read_text("utf-8").replace("\r\n", "\n").strip()
        out.append(f"{path.stem[4:]} [text {numbers.setdefault(text, len(numbers) + 1)}]")
    for text, number in numbers.items():
        out += ["", "", f"---------- text {number} ----------", "", text]
    TARGET.write_text("\n".join(line.rstrip() for line in "\n".join(out).split("\n")) + "\n", encoding="utf-8", newline="\n")
    print(f"{sum(len(items) for _, items in shelves)} packages, {len(numbers)} texts, {TARGET.stat().st_size // 1024} kB")


main()

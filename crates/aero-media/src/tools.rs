//! Where FFmpeg is on this computer.
//!
//! The programs are looked for each time, so that an FFmpeg installed while
//! the app runs is found without a new sign-in to Windows: a running program
//! keeps the PATH it was started with.

use std::path::{Path, PathBuf};

/// `AERO_FFMPEG`, else the first one found, else the bare name.
pub fn ffmpeg() -> PathBuf {
    program("AERO_FFMPEG", "ffmpeg")
}

/// `AERO_FFPROBE`, else the first one found, else the bare name.
pub fn ffprobe() -> PathBuf {
    program("AERO_FFPROBE", "ffprobe")
}

/// Without both no video can be read.
pub fn are_there() -> bool {
    [ffmpeg(), ffprobe()].iter().all(|p| p.is_file())
}

fn program(named: &str, name: &str) -> PathBuf {
    if let Some(path) = std::env::var_os(named) {
        return path.into();
    }
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    places()
        .into_iter()
        .map(|folder| folder.join(&file))
        .find(|path| path.is_file())
        .unwrap_or_else(|| name.into())
}

/// Beside the app, on PATH, then where Windows' package managers put it.
fn places() -> Vec<PathBuf> {
    let folder = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let mut places = Vec::new();
    if let Ok(app) = std::env::current_exe() {
        places.extend(app.parent().map(Path::to_owned));
    }
    if let Some(path) = std::env::var_os("PATH") {
        places.extend(std::env::split_paths(&path).filter(|p| p.is_absolute()));
    }
    for winget in [
        folder("LOCALAPPDATA").map(|p| p.join("Microsoft").join("WinGet")),
        folder("ProgramFiles").map(|p| p.join("WinGet")),
    ]
    .into_iter()
    .flatten()
    {
        places.push(winget.join("Links"));
        places.extend(unpacked(&winget.join("Packages")));
    }
    places.extend(folder("ProgramData").map(|p| p.join("chocolatey").join("bin")));
    places.extend(folder("USERPROFILE").map(|p| p.join("scoop").join("shims")));
    places
}

/// winget unpacks to `Packages/Gyan.FFmpeg_…/ffmpeg-8.0.1-full_build/bin`.
fn unpacked(packages: &Path) -> Vec<PathBuf> {
    let inside = |folder: &Path| -> Vec<PathBuf> {
        let mut all: Vec<_> = std::fs::read_dir(folder)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .collect();
        all.sort();
        all.reverse();
        all
    };
    inside(packages)
        .into_iter()
        .filter(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().contains("FFmpeg"))
        })
        .flat_map(|package| inside(&package))
        .map(|version| version.join("bin"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_newest_unpacked_ffmpeg_comes_first() {
        let root = std::env::temp_dir().join(format!("aero-tools-{}", std::process::id()));
        for version in ["ffmpeg-7.1-full_build", "ffmpeg-8.0.1-full_build"] {
            let bin = root.join("Gyan.FFmpeg_Source").join(version).join("bin");
            std::fs::create_dir_all(bin).unwrap();
        }
        std::fs::create_dir_all(root.join("Other.Program").join("1").join("bin")).unwrap();
        let found = unpacked(&root);
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(found.len(), 2);
        assert!(found[0].ends_with("ffmpeg-8.0.1-full_build/bin"));
        assert!(unpacked(&root).is_empty());
    }
}

//! A computer may have the same program more than once: Codex comes as a command
//! and inside the app of the Store. Only the newer one knows the newest models,
//! so the newest is taken. No model is asked for this.

use super::{Ending, start};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, PoisonError, mpsc::channel},
    time::{Duration, SystemTime},
};

/// How long a program may take to say its version.
const PATIENCE: Duration = Duration::from_secs(6);

/// `0.180.0`, and whether it is a finished version and not a trial of it.
type Version = ([u32; 3], bool);

type Seen = Vec<(PathBuf, Option<SystemTime>)>;

/// The version in `codex-cli 0.180.0-alpha.5.1`.
fn version_of(text: &str) -> Option<Version> {
    text.split_whitespace().find_map(|word| {
        let word = word.trim_start_matches('v');
        let end = word
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(word.len());
        let mut parts = word[..end].split('.').map(str::parse::<u32>);
        let mut part = || parts.next()?.ok();
        let version = [part()?, part()?, part()?];
        Some((version, end == word.len()))
    })
}

fn ask(program: &Path) -> Option<Version> {
    let mut command = Command::new(program);
    command.arg("--version");
    let mut child = start(command).ok()?;
    drop(child.stdin.take());
    let mut out = child.stdout.take()?;
    // Ended when nobody waits for it anymore, also when it says nothing.
    let _child = Ending(child);
    let (to, from) = channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        let _ = out.by_ref().take(400).read_to_string(&mut text);
        let _ = to.send(text);
    });
    version_of(&from.recv_timeout(PATIENCE).ok()?)
}

/// The newest of `files`; of two alike the first one. Asks each only once, and
/// again when one of them was replaced.
pub(super) fn newest(files: Vec<PathBuf>) -> Option<PathBuf> {
    static KNOWN: Mutex<Option<(Seen, PathBuf)>> = Mutex::new(None);
    if files.len() < 2 {
        return files.into_iter().next();
    }
    let seen: Seen = files
        .into_iter()
        .map(|file| {
            let changed = file.metadata().and_then(|m| m.modified()).ok();
            (file, changed)
        })
        .collect();
    let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((of, best)) = known.as_ref()
        && *of == seen
    {
        return Some(best.clone());
    }
    let versions: Vec<Option<Version>> = std::thread::scope(|scope| {
        let asked: Vec<_> = seen
            .iter()
            .map(|(file, _)| scope.spawn(|| ask(file)))
            .collect();
        asked.into_iter().map(|a| a.join().ok().flatten()).collect()
    });
    let best = best_of(&versions);
    let best = seen[best].0.clone();
    *known = Some((seen, best.clone()));
    Some(best)
}

fn best_of(versions: &[Option<Version>]) -> usize {
    let mut best = 0;
    for (i, version) in versions.iter().enumerate() {
        if *version > versions[best] {
            best = i;
        }
    }
    best
}

/// The folders of apps from the Store whose name begins with `name`. Their
/// parent folder cannot be listed, but Windows keeps a note of each.
#[cfg(windows)]
pub(super) fn store_folders(name: &str) -> Vec<PathBuf> {
    const PACKAGES: &str = r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages";
    let Ok(packages) =
        winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(PACKAGES)
    else {
        return Vec::new();
    };
    packages
        .enum_keys()
        .filter_map(Result::ok)
        .filter(|key| key.starts_with(name))
        .filter_map(|key| {
            let folder: String = packages
                .open_subkey(key)
                .ok()?
                .get_value("PackageRootFolder")
                .ok()?;
            Some(PathBuf::from(folder))
        })
        .collect()
}

#[cfg(not(windows))]
pub(super) fn store_folders(_: &str) -> Vec<PathBuf> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_are_compared_by_number_and_trials_come_first() {
        assert_eq!(version_of("codex-cli 0.159.2"), Some(([0, 159, 2], true)));
        assert_eq!(
            version_of("codex-cli 0.180.0-alpha.5.1\n"),
            Some(([0, 180, 0], false))
        );
        assert_eq!(
            version_of("2.1.358 (Claude Code)"),
            Some(([2, 1, 358], true))
        );
        assert_eq!(version_of("not a version 1.2"), None);
        let of = |texts: &[&str]| best_of(&texts.iter().map(|t| version_of(t)).collect::<Vec<_>>());
        assert_eq!(of(&["0.159.2", "0.180.0-alpha.5"]), 1);
        assert_eq!(of(&["0.99.9", "0.180.0-alpha.5", "0.180.0"]), 2);
        // One that cannot be started is never taken before one that can.
        assert_eq!(of(&["", "0.1.0"]), 1);
        assert_eq!(of(&["1.0.0", "1.0.0"]), 0);
        assert_eq!(of(&["", ""]), 0);
    }

    #[test]
    fn one_program_is_taken_without_asking() {
        assert_eq!(newest(Vec::new()), None);
        let only = PathBuf::from("nothing-here.exe");
        assert_eq!(newest(vec![only.clone()]), Some(only));
    }
}

//! Which files a film may point to.
//!
//! A film is a small file that names its videos and sounds, and it may come
//! from somebody else. A path in it could be an address (`http://…`), which
//! FFmpeg would open, or a file on a foreign server (`\\host\…`), where Windows
//! signs in by itself as soon as anything asks whether the file is there. So
//! every path is judged by its text before it is used: drives of this computer
//! are fine, servers only when the person took videos or films from them
//! before. Anything else is looked for beside the film, and shown as missing
//! when it is not there.

use std::path::{Component, Path, PathBuf, Prefix};

use aero_api::{ProjectSession, SessionError};
use tauri::{AppHandle, Manager};

const MOST_SERVERS: usize = 60;

/// The server of `\\server\share\…`, in small letters.
fn server(path: &Path) -> Option<String> {
    match path.components().next()? {
        Component::Prefix(prefix) => match prefix.kind() {
            Prefix::UNC(server, _) | Prefix::VerbatimUNC(server, _) => {
                Some(server.to_string_lossy().to_lowercase())
            }
            _ => None,
        },
        _ => None,
    }
}

fn is_fine(path: &Path, servers: &[String]) -> bool {
    if let Some(server) = server(path) {
        return servers.contains(&server);
    }
    let on_drive = matches!(
        path.components().next(),
        Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    );
    // Films of the tests run on other systems too.
    path.is_absolute() && (on_drive || cfg!(not(windows)))
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    let folder = app.path().app_config_dir().ok()?;
    Some(folder.join("servers.json"))
}

fn known(app: &AppHandle) -> Vec<String> {
    file(app)
        .and_then(|file| std::fs::read(file).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// The person chose these files or folders, so their servers are known.
pub(crate) fn trust<'a>(app: &AppHandle, chosen: impl IntoIterator<Item = &'a Path>) {
    let mut servers = known(app);
    let before = servers.len();
    for server in chosen.into_iter().filter_map(server) {
        if !servers.contains(&server) {
            servers.push(server);
        }
    }
    if servers.len() == before {
        return;
    }
    let extra = servers.len().saturating_sub(MOST_SERVERS);
    servers.drain(..extra);
    if let (Some(file), Ok(text)) = (file(app), serde_json::to_vec(&servers)) {
        let _ = file.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(file, text);
    }
}

/// Open a film without touching what it points to.
pub(crate) fn open(app: &AppHandle, film: &Path) -> Result<ProjectSession, SessionError> {
    open_from(film, known(app))
}

pub(crate) fn open_from(
    film: &Path,
    mut servers: Vec<String>,
) -> Result<ProjectSession, SessionError> {
    // The film itself was read from there already.
    servers.extend(server(film));
    let folder = film.parent().unwrap_or(Path::new("")).to_owned();
    ProjectSession::open_with(film, &|path| {
        (!is_fine(path, &servers)).then(|| {
            let text = path.to_string_lossy();
            let name = text.rsplit(['/', '\\', ':', '|']).next().unwrap_or("");
            folder.join(if name.is_empty() { "?" } else { name })
        })
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use aero_api::{MediaDescriptor, Resolution};
    use aero_core::{
        ids::MediaId,
        time::{Rational32, SrcTime},
    };

    #[test]
    fn only_drives_and_known_servers_are_fine() {
        let known = ["nas".to_owned()];
        for fine in [
            r"C:\Videos\a.mp4",
            r"\\?\D:\a.mp4",
            "D:/videa/a.mp4",
            r"\\NAS\dron\a.mp4",
            r"\\?\UNC\nas\dron\a.mp4",
            "//nas/dron/a.mp4",
        ] {
            assert!(is_fine(Path::new(fine), &known), "{fine}");
        }
        for odd in [
            "http://host/a.mp4",
            "concat:C:/a.mp4|C:/b.mp4",
            "file:C:/a.mp4",
            "a.mp4",
            r"C:a.mp4",
            r"\a.mp4",
            "",
            r"\\host\share\a.mp4",
            "//host/share/a.mp4",
            r"\\?\UNC\host\share\a.mp4",
            r"\\nas@80\share\a.mp4",
            r"\\.\pipe\a",
            r"\\?\GLOBALROOT\Device\Mup\host\share\a.mp4",
        ] {
            assert!(!is_fine(Path::new(odd), &known), "{odd}");
        }
    }

    #[test]
    fn a_foreign_film_opens_with_its_files_looked_for_beside_it() {
        let folder = std::env::temp_dir().join(format!("aero-places-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let film = folder.join("film.aero.json");
        let mut session = ProjectSession::new(
            aero_core::ids::ProjectId(1),
            aero_core::time::FrameRate::Fps30,
            Resolution {
                width: 1920,
                height: 1080,
            },
        );
        let base = Rational32::new(1, 30);
        session
            .register_media(MediaDescriptor {
                id: MediaId(1),
                original_path: "http://host/v.mp4".into(),
                proxy_path: Some(r"\\host\s\p.mp4".into()),
                frame_rate: Rational32::new(30, 1),
                time_base: base,
                frame_count: 60,
                duration: SrcTime::new(60, base),
                resolution: Resolution {
                    width: 1920,
                    height: 1080,
                },
                has_audio: false,
                dji_summary: None,
                filmed_on: None,
                srt_path: Some("http://host/a.srt".into()),
                role: Default::default(),
            })
            .unwrap();
        // Words of the interface are no files.
        session.set_ui_state(serde_json::json!({"name": "Cudzí", "talk_path": "http://x"}));
        session.save(&film).unwrap();

        let opened = open_from(&film, Vec::new());
        let known = open_from(&film, vec!["host".into()]);
        std::fs::remove_dir_all(&folder).unwrap();
        let opened = opened.expect("the film opens");
        let video = &opened.media_list()[0];
        assert_eq!(video.original_path, folder.join("v.mp4"));
        assert_eq!(video.proxy_path, Some(folder.join("p.mp4")));
        assert_eq!(video.srt_path, Some(folder.join("a.srt")));
        assert_eq!(opened.ui_state()["talk_path"], "http://x");
        let video = &known.expect("the film opens").media_list()[0].clone();
        assert_eq!(
            video.original_path,
            folder.join("v.mp4"),
            "still an address"
        );
        assert_eq!(video.proxy_path, Some(r"\\host\s\p.mp4".into()));
    }
}

//! Openings and closings the person adds: copies of their videos in the folder
//! of the openings, with a list beside them. The person's own files are only
//! read.

use crate::{
    Studio,
    catalogue::{Quality, is_built_in},
    fingerprint,
    intros::{Intro, Room, Source},
};
use aero_api::MediaRole;
use aero_core::style::TitlePosition;
use aero_media::{import::probe_facts, runner::quiet_command};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::{SystemTime, UNIX_EPOCH},
};

/// Longest opening or closing.
pub const LONGEST_MS: u32 = 30_000;
const SHORTEST_MS: u32 = 1000;
/// The name of the film is shown at least this long and gone before the end.
const NAME_MS: u32 = 1200;
const NAME_GONE_MS: u32 = 300;
pub const PICTURES: usize = 4;
/// Beginning of the names of films on their way to become an opening.
const DRAFT: &str = "draft-";

/// Where the name of the film stands in an opening of the person.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct NamePlace {
    pub from_ms: u32,
    pub place: TitlePosition,
}

/// What the person says about an opening or closing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct IntroAbout {
    pub name: String,
    pub role: MediaRole,
    /// Without it the film's name is not shown there.
    pub title: Option<NamePlace>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Own {
    pub id: String,
    pub milliseconds: u32,
    /// See `Intro::into_film`. Kept by a ready-made opening that got other music.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub into_film: Option<u32>,
    #[serde(default = "smaller")]
    pub quality: Quality,
    #[serde(flatten)]
    pub about: IntroAbout,
}

/// All of them were this big before there was a choice.
const fn smaller() -> Quality {
    Quality::K2
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct List {
    pub own: Vec<Own>,
    /// Built-in ones the person does not want to see.
    pub hidden: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IntroTrouble {
    TooLong,
    TooShort,
    /// No name, or a role that is neither opening nor closing.
    Incomplete,
    Unknown,
    /// Not a video this program can read.
    Unreadable,
    /// The folder of the openings cannot be written.
    Disk,
}

impl Own {
    pub fn intro(&self, folder: &Path) -> Intro {
        Intro {
            id: self.id.clone(),
            name: self.about.name.clone(),
            about: String::new(),
            role: self.about.role,
            title: self.about.title.map(|t| {
                let film = self.milliseconds - self.into_film.unwrap_or(0).min(self.milliseconds);
                let end = film.saturating_sub(NAME_GONE_MS);
                let from = t.from_ms.min(end.saturating_sub(NAME_MS));
                Room {
                    from_ms: from,
                    for_ms: end - from,
                    place: t.place,
                }
            }),
            into_film: self.into_film,
            source: Source::File(folder.join(format!("{}.mp4", self.id))),
        }
    }
}

/// The mark in the comment of a video whose end flies through a lens.
const INTO_FILM: &str = "aerodirector:into_film=";

fn into_film(video: &Path) -> Option<u32> {
    let mut command = quiet_command(aero_media::tools::ffprobe());
    command.args(["-v", "error", "-show_entries", "format_tags=comment"]);
    command.args(["-of", "default=nk=1:nw=1", "-protocol_whitelist", "file"]);
    let said = command.arg("-i").arg(video).output().ok()?.stdout;
    let said = String::from_utf8_lossy(&said);
    let number = said.trim().strip_prefix(INTO_FILM)?;
    number.parse().ok().filter(|ms| (200..=1400).contains(ms))
}

fn checked(mut about: IntroAbout) -> Result<IntroAbout, IntroTrouble> {
    about.name = about
        .name
        .chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect::<String>()
        .trim()
        .to_owned();
    if about.name.is_empty() || about.role == MediaRole::Footage {
        return Err(IntroTrouble::Incomplete);
    }
    if about.role == MediaRole::Outro {
        about.title = None;
    }
    Ok(about)
}

impl Studio {
    pub(crate) fn own_folder(&self) -> PathBuf {
        self.places.intros.join("own")
    }

    fn list_file(&self) -> PathBuf {
        self.own_folder().join("list.json")
    }

    pub(crate) fn own_list(&self) -> List {
        std::fs::read(self.list_file())
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn save_list(&self, list: &List) -> Result<(), IntroTrouble> {
        let save = || -> std::io::Result<()> {
            std::fs::create_dir_all(self.own_folder())?;
            let part = self.own_folder().join("list.part");
            std::fs::write(&part, serde_json::to_vec_pretty(list)?)?;
            std::fs::rename(part, self.list_file())
        };
        save().map_err(|_| IntroTrouble::Disk)
    }

    /// Pictures and the small video of an own opening, for the screen.
    pub(crate) fn own_pictures(&self, id: &str) -> (Vec<PathBuf>, PathBuf) {
        let folder = self.own_folder();
        (
            (0..PICTURES)
                .map(|n| folder.join(format!("{id}-{n}.jpg")))
                .collect(),
            folder.join(format!("{id}-small.mp4")),
        )
    }

    /// Where a film can be exported to, to become an opening afterwards.
    pub fn intro_draft(&self) -> Result<PathBuf, IntroTrouble> {
        let folder = self.own_folder();
        std::fs::create_dir_all(&folder).map_err(|_| IntroTrouble::Disk)?;
        Ok(folder.join(format!("{DRAFT}{}.mp4", new_id())))
    }

    /// Copy a video into the openings. A draft is used up.
    pub fn add_intro(&self, video: &Path, about: IntroAbout) -> Result<String, IntroTrouble> {
        let about = checked(about)?;
        let facts = probe_facts(video).map_err(|_| IntroTrouble::Unreadable)?;
        let (num, den) = (
            i128::from(facts.frame_rate.num),
            i128::from(facts.frame_rate.den),
        );
        let milliseconds =
            u32::try_from(i128::from(facts.frame_count) * 1000 * den / num.max(1)).unwrap_or(0);
        if milliseconds > LONGEST_MS {
            return Err(IntroTrouble::TooLong);
        }
        if milliseconds < SHORTEST_MS {
            return Err(IntroTrouble::TooShort);
        }
        let folder = self.own_folder();
        std::fs::create_dir_all(&folder).map_err(|_| IntroTrouble::Disk)?;
        let id = new_id();
        let done = folder.join(format!("{id}.mp4"));
        let (width, height) = Quality::K2.size();
        let quality = if facts.width > width || facts.height > height {
            Quality::K4
        } else {
            Quality::K2
        };
        let made = self
            .copy_intro(video, &done, quality, facts.has_audio, num > 60 * den)
            .and_then(|()| self.picture_intro(&id, &done, milliseconds));
        if made.is_err() {
            self.forget_files(&id);
            return Err(IntroTrouble::Unreadable);
        }
        let mut list = self.own_list();
        list.own.push(Own {
            id: id.clone(),
            milliseconds,
            quality,
            into_film: (about.role == MediaRole::Intro)
                .then(|| into_film(video))
                .flatten()
                .filter(|tail| *tail < milliseconds / 2),
            about,
        });
        self.save_list(&list)?;
        let is_draft = video.parent() == Some(folder.as_path())
            && video
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(DRAFT));
        if is_draft {
            let _ = std::fs::remove_file(video);
        }
        Ok(id)
    }

    pub fn change_intro(&self, id: &str, about: IntroAbout) -> Result<(), IntroTrouble> {
        let about = checked(about)?;
        let mut list = self.own_list();
        let own = list
            .own
            .iter_mut()
            .find(|o| o.id == id)
            .ok_or(IntroTrouble::Unknown)?;
        own.about = about;
        self.save_list(&list)?;
        self.forget_copies(id);
        Ok(())
    }

    /// Take one off the shelf: an own one is deleted, a built-in one hidden.
    /// Films that use it keep their own copy.
    pub fn delete_intro(&self, id: &str) -> Result<(), IntroTrouble> {
        let mut list = self.own_list();
        if let Some(at) = list.own.iter().position(|o| o.id == id) {
            list.own.remove(at);
            self.save_list(&list)?;
            self.forget_copies(id);
            self.forget_files(id);
            return Ok(());
        }
        if !is_built_in(id) {
            return Err(IntroTrouble::Unknown);
        }
        if !list.hidden.iter().any(|h| h == id) {
            list.hidden.push(id.to_owned());
        }
        self.save_list(&list)
    }

    pub fn show_hidden_intros(&self) -> Result<(), IntroTrouble> {
        let mut list = self.own_list();
        list.hidden.clear();
        self.save_list(&list)
    }

    fn forget_files(&self, id: &str) {
        let (pictures, small) = self.own_pictures(id);
        let video = self.own_folder().join(format!("{id}.mp4"));
        for file in pictures.into_iter().chain([small, video]) {
            let _ = std::fs::remove_file(file);
        }
    }

    /// One shape for all of them: a wide picture on black, stereo sound.
    fn copy_intro(
        &self,
        from: &Path,
        to: &Path,
        quality: Quality,
        has_sound: bool,
        fast: bool,
    ) -> std::io::Result<()> {
        let (w, h) = quality.size();
        let mut filter = format!(
            "scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2,\
             pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p"
        );
        if fast {
            filter.push_str(",fps=60");
        }
        let encoders: [&[&str]; 2] = [
            &[
                "h264_nvenc",
                "-preset",
                "p5",
                "-rc",
                "vbr",
                "-cq",
                "20",
                "-b:v",
                "0",
            ],
            &["libx264", "-preset", "fast", "-crf", "18"],
        ];
        for encoder in encoders {
            let mut command = quiet_command(&self.places.ffmpeg);
            command
                .args([
                    "-v",
                    "error",
                    "-nostdin",
                    "-y",
                    "-protocol_whitelist",
                    "file",
                    "-i",
                ])
                .arg(from);
            if !has_sound {
                command.args(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]);
            }
            let sound = if has_sound { "0:a:0" } else { "1:a:0" };
            command
                .args(["-map", "0:v:0", "-map", sound, "-vf", &filter])
                .args([
                    "-af",
                    "aresample=48000,apad=whole_dur=60",
                    "-ac",
                    "2",
                    "-shortest",
                ])
                .arg("-c:v")
                .args(encoder)
                .args(["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"])
                .args(["-map_metadata", "-1"])
                .arg(to);
            if succeeds(&mut command)? {
                return Ok(());
            }
        }
        Err(std::io::Error::other("it could not be copied"))
    }

    fn picture_intro(&self, id: &str, video: &Path, milliseconds: u32) -> std::io::Result<()> {
        let (pictures, small) = self.own_pictures(id);
        for (picture, part) in pictures.iter().zip([12_u32, 38, 62, 88]) {
            let at = milliseconds * part / 100;
            let mut command = quiet_command(&self.places.ffmpeg);
            command
                .args(["-v", "error", "-nostdin", "-y", "-ss"])
                .arg(format!("{}.{:03}", at / 1000, at % 1000))
                .args(["-protocol_whitelist", "file", "-i"])
                .arg(video)
                .args(["-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "4"])
                .arg(picture);
            if !succeeds(&mut command)? {
                return Err(std::io::Error::other("no picture"));
            }
        }
        let mut command = quiet_command(&self.places.ffmpeg);
        command
            .args([
                "-v",
                "error",
                "-nostdin",
                "-y",
                "-protocol_whitelist",
                "file",
                "-i",
            ])
            .arg(video)
            .args(["-vf", "scale=640:-2,fps=30", "-c:v", "libx264"])
            .args([
                "-preset", "fast", "-crf", "24", "-c:a", "aac", "-b:a", "128k",
            ])
            .args(["-movflags", "+faststart"])
            .arg(small);
        if succeeds(&mut command)? {
            Ok(())
        } else {
            Err(std::io::Error::other("no small video"))
        }
    }
}

fn succeeds(command: &mut std::process::Command) -> std::io::Result<bool> {
    Ok(command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?
        .success())
}

/// Letters and digits only: the name of a film's copy is cut at a dash.
fn new_id() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    format!("own{}", &fingerprint(&[&now.to_string()])[..12])
}

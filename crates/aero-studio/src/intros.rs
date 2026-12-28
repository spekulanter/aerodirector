//! Ready-made openings and closings: a drone on black with its own sound. They
//! belong to the program; a film uses a copy as an ordinary clip at its edge.

use crate::Studio;
use aero_api::{
    ArrangedClip, ArrangedTitle, Arrangement, Edges, MediaDescriptor, MediaRole, ProjectSession,
    Resolution, SessionError,
};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId},
    model::{CreativeLook, TransitionKind},
    style::{ClipMotion, ColorAdjust, SpeedRamp, TitleDesign, TitlePosition, TitleStyle},
    time::FrameRate,
};
use aero_media::runner::quiet_command;
use aero_planner::{FilmApplyError, FilmError, FilmPlan};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    io::Write,
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex, atomic::AtomicBool},
};

/// The word that takes an opening or a closing away.
const NONE: &str = "none";

#[derive(Clone, Copy, Debug)]
pub struct Intro {
    pub id: &'static str,
    pub name: &'static str,
    /// What it shows, for the person and for an AI.
    pub about: &'static str,
    pub role: MediaRole,
    /// Room for the name of the film: from, for how long (milliseconds), where.
    pub title: Option<(u32, u32, TitlePosition)>,
    video: &'static [u8],
}

macro_rules! ready {
    ($id:literal, $name:literal, $role:ident, $title:expr, $about:literal) => {
        Intro {
            id: $id,
            name: $name,
            about: $about,
            role: MediaRole::$role,
            title: $title,
            video: include_bytes!(concat!("../intros/", $id, ".mp4")),
        }
    };
}

const BELOW: TitlePosition = TitlePosition::LowerCenter;
const MIDDLE: TitlePosition = TitlePosition::Center;

static INTROS: [Intro; 7] = [
    ready!(
        "svetlo",
        "Svetlo",
        Intro,
        Some((2300, 3700, BELOW)),
        "Svetlo prejde po drone v tme a rozžiari ho."
    ),
    ready!(
        "nalet",
        "Nálet",
        Intro,
        Some((2700, 3400, MIDDLE)),
        "Dron priletí z diaľky rovno do kamery."
    ),
    ready!(
        "objektiv",
        "Objektív",
        Intro,
        Some((3900, 2400, MIDDLE)),
        "Priblíženie až do objektívu a cvaknutie spúšte."
    ),
    ready!(
        "start",
        "Štart",
        Intro,
        Some((3100, 3000, BELOW)),
        "Vrtule sa roztočia a dron vzlietne, pohľad zhora."
    ),
    ready!(
        "prelet",
        "Prelet",
        Intro,
        Some((2700, 3400, BELOW)),
        "Dron preletí okolo a nechá za sebou svetelnú stopu."
    ),
    ready!(
        "odlet",
        "Odlet",
        Outro,
        None,
        "Dron odlieta do diaľky, ostane po ňom svetielko."
    ),
    ready!(
        "zotmenie",
        "Zotmenie",
        Outro,
        None,
        "Vrtule sa zastavia a svetlá zhasnú."
    ),
];

pub fn intros() -> &'static [Intro] {
    &INTROS
}

/// An opening or closing the way the screen shows it.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct IntroCard {
    pub id: String,
    pub name: String,
    pub about: String,
    pub role: MediaRole,
}

pub fn intro_cards() -> Vec<IntroCard> {
    INTROS
        .iter()
        .map(|i| IntroCard {
            id: i.id.into(),
            name: i.name.into(),
            about: i.about.into(),
            role: i.role,
        })
        .collect()
}

/// Copies made for this run, without their number in a film.
#[derive(Default)]
pub(crate) struct Shelf(Mutex<BTreeMap<String, MediaDescriptor>>);

/// What should stand around the film. Nothing said keeps what is there and
/// "none" takes it away.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EdgeOrder {
    pub intro: Option<String>,
    pub outro: Option<String>,
    /// Name of the film over the opening. Nothing said moves the film's own
    /// first title there.
    pub title: Option<String>,
    pub subtitle: Option<String>,
}

enum Wanted {
    Keep,
    Without,
    Ready(Box<MediaDescriptor>),
}

/// An order with its videos ready to be used.
pub struct ReadyEdges {
    intro: Wanted,
    outro: Wanted,
    title: Option<String>,
    subtitle: Option<String>,
}

impl Studio {
    /// Copy what the order needs and make it ready to play. Takes a moment the
    /// first time.
    pub fn ready_edges(&self, order: &EdgeOrder, rate: FrameRate) -> Result<ReadyEdges, String> {
        let wanted = |name: &Option<String>, role: MediaRole| -> Result<Wanted, String> {
            let Some(name) = name.as_deref().map(str::trim).filter(|n| !n.is_empty()) else {
                return Ok(Wanted::Keep);
            };
            if name.eq_ignore_ascii_case(NONE) {
                return Ok(Wanted::Without);
            }
            let fitting = || INTROS.iter().filter(|i| i.role == role);
            let intro = fitting()
                .find(|i| i.id.eq_ignore_ascii_case(name))
                .ok_or_else(|| {
                    let ids: Vec<&str> = fitting().map(|i| i.id).collect();
                    format!("unknown {name:?}; use {} or none", ids.join(", "))
                })?;
            Ok(Wanted::Ready(Box::new(self.intro_video(intro, rate)?)))
        };
        Ok(ReadyEdges {
            intro: wanted(&order.intro, MediaRole::Intro)?,
            outro: wanted(&order.outro, MediaRole::Outro)?,
            title: order.title.clone(),
            subtitle: order.subtitle.clone(),
        })
    }

    /// The video with exactly the frames of a film at `rate`.
    fn intro_video(&self, intro: &Intro, rate: FrameRate) -> Result<MediaDescriptor, String> {
        let (num, den) = rate.fps();
        let name = format!("{}-{num}-{den}", intro.id);
        let mut shelf = self
            .intros
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(ready) = shelf.get(&name)
            && ready.original_path.is_file()
            && ready.proxy_path.as_ref().is_none_or(|p| p.is_file())
        {
            return Ok(ready.clone());
        }
        let folder = &self.places.intros;
        let path = folder.join(format!("{name}.mp4"));
        if !path.is_file() {
            let part = folder.join(format!("{name}.part.mp4"));
            std::fs::create_dir_all(folder)
                .and_then(|()| self.convert(intro, (num, den), &part))
                .and_then(|()| std::fs::rename(&part, &path))
                .map_err(|e| format!("the opening: {e}"))?;
        }
        let encoders = ["h264_nvenc", "h264_mf", "h264_qsv", "libx264"].map(String::from);
        let video = aero_media::import::import_one_cancellable(
            &path,
            &folder.join("small"),
            &encoders,
            &Arc::new(AtomicBool::new(false)),
            &|_| {},
        )
        .map_err(|e| format!("the opening: {e}"))?;
        let ready = MediaDescriptor {
            id: MediaId(0),
            original_path: video.original_path,
            proxy_path: video.proxy_path,
            frame_rate: video.frame_rate,
            time_base: video.time_base,
            frame_count: video.frame_count,
            duration: video.duration,
            resolution: Resolution {
                width: video.width,
                height: video.height,
            },
            has_audio: video.has_audio,
            dji_summary: None,
            srt_path: None,
            role: intro.role,
        };
        shelf.insert(name, ready.clone());
        Ok(ready)
    }

    fn convert(&self, intro: &Intro, (num, den): (i64, i64), to: &Path) -> std::io::Result<()> {
        // Every second or every frame of 60; other rates blend neighbours.
        let whole = [30, 60].iter().any(|n| (num - n * den).abs() * 100 < num);
        let filter = if whole {
            format!("fps={num}/{den}")
        } else {
            format!("framerate=fps={num}/{den}:scene=100")
        };
        let try_with = |encoder: &[&str]| -> std::io::Result<bool> {
            let mut child = quiet_command(&self.places.ffmpeg)
                .args(["-v", "error", "-y", "-f", "mp4", "-i", "pipe:0", "-vf"])
                .arg(format!("{filter},format=yuv420p"))
                .args(encoder)
                .args(["-c:a", "copy", "-movflags", "+faststart"])
                .args(["-video_track_timescale", &num.to_string()])
                .arg(to)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?;
            if let Some(mut stdin) = child.stdin.take() {
                // It may stop reading early; its exit code tells.
                let _ = stdin.write_all(intro.video);
            }
            Ok(child.wait()?.success())
        };
        let card = [
            "-c:v",
            "h264_nvenc",
            "-preset",
            "p5",
            "-rc",
            "vbr",
            "-cq",
            "17",
            "-b:v",
            "0",
        ];
        let processor = ["-c:v", "libx264", "-preset", "fast", "-crf", "16"];
        if try_with(&card)? || try_with(&processor)? {
            Ok(())
        } else {
            Err(std::io::Error::other("it could not be converted"))
        }
    }

    /// Openings of a film that came from another computer or whose copies are
    /// gone. Says whether something was put back.
    pub fn restore_intros(&self, session: &mut ProjectSession) -> bool {
        let gone: Vec<(MediaId, &'static Intro)> = session
            .media_list()
            .iter()
            .filter(|m| m.role != MediaRole::Footage && !m.original_path.is_file())
            .filter_map(|m| Some((m.id, intro_of(m)?)))
            .collect();
        let rate = session.sequence_settings().0;
        let mut restored = false;
        for (id, intro) in gone {
            if let Ok(video) = self.intro_video(intro, rate) {
                restored |= session
                    .register_media(MediaDescriptor { id, ..video })
                    .is_ok();
            }
        }
        restored
    }
}

/// Which ready-made opening or closing this video is.
pub fn intro_of(video: &MediaDescriptor) -> Option<&'static Intro> {
    if video.role == MediaRole::Footage {
        return None;
    }
    let name = video.original_path.file_stem()?.to_str()?;
    INTROS.iter().find(|i| Some(i.id) == name.split('-').next())
}

/// A title that starts this early (milliseconds) is the film's name.
const OPENING_TITLE: u32 = 5000;

impl ReadyEdges {
    /// Whether the film will have an opening, which then carries its name.
    pub fn opens(&self, session: &ProjectSession) -> bool {
        match self.intro {
            Wanted::Keep => session.timeline_view().is_ok_and(|view| {
                let first = view.clips.iter().min_by_key(|c| c.sequence_start);
                let video = first.and_then(|c| {
                    let all = session.media_list().iter();
                    all.into_iter().find(|m| m.id == c.media_id)
                });
                video.is_some_and(|m| m.role == MediaRole::Intro)
            }),
            Wanted::Without => false,
            Wanted::Ready(..) => true,
        }
    }

    /// Replace the film between its opening and closing by this one, as one undo
    /// step. Without `replace_own` a film with a person's own work stays and the
    /// error says how much of it there is.
    pub fn put_film(
        &self,
        session: &mut ProjectSession,
        expected: Rev,
        plan: &FilmPlan,
        replace_own: bool,
    ) -> Result<Rev, FilmApplyError> {
        let (now, edges) = session.arrangement()?.without_edges(session.media_list());
        let own = now.own_work();
        if own > 0 && !replace_own {
            return Err(FilmError::Protected(own).into());
        }
        let film = self.around(session, plan.arrangement(), edges)?;
        Ok(session.arrange(expected, &film)?)
    }

    /// Put the opening and the closing around the film as it is now.
    pub fn put(&self, session: &mut ProjectSession, expected: Rev) -> Result<Rev, SessionError> {
        let (film, edges) = session.arrangement()?.without_edges(session.media_list());
        let film = self.around(session, film, edges)?;
        session.arrange(expected, &film)
    }

    /// Change what stands around `film`. New videos become part of the project
    /// here; the film itself changes only when it is handed back.
    fn around(
        &self,
        session: &mut ProjectSession,
        mut film: Arrangement,
        mut edges: Edges,
    ) -> Result<Arrangement, SessionError> {
        let rate = session.sequence_settings().0;
        let (num, den) = rate.fps();
        let frames =
            |ms: u32| u32::try_from(i64::from(ms) * num / (1000 * den.max(1))).unwrap_or(u32::MAX);
        let mut last = last_id(session, &film, &edges)?;
        let mut next = || {
            last += 1;
            ClipId(last)
        };
        let early = |t: &ArrangedTitle| t.at < frames(OPENING_TITLE);
        match &self.intro {
            Wanted::Keep => {}
            Wanted::Without => {
                // The name of the film goes back into the film.
                if let Some(title) = edges.intro_titles.first()
                    && !film.titles.iter().any(early)
                {
                    film.titles.push(ArrangedTitle {
                        at: frames(800),
                        frames: title.frames.max(frames(2500)),
                        ..title.clone()
                    });
                }
                edges.intro.clear();
                edges.intro_titles.clear();
            }
            Wanted::Ready(video) => {
                let media = register(session, video)?;
                edges.intro = vec![clip(next(), media, frames(length_ms(video)))];
                // A film has one name: the one the old opening or the film's
                // own beginning shows.
                let shown = edges.intro_titles.drain(..).next().or_else(|| {
                    let own = |t: &ArrangedTitle| early(t) && t.design.style != TitleStyle::Caption;
                    let at = film.titles.iter().position(own)?;
                    Some(film.titles.remove(at))
                });
                let title = shown.or_else(|| name_title(next(), film_name(session)));
                edges.intro_titles.extend(title);
            }
        }
        if let Some(text) = self.title.as_deref().map(str::trim)
            && !edges.intro.is_empty()
        {
            if edges.intro_titles.is_empty() {
                edges
                    .intro_titles
                    .extend(name_title(next(), text.to_owned()));
            }
            if let Some(title) = edges.intro_titles.first_mut() {
                title.text = text.to_owned();
                title.design.subtitle = self.subtitle.clone().unwrap_or_default();
            }
        }
        // Where the picture leaves room for it.
        let room = edges
            .intro
            .first()
            .and_then(|c| room_for_title(session, c.media_id));
        let set = self.title.is_some() || matches!(self.intro, Wanted::Ready(..));
        if let Some((at, long, position)) = room.filter(|_| set)
            && let Some(title) = edges.intro_titles.first_mut()
        {
            title.at = frames(at);
            title.frames = frames(long);
            title.design.position = position;
        }
        edges.intro_titles.retain(|t| !t.text.is_empty());
        match &self.outro {
            Wanted::Keep => {}
            Wanted::Without => {
                edges.outro.clear();
                edges.outro_titles.clear();
            }
            Wanted::Ready(video) => {
                let media = register(session, video)?;
                edges.outro = vec![clip(next(), media, frames(length_ms(video)))];
            }
        }
        Ok(film.with_edges(edges))
    }
}

fn name_title(clip_id: ClipId, text: String) -> Option<ArrangedTitle> {
    (!text.is_empty()).then(|| ArrangedTitle {
        clip_id,
        text,
        design: TitleDesign {
            style: TitleStyle::Cinematic,
            ..TitleDesign::default()
        },
        at: 0,
        frames: 0,
        protected: false,
    })
}

fn room_for_title(session: &ProjectSession, id: MediaId) -> Option<(u32, u32, TitlePosition)> {
    let video = session.media_list().iter().find(|m| m.id == id)?;
    intro_of(video)?.title
}

fn film_name(session: &ProjectSession) -> String {
    let name = session.ui_state().get("name").and_then(|n| n.as_str());
    name.unwrap_or_default().trim().to_owned()
}

fn length_ms(video: &MediaDescriptor) -> u32 {
    let (num, den) = (
        i128::from(video.frame_rate.num),
        i128::from(video.frame_rate.den),
    );
    u32::try_from(i128::from(video.frame_count) * 1000 * den / num.max(1)).unwrap_or(0)
}

fn clip(clip_id: ClipId, media_id: MediaId, frames: u32) -> ArrangedClip {
    ArrangedClip {
        clip_id,
        media_id,
        from: 0,
        frames,
        speed_pct: 100,
        ramp: SpeedRamp::None,
        motion: ClipMotion::None,
        look: CreativeLook::None,
        adjust: ColorAdjust::default(),
        transition_frames: 0,
        transition_kind: TransitionKind::default(),
        protected: true,
    }
}

/// The project's number of this video; it joins the project when it is new.
fn register(
    session: &mut ProjectSession,
    video: &MediaDescriptor,
) -> Result<MediaId, SessionError> {
    let list = session.media_list();
    if let Some(known) = list
        .iter()
        .find(|m| m.role == video.role && m.original_path == video.original_path)
    {
        return Ok(known.id);
    }
    let id = MediaId(list.iter().map(|m| m.id.0).max().unwrap_or(0) + 1);
    session.register_media(MediaDescriptor {
        id,
        ..video.clone()
    })?;
    Ok(id)
}

/// The highest clip number in use.
fn last_id(
    session: &ProjectSession,
    film: &Arrangement,
    edges: &Edges,
) -> Result<u64, SessionError> {
    let now = session.arrangement()?;
    let clips = [&now.clips, &film.clips, &edges.intro, &edges.outro];
    let titles = [
        &now.titles,
        &film.titles,
        &edges.intro_titles,
        &edges.outro_titles,
    ];
    Ok(clips
        .into_iter()
        .flatten()
        .map(|c| c.clip_id.0)
        .chain(titles.into_iter().flatten().map(|t| t.clip_id.0))
        .max()
        .unwrap_or(0))
}

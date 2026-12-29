//! Ready-made openings and closings: a drone on black with its own sound. They
//! belong to the program; a film uses a copy as an ordinary clip at its edge.

use crate::{Studio, own_intros::NamePlace};
use aero_api::{
    ArrangedClip, ArrangedTitle, Arrangement, Edges, MediaDescriptor, MediaRole, ProjectSession,
    Resolution, SessionError,
};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId},
    model::{CreativeLook, TransitionKind},
    style::{
        ClipEffect, ClipMotion, ColorAdjust, SpeedRamp, TitleDesign, TitlePosition, TitleStyle,
    },
    time::FrameRate,
};
use aero_media::runner::quiet_command;
use aero_planner::{FilmApplyError, FilmError, FilmPlan, settle_graphics, settle_sounds};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex, atomic::AtomicBool},
};

/// The word that takes an opening or a closing away.
const NONE: &str = "none";

/// Room for the name of the film, in milliseconds of the opening.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Room {
    pub from_ms: u32,
    pub for_ms: u32,
    pub place: TitlePosition,
}

#[derive(Clone, Debug)]
pub(crate) enum Source {
    /// Part of the program.
    Inside(&'static [u8]),
    File(PathBuf),
}

#[derive(Clone, Debug)]
pub struct Intro {
    pub id: String,
    pub name: String,
    /// What it shows, for the person and for an AI.
    pub about: String,
    pub role: MediaRole,
    /// Only an opening of the person can show the name of the film.
    pub title: Option<Room>,
    /// Milliseconds at its end during which the camera flies through a lens and
    /// the film appears in it.
    pub into_film: Option<u32>,
    pub(crate) source: Source,
}

impl Intro {
    pub const fn is_own(&self) -> bool {
        matches!(self.source, Source::File(_))
    }
}

struct BuiltIn {
    id: &'static str,
    name: &'static str,
    about: &'static str,
    role: MediaRole,
    into_film: Option<u32>,
    video: &'static [u8],
}

macro_rules! ready {
    ($id:literal, $name:literal, $role:ident, $about:literal) => {
        ready!($id, $name, $role, $about, None)
    };
    ($id:literal, $name:literal, $role:ident, $about:literal, $into:expr) => {
        BuiltIn {
            id: $id,
            name: $name,
            about: $about,
            role: MediaRole::$role,
            into_film: $into,
            video: include_bytes!(concat!("../intros/", $id, ".mp4")),
        }
    };
}

/// How long the camera flies through the lens at the end of `dovnutra`.
const INTO_LENS: Option<u32> = Some(1400);

static INTROS: [BuiltIn; 19] = [
    ready!(
        "svetlo",
        "Svetlo",
        Intro,
        "Svetlo prejde po drone v tme a rozžiari ho."
    ),
    ready!(
        "nalet",
        "Nálet",
        Intro,
        "Dron priletí z diaľky rovno do kamery."
    ),
    ready!(
        "objektiv",
        "Objektív",
        Intro,
        "Priblíženie až do objektívu a cvaknutie spúšte."
    ),
    ready!(
        "start",
        "Štart",
        Intro,
        "Vrtule sa roztočia a dron vzlietne, pohľad zhora."
    ),
    ready!(
        "prelet",
        "Prelet",
        Intro,
        "Dron preletí okolo a nechá za sebou svetelnú stopu."
    ),
    ready!(
        "suciastky",
        "Súčiastky",
        Intro,
        "Dron sa rozletí na súčiastky, spomalí a zloží sa späť."
    ),
    ready!(
        "stavebnica",
        "Stavebnica",
        Intro,
        "Mini 3 rozložený na stole, diely sa zdvihnú a zložia dron."
    ),
    ready!(
        "rontgen",
        "Röntgen",
        Intro,
        "Lúč svetla prejde po Mini 3 a ukáže, čo má vnútri."
    ),
    ready!(
        "vrstvy",
        "Vrstvy",
        Intro,
        "Mini 4 Pro sa rozostúpi na vrstvy a v rytme zapadne späť."
    ),
    ready!(
        "skladacka",
        "Skladačka",
        Intro,
        "Mini 5 Pro sa zloží z dielov, ktoré krúžia okolo objektívu."
    ),
    ready!(
        "roztiahnutie8mini",
        "Roztiahnutie Fimi Mini",
        Intro,
        "Červený Fimi X8 Mini sa roztiahne do šírky na diely a stlačí sa späť."
    ),
    ready!(
        "roztiahnutie8se",
        "Roztiahnutie Fimi X8 SE",
        Intro,
        "Fimi X8 SE sa roztiahne do šírky na diely a stlačí sa späť."
    ),
    ready!(
        "dovnutra3",
        "Cez objektív Mini 3",
        Intro,
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra4",
        "Cez objektív Mini 4 Pro",
        Intro,
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra5",
        "Cez objektív Mini 5 Pro",
        Intro,
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra8mini",
        "Cez objektív Fimi Mini",
        Intro,
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra8se",
        "Cez objektív Fimi X8 SE",
        Intro,
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "odlet",
        "Odlet",
        Outro,
        "Dron odlieta do diaľky, ostane po ňom svetielko."
    ),
    ready!(
        "zotmenie",
        "Zotmenie",
        Outro,
        "Vrtule sa zastavia a svetlá zhasnú."
    ),
];

pub(crate) fn built_in() -> impl Iterator<Item = Intro> {
    INTROS.iter().map(|i| Intro {
        id: i.id.into(),
        name: i.name.into(),
        about: i.about.into(),
        role: i.role,
        into_film: i.into_film,
        // They suit every film because nothing is written in them.
        title: None,
        source: Source::Inside(i.video),
    })
}

/// An opening or closing the way the screen shows it.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct IntroCard {
    pub id: String,
    pub name: String,
    pub about: String,
    pub role: MediaRole,
    /// Added by the person, with pictures and a small video of its own.
    pub own: Option<OwnCard>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct OwnCard {
    pub pictures: Vec<String>,
    pub preview: String,
    pub milliseconds: u32,
    pub title: Option<NamePlace>,
}

impl Studio {
    /// Every opening and closing there is, the hidden ones too.
    fn all_intros(&self) -> Vec<Intro> {
        let folder = self.own_folder();
        let own = self.own_list().own;
        built_in()
            .chain(own.iter().map(|o| o.intro(&folder)))
            .collect()
    }

    /// Those the person can choose from.
    pub fn intros(&self) -> Vec<Intro> {
        let hidden = self.own_list().hidden;
        let mut all = self.all_intros();
        all.retain(|i| !hidden.contains(&i.id));
        all
    }

    /// The same for the screen, and how many are hidden.
    pub fn intro_cards(&self) -> (Vec<IntroCard>, usize) {
        let list = self.own_list();
        let text = |p: &Path| p.to_string_lossy().into_owned();
        let cards = self
            .intros()
            .into_iter()
            .map(|i| IntroCard {
                own: list.own.iter().find(|o| o.id == i.id).map(|o| {
                    let (pictures, preview) = self.own_pictures(&o.id);
                    OwnCard {
                        pictures: pictures.iter().map(|p| text(p)).collect(),
                        preview: text(&preview),
                        milliseconds: o.milliseconds,
                        title: o.about.title,
                    }
                }),
                id: i.id,
                name: i.name,
                about: i.about,
                role: i.role,
            })
            .collect();
        (cards, list.hidden.len())
    }

    /// Use a changed or deleted opening no longer as it was.
    pub(crate) fn forget_copies(&self, id: &str) {
        self.intros
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .retain(|name, _| name.split('-').next() != Some(id));
    }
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
    /// Name of the film: over its first picture, or in an opening of the person
    /// that shows it. Nothing said leaves the name as it is.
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
    /// All of them, for the room they leave for the film's name.
    all: Vec<Intro>,
}

impl Studio {
    /// Copy what the order needs and make it ready to play. Takes a moment the
    /// first time.
    pub fn ready_edges(&self, order: &EdgeOrder, rate: FrameRate) -> Result<ReadyEdges, String> {
        let all = self.all_intros();
        let wanted = |name: &Option<String>, role: MediaRole| -> Result<Wanted, String> {
            let Some(name) = name.as_deref().map(str::trim).filter(|n| !n.is_empty()) else {
                return Ok(Wanted::Keep);
            };
            if name.eq_ignore_ascii_case(NONE) {
                return Ok(Wanted::Without);
            }
            let fitting = || all.iter().filter(|i| i.role == role);
            let intro = fitting()
                .find(|i| i.id.eq_ignore_ascii_case(name))
                .ok_or_else(|| {
                    let ids: Vec<&str> = fitting().map(|i| i.id.as_str()).collect();
                    format!("unknown {name:?}; use {} or none", ids.join(", "))
                })?;
            Ok(Wanted::Ready(Box::new(self.intro_video(intro, rate)?)))
        };
        Ok(ReadyEdges {
            intro: wanted(&order.intro, MediaRole::Intro)?,
            outro: wanted(&order.outro, MediaRole::Outro)?,
            title: order.title.clone(),
            subtitle: order.subtitle.clone(),
            all,
        })
    }

    /// The video with exactly the frames of a film at `rate`.
    fn intro_video(&self, intro: &Intro, rate: FrameRate) -> Result<MediaDescriptor, String> {
        let (num, den) = rate.fps();
        // A copy of an opening that has changed since, for example its sound, is
        // not used for new films; those that have it keep it.
        let name = match &intro.source {
            Source::Inside(video) => format!("{}-{num}-{den}-{:08x}", intro.id, mark(video)),
            Source::File(_) => format!("{}-{num}-{den}", intro.id),
        };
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
            filmed_on: None,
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
            let mut command = quiet_command(&self.places.ffmpeg);
            command.args(["-v", "error", "-y"]);
            match &intro.source {
                Source::Inside(_) => command.args(["-f", "mp4", "-i", "pipe:0"]),
                Source::File(path) => command
                    .args(["-protocol_whitelist", "file", "-i"])
                    .arg(path),
            };
            let mut child = command
                .arg("-vf")
                .arg(format!("{filter},format=yuv420p"))
                .args(encoder)
                .args(["-c:a", "copy", "-movflags", "+faststart"])
                .args(["-video_track_timescale", &num.to_string()])
                .arg(to)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?;
            if let Some(mut stdin) = child.stdin.take()
                && let Source::Inside(video) = &intro.source
            {
                // It may stop reading early; its exit code tells.
                let _ = stdin.write_all(video);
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
        let all = self.all_intros();
        let gone: Vec<(MediaId, &Intro)> = session
            .media_list()
            .iter()
            .filter(|m| m.role != MediaRole::Footage && !m.original_path.is_file())
            .filter_map(|m| {
                Some((
                    m.id,
                    all.iter().find(|i| Some(i.id.as_str()) == ready_id(m))?,
                ))
            })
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

impl Studio {
    /// Some openings end with a flight through a lens in which the film begins.
    /// When an edit put another shot first, or changed how long the first one
    /// is, that is the one seen there. Says whether `after` was changed.
    pub fn begin_in_lens(
        &self,
        session: &ProjectSession,
        before: &Arrangement,
        after: &mut Arrangement,
    ) -> bool {
        let videos = session.media_list();
        let opening = |film: &Arrangement| {
            let role = |c: &ArrangedClip| videos.iter().find(|m| m.id == c.media_id);
            let shots = film.clips.iter();
            shots
                .take_while(|c| role(c).is_some_and(|m| m.role == MediaRole::Intro))
                .count()
        };
        let (Some(old), Some(new)) = (
            opening(before).checked_sub(1),
            opening(after).checked_sub(1),
        ) else {
            return false;
        };
        let id = before.clips[old].media_id;
        let Some(video) = videos.iter().find(|m| m.id == id) else {
            return false;
        };
        let all = self.all_intros();
        let known = all.iter().find(|i| ready_id(video) == Some(i.id.as_str()));
        let Some(tail) = known.and_then(|i| i.into_film) else {
            return false;
        };
        let (num, den) = session.sequence_settings().0.fps();
        let frames =
            |ms: u32| u32::try_from(i64::from(ms) * num / (1000 * den.max(1))).unwrap_or(u32::MAX);
        begin_in_lens(
            (before, old),
            (after, new),
            frames(tail),
            frames(length_ms(video)),
        )
    }
}

/// See `Studio::begin_in_lens`. Both films come with the place of the last clip
/// of their opening; `whole` is the length of that video.
fn begin_in_lens(
    (before, old): (&Arrangement, usize),
    (after, new): (&mut Arrangement, usize),
    tail: u32,
    whole: u32,
) -> bool {
    let (Some(was), Some(now)) = (before.clips.get(old + 1), after.clips.get(new + 1)) else {
        return false;
    };
    let through =
        |c: &ArrangedClip| c.transition_kind == TransitionKind::Lens && c.transition_frames > 0;
    // A person may have cut the opening or chosen another transition.
    let (first, last) = (&before.clips[old], &after.clips[new]);
    let as_it_was = (first.clip_id, first.from, first.frames, first.speed_pct)
        == (last.clip_id, last.from, last.frames, last.speed_pct)
        && (last.from, last.speed_pct) == (0, 100);
    if !through(was) || !as_it_was {
        return false;
    }
    if was.clip_id == now.clip_id && (!through(now) || was.frames == now.frames) {
        return false;
    }
    let (was, flight) = (was.clip_id, tail.min(now.frames));
    for clip in &mut after.clips {
        if clip.clip_id == was && through(clip) {
            clip.transition_frames = 0;
            clip.transition_kind = TransitionKind::default();
        }
    }
    let now = &mut after.clips[new + 1];
    now.transition_kind = TransitionKind::Lens;
    now.transition_frames = flight;
    // The opening gives way where its tail begins to play on under the shot.
    let ends = after.clips[..=new].iter().map(|c| c.frames).sum::<u32>();
    let last = &mut after.clips[new];
    let long = whole.saturating_sub(flight).max(1);
    let (added, taken) = (
        long.saturating_sub(last.frames),
        last.frames.saturating_sub(long),
    );
    last.frames = long;
    for title in after.titles.iter_mut().filter(|t| t.at >= ends) {
        title.at = title.at + added - taken;
    }
    true
}

/// Tells one version of a built-in video from another (FNV-1a).
fn mark(video: &[u8]) -> u32 {
    video.iter().fold(0x811C_9DC5, |hash, byte| {
        (hash ^ u32::from(*byte)).wrapping_mul(0x0100_0193)
    })
}

/// Which ready-made opening or closing this video is.
pub fn ready_id(video: &MediaDescriptor) -> Option<&str> {
    if video.role == MediaRole::Footage {
        return None;
    }
    video.original_path.file_stem()?.to_str()?.split('-').next()
}

/// A title that starts this early (milliseconds) is the film's name.
const OPENING_TITLE: u32 = 5000;

impl ReadyEdges {
    /// Whether the film will have an opening that shows its name.
    pub fn names(&self, session: &ProjectSession) -> bool {
        match &self.intro {
            Wanted::Keep => session.timeline_view().is_ok_and(|view| {
                let first = view.clips.iter().min_by_key(|c| c.sequence_start);
                first.is_some_and(|c| self.room_for_title(session, c.media_id).is_some())
            }),
            Wanted::Without => false,
            Wanted::Ready(video) => self.known(video).is_some_and(|i| i.title.is_some()),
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
        let mut film = self.around(session, plan.arrangement(), edges, true)?;
        film.sounds = settle_sounds(now.sounds, film.sounds);
        film.graphics = settle_graphics(now.graphics);
        Ok(session.arrange_by_program(expected, &film)?)
    }

    /// Put the opening and the closing around the film as it is now.
    pub fn put(&self, session: &mut ProjectSession, expected: Rev) -> Result<Rev, SessionError> {
        let (film, edges) = session.arrangement()?.without_edges(session.media_list());
        let film = self.around(session, film, edges, false)?;
        session.arrange_by_program(expected, &film)
    }

    /// Change what stands around `film`. New videos become part of the project
    /// here; the film itself changes only when it is handed back. A `fresh`
    /// film was just made and has its own name, unless the opening shows it.
    fn around(
        &self,
        session: &mut ProjectSession,
        mut film: Arrangement,
        mut edges: Edges,
        fresh: bool,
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
        let is_name = |t: &ArrangedTitle| early(t) && t.design.style != TitleStyle::Caption;
        let changed = !matches!(self.intro, Wanted::Keep);
        // What the old opening showed.
        let mut shown = None;
        match &self.intro {
            Wanted::Keep => {}
            Wanted::Without => {
                shown = edges.intro_titles.drain(..).next();
                edges.intro_titles.clear();
                edges.intro.clear();
                edges.entrance = None;
            }
            Wanted::Ready(video) => {
                let media = register(session, video)?;
                let whole = frames(length_ms(video));
                // The end of some plays on under the film's first shot, which
                // appears in the lens the camera flies through.
                let tail = self.known(video).and_then(|i| i.into_film).map(frames);
                edges.entrance = tail.map(|t| (t, TransitionKind::Lens));
                edges.intro = vec![clip(next(), media, whole - tail.unwrap_or(0))];
                shown = edges.intro_titles.drain(..).next();
                edges.intro_titles.clear();
            }
        }
        let room = edges
            .intro
            .first()
            .and_then(|c| self.room_for_title(session, c.media_id));
        let asked = self.title.as_deref().map(str::trim);
        if let Some(room) = room {
            // A film has one name: the one the old opening or the film's own
            // beginning shows.
            if changed {
                let title = shown
                    .or_else(|| {
                        let at = film.titles.iter().position(is_name)?;
                        Some(film.titles.remove(at))
                    })
                    .or_else(|| name_title(next(), film_name(session)));
                edges.intro_titles.extend(title);
            }
            if let Some(text) = asked {
                if edges.intro_titles.is_empty() {
                    let title = name_title(next(), text.to_owned());
                    edges.intro_titles.extend(title);
                }
                if let Some(title) = edges.intro_titles.first_mut() {
                    self.rename(title, text);
                }
            }
            if (changed || asked.is_some())
                && let Some(title) = edges.intro_titles.first_mut()
            {
                title.at = frames(room.from_ms);
                title.frames = frames(room.for_ms);
                title.design.position = room.place;
            }
            edges.intro_titles.retain(|t| !t.text.is_empty());
        } else {
            if fresh {
                // The new film has the name the person wants now.
                edges.intro_titles.retain(|t| t.protected);
                shown = shown.filter(|t| t.protected);
            }
            // The name goes back into the film. One that the program took from
            // the project on its own is not missed.
            if let Some(title) = shown.filter(|t| !is_unasked(t, &film_name(session)))
                && !film
                    .titles
                    .iter()
                    .any(|t| early(t) && (fresh || t.text == title.text))
            {
                let length = title.frames.max(frames(2500));
                into_film(&mut film, title, frames(800), length);
            }
            if let Some(text) = asked.filter(|t| !t.is_empty())
                && !fresh
                && !edges.intro.is_empty()
            {
                if let Some(title) = film.titles.iter_mut().find(|t| is_name(t)) {
                    self.rename(title, text);
                } else if let Some(mut title) = name_title(next(), text.to_owned()) {
                    self.rename(&mut title, text);
                    into_film(&mut film, title, frames(800), frames(3400));
                }
            }
        }
        self.meet_first_shot(session, &film, &mut edges, frames);
        if (changed || fresh)
            && let Some((flight, _)) = edges.entrance
        {
            wait_for_flight(&mut film, flight, frames(2500));
        }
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

    /// The camera is through the lens when the opening ends. A first shot that is
    /// shorter than this flight appears later in it.
    fn meet_first_shot(
        &self,
        session: &ProjectSession,
        film: &Arrangement,
        edges: &mut Edges,
        frames: impl Fn(u32) -> u32,
    ) {
        let (Some((length, TransitionKind::Lens)), Some(first), [opening]) = (
            edges.entrance.as_mut(),
            film.clips.first(),
            edges.intro.as_mut_slice(),
        ) else {
            return;
        };
        let videos = session.media_list();
        let Some(video) = videos.iter().find(|m| m.id == opening.media_id) else {
            return;
        };
        let Some(tail) = self.known(video).and_then(|i| i.into_film) else {
            return;
        };
        *length = frames(tail).min(first.frames);
        if opening.from == 0 && opening.speed_pct == 100 {
            opening.frames = frames(length_ms(video)).saturating_sub(*length).max(1);
        }
    }

    fn rename(&self, title: &mut ArrangedTitle, text: &str) {
        title.text = text.to_owned();
        title.design.subtitle = self.subtitle.clone().unwrap_or_default();
    }

    fn room_for_title(&self, session: &ProjectSession, id: MediaId) -> Option<Room> {
        let video = session.media_list().iter().find(|m| m.id == id)?;
        self.known(video)?.title
    }

    fn known(&self, video: &MediaDescriptor) -> Option<&Intro> {
        let id = ready_id(video)?;
        self.all.iter().find(|i| i.id == id)
    }
}

/// Put the film's name into the film: where it was on the picture, or at the
/// place where the other titles leave it the most time.
fn into_film(film: &mut Arrangement, mut title: ArrangedTitle, at: u32, length: u32) {
    let end = at.saturating_add(length);
    let free = |place: TitlePosition| {
        film.titles
            .iter()
            .filter(|t| t.design.position == place && t.at.saturating_add(t.frames) > at)
            .map(|t| t.at.max(at))
            .fold(end, u32::min)
            - at
    };
    let best = [
        TitlePosition::UpperLeft,
        TitlePosition::LowerLeft,
        TitlePosition::LowerCenter,
        TitlePosition::Center,
        title.design.position,
    ]
    .into_iter()
    .max_by_key(|place| free(*place));
    let Some((place, frames)) = best.map(|p| (p, free(p))).filter(|(_, f)| *f > 0) else {
        return;
    };
    title.design.position = place;
    title.at = at;
    title.frames = frames;
    film.titles.push(title);
}

/// Names over the first shot appear when the camera is through the lens, and can
/// still be read.
fn wait_for_flight(film: &mut Arrangement, flight: u32, readable: u32) {
    let whole = film.clips.iter().map(|c| c.frames).sum::<u32>();
    for n in 0..film.titles.len() {
        let title = &film.titles[n];
        if title.at >= flight {
            continue;
        }
        let next = film
            .titles
            .iter()
            .filter(|t| t.design.position == title.design.position && t.at > title.at)
            .map(|t| t.at)
            .fold(whole, u32::min);
        let end = (title.at + title.frames).max(flight + readable).min(next);
        if end > flight {
            film.titles[n].at = flight;
            film.titles[n].frames = end - flight;
        }
    }
}

/// Whether this name came from the project by itself and nobody touched it.
fn is_unasked(title: &ArrangedTitle, project: &str) -> bool {
    let plain = TitleDesign {
        style: TitleStyle::Cinematic,
        position: title.design.position,
        ..TitleDesign::default()
    };
    !title.protected && title.text == project && title.design == plain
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
        effect: ClipEffect::None,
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

#[cfg(test)]
mod tests {
    use super::*;
    use aero_core::style::Finish;

    fn title(at: u32, frames: u32, place: TitlePosition) -> ArrangedTitle {
        let mut title = name_title(ClipId(1), "Jar".into()).unwrap();
        (title.at, title.frames, title.design.position) = (at, frames, place);
        title
    }

    #[test]
    fn a_name_waits_until_the_camera_is_through_the_lens() {
        let (corner, middle) = (TitlePosition::LowerLeft, TitlePosition::Center);
        let mut film = Arrangement {
            clips: vec![clip(ClipId(9), MediaId(1), 300)],
            titles: vec![
                title(20, 80, corner),
                title(110, 60, corner),
                title(10, 200, middle),
            ],
            look: CreativeLook::None,
            adjust: ColorAdjust::default(),
            finish: Finish::default(),
            music: None,
            sounds: Vec::new(),
            graphics: Vec::new(),
        };
        wait_for_flight(&mut film, 42, 75);
        let spans: Vec<(u32, u32)> = film.titles.iter().map(|t| (t.at, t.frames)).collect();
        // Long enough to read, but not over the next one at the same place.
        assert_eq!(spans, [(42, 68), (110, 60), (42, 168)]);
    }

    #[test]
    fn only_an_untouched_name_of_the_project_is_dropped_with_its_opening() {
        let name = title(0, 60, TitlePosition::Center);
        assert!(is_unasked(&name, "Jar"));
        assert!(!is_unasked(&name, "Let nad jazerom"));
        let changed = ArrangedTitle {
            protected: true,
            ..name.clone()
        };
        assert!(!is_unasked(&changed, "Jar"));
        let mut dated = name;
        dated.design.subtitle = "12. apríla 2026".into();
        assert!(!is_unasked(&dated, "Jar"));
    }

    #[test]
    fn whichever_shot_comes_first_is_seen_in_the_lens() {
        let shot = |id: u64, frames: u32| clip(ClipId(id), MediaId(2), frames);
        let film = |clips: Vec<ArrangedClip>| Arrangement {
            clips,
            titles: vec![title(400, 60, TitlePosition::Center)],
            look: CreativeLook::None,
            adjust: ColorAdjust::default(),
            finish: Finish::default(),
            music: None,
            sounds: Vec::new(),
            graphics: Vec::new(),
        };
        let in_lens = |clip: ArrangedClip, frames: u32| ArrangedClip {
            transition_kind: TransitionKind::Lens,
            transition_frames: frames,
            ..clip
        };
        let opening = clip(ClipId(1), MediaId(1), 312);
        let before = film(vec![
            opening.clone(),
            in_lens(shot(2, 90), 42),
            shot(3, 60),
            shot(4, 30),
        ]);
        let fix = |clips: Vec<ArrangedClip>| {
            let mut after = film(clips);
            let changed = begin_in_lens((&before, 0), (&mut after, 0), 42, 354);
            (changed, after)
        };
        let seen = |film: &Arrangement| -> Vec<(u64, u32, u32)> {
            let one = |c: &ArrangedClip| (c.clip_id.0, c.frames, c.transition_frames);
            film.clips.iter().map(one).collect()
        };

        // Moved: the old first shot begins with a cut in the middle of the film.
        let moved = vec![
            opening.clone(),
            shot(3, 60),
            in_lens(shot(2, 90), 42),
            shot(4, 30),
        ];
        let (changed, after) = fix(moved);
        assert!(changed);
        assert_eq!(
            seen(&after),
            [(1, 312, 0), (3, 60, 42), (2, 90, 0), (4, 30, 0)]
        );
        assert_eq!(after.clips[2].transition_kind, TransitionKind::default());

        // Deleted, and the next one is shorter than the flight.
        let (changed, after) = fix(vec![opening.clone(), shot(4, 30), shot(3, 60)]);
        assert!(changed);
        assert_eq!(seen(&after), [(1, 324, 0), (4, 30, 30), (3, 60, 0)]);
        assert_eq!(after.titles[0].at, 412);

        // The same shot, trimmed.
        let (changed, after) = fix(vec![opening.clone(), in_lens(shot(2, 20), 20), shot(3, 60)]);
        assert!(changed);
        assert_eq!(seen(&after), [(1, 334, 0), (2, 20, 20), (3, 60, 0)]);

        // Another transition, a cut opening or an edit elsewhere are left alone.
        assert!(!fix(vec![opening.clone(), shot(2, 90), shot(3, 60)]).0);
        let shorter = ArrangedClip {
            frames: 200,
            ..opening.clone()
        };
        assert!(!fix(vec![shorter, shot(3, 60)]).0);
        assert!(!fix(vec![opening, in_lens(shot(2, 90), 42), shot(4, 30)]).0);
    }

    #[test]
    fn a_changed_opening_is_told_from_its_old_copy() {
        assert_eq!(mark(b"a"), 0xE40C_292C);
        let marks: std::collections::BTreeSet<u32> = INTROS.iter().map(|i| mark(i.video)).collect();
        assert_eq!(marks.len(), INTROS.len());
    }

    /// Mean brightness of the first and of the last frame, 0 to 255.
    fn edges_of(path: &Path) -> (u64, u64) {
        let mut command = quiet_command(aero_media::tools::ffmpeg());
        command.args(["-v", "error", "-i"]).arg(path);
        command.args(["-vf", "scale=32:18,format=gray", "-f", "rawvideo", "-"]);
        let pixels = command.output().unwrap().stdout;
        let mean = |frame: &[u8]| frame.iter().map(|p| u64::from(*p)).sum::<u64>() / 576;
        (mean(&pixels[..576]), mean(&pixels[pixels.len() - 576..]))
    }

    #[test]
    fn every_opening_is_dark_at_its_edges_and_has_sound_and_pictures() {
        let folder = std::env::temp_dir().join(format!("aero-openings-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let shown =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/ui/public/intros");
        for intro in &INTROS {
            for n in 0..4 {
                assert!(shown.join(format!("{}-{n}.jpg", intro.id)).is_file());
            }
            assert!(shown.join(format!("{}.mp4", intro.id)).is_file());
            if !aero_media::tools::are_there() {
                continue;
            }
            let path = folder.join(format!("{}.mp4", intro.id));
            std::fs::write(&path, intro.video).unwrap();
            let facts = aero_media::import::probe_facts(&path).unwrap();
            assert_eq!((facts.width, facts.height), (2560, 1440), "{}", intro.id);
            assert!(facts.has_audio, "{}", intro.id);
            let (first, last) = edges_of(&path);
            assert!(first < 6 && last < 6, "{} {first} {last}", intro.id);
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }
}

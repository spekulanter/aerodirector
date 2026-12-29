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
    title: Option<(u32, u32, TitlePosition)>,
    into_film: Option<u32>,
    video: &'static [u8],
}

macro_rules! ready {
    ($id:literal, $name:literal, $role:ident, $title:expr, $about:literal) => {
        ready!($id, $name, $role, $title, $about, None)
    };
    ($id:literal, $name:literal, $role:ident, $title:expr, $about:literal, $into:expr) => {
        BuiltIn {
            id: $id,
            name: $name,
            about: $about,
            role: MediaRole::$role,
            title: $title,
            into_film: $into,
            video: include_bytes!(concat!("../intros/", $id, ".mp4")),
        }
    };
}

const BELOW: TitlePosition = TitlePosition::LowerCenter;
const MIDDLE: TitlePosition = TitlePosition::Center;

/// How long the camera flies through the lens at the end of `dovnutra`.
const INTO_LENS: Option<u32> = Some(1400);

static INTROS: [BuiltIn; 19] = [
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
        "suciastky",
        "Súčiastky",
        Intro,
        Some((5500, 2000, BELOW)),
        "Dron sa rozletí na súčiastky, spomalí a zloží sa späť."
    ),
    ready!(
        "stavebnica",
        "Stavebnica",
        Intro,
        Some((5500, 2000, BELOW)),
        "Mini 3 rozložený na stole, diely sa zdvihnú a zložia dron."
    ),
    ready!(
        "rontgen",
        "Röntgen",
        Intro,
        Some((5500, 2000, BELOW)),
        "Lúč svetla prejde po Mini 3 a ukáže, čo má vnútri."
    ),
    ready!(
        "vrstvy",
        "Vrstvy",
        Intro,
        Some((5500, 2000, BELOW)),
        "Mini 4 Pro sa rozostúpi na vrstvy a v rytme zapadne späť."
    ),
    ready!(
        "skladacka",
        "Skladačka",
        Intro,
        Some((5500, 2000, BELOW)),
        "Mini 5 Pro sa zloží z dielov, ktoré krúžia okolo objektívu."
    ),
    ready!(
        "roztiahnutie8mini",
        "Roztiahnutie Fimi Mini",
        Intro,
        Some((5500, 2000, BELOW)),
        "Červený Fimi X8 Mini sa roztiahne do šírky na diely a stlačí sa späť."
    ),
    ready!(
        "roztiahnutie8se",
        "Roztiahnutie Fimi X8 SE",
        Intro,
        Some((5500, 2000, BELOW)),
        "Fimi X8 SE sa roztiahne do šírky na diely a stlačí sa späť."
    ),
    ready!(
        "dovnutra3",
        "Cez objektív Mini 3",
        Intro,
        Some((6150, 2100, BELOW)),
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra4",
        "Cez objektív Mini 4 Pro",
        Intro,
        Some((6150, 2100, BELOW)),
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra5",
        "Cez objektív Mini 5 Pro",
        Intro,
        Some((6150, 2100, BELOW)),
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra8mini",
        "Cez objektív Fimi Mini",
        Intro,
        Some((6150, 2100, BELOW)),
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
    ),
    ready!(
        "dovnutra8se",
        "Cez objektív Fimi X8 SE",
        Intro,
        Some((6150, 2100, BELOW)),
        "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.",
        INTO_LENS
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

pub(crate) fn built_in() -> impl Iterator<Item = Intro> {
    INTROS.iter().map(|i| Intro {
        id: i.id.into(),
        name: i.name.into(),
        about: i.about.into(),
        role: i.role,
        into_film: i.into_film,
        title: i.title.map(|(from_ms, for_ms, place)| Room {
            from_ms,
            for_ms,
            place,
        }),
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
        let mut film = self.around(session, plan.arrangement(), edges, true)?;
        film.sounds = settle_sounds(now.sounds, film.sounds);
        film.graphics = settle_graphics(now.graphics);
        Ok(session.arrange(expected, &film)?)
    }

    /// Put the opening and the closing around the film as it is now.
    pub fn put(&self, session: &mut ProjectSession, expected: Rev) -> Result<Rev, SessionError> {
        let (film, edges) = session.arrangement()?.without_edges(session.media_list());
        let film = self.around(session, film, edges, false)?;
        session.arrange(expected, &film)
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
        match &self.intro {
            Wanted::Keep => {}
            Wanted::Without => {
                // The name of the film goes back into the film.
                if let Some(title) = edges.intro_titles.first()
                    && !film
                        .titles
                        .iter()
                        .any(|t| early(t) && (fresh || t.text == title.text))
                {
                    into_film(
                        &mut film,
                        title.clone(),
                        frames(800),
                        title.frames.max(frames(2500)),
                    );
                }
                edges.intro.clear();
                edges.intro_titles.clear();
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
            .and_then(|c| self.room_for_title(session, c.media_id));
        let new = matches!(self.intro, Wanted::Ready(..));
        if let Some(room) = room {
            if (new || self.title.is_some())
                && let Some(title) = edges.intro_titles.first_mut()
            {
                title.at = frames(room.from_ms);
                title.frames = frames(room.for_ms);
                title.design.position = room.place;
            }
        } else {
            // This opening shows no name, so the name belongs to the film. One
            // that nobody asked for and nobody has seen yet is left out.
            let titles = std::mem::take(&mut edges.intro_titles);
            for title in titles {
                if !new && title.frames > 0 {
                    edges.intro_titles.push(title);
                } else if title.frames > 0 || self.title.is_some() {
                    let length = title.frames.max(frames(2500));
                    into_film(&mut film, title, frames(800), length);
                }
            }
        }
        edges.intro_titles.retain(|t| !t.text.is_empty());
        self.meet_first_shot(session, &film, &mut edges, frames);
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
    fn every_opening_is_dark_at_its_edges_and_has_time_for_the_name_and_pictures() {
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
            let rate = u64::try_from(facts.frame_rate.num).unwrap();
            let long = facts.frame_count * 1000 / rate;
            if let Some((from, lasts, _)) = intro.title {
                assert!(u64::from(from + lasts) <= long, "{} {long}", intro.id);
            }
            let (first, last) = edges_of(&path);
            assert!(first < 6 && last < 6, "{} {first} {last}", intro.id);
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }
}

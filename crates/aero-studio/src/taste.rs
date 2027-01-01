//! The person's own taste: how long they keep a shot, how they join two and
//! what they take out of films made here. It is learnt from films they finished
//! elsewhere and from what they change, and used for the next film.
//!
//! Only facts are kept, no videos. The names of films stay on this computer; an
//! AI reads "film 1".

use crate::{Studio, file_fingerprint};
use aero_analysis::{
    FrameRate,
    finished::{Change, Finished, FinishedShot, LONGEST_FILM, read_finished},
    sheet::{Layout, Tile, contact_sheet},
    shots::ShotKind,
};
use aero_api::{
    ProjectSession, SessionError,
    ShotRole::{Build, Closing, Detail, Hero, Opening},
};
use aero_core::{
    ids::{ClipId, MediaId},
    model::{CreativeLook, TransitionKind},
    style::{
        Bars, ClipEffect, ClipMotion, SpeedRamp, TitleAnimation, TitleDecor, TitlePosition,
        TitleStyle,
    },
};
use aero_media::import::probe_facts;
use aero_planner::{Accents, Act, Light, Rhythm, Template, TitlePlan};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    sync::PoisonError,
};

type Jpeg = Result<Vec<u8>, String>;

/// The style made of the person's own films.
pub const OWN_STYLE: &str = "moj-styl";
/// Where a project keeps the film as the program or an AI left it.
const LEFT: &str = "taste";
const MOST_FILMS: usize = 30;
const MOST_WORDS: usize = 600;
/// Pictures on the sheet of one film.
const MOST_PICTURES: usize = 20;
/// Fewer cuts say nothing about how somebody cuts.
const FEWEST_SHOTS: usize = 3;

/// A film to learn from.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Model {
    id: u32,
    name: String,
    /// Which file it was, to know it again.
    file: String,
    facts: Finished,
    /// Hundredths of a beat per minute; 0 without a rhythm.
    #[serde(default)]
    bpm_x100: u32,
    /// Percent of the cuts that fall on a beat.
    #[serde(default)]
    on_beat: u32,
}

/// How often the person left, took away or added one thing.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Tally {
    kept: u32,
    gone: u32,
    added: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
struct Store {
    on: bool,
    /// An AI may see the sheets, too, not only the facts.
    pictures: bool,
    /// What the person says about their taste.
    words: String,
    /// Findings the person does not want to be used.
    off: BTreeSet<String>,
    films: Vec<Model>,
    /// By things such as `join:glitch`.
    changes: BTreeMap<String, Tally>,
    last: u32,
}

impl Default for Store {
    fn default() -> Self {
        Self {
            on: true,
            pictures: true,
            words: String::new(),
            off: BTreeSet::new(),
            films: Vec::new(),
            changes: BTreeMap::new(),
            last: 0,
        }
    }
}

/// One thing learnt.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "what", rename_all = "snake_case")]
pub enum Finding {
    /// Most shots last this long.
    Lengths {
        from_ms: u32,
        to_ms: u32,
    },
    /// How shots are joined, in percent of all cuts.
    Joins {
        hard: u32,
        blend: u32,
        black: u32,
        dash: u32,
        blend_ms: u32,
    },
    Begins {
        fade_ms: u32,
    },
    Ends {
        fade_ms: u32,
    },
    Bars {
        cinema: bool,
    },
    /// Camera moves the films use most.
    Moves {
        kinds: Vec<String>,
    },
    OnBeat {
        percent: u32,
    },
    Tempo {
        from: u32,
        to: u32,
    },
    /// The person takes this out: a kind such as `join` and its name.
    Avoids {
        kind: String,
        name: String,
        times: u32,
    },
    Likes {
        kind: String,
        name: String,
        times: u32,
    },
    Longer {
        times: u32,
    },
    Shorter {
        times: u32,
    },
}

impl Finding {
    fn id(&self) -> String {
        match self {
            Self::Lengths { .. } => "lengths".into(),
            Self::Joins { .. } => "joins".into(),
            Self::Begins { .. } => "begins".into(),
            Self::Ends { .. } => "ends".into(),
            Self::Bars { .. } => "bars".into(),
            Self::Moves { .. } => "moves".into(),
            Self::OnBeat { .. } => "on_beat".into(),
            Self::Tempo { .. } => "tempo".into(),
            Self::Avoids { kind, name, .. } => format!("avoids:{kind}:{name}"),
            Self::Likes { kind, name, .. } => format!("likes:{kind}:{name}"),
            Self::Longer { .. } => "longer".into(),
            Self::Shorter { .. } => "shorter".into(),
        }
    }

    /// For an AI.
    fn sentence(&self) -> String {
        let seconds = |ms: u32| format!("{}.{} s", ms / 1000, ms % 1000 / 100);
        match self {
            Self::Lengths { from_ms, to_ms } => format!(
                "Most of their shots last {} to {}; a shorter film may cut a little faster, but it should breathe the same way.",
                seconds(*from_ms),
                seconds(*to_ms)
            ),
            Self::Joins {
                hard,
                blend,
                black,
                dash,
                blend_ms,
            } => format!(
                "They join shots with {hard} % hard cuts, {blend} % soft blends (dissolve, about {}), {black} % through black and {dash} % quick zooms or whips over the cut.",
                seconds(*blend_ms)
            ),
            Self::Begins { fade_ms } => {
                format!("Their films come out of black ({}).", seconds(*fade_ms))
            }
            Self::Ends { fade_ms } => {
                format!("Their films end in black ({}).", seconds(*fade_ms))
            }
            Self::Bars { cinema } => format!(
                "They use black bars ({}).",
                if *cinema { "cinema" } else { "wide" }
            ),
            Self::Moves { kinds } => {
                format!("The camera moves they use most: {}.", kinds.join(", "))
            }
            Self::OnBeat { percent } => {
                format!("{percent} % of their cuts fall on a beat of the music.")
            }
            Self::Tempo { from, to } => {
                format!("Their music has {from} to {to} beats a minute.")
            }
            Self::Avoids { kind, name, times } => format!(
                "They took the {kind} `{name}` out {times} times: do not use it unless they ask for it."
            ),
            Self::Likes { kind, name, times } => {
                format!("They put in the {kind} `{name}` themselves {times} times.")
            }
            Self::Longer { times } => {
                format!("They made clips longer {times} times: keep shots longer than you would.")
            }
            Self::Shorter { times } => {
                format!("They made clips shorter {times} times: cut faster than you would.")
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TasteFinding {
    pub id: String,
    pub on: bool,
    #[serde(flatten)]
    pub finding: Finding,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TasteFilm {
    pub id: u32,
    pub name: String,
    pub ms: u32,
    pub shots: u32,
    pub picture: PathBuf,
}

/// What the app knows about the taste, for the screen.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TasteCard {
    pub on: bool,
    pub pictures: bool,
    pub words: String,
    pub films: Vec<TasteFilm>,
    pub findings: Vec<TasteFinding>,
}

/// What the person sets on the screen; nothing said stays as it is.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(default, deny_unknown_fields)]
pub struct TasteWish {
    pub on: Option<bool>,
    pub pictures: Option<bool>,
    pub words: Option<String>,
    /// A finding to use or not to use.
    pub finding: Option<(String, bool)>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TasteTrouble {
    /// Not a video this program can read.
    Unreadable,
    TooLong,
    /// It has no cuts, or they cannot be told from the movement.
    NoCuts,
    Known,
    TooMany,
    Disk,
}

/// What is worth remembering of one clip or title.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Piece {
    id: ClipId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    media: Option<MediaId>,
    frames: u32,
    things: BTreeSet<String>,
    /// An export already counted what the person kept here.
    #[serde(default)]
    counted: bool,
}

/// The film as the program or an AI left it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Left {
    pieces: Vec<Piece>,
    look: String,
}

/// The name a closed choice has in a project file. One that carries values is
/// drawn by hand.
fn word<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_else(|| "own".into())
}

fn choice<T: DeserializeOwned>(name: &str) -> Option<T> {
    serde_json::from_value(name.into()).ok()
}

/// The value that `percent` of all are not above; `None` without any.
fn at_percent(mut values: Vec<u32>, percent: usize) -> Option<u32> {
    values.sort_unstable();
    let last = values.len().checked_sub(1)?;
    values.get(last * percent / 100).copied()
}

fn share(part: usize, all: usize) -> u32 {
    u32::try_from((part * 200 + all) / (all * 2).max(1)).unwrap_or(100)
}

impl Left {
    pub fn of(session: &ProjectSession) -> Result<Self, SessionError> {
        let (film, _) = session.arrangement()?.without_edges(session.media_list());
        let mut pieces = Vec::new();
        for (i, clip) in film.clips.iter().enumerate() {
            let mut things = BTreeSet::new();
            if i > 0 {
                let join = match clip.transition_frames {
                    0 => "hard".to_owned(),
                    _ => word(&clip.transition_kind),
                };
                things.insert(format!("join:{join}"));
            }
            if clip.effect != ClipEffect::None {
                things.insert(format!("effect:{}", word(&clip.effect)));
            }
            if clip.motion != ClipMotion::None {
                things.insert(format!("motion:{}", word(&clip.motion)));
            }
            if clip.ramp != SpeedRamp::None {
                things.insert(format!("ramp:{}", word(&clip.ramp)));
            }
            pieces.push(Piece {
                id: clip.clip_id,
                media: Some(clip.media_id),
                frames: clip.frames,
                things,
                counted: false,
            });
        }
        for title in &film.titles {
            let mut things = BTreeSet::from([format!("title:{}", word(&title.design.style))]);
            if !title.design.font.is_empty() {
                things.insert(format!("font:{}", title.design.font));
            }
            pieces.push(Piece {
                id: title.clip_id,
                media: None,
                frames: 0,
                things,
                counted: false,
            });
        }
        Ok(Self {
            pieces,
            look: word(&film.look),
        })
    }

    fn known(session: &ProjectSession) -> Option<Self> {
        let left = session.ui_state().get(LEFT)?;
        serde_json::from_value(left.clone()).ok()
    }

    fn keep(&self, session: &mut ProjectSession) {
        let mut ui = session.ui_state().clone();
        if !ui.is_object() {
            ui = serde_json::json!({});
        }
        ui[LEFT] = serde_json::to_value(self).unwrap_or_default();
        session.set_ui_state(ui);
    }

    fn piece(&self, id: ClipId) -> Option<&Piece> {
        self.pieces.iter().find(|p| p.id == id)
    }
}

/// Note what the person did between `before` and `after`.
fn compare(changes: &mut BTreeMap<String, Tally>, before: &Left, after: &Left) {
    let mut count = |thing: &str, more: fn(&mut Tally)| {
        more(changes.entry(thing.to_owned()).or_default());
    };
    for piece in &after.pieces {
        let Some(old) = before.piece(piece.id) else {
            continue;
        };
        for thing in old.things.difference(&piece.things) {
            count(thing, |t| t.gone += 1);
        }
        for thing in piece.things.difference(&old.things) {
            count(thing, |t| t.added += 1);
        }
        // Cut in two, a clip is shorter without anybody wanting it short.
        let split = after
            .pieces
            .iter()
            .any(|p| p.media.is_some() && p.media == piece.media && before.piece(p.id).is_none());
        if u64::from(piece.frames) * 100 > u64::from(old.frames) * 115 {
            count("length:longer", |t| t.added += 1);
        } else if u64::from(piece.frames) * 115 < u64::from(old.frames) * 100 && !split {
            count("length:shorter", |t| t.added += 1);
        }
    }
    if before.look != after.look {
        count(&format!("look:{}", before.look), |t| t.gone += 1);
        count(&format!("look:{}", after.look), |t| t.added += 1);
    }
}

impl Store {
    fn shots(&self) -> impl Iterator<Item = &FinishedShot> {
        self.films.iter().flat_map(|f| &f.facts.shots)
    }

    /// Every cut of the films.
    fn cuts(&self) -> impl Iterator<Item = &FinishedShot> {
        self.films.iter().flat_map(|f| f.facts.shots.iter().skip(1))
    }

    fn of_films(&self) -> Vec<Finding> {
        let films = self.films.len();
        if films == 0 {
            return Vec::new();
        }
        let mut all = Vec::new();
        let lengths: Vec<u32> = self.shots().map(|s| s.ms).collect();
        if let (Some(from_ms), Some(to_ms)) =
            (at_percent(lengths.clone(), 20), at_percent(lengths, 80))
        {
            all.push(Finding::Lengths { from_ms, to_ms });
        }
        let cuts = self.cuts().count();
        if cuts > 0 {
            let part = |change| share(self.cuts().filter(|s| s.change == change).count(), cuts);
            let blends = self
                .cuts()
                .filter(|s| s.change == Change::Blend)
                .map(|s| s.change_ms)
                .collect();
            all.push(Finding::Joins {
                hard: part(Change::Hard),
                blend: part(Change::Blend),
                black: part(Change::Black),
                dash: part(Change::Dash),
                blend_ms: at_percent(blends, 50).unwrap_or(0),
            });
        }
        // What most of the films do.
        let usual = |values: Vec<u32>| {
            let most = values.len() * 2 > films;
            most.then(|| at_percent(values, 50)).flatten()
        };
        let of = |value: fn(&Finished) -> u32| -> Vec<u32> {
            self.films
                .iter()
                .map(|f| value(&f.facts))
                .filter(|v| *v > 0)
                .collect()
        };
        if let Some(fade_ms) = usual(of(|f| f.fade_in_ms)) {
            all.push(Finding::Begins { fade_ms });
        }
        if let Some(fade_ms) = usual(of(|f| f.fade_out_ms)) {
            all.push(Finding::Ends { fade_ms });
        }
        if let Some(bars) = usual(of(|f| u32::from(f.bars))) {
            // 2:1 hides 111 thousandths of the height, 2.39:1 256.
            all.push(Finding::Bars { cinema: bars > 180 });
        }
        let moves = self.moves();
        let known: usize = moves.iter().map(|(_, n)| n).sum();
        let kinds: Vec<String> = moves
            .iter()
            .take(3)
            .filter(|(_, n)| n * 100 >= known * 15)
            .map(|(kind, _)| kind.name().to_owned())
            .collect();
        if known >= FEWEST_SHOTS && !kinds.is_empty() {
            all.push(Finding::Moves { kinds });
        }
        let heard: Vec<&Model> = self.films.iter().filter(|f| f.bpm_x100 > 0).collect();
        if let Some(percent) = at_percent(heard.iter().map(|f| f.on_beat).collect(), 50)
            && percent >= 60
        {
            all.push(Finding::OnBeat { percent });
        }
        let tempos: Vec<u32> = heard.iter().map(|f| (f.bpm_x100 + 50) / 100).collect();
        if let (Some(from), Some(to)) = (at_percent(tempos.clone(), 20), at_percent(tempos, 80)) {
            all.push(Finding::Tempo { from, to });
        }
        all
    }

    /// Camera moves of the films, the most usual first.
    fn moves(&self) -> Vec<(ShotKind, usize)> {
        let mut all: Vec<(ShotKind, usize)> = Vec::new();
        for shot in self.shots() {
            if matches!(shot.kind, ShotKind::Restless | ShotKind::Unclear) {
                continue;
            }
            match all.iter_mut().find(|(kind, _)| *kind == shot.kind) {
                Some((_, n)) => *n += 1,
                None => all.push((shot.kind, 1)),
            }
        }
        all.sort_by_key(|(kind, n)| (std::cmp::Reverse(*n), kind.name()));
        all
    }

    fn of_changes(&self) -> Vec<Finding> {
        let mut all = Vec::new();
        for (thing, t) in &self.changes {
            let Some((kind, name)) = thing.split_once(':') else {
                continue;
            };
            if kind == "length" {
                continue;
            }
            let (kind, name) = (kind.to_owned(), name.to_owned());
            // A cut without anything is no thing to avoid or to like by name.
            if t.gone >= 3 && t.gone * 100 >= (t.gone + t.kept) * 60 && t.gone > t.added {
                all.push(Finding::Avoids {
                    kind,
                    name,
                    times: t.gone,
                });
            } else if t.added >= 3 && t.added > t.gone * 2 {
                all.push(Finding::Likes {
                    kind,
                    name,
                    times: t.added,
                });
            }
        }
        let times = |name: &str| self.changes.get(name).map_or(0, |t| t.added);
        let (longer, shorter) = (times("length:longer"), times("length:shorter"));
        if longer >= 5 && longer >= shorter * 2 {
            all.push(Finding::Longer { times: longer });
        } else if shorter >= 5 && shorter >= longer * 2 {
            all.push(Finding::Shorter { times: shorter });
        }
        all
    }

    fn findings(&self) -> Vec<Finding> {
        let mut all = self.of_films();
        all.extend(self.of_changes());
        all
    }

    /// What may be used.
    fn used(&self) -> Vec<Finding> {
        if !self.on {
            return Vec::new();
        }
        let mut all = self.findings();
        all.retain(|f| !self.off.contains(&f.id()));
        all
    }

    /// A style that cuts as the person's films do.
    fn style(&self) -> Option<Template> {
        if !self.on || self.films.is_empty() {
            return None;
        }
        let used = self.used();
        let find = |id: &str| used.iter().find(|f| f.id() == id);
        let (from, to) = match find("tempo") {
            // A composer needs some room.
            Some(Finding::Tempo { from, to }) => {
                let from = (*from).clamp(60, 140);
                (from, (*to).clamp(from + 12, 160))
            }
            _ => (84, 104),
        };
        let bpm = u32::midpoint(from, to);
        // The one shot that never ends belongs to that film, not to the style.
        let longest = at_percent(self.shots().map(|s| s.ms).collect(), 80).unwrap_or(u32::MAX);
        let beats = |ms: u32| {
            let ms = ms.min(longest);
            // Pairs of beats, so that cuts stay on the strong ones.
            let pairs = (u64::from(ms) * u64::from(bpm) + 60_000) / 120_000;
            u32::try_from(pairs * 2).unwrap_or(64).clamp(2, 64)
        };
        let runs = |films: &mut dyn Iterator<Item = &[FinishedShot]>| {
            let mut runs: Vec<Vec<u32>> = films
                .filter(|run| !run.is_empty())
                .map(|run| run.iter().map(|s| beats(s.ms)).collect())
                .collect();
            runs.truncate(16);
            runs
        };
        let (mut first, mut middle, mut last) = (Vec::new(), Vec::new(), Vec::new());
        let mut usual = vec![8];
        if find("lengths").is_some() {
            let shots = || self.films.iter().map(|f| f.facts.shots.as_slice());
            let ends = |s: &[_]| (s.len() / 4).clamp(1, 3);
            first = runs(&mut shots().map(|s| &s[..ends(s)]));
            last = runs(&mut shots().map(|s| &s[s.len() - ends(s)..]));
            middle = runs(&mut shots().flat_map(|s| s[ends(s)..s.len() - ends(s)].chunks(4)));
            let typical = at_percent(self.shots().map(|s| s.ms).collect(), 50).unwrap_or(6000);
            usual = vec![beats(typical).min(32)];
        }
        let (mut hard_cuts, mut transitions, mut blend_ms) =
            (40, vec![TransitionKind::Dissolve], None);
        if let Some(Finding::Joins {
            hard,
            blend,
            black,
            dash,
            blend_ms: long,
        }) = find("joins")
        {
            hard_cuts = *hard;
            // As many of each as they have, out of about six.
            let soft = (blend + black + dash).max(1);
            let times = |percent: u32| match percent {
                0 => 0,
                _ => (percent * 6 / soft).max(1) as usize,
            };
            transitions.clear();
            transitions.extend(vec![TransitionKind::Dissolve; times(*blend)]);
            transitions.extend(vec![TransitionKind::ZoomPunch; times(*dash)]);
            transitions.extend(vec![TransitionKind::FadeBlack; times(*black)]);
            if transitions.is_empty() {
                transitions.push(TransitionKind::Dissolve);
            }
            blend_ms = (*blend > 0).then(|| (*long).clamp(200, 3000));
        }
        let mut moves: Vec<ShotKind> = match find("moves") {
            Some(_) => self.moves().into_iter().map(|(kind, _)| kind).collect(),
            None => Vec::new(),
        };
        for kind in [
            ShotKind::Forward,
            ShotKind::PushIn,
            ShotKind::Still,
            ShotKind::PullOut,
            ShotKind::PanLeft,
            ShotKind::PanRight,
            ShotKind::Backward,
        ] {
            if !moves.contains(&kind) {
                moves.push(kind);
            }
        }
        let fade = |id: &str, otherwise| match find(id) {
            Some(Finding::Begins { fade_ms } | Finding::Ends { fade_ms }) => (*fade_ms).min(8000),
            _ => otherwise,
        };
        let speeds = self.shots().map(|s| s.speed).collect();
        let length = at_percent(self.films.iter().map(|f| f.facts.ms / 1000).collect(), 50);
        let act = |name: &str, share, phrases: &Vec<Vec<u32>>, roles: &[_], peak| Act {
            name: name.into(),
            share,
            beats: usual.clone(),
            rhythm: Rhythm::default(),
            phrases: phrases.clone(),
            roles: roles.to_vec(),
            moves: moves.clone(),
            hard_cuts,
            transitions: transitions.clone(),
            speeds: vec![100],
            enter_hard: false,
            peak,
            ramp: SpeedRamp::None,
            effect: ClipEffect::None,
            effect_once: false,
            breath: false,
            black_ms: 0,
            one_shot: false,
            jump_cut: false,
            light: Light::Any,
            lean: false,
        };
        Some(Template {
            id: OWN_STYLE.into(),
            name: "Môj štýl".into(),
            about: "Strihá ako filmy, ktoré máš za vzor.".into(),
            guide:
                "Cuts the way the person's own finished films do. Read the guide \"taste\" first."
                    .into(),
            tempo: (from, to),
            mood: match bpm {
                0..=84 => "calm",
                85..=108 => "warm",
                _ => "bright",
            }
            .into(),
            max_motion: at_percent(speeds, 90).unwrap_or(0).clamp(1400, 4000),
            in_order: false,
            acts: vec![
                act("opening", 18, &first, &[Opening], false),
                act("journey", 38, &middle, &[Build, Detail], false),
                act("peak", 26, &middle, &[Hero], true),
                act("closing", 18, &last, &[Closing], false),
            ],
            look: CreativeLook::NaturalPop,
            look_strength: 70,
            grain: 0,
            vignette: 0,
            bars: match find("bars") {
                Some(Finding::Bars { cinema: true }) => Bars::Cinema,
                Some(Finding::Bars { cinema: false }) => Bars::Wide,
                _ => Bars::None,
            },
            fade_in_ms: fade("begins", 400),
            fade_out_ms: fade("ends", 1000),
            still_motion: false,
            ramp_into_peak: false,
            flights: 0,
            rests: 0,
            contrast: 35,
            ring: false,
            accents: Accents::None,
            blend_ms,
            model_seconds: length.map(|s| s.clamp(10, 3600)),
            title: TitlePlan {
                style: TitleStyle::Elegant,
                position: TitlePosition::LowerLeft,
                animation: TitleAnimation::Own,
                decor: TitleDecor::None,
            },
        })
    }

    /// The template without what the person takes out and with what they add.
    fn suited(&self, mut template: Template) -> Template {
        let used = self.used();
        let avoids = |kind: &str, name: &str| {
            used.iter().any(
                |f| matches!(f, Finding::Avoids { kind: k, name: n, .. } if k == kind && n == name),
            )
        };
        let avoids_any = |kind: &str| {
            used.iter()
                .any(|f| matches!(f, Finding::Avoids { kind: k, .. } if k == kind))
        };
        let likes = |kind: &str| -> Vec<&str> {
            used.iter()
                .filter_map(|f| match f {
                    Finding::Likes { kind: k, name, .. } if k == kind => Some(name.as_str()),
                    _ => None,
                })
                .collect()
        };
        let liked = likes("join");
        for act in &mut template.acts {
            let some = !act.transitions.is_empty();
            act.transitions.retain(|k| !avoids("join", &word(k)));
            if act.transitions.is_empty() && some {
                if avoids("join", "dissolve") {
                    act.hard_cuts = 100;
                } else {
                    act.transitions.push(TransitionKind::Dissolve);
                }
            }
            if act.hard_cuts < 100 {
                for kind in liked.iter().filter_map(|name| choice(name)) {
                    if !act.transitions.contains(&kind) {
                        act.transitions.push(kind);
                    }
                }
            }
            if liked.contains(&"hard") {
                act.hard_cuts = (act.hard_cuts + 25).min(100);
            } else if avoids("join", "hard") && !act.transitions.is_empty() {
                act.hard_cuts = act.hard_cuts.saturating_sub(25);
            }
            if avoids("effect", &word(&act.effect)) {
                act.effect = ClipEffect::None;
            }
            if avoids("ramp", &word(&act.ramp)) {
                act.ramp = SpeedRamp::None;
            }
        }
        if avoids_any("ramp") {
            template.flights = 0;
            template.ramp_into_peak = false;
        }
        if avoids_any("motion") {
            template.still_motion = false;
        }
        if avoids("look", &word(&template.look)) {
            template.look = CreativeLook::NaturalPop;
        }
        if let Some(style) = likes("title").first().and_then(|name| choice(name)) {
            template.title.style = style;
        }
        let percent = used.iter().find_map(|f| match f {
            Finding::Longer { .. } => Some(130),
            Finding::Shorter { .. } => Some(75),
            _ => None,
        });
        if let Some(percent) = percent {
            for act in &mut template.acts {
                for beats in &mut act.beats {
                    *beats = (*beats * percent / 100).clamp(1, 32);
                }
                for beats in act.phrases.iter_mut().flatten() {
                    *beats = (*beats * percent / 100).clamp(1, 64);
                }
            }
        }
        template
    }

    fn card(&self, folder: &Path) -> TasteCard {
        TasteCard {
            on: self.on,
            pictures: self.pictures,
            words: self.words.clone(),
            films: self
                .films
                .iter()
                .map(|f| TasteFilm {
                    id: f.id,
                    name: f.name.clone(),
                    ms: f.facts.ms,
                    shots: u32::try_from(f.facts.shots.len()).unwrap_or(u32::MAX),
                    picture: folder.join(picture_name(f.id)),
                })
                .collect(),
            findings: self
                .findings()
                .into_iter()
                .map(|finding| {
                    let id = finding.id();
                    TasteFinding {
                        on: !self.off.contains(&id),
                        id,
                        finding,
                    }
                })
                .collect(),
        }
    }

    fn guide(&self) -> Option<String> {
        let used = self.used();
        let words = self.words.trim();
        if !self.on || used.is_empty() && words.is_empty() {
            return None;
        }
        let mut text = String::from(
            "# The person's taste\n\nLearnt from films they finished and from what they changed in films made here. It is how they like it when they say nothing else: what they ask for now comes first, and the footage may need something different. Do not copy it cut by cut, make a film they would have been proud to cut themselves.\n",
        );
        if !words.is_empty() {
            text.push_str("\nThey say about it themselves: \"");
            text.push_str(words);
            text.push_str("\"\n");
        }
        if !used.is_empty() {
            text.push('\n');
            for finding in &used {
                text.push_str("- ");
                text.push_str(&finding.sentence());
                text.push('\n');
            }
        }
        if !self.films.is_empty() {
            text.push_str("\nHow their films go, shot by shot (seconds, how the shot comes in, camera move):\n");
            for (i, film) in self.films.iter().enumerate().take(4) {
                text.push_str(&format!("- film {}, {} s:", i + 1, film.facts.ms / 1000));
                for shot in film.facts.shots.iter().take(40) {
                    let change = match shot.change {
                        Change::Hard => "",
                        Change::Blend => " blend",
                        Change::Black => " black",
                        Change::Dash => " dash",
                    };
                    let (whole, tenth) = (shot.ms / 1000, shot.ms % 1000 / 100);
                    text.push_str(&format!(" {whole}.{tenth}{change} {},", shot.kind.name()));
                }
                text.pop();
                text.push('\n');
            }
            text.push_str(&format!(
                "\nThe template `{OWN_STYLE}` cuts like this. Use it unless the footage or the wish asks for something else; other templates already leave out what they do not like.\n"
            ));
        }
        Some(text)
    }
}

/// One picture of every shot, for an AI.
fn sheet_name(id: u32) -> String {
    format!("film-{id}.jpg")
}

/// One picture of the film, for the person.
fn picture_name(id: u32) -> String {
    format!("film-{id}-one.jpg")
}

impl Studio {
    fn taste_file(&self) -> PathBuf {
        self.places().taste.join("taste.json")
    }

    fn taste(&self) -> Store {
        std::fs::read(self.taste_file())
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Change what is known, one at a time.
    fn change_taste<T>(&self, change: impl FnOnce(&mut Store) -> T) -> Result<T, TasteTrouble> {
        let _one = self.taste.lock().unwrap_or_else(PoisonError::into_inner);
        let mut store = self.taste();
        let answer = change(&mut store);
        let save = || -> std::io::Result<()> {
            let folder = &self.places().taste;
            std::fs::create_dir_all(folder)?;
            let part = folder.join("taste.part");
            std::fs::write(&part, serde_json::to_vec_pretty(&store)?)?;
            std::fs::rename(part, self.taste_file())
        };
        save().map_err(|_| TasteTrouble::Disk)?;
        Ok(answer)
    }

    pub fn taste_card(&self) -> TasteCard {
        self.taste().card(&self.places().taste)
    }

    /// Watch a finished film and remember how it is cut. The file is only read.
    pub fn learn_from(&self, film: &Path) -> Result<TasteCard, TasteTrouble> {
        let file = file_fingerprint(film);
        let known = self.taste();
        if known.films.iter().any(|f| f.file == file) {
            return Err(TasteTrouble::Known);
        }
        if known.films.len() >= MOST_FILMS {
            return Err(TasteTrouble::TooMany);
        }
        let about = probe_facts(film).map_err(|_| TasteTrouble::Unreadable)?;
        let rate = u32::try_from(about.frame_rate.num)
            .ok()
            .zip(u32::try_from(about.frame_rate.den).ok())
            .and_then(|(num, den)| FrameRate::new(num, den))
            .ok_or(TasteTrouble::Unreadable)?;
        let longest = rate.frames_for_seconds(LONGEST_FILM);
        if about.frame_count > longest {
            return Err(TasteTrouble::TooLong);
        }
        let facts =
            read_finished(film, rate, self.ffmpeg()).map_err(|_| TasteTrouble::Unreadable)?;
        if facts.shots.len() < FEWEST_SHOTS {
            return Err(TasteTrouble::NoCuts);
        }
        let rhythm = self.rhythm_of(film);
        let on_beat = rhythm.as_ref().map_or(0, |r| on_beat(&facts, &r.beats_ms));
        let [sheet, picture] = self.film_pictures(film, rate, &facts);
        let name = film
            .file_stem()
            .map(|n| n.to_string_lossy().chars().take(120).collect())
            .unwrap_or_default();
        let folder = self.places().taste.clone();
        self.change_taste(|store| {
            store.last += 1;
            let id = store.last;
            // Without its pictures a film still teaches.
            let _ = std::fs::create_dir_all(&folder);
            for (name, jpeg) in [(sheet_name(id), &sheet), (picture_name(id), &picture)] {
                if let Ok(jpeg) = jpeg {
                    let _ = std::fs::write(folder.join(name), jpeg);
                }
            }
            store.films.push(Model {
                id,
                name,
                file,
                facts,
                bpm_x100: rhythm.map_or(0, |r| r.bpm_x100),
                on_beat,
            });
            store.card(&folder)
        })
    }

    /// One picture from the middle of every shot, and one of the film.
    fn film_pictures(&self, film: &Path, rate: FrameRate, facts: &Finished) -> [Jpeg; 2] {
        let middle = |shot: &FinishedShot, label: String| {
            let ms = u64::from(shot.from_ms + shot.ms / 2);
            Tile {
                video: film.to_path_buf(),
                frame: ms * u64::from(rate.num) / (1000 * u64::from(rate.den)),
                rate,
                label,
            }
        };
        let every = facts.shots.len().div_ceil(MOST_PICTURES);
        let shots = facts.shots.iter().step_by(every);
        let tiles: Vec<Tile> = shots
            .map(|s| middle(s, format!("{}S {}", s.from_ms / 1000, s.kind.name())))
            .collect();
        let sheet = |tiles: &[Tile], tile_width| {
            let layout = Layout {
                columns: 5,
                tile_width,
                grid: false,
            };
            contact_sheet(tiles, layout, self.ffmpeg()).map(|s| s.jpeg)
        };
        let first = middle(&facts.shots[0], String::new());
        [sheet(&tiles, 256), sheet(&[first], 480)]
    }

    pub fn set_taste(&self, wish: TasteWish) -> Result<TasteCard, TasteTrouble> {
        let folder = self.places().taste.clone();
        self.change_taste(|store| {
            store.on = wish.on.unwrap_or(store.on);
            store.pictures = wish.pictures.unwrap_or(store.pictures);
            if let Some(words) = wish.words {
                store.words = words
                    .chars()
                    .map(|c| if c.is_control() { ' ' } else { c })
                    .take(MOST_WORDS)
                    .collect();
            }
            match wish.finding {
                Some((id, true)) => {
                    store.off.remove(&id);
                }
                Some((id, false)) if store.findings().iter().any(|f| f.id() == id) => {
                    store.off.insert(id);
                }
                _ => {}
            }
            store.card(&folder)
        })
    }

    /// Forget one film, or everything that was learnt.
    pub fn forget_taste(&self, film: Option<u32>) -> Result<TasteCard, TasteTrouble> {
        let folder = self.places().taste.clone();
        self.change_taste(|store| {
            let gone = |f: &Model| film.is_none_or(|id| f.id == id);
            for model in store.films.iter().filter(|f| gone(f)) {
                let _ = std::fs::remove_file(folder.join(sheet_name(model.id)));
                let _ = std::fs::remove_file(folder.join(picture_name(model.id)));
            }
            store.films.retain(|f| !gone(f));
            if film.is_none() {
                *store = Store {
                    on: store.on,
                    pictures: store.pictures,
                    // Numbers are not used again, a picture may still be shown.
                    last: store.last,
                    ..Store::default()
                };
            }
            store.card(&folder)
        })
    }

    /// The style made of the person's films, when there are any.
    pub(crate) fn own_style(&self) -> Option<Template> {
        self.taste().style()
    }

    /// The template as this person would like it.
    pub fn to_taste(&self, template: Template) -> Template {
        self.taste().suited(template)
    }

    /// What an AI should know of the taste, and pictures of the films. `None`
    /// when nothing is known or the person does not want it used.
    pub fn taste_guide(&self) -> Option<(String, Option<Vec<u8>>)> {
        let store = self.taste();
        let text = store.guide()?;
        let sheet = store
            .films
            .first()
            .filter(|_| store.pictures)
            .map(|f| self.places().taste.join(sheet_name(f.id)))
            .and_then(|path| std::fs::read(path).ok());
        let text = match sheet {
            Some(_) => {
                format!("{text}\nThe pictures are film 1, one from the middle of each shot.\n")
            }
            None => text,
        };
        Some((text, sheet))
    }

    pub fn has_taste(&self) -> bool {
        self.taste().guide().is_some()
    }

    /// The program or an AI changed the film from `before`: what the person had
    /// changed until then is noted, and the film is remembered as it is now.
    pub fn film_was_left(&self, before: &Left, session: &mut ProjectSession) {
        let store = self.taste();
        let known = Left::known(session);
        if !store.on {
            return;
        }
        if let Some(known) = &known
            && known != before
        {
            let mut changes = BTreeMap::new();
            compare(&mut changes, known, before);
            self.note(&changes);
        }
        let Ok(mut now) = Left::of(session) else {
            return;
        };
        for piece in &mut now.pieces {
            piece.counted = known
                .as_ref()
                .and_then(|k| k.piece(piece.id))
                .is_some_and(|p| p.counted);
        }
        now.keep(session);
    }

    /// The person exports the film, so it is as they want it. Returns whether
    /// the project has something new to save.
    pub fn film_is_good(&self, session: &mut ProjectSession) -> bool {
        let Some(known) = Left::known(session).filter(|_| self.taste().on) else {
            return false;
        };
        let Ok(mut now) = Left::of(session) else {
            return false;
        };
        let mut changes = BTreeMap::new();
        compare(&mut changes, &known, &now);
        for piece in &mut now.pieces {
            let old = known.piece(piece.id);
            if !old.is_some_and(|p| p.counted) {
                for thing in old
                    .into_iter()
                    .flat_map(|p| p.things.intersection(&piece.things))
                {
                    changes.entry(thing.clone()).or_default().kept += 1;
                }
            }
            piece.counted = true;
        }
        if now == known {
            return false;
        }
        self.note(&changes);
        now.keep(session);
        true
    }

    fn note(&self, changes: &BTreeMap<String, Tally>) {
        if changes.is_empty() {
            return;
        }
        // A film is worth more than what can be learnt from it.
        let _ = self.change_taste(|store| {
            for (thing, more) in changes {
                let tally = store.changes.entry(thing.clone()).or_default();
                tally.kept = tally.kept.saturating_add(more.kept);
                tally.gone = tally.gone.saturating_add(more.gone);
                tally.added = tally.added.saturating_add(more.added);
            }
        });
    }
}

/// Percent of the cuts that fall on a beat. The middle of a blend counts.
fn on_beat(facts: &Finished, beats_ms: &[u32]) -> u32 {
    let cuts: Vec<u32> = facts.shots.iter().skip(1).map(|s| s.from_ms).collect();
    let near = |cut: &&u32| {
        let next = beats_ms.partition_point(|b| b < cut);
        [next.checked_sub(1), Some(next)]
            .into_iter()
            .flatten()
            .filter_map(|i| beats_ms.get(i))
            .any(|b| b.abs_diff(**cut) <= 90)
    };
    share(cuts.iter().filter(near).count(), cuts.len().max(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn film(id: u32, shots: &[(u32, Change)]) -> Model {
        let mut from_ms = 0;
        let shots = shots
            .iter()
            .map(|(ms, change)| {
                let shot = FinishedShot {
                    from_ms,
                    ms: *ms,
                    change: *change,
                    change_ms: if *change == Change::Blend { 1000 } else { 0 },
                    kind: ShotKind::Forward,
                    speed: 600,
                    light: 110,
                    warmth: 0,
                    colour: 10,
                };
                from_ms += ms;
                shot
            })
            .collect();
        Model {
            id,
            name: format!("Film {id}"),
            file: format!("{id}"),
            facts: Finished {
                ms: from_ms,
                shots,
                fade_in_ms: 0,
                fade_out_ms: 2400,
                bars: 0,
            },
            bpm_x100: 9000,
            on_beat: 70,
        }
    }

    fn calm() -> Store {
        use Change::{Blend, Dash, Hard};
        let one = [
            (26_000, Hard),
            (10_000, Hard),
            (14_000, Dash),
            (12_000, Blend),
            (14_000, Blend),
            (8_000, Blend),
            (17_000, Blend),
            (20_000, Blend),
        ];
        Store {
            films: vec![film(1, &one), film(2, &one[2..])],
            last: 2,
            ..Store::default()
        }
    }

    fn done(changes: &[(&str, u32, u32, u32)]) -> Store {
        Store {
            changes: changes
                .iter()
                .map(|(thing, kept, gone, added)| {
                    let (kept, gone, added) = (*kept, *gone, *added);
                    ((*thing).to_owned(), Tally { kept, gone, added })
                })
                .collect(),
            ..Store::default()
        }
    }

    #[test]
    fn a_style_follows_the_films_it_was_learnt_from() {
        let store = calm();
        let style = store.style().expect("a style");
        style.check().expect("a sound template");
        assert!(style.acts.iter().all(|a| a.hard_cuts < 20), "{style:?}");
        assert!(
            style.acts[0]
                .transitions
                .contains(&TransitionKind::ZoomPunch)
        );
        assert_eq!(style.blend_ms, Some(1000));
        assert_eq!(style.fade_out_ms, 2400);
        // At 96 beats a minute 10 seconds are 16 beats. The one shot of 26
        // seconds counts as the long ones usually are, 17 seconds.
        assert_eq!(style.acts[0].phrases[0], [28, 16]);
        let ids: Vec<String> = store.findings().iter().map(Finding::id).collect();
        for id in ["lengths", "joins", "ends", "moves", "on_beat", "tempo"] {
            assert!(ids.iter().any(|i| i == id), "{ids:?}");
        }
        let guide = store.guide().expect("a guide");
        assert!(guide.contains("film 1, 121 s: 26.0 forward, 10.0 forward, 14.0 dash"));
        assert!(!guide.contains("Film 1"), "names stay here");
    }

    #[test]
    fn what_is_switched_off_is_not_used() {
        let mut store = calm();
        store.off.extend(["lengths".to_owned(), "joins".to_owned()]);
        let style = store.style().expect("a style");
        style.check().expect("a sound template");
        assert!(style.acts.iter().all(|a| a.phrases.is_empty()));
        assert!(!store.guide().expect("a guide").contains("soft blends"));
        store.on = false;
        assert_eq!(store.style(), None);
        assert_eq!(store.guide(), None);
    }

    #[test]
    fn what_the_person_takes_out_does_not_come_back() {
        let store = done(&[
            ("join:zoomblend", 0, 4, 0),
            ("join:dissolve", 9, 2, 3),
            ("effect:dream", 1, 2, 0),
            ("join:hard", 0, 0, 6),
            ("length:longer", 0, 0, 7),
            ("length:shorter", 0, 0, 2),
        ]);
        let found: Vec<String> = store.findings().iter().map(Finding::id).collect();
        assert_eq!(
            found,
            ["likes:join:hard", "avoids:join:zoomblend", "longer"]
        );
        for template in Template::bundled() {
            let suited = store.suited(template.clone());
            suited.check().expect("a sound template");
            for (act, was) in suited.acts.iter().zip(&template.acts) {
                assert!(!act.transitions.contains(&TransitionKind::ZoomBlend));
                assert!(act.hard_cuts >= was.hard_cuts);
                assert!(act.beats.iter().sum::<u32>() >= was.beats.iter().sum());
            }
        }
        // Nobody has to have a taste.
        let template = Template::bundled().remove(0);
        assert_eq!(Store::default().suited(template.clone()), template);
    }

    #[test]
    fn a_template_may_lose_every_transition() {
        let kinds = TransitionKind::ALL.map(|k| (format!("join:{}", word(&k)), 0, 5, 0));
        let all: Vec<_> = kinds
            .iter()
            .map(|(k, a, b, c)| (k.as_str(), *a, *b, *c))
            .collect();
        for template in Template::bundled() {
            let suited = done(&all).suited(template);
            suited.check().expect("a sound template");
            assert!(suited.acts.iter().all(|a| a.hard_cuts == 100));
        }
    }

    #[test]
    fn changes_are_told_from_what_was_left() {
        let piece = |id: u64, media: u64, frames, things: &[&str]| Piece {
            id: ClipId(id),
            media: Some(MediaId(media)),
            frames,
            things: things.iter().map(|t| (*t).to_owned()).collect(),
            counted: false,
        };
        let film = |pieces, look: &str| Left {
            pieces,
            look: look.into(),
        };
        let before = film(
            vec![
                piece(1, 1, 100, &[]),
                piece(2, 2, 100, &["join:glitch", "effect:dream"]),
                piece(3, 3, 100, &["join:hard"]),
            ],
            "moody",
        );
        let after = film(
            vec![
                piece(1, 1, 150, &[]),
                piece(2, 2, 100, &["join:hard", "effect:dream"]),
                piece(3, 3, 40, &["join:hard"]),
                // The other part of the third clip.
                piece(4, 3, 60, &["join:hard"]),
            ],
            "vivid",
        );
        let mut changes = BTreeMap::new();
        compare(&mut changes, &before, &after);
        let told: Vec<(&str, u32, u32)> = changes
            .iter()
            .map(|(k, t)| (k.as_str(), t.gone, t.added))
            .collect();
        assert_eq!(
            told,
            [
                ("join:glitch", 1, 0),
                ("join:hard", 0, 1),
                ("length:longer", 0, 1),
                ("look:moody", 1, 0),
                ("look:vivid", 0, 1),
            ]
        );
    }

    #[test]
    fn cuts_near_a_beat_are_on_it() {
        let film = film(
            1,
            &[
                (2000, Change::Hard),
                (1050, Change::Hard),
                (700, Change::Hard),
            ],
        );
        assert_eq!(on_beat(&film.facts, &[0, 1000, 2000, 3000, 4000]), 100);
        assert_eq!(on_beat(&film.facts, &[1400, 2000, 3500]), 50);
        assert_eq!(on_beat(&film.facts, &[]), 0);
    }
}

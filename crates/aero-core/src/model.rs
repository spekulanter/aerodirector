//! Editable timeline model and the Registry view it validates against.
//!
//! `Project` is the whole editable state (PROJECT_FORMAT "Editable" domain);
//! its canonical serialization is the snapshot. `MediaRegistry` is the
//! project-global, non-undoable Registry domain (ADR 0032): Commands read it
//! for validation but never mutate it, so it is not part of the snapshot.

use crate::source::{ExactTime, SourceMap, SourceMapError, SrcRange};
use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::graphic::Graphic;
use crate::ids::{ClipId, MediaId, ProjectId, TrackId};
use crate::sound::{MusicShape, Sound};
use crate::style::{
    ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleDesign, is_default, is_title_text,
};
use crate::time::{
    FrameRate, MAX_SEQUENCE_FLICKS, Rational32, SampleRate, SeqRange, SeqTime, SrcTime,
};

/// Audio item boundaries are 48 kHz sample multiples (14,700 flicks).
pub const AUDIO_GRID: SampleRate = SampleRate::Hz48000;

/// One project-wide creative look applied to the whole programme at render time.
/// Every variant maps to a fixed renderer filter; callers cannot supply filter text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum CreativeLook {
    /// No grading: the footage is rendered as shot.
    #[default]
    None,
    /// Slightly warmer, a little more contrast and colour.
    WarmCinematic,
    /// Clean, a touch more contrast and colour.
    NaturalPop,
    /// Strong colour and contrast for bright aerial footage.
    Vivid,
    /// Teal shadows, warm highlights.
    CoolTeal,
    /// Orange land and skin against teal water, sky and shadows.
    OrangeTeal,
    /// Low warm light: golden tones.
    GoldenHour,
    /// Darker, contrasty and desaturated.
    Moody,
    /// Lifted blacks and softer colour, like aged film.
    Faded,
    /// Black and white with a little contrast.
    BlackWhite,
}

impl CreativeLook {
    /// Every look, for tests and pickers.
    pub const ALL: [Self; 10] = [
        Self::None,
        Self::WarmCinematic,
        Self::NaturalPop,
        Self::Vivid,
        Self::CoolTeal,
        Self::OrangeTeal,
        Self::GoldenHour,
        Self::Moody,
        Self::Faded,
        Self::BlackWhite,
    ];

    /// Fixed FFmpeg video filter chain for this look, or `None` for no grading.
    pub const fn video_filter(self) -> Option<&'static str> {
        match self {
            Self::None => None,
            Self::WarmCinematic => Some(
                "eq=contrast=1.06:saturation=1.12,colorbalance=rs=0.03:bs=-0.04:rm=0.02:bm=-0.03",
            ),
            Self::NaturalPop => Some("eq=contrast=1.04:saturation=1.08"),
            Self::Vivid => Some("eq=contrast=1.1:saturation=1.35"),
            Self::CoolTeal => Some(
                "colorbalance=rs=-0.05:bs=0.06:rm=-0.02:bm=0.03:rh=0.04:bh=-0.04,eq=contrast=1.08:saturation=1.1",
            ),
            Self::OrangeTeal => Some(
                "colorbalance=rs=-0.06:bs=0.06:rm=0.02:bm=-0.01:rh=0.06:bh=-0.05,eq=contrast=1.1:saturation=1.15",
            ),
            Self::GoldenHour => Some(
                "colorbalance=rs=0.05:gs=0.01:bs=-0.06:rm=0.05:bm=-0.05:rh=0.06:bh=-0.06,eq=contrast=1.05:saturation=1.15:brightness=0.02",
            ),
            Self::Moody => Some("eq=contrast=1.15:saturation=0.8:brightness=-0.03:gamma=0.95"),
            Self::Faded => {
                Some("eq=contrast=0.92:saturation=0.9:brightness=0.03,colorbalance=rs=0.02:bs=0.02")
            }
            Self::BlackWhite => Some("hue=s=0,eq=contrast=1.12"),
        }
    }
}

pub fn is_default_look(value: &CreativeLook) -> bool {
    *value == CreativeLook::None
}

/// Per-clip transition style. Every variant maps to a fixed renderer filter name.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum TransitionKind {
    #[default]
    Fade,
    WipeLeft,
    WipeRight,
    WipeUp,
    WipeDown,
    SlideLeft,
    SlideRight,
    SlideUp,
    SlideDown,
    FadeBlack,
    FadeWhite,
    Dissolve,
    CircleOpen,
    CircleClose,
    Radial,
    ZoomIn,
    Pixelize,
    SmoothLeft,
    SmoothRight,
    /// The camera is thrown to the side and lands in the next clip.
    WhipLeft,
    WhipRight,
    WhipUp,
    WhipDown,
    /// Rushes into the picture and out of the next one, with motion blur.
    ZoomThrough,
    /// The same with a turn.
    Spin,
    /// Loses focus and finds it in the next clip.
    Blur,
    /// Warm light burns over the cut.
    LightLeak,
    /// Torn stripes and split colours.
    Glitch,
    /// Rushes into the picture and lands in the next one with a bounce.
    BeatZoom,
    /// The next clip grows out of the middle of the picture.
    Portal,
    /// Both pictures come closer while one melts into the other.
    ZoomBlend,
    /// A violent rush into the picture, a hard cut, and the next one comes to
    /// rest. Over in a third of a second.
    ZoomPunch,
    /// The next clip appears small and round in the middle, as in a lens, and
    /// opens until it fills the picture. The clip before stays as it is.
    Lens,
    /// The other way round: this clip closes into a round hole in the middle of
    /// the next one, as in a lens that the camera leaves backwards.
    LensClose,
    /// The picture turns into its negative and the next one comes out of it.
    Negative,
    /// Five upright strips slide away one after the other.
    Slices,
    /// The next clip is a sheet of paper with a torn edge that covers this one.
    TornPaper,
    /// Flies through a cloud into the next clip.
    Mist,
    /// A flash, and this clip is a photograph that falls out of the next one.
    Snapshot,
}

impl TransitionKind {
    /// Every transition, for tests and pickers.
    pub const ALL: [Self; 39] = [
        Self::Fade,
        Self::WipeLeft,
        Self::WipeRight,
        Self::WipeUp,
        Self::WipeDown,
        Self::SlideLeft,
        Self::SlideRight,
        Self::SlideUp,
        Self::SlideDown,
        Self::FadeBlack,
        Self::FadeWhite,
        Self::Dissolve,
        Self::CircleOpen,
        Self::CircleClose,
        Self::Radial,
        Self::ZoomIn,
        Self::Pixelize,
        Self::SmoothLeft,
        Self::SmoothRight,
        Self::WhipLeft,
        Self::WhipRight,
        Self::WhipUp,
        Self::WhipDown,
        Self::ZoomThrough,
        Self::Spin,
        Self::Blur,
        Self::LightLeak,
        Self::Glitch,
        Self::BeatZoom,
        Self::Portal,
        Self::ZoomBlend,
        Self::ZoomPunch,
        Self::Lens,
        Self::LensClose,
        Self::Negative,
        Self::Slices,
        Self::TornPaper,
        Self::Mist,
        Self::Snapshot,
    ];

    /// How far into a transition the eye sees the change, in percent. A
    /// transition that starts this much before a beat changes the picture on it.
    pub const fn change_pct(self) -> u64 {
        match self {
            Self::BeatZoom | Self::ZoomPunch => 40,
            // The next clip only begins to show here.
            Self::Portal | Self::Lens => 60,
            // Most of the old picture is gone early.
            Self::LensClose => 30,
            // The flash is what the eye sees.
            Self::Snapshot => 0,
            _ => 50,
        }
    }

    /// One picture softly becomes the other and nothing else happens.
    pub const fn is_blend(self) -> bool {
        matches!(self, Self::Fade | Self::Dissolve | Self::FadeBlack)
    }

    /// The longest that still looks right, in milliseconds.
    pub const fn longest_ms(self) -> u64 {
        match self {
            Self::ZoomPunch => 340,
            Self::Negative => 700,
            Self::Lens | Self::LensClose => 1400,
            _ => 2000,
        }
    }

    /// How long it needs to be seen for what it is, in milliseconds. The others
    /// are as long as a beat.
    pub const fn natural_ms(self) -> Option<u64> {
        match self {
            Self::Mist => Some(1400),
            Self::Snapshot => Some(900),
            Self::TornPaper => Some(800),
            Self::Slices => Some(700),
            Self::Negative => Some(500),
            _ => None,
        }
    }

    /// Fixed FFmpeg `xfade` filter name; callers cannot supply arbitrary text.
    /// `None` when the renderer builds the transition itself.
    pub const fn xfade_name(self) -> Option<&'static str> {
        Some(match self {
            // FFmpeg's own "dissolve" swaps single pixels at random, which looks
            // like noise. Editors mean a soft blend.
            Self::Fade | Self::Dissolve => "fade",
            Self::WipeLeft => "wipeleft",
            Self::WipeRight => "wiperight",
            Self::WipeUp => "wipeup",
            Self::WipeDown => "wipedown",
            Self::SlideLeft => "slideleft",
            Self::SlideRight => "slideright",
            Self::SlideUp => "slideup",
            Self::SlideDown => "slidedown",
            Self::FadeBlack => "fadeblack",
            Self::FadeWhite => "fadewhite",
            Self::CircleOpen => "circleopen",
            Self::CircleClose => "circleclose",
            Self::Radial => "radial",
            Self::ZoomIn => "zoomin",
            Self::Pixelize => "pixelize",
            Self::SmoothLeft => "smoothleft",
            Self::SmoothRight => "smoothright",
            Self::WhipLeft
            | Self::WhipRight
            | Self::WhipUp
            | Self::WhipDown
            | Self::ZoomThrough
            | Self::Spin
            | Self::Blur
            | Self::LightLeak
            | Self::Glitch
            | Self::BeatZoom
            | Self::Portal
            | Self::ZoomBlend
            | Self::ZoomPunch
            | Self::Lens
            | Self::LensClose
            | Self::Negative
            | Self::Slices
            | Self::TornPaper
            | Self::Mist
            | Self::Snapshot => return None,
        })
    }
}

pub fn is_default_transition_kind(value: &TransitionKind) -> bool {
    *value == TransitionKind::Fade
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackKind {
    Video,
    Audio,
    Title,
}

/// What a timeline item shows.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ClipContent {
    /// Source map is relative to local clip zero, independent of placement.
    Media { media: MediaId, source: SourceMap },
    /// A title on a title track.
    Title {
        text: String,
        #[serde(default, skip_serializing_if = "is_default")]
        design: TitleDesign,
    },
}

impl ClipContent {
    /// A title with the default design.
    pub fn title(text: impl Into<String>) -> Self {
        Self::Title {
            text: text.into(),
            design: TitleDesign::default(),
        }
    }
}

/// A timeline item with a half-open sequence range.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Clip {
    pub id: ClipId,
    pub seq: SeqRange,
    pub content: ClipContent,
    /// Protected clips are never changed by automatic edits. Absent in
    /// serialized form means `true` (legacy v1 clips were all human-made), so
    /// an unprotected (generated) clip always serializes `"protected":false`.
    #[serde(default = "default_protected")]
    #[serde(skip_serializing_if = "is_true")]
    pub protected: bool,
    /// Muted clips produce no audio in preview and export. Absent means unmuted.
    #[serde(default)]
    #[serde(skip_serializing_if = "is_false")]
    pub muted: bool,

    /// Audio gain in dB (0.0 = unity, -6.0 = half amplitude, +6.0 = double).
    /// Default 0.0 (no change). Range: -60.0 to +12.0 dB.
    /// Only applies when clip's media has audio and AudioMode::SourceAudio.
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_db")]
    pub audio_gain_db: f64,

    /// Fade-in duration in sequence time (0 = no fade).
    /// Default SeqTime::ZERO. Applied at clip start.
    /// Must be grid-aligned to AUDIO_GRID (14,700 flicks = 1 sample at 48kHz).
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_time")]
    pub audio_fade_in: SeqTime,

    /// Fade-out duration in sequence time (0 = no fade).
    /// Default SeqTime::ZERO. Applied at clip end.
    /// Must be grid-aligned to AUDIO_GRID (14,700 flicks = 1 sample at 48kHz).
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_time")]
    pub audio_fade_out: SeqTime,

    /// Transition duration in frames (0 = hard cut from previous clip).
    /// The transition runs over the first frames of this clip while the
    /// previous clip plays on past its own end (or holds its last frame when
    /// its source has no more). The film is therefore exactly as long as the
    /// timeline and every later cut stays where it was placed.
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_u64")]
    pub transition_in_frames: u64,

    /// Fixed transition style. Only applies when transition_in_frames > 0.
    #[serde(default)]
    #[serde(skip_serializing_if = "is_default_transition_kind")]
    pub transition_kind: TransitionKind,

    /// Creative look for this clip only, applied on top of the project look.
    #[serde(default)]
    #[serde(skip_serializing_if = "is_default_look")]
    pub look: CreativeLook,

    /// Speed change inside the clip around its average speed.
    #[serde(default, skip_serializing_if = "is_default")]
    pub ramp: SpeedRamp,

    /// Slow digital camera move.
    #[serde(default, skip_serializing_if = "is_default")]
    pub motion: ClipMotion,

    /// Something that happens to the picture for the whole clip.
    #[serde(default, skip_serializing_if = "is_default")]
    pub effect: ClipEffect,

    /// The part of the clip in which the effect is seen, counted from the start
    /// of the clip. `None` is the whole clip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effect_range: Option<SeqRange>,

    /// Colour adjustments of this clip, applied before the looks.
    #[serde(default, skip_serializing_if = "is_default")]
    pub adjust: ColorAdjust,
}

pub fn default_protected() -> bool {
    true
}

pub fn is_true(b: &bool) -> bool {
    *b
}

pub fn is_false(b: &bool) -> bool {
    !*b
}

pub fn is_zero_db(v: &f64) -> bool {
    v.abs() < f64::EPSILON
}

pub fn is_zero_time(t: &SeqTime) -> bool {
    t.0 == 0
}

pub fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

impl Clip {
    /// A clip with no effects, transition or audio changes.
    pub fn new(id: ClipId, seq: SeqRange, content: ClipContent, protected: bool) -> Self {
        Self {
            id,
            seq,
            content,
            protected,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
            transition_kind: TransitionKind::Fade,
            look: CreativeLook::None,
            ramp: SpeedRamp::None,
            motion: ClipMotion::None,
            effect: ClipEffect::None,
            effect_range: None,
            adjust: ColorAdjust::default(),
        }
    }

    pub fn duration(&self) -> SeqTime {
        self.seq.saturating_duration()
    }

    /// Keep the effect on the same pictures after the clip has got another
    /// start or end: what was at `moved` is its first picture now, and it was
    /// `before` long. A part that reaches the start or the end of the clip
    /// goes on reaching it; one that is not there any more takes its effect
    /// along.
    pub(crate) fn keep_effect(&mut self, moved: SeqTime, before: SeqTime, frame: i64) {
        let Some(range) = self.effect_range else {
            return;
        };
        let long = self.duration().0;
        let place = |at: SeqTime| at.0.saturating_sub(moved.0).clamp(0, long);
        let start = if range.start == SeqTime::ZERO {
            0
        } else {
            place(range.start)
        };
        let end = if range.end == before {
            long
        } else {
            place(range.end)
        };
        self.set_effect(
            self.effect,
            Some(SeqRange::new(SeqTime(start), SeqTime(end))),
            frame,
        );
    }

    /// Give the clip an effect, `range` of it or all of it. A part too short to
    /// be seen is no effect.
    pub fn set_effect(&mut self, effect: ClipEffect, range: Option<SeqRange>, frame: i64) {
        let whole = SeqRange::new(SeqTime::ZERO, self.duration());
        let range = range.filter(|r| *r != whole && effect.has_range());
        let seen = range.is_none_or(|r| r.saturating_duration().0 >= frame * EFFECT_LEAST_FRAMES);
        self.effect = if seen { effect } else { ClipEffect::None };
        self.effect_range = range.filter(|_| seen);
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Track {
    pub id: TrackId,
    pub name: String,
    pub kind: TrackKind,
    /// Magnetic tracks (V1) hold items packed from 0 with no gaps or overlaps.
    pub magnetic: bool,
    /// Keyed by ID so canonical order is independent of edit history.
    pub clips: BTreeMap<ClipId, Clip>,
}

impl Track {
    pub fn new(id: TrackId, name: &str, kind: TrackKind, magnetic: bool) -> Self {
        Track {
            id,
            name: name.to_owned(),
            kind,
            magnetic,
            clips: BTreeMap::new(),
        }
    }

    /// Items ordered by sequence start (then ID, for a total order).
    pub fn ordered(&self) -> Vec<&Clip> {
        let mut v: Vec<&Clip> = self.clips.values().collect();
        v.sort_by_key(|c| (c.seq.start, c.seq.end, c.id));
        v
    }

    /// End of the last item, or 0 for an empty track.
    pub fn end(&self) -> SeqTime {
        self.clips
            .values()
            .map(|c| c.seq.end)
            .max()
            .unwrap_or(SeqTime::ZERO)
    }
}

/// A sequence range on one track whose content and position automatic edits
/// must preserve exactly.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct PinnedRange {
    pub track: TrackId,
    pub seq: SeqRange,
}

impl PinnedRange {
    fn sort_key(&self) -> (TrackId, SeqTime, SeqTime) {
        (self.track, self.seq.start, self.seq.end)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum SourceRuleKind {
    /// Automatic edits must not place this source interval on the timeline.
    NeverUse,
    /// Stored preference; consumed by later planner work, not enforced here.
    Prefer,
}

/// Exact half-open rational source interval `[start, end)` in seconds.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SourceRule {
    pub kind: SourceRuleKind,
    pub media: MediaId,
    pub start: ExactTime,
    pub end: ExactTime,
}

impl SourceRule {
    fn sort_cmp(&self, other: &Self) -> Ordering {
        self.kind
            .cmp(&other.kind)
            .then(self.media.cmp(&other.media))
            .then_with(|| self.start.cmp_exact(other.start).unwrap_or(Ordering::Equal))
            .then_with(|| self.end.cmp_exact(other.end).unwrap_or(Ordering::Equal))
    }

    /// Whether `[a, b)` intersects this rule's interval.
    pub fn overlaps(&self, a: ExactTime, b: ExactTime) -> Result<bool, SourceMapError> {
        Ok(a.cmp_exact(self.end)?.is_lt() && self.start.cmp_exact(b)?.is_lt())
    }
}

impl Project {
    /// Insert/remove keeping the canonical (sorted, unique) order that
    /// `validate` requires, so equal sets hash equally.
    pub fn with_pin(&self, pin: &PinnedRange, add: bool) -> Vec<PinnedRange> {
        let mut v: Vec<PinnedRange> = self
            .pinned_ranges
            .iter()
            .filter(|p| *p != pin)
            .cloned()
            .collect();
        if add {
            v.push(pin.clone());
        }
        v.sort_by_key(PinnedRange::sort_key);
        v
    }

    pub fn with_source_rule(&self, rule: &SourceRule, add: bool) -> Vec<SourceRule> {
        let mut v: Vec<SourceRule> = self
            .source_rules
            .iter()
            .filter(|r| *r != rule)
            .cloned()
            .collect();
        if add {
            v.push(rule.clone());
        }
        v.sort_by(SourceRule::sort_cmp);
        v
    }
}

/// Optional project-level background music track.
///
/// A single audio file mixed under the timeline's clip audio during render.
/// The file path is stored as-is (not resolved or copied); the renderer is
/// responsible for locating the file at render time. Volume is in dB,
/// matching the clip gain convention: 0.0 = unity, -6.0 = half amplitude.
/// Range: -60.0 to +12.0 dB.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackgroundMusic {
    pub file_path: PathBuf,
    /// Volume in dB (0.0 = unity, -6.0 = half amplitude, +6.0 = double).
    /// Default 0.0 (no change). Range: -60.0 to +12.0 dB.
    pub volume_db: f64,
    /// Where in the track the film starts.
    #[serde(default, skip_serializing_if = "is_zero_time")]
    pub start: SeqTime,
    /// Cuts, volume curve and fades.
    #[serde(default, skip_serializing_if = "is_default")]
    pub shape: MusicShape,
}

/// Whole editable project state.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    pub id: ProjectId,
    pub frame_rate: FrameRate,
    pub tracks: Vec<Track>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pinned_ranges: Vec<PinnedRange>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub source_rules: Vec<SourceRule>,
    /// Optional background music track mixed under clip audio during render.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background_music: Option<BackgroundMusic>,
    /// Creative look applied to the whole programme at render time.
    #[serde(default)]
    #[serde(skip_serializing_if = "is_default_look")]
    pub look: CreativeLook,
    /// Colour adjustments of the whole film, applied before its look.
    #[serde(default, skip_serializing_if = "is_default")]
    pub adjust: ColorAdjust,
    /// Look strength, grain, vignette, bars and the opening and closing fades.
    #[serde(default, skip_serializing_if = "is_default")]
    pub finish: Finish,
    /// Sounds of what happens in the picture.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sounds: Vec<Sound>,
    /// Moving graphics over the picture.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub graphics: Vec<Graphic>,
}

/// Fixed MVP track IDs: V1, V2, T1, A1, A2, A3.
pub const V1: TrackId = TrackId(1);
pub const V2: TrackId = TrackId(2);
pub const T1: TrackId = TrackId(3);
pub const A1: TrackId = TrackId(4);
pub const A2: TrackId = TrackId(5);
pub const A3: TrackId = TrackId(6);

impl Project {
    /// The MVP layout: magnetic V1, free V2, one title track, three audio tracks.
    pub fn new_mvp(id: ProjectId, frame_rate: FrameRate) -> Self {
        Project {
            id,
            frame_rate,
            tracks: vec![
                Track::new(V1, "V1", TrackKind::Video, true),
                Track::new(V2, "V2", TrackKind::Video, false),
                Track::new(T1, "T1", TrackKind::Title, false),
                Track::new(A1, "A1", TrackKind::Audio, false),
                Track::new(A2, "A2", TrackKind::Audio, false),
                Track::new(A3, "A3", TrackKind::Audio, false),
            ],
            pinned_ranges: Vec::new(),
            source_rules: Vec::new(),
            background_music: None,
            look: CreativeLook::None,
            adjust: ColorAdjust::default(),
            finish: Finish::default(),
            sounds: Vec::new(),
            graphics: Vec::new(),
        }
    }

    pub fn track(&self, id: TrackId) -> Option<&Track> {
        self.tracks.iter().find(|t| t.id == id)
    }

    pub fn track_mut(&mut self, id: TrackId) -> Option<&mut Track> {
        self.tracks.iter_mut().find(|t| t.id == id)
    }

    /// Find a clip and the track holding it.
    pub fn find_clip(&self, id: ClipId) -> Option<(&Track, &Clip)> {
        self.tracks
            .iter()
            .find_map(|t| t.clips.get(&id).map(|c| (t, c)))
    }

    pub fn contains_clip(&self, id: ClipId) -> bool {
        self.find_clip(id).is_some()
    }

    pub fn clip_count(&self) -> usize {
        self.tracks.iter().map(|t| t.clips.len()).sum()
    }

    /// Boundary grid for items on a track of this kind, in flicks.
    pub fn grid(&self, kind: TrackKind) -> i64 {
        match kind {
            TrackKind::Video | TrackKind::Title => self.frame_rate.frame_flicks(),
            TrackKind::Audio => AUDIO_GRID.sample_flicks(),
        }
    }
}

/// Registry facts about one media file needed for edit validation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MediaInfo {
    pub id: MediaId,
    /// Native time base of the chosen stream.
    pub time_base: Rational32,
    /// Half-open available source range, in `time_base` ticks.
    pub available_start: SrcTime,
    pub available_end: SrcTime,
    pub has_video: bool,
    pub has_audio: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaRegistry {
    pub media: BTreeMap<MediaId, MediaInfo>,
}

impl MediaInfo {
    /// Check the Registry facts edits rely on: a strictly positive time base
    /// shared by both available endpoints, and `available_start <= available_end`.
    pub fn validate(&self) -> Result<(), ValidationError> {
        let media = self.id;
        if !self.time_base.is_valid_time_base() {
            return Err(ValidationError::InvalidTimeBase { media });
        }
        if self.available_start.time_base != self.time_base
            || self.available_end.time_base != self.time_base
        {
            return Err(ValidationError::InvalidAvailableRange { media });
        }
        match self.available_start.cmp_exact(self.available_end) {
            Some(Ordering::Less | Ordering::Equal) => Ok(()),
            _ => Err(ValidationError::InvalidAvailableRange { media }),
        }
    }
}

impl MediaRegistry {
    pub fn insert(&mut self, info: MediaInfo) {
        self.media.insert(info.id, info);
    }

    pub fn get(&self, id: MediaId) -> Option<&MediaInfo> {
        self.media.get(&id)
    }
}

/// A timeline invariant violation. Every committed state must be free of
/// these; Commands that would produce one are rejected.
#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum ValidationError {
    #[error("{clip} has an empty or negative duration")]
    EmptyClip { clip: ClipId },
    #[error("{clip} starts before sequence zero")]
    NegativeStart { clip: ClipId },
    #[error("{clip} ends after the 24 h sequence limit")]
    SequenceTooLong { clip: ClipId },
    #[error("{clip} boundary {at} is not on the track's frame/sample grid")]
    Misaligned { clip: ClipId, at: SeqTime },
    #[error("{clip} content is not allowed on track {track}")]
    IncompatibleTrack { clip: ClipId, track: TrackId },
    #[error("{clip} references unknown media {media}")]
    UnknownMedia { clip: ClipId, media: MediaId },
    #[error("{clip} source time base does not match its media stream")]
    TimeBaseMismatch { clip: ClipId },
    #[error("media {media} has a non-positive time base")]
    InvalidTimeBase { media: MediaId },
    #[error("media {media} has an inconsistent or reversed available range")]
    InvalidAvailableRange { media: MediaId },
    #[error("{clip} source map is invalid: {error}")]
    InvalidSourceMap { clip: ClipId, error: SourceMapError },
    #[error("{clip} source range lies outside the media's available range")]
    SourceOutOfMediaRange { clip: ClipId },
    #[error("{a} and {b} overlap on track {track}")]
    Overlap {
        track: TrackId,
        a: ClipId,
        b: ClipId,
    },
    #[error("magnetic track {track} has a gap at {at}")]
    MagneticGap { track: TrackId, at: SeqTime },
    #[error("{clip} appears on more than one track")]
    DuplicateClipId { clip: ClipId },
    #[error("clip key {key} does not match its clip id {clip}")]
    KeyMismatch { key: ClipId, clip: ClipId },
    #[error("duplicate track {track}")]
    DuplicateTrack { track: TrackId },
    #[error("pinned range {index} is invalid: unknown track, empty, out of bounds or misaligned")]
    InvalidPinnedRange { index: usize },
    #[error("source rule {index} is invalid: unknown media, malformed or empty interval")]
    InvalidSourceRule { index: usize },
    #[error("{0} must be sorted and unique")]
    NonCanonicalRules(&'static str),
    #[error("{clip} audio gain {gain_db} dB is out of range [-60.0, +12.0]")]
    GainOutOfRange { clip: ClipId, gain_db: f64 },
    #[error("{clip} audio fade-in duration {duration} is negative")]
    NegativeFadeIn { clip: ClipId, duration: SeqTime },
    #[error("{clip} audio fade-out duration {duration} is negative")]
    NegativeFadeOut { clip: ClipId, duration: SeqTime },
    #[error("{clip} audio fade duration {duration} exceeds half the clip duration")]
    FadeExceedsHalfDuration { clip: ClipId, duration: SeqTime },
    #[error("{clip} audio fade duration {duration} is not on the 48 kHz sample grid")]
    FadeMisaligned { clip: ClipId, duration: SeqTime },
    #[error("background music volume {volume_db} dB is out of range [-60.0, +12.0]")]
    BackgroundMusicVolumeOutOfRange { volume_db: f64 },
    #[error("background music volume is NaN")]
    BackgroundMusicVolumeNaN,
    #[error("background music cannot start at {0}")]
    BackgroundMusicStart(SeqTime),
    #[error("the parts, the volume curve or the fades of the music are outside their limits")]
    InvalidMusicShape,
    #[error("a sound of the film is outside its limits")]
    InvalidSound,
    #[error("sound {0} belongs to a video that is not in the project")]
    SoundWithoutVideo(u32),
    #[error("a moving graphic of the film is outside its limits")]
    InvalidGraphic,
    #[error("graphic {0} belongs to a video that is not in the project")]
    GraphicWithoutVideo(u32),
    #[error("{clip} title text is empty, too long or has control characters")]
    InvalidTitle { clip: ClipId },
    #[error(
        "the marked place of {clip} is outside the picture, or the zoom is not from 105 to 300 percent"
    )]
    InvalidMotion { clip: ClipId },
    #[error("the effect of {clip} has to lie inside the clip and last at least 4 frames")]
    InvalidEffectRange { clip: ClipId },
    #[error("the speed curve of {clip} is outside its limits")]
    InvalidSpeedCurve { clip: ClipId },
    #[error("{clip} colour adjustment is outside -100 to 100")]
    InvalidClipAdjust { clip: ClipId },
    #[error("film colour adjustment is outside -100 to 100")]
    InvalidAdjust,
    #[error("finish values are outside their limits")]
    InvalidFinish,
}

/// An effect has to be seen for at least this many frames.
const EFFECT_LEAST_FRAMES: i64 = 4;

/// Check every timeline invariant.
pub fn validate(project: &Project, media: &MediaRegistry) -> Result<(), ValidationError> {
    let mut seen_tracks = std::collections::BTreeSet::new();
    let mut seen_clips = std::collections::BTreeSet::new();
    for track in &project.tracks {
        if !seen_tracks.insert(track.id) {
            return Err(ValidationError::DuplicateTrack { track: track.id });
        }
        let grid = project.grid(track.kind);
        for (key, clip) in &track.clips {
            if *key != clip.id {
                return Err(ValidationError::KeyMismatch {
                    key: *key,
                    clip: clip.id,
                });
            }
            if !seen_clips.insert(clip.id) {
                return Err(ValidationError::DuplicateClipId { clip: clip.id });
            }
            validate_clip(track, clip, grid, media)?;
        }
        let ordered = track.ordered();
        for (index, a) in ordered.iter().enumerate() {
            // Sorted by start, so the first one that starts later ends the search.
            for b in ordered[index + 1..]
                .iter()
                .take_while(|b| a.seq.overlaps(b.seq))
            {
                if !side_by_side(a, b) {
                    return Err(ValidationError::Overlap {
                        track: track.id,
                        a: a.id,
                        b: b.id,
                    });
                }
            }
        }
        if track.magnetic {
            let mut cursor = SeqTime::ZERO;
            for clip in &ordered {
                if clip.seq.start != cursor {
                    return Err(ValidationError::MagneticGap {
                        track: track.id,
                        at: cursor,
                    });
                }
                cursor = clip.seq.end;
            }
        }
    }
    validate_rules(project, media)?;
    validate_background_music(project)?;
    if !crate::sound::are_valid(&project.sounds) {
        return Err(ValidationError::InvalidSound);
    }
    for sound in &project.sounds {
        if sound.media().is_some_and(|id| media.get(id).is_none()) {
            return Err(ValidationError::SoundWithoutVideo(sound.id));
        }
    }
    if !crate::graphic::are_valid(&project.graphics) {
        return Err(ValidationError::InvalidGraphic);
    }
    for graphic in &project.graphics {
        if graphic.media().is_some_and(|id| media.get(id).is_none()) {
            return Err(ValidationError::GraphicWithoutVideo(graphic.id));
        }
    }
    if !project.adjust.is_valid() {
        return Err(ValidationError::InvalidAdjust);
    }
    if !project.finish.is_valid() {
        return Err(ValidationError::InvalidFinish);
    }
    Ok(())
}

fn validate_background_music(project: &Project) -> Result<(), ValidationError> {
    if let Some(bgm) = &project.background_music {
        if bgm.volume_db.is_nan() {
            return Err(ValidationError::BackgroundMusicVolumeNaN);
        }
        if bgm.volume_db.abs() > f64::EPSILON && !(-60.0..=12.0).contains(&bgm.volume_db) {
            return Err(ValidationError::BackgroundMusicVolumeOutOfRange {
                volume_db: bgm.volume_db,
            });
        }
        if bgm.start < SeqTime::ZERO || bgm.start.flicks() > MAX_SEQUENCE_FLICKS {
            return Err(ValidationError::BackgroundMusicStart(bgm.start));
        }
        if !bgm.shape.is_valid() {
            return Err(ValidationError::InvalidMusicShape);
        }
    }
    Ok(())
}

fn validate_rules(project: &Project, media: &MediaRegistry) -> Result<(), ValidationError> {
    for (index, pin) in project.pinned_ranges.iter().enumerate() {
        let ok = project.track(pin.track).is_some_and(|t| {
            let grid = project.grid(t.kind);
            !pin.seq.is_empty()
                && pin.seq.start >= SeqTime::ZERO
                && pin.seq.end.flicks() <= MAX_SEQUENCE_FLICKS
                && pin.seq.start.is_multiple_of(grid)
                && pin.seq.end.is_multiple_of(grid)
        });
        if !ok {
            return Err(ValidationError::InvalidPinnedRange { index });
        }
    }
    if !project
        .pinned_ranges
        .windows(2)
        .all(|w| w[0].sort_key() < w[1].sort_key())
    {
        return Err(ValidationError::NonCanonicalRules("pinned_ranges"));
    }
    for (index, rule) in project.source_rules.iter().enumerate() {
        let ok = media.get(rule.media).is_some()
            && rule.start.validate().is_ok()
            && rule.end.validate().is_ok()
            && rule.start.cmp_exact(rule.end).is_ok_and(Ordering::is_lt);
        if !ok {
            return Err(ValidationError::InvalidSourceRule { index });
        }
    }
    if !project
        .source_rules
        .windows(2)
        .all(|w| w[0].sort_cmp(&w[1]).is_lt())
    {
        return Err(ValidationError::NonCanonicalRules("source_rules"));
    }
    Ok(())
}

/// Two titles may be on screen together when they stand in different places.
fn side_by_side(a: &Clip, b: &Clip) -> bool {
    match (&a.content, &b.content) {
        (ClipContent::Title { design: a, .. }, ClipContent::Title { design: b, .. }) => {
            a.position != b.position
        }
        _ => false,
    }
}

fn validate_clip(
    track: &Track,
    clip: &Clip,
    grid: i64,
    media: &MediaRegistry,
) -> Result<(), ValidationError> {
    let id = clip.id;
    if clip.seq.is_empty() {
        return Err(ValidationError::EmptyClip { clip: id });
    }
    if clip.seq.start < SeqTime::ZERO {
        return Err(ValidationError::NegativeStart { clip: id });
    }
    if clip.seq.end.flicks() > MAX_SEQUENCE_FLICKS {
        return Err(ValidationError::SequenceTooLong { clip: id });
    }
    for at in [clip.seq.start, clip.seq.end] {
        if !at.is_multiple_of(grid) {
            return Err(ValidationError::Misaligned { clip: id, at });
        }
    }
    if !clip.ramp.is_valid() {
        return Err(ValidationError::InvalidSpeedCurve { clip: id });
    }
    if !clip.motion.is_valid() {
        return Err(ValidationError::InvalidMotion { clip: id });
    }
    if let Some(range) = clip.effect_range {
        let whole = SeqRange::new(SeqTime::ZERO, clip.duration());
        let inside = range.start >= whole.start && range.end <= whole.end && range != whole;
        let even = range.start.is_multiple_of(grid) && range.end.is_multiple_of(grid);
        let seen = range.saturating_duration().0 >= grid * EFFECT_LEAST_FRAMES;
        if !clip.effect.has_range() || !inside || !even || !seen {
            return Err(ValidationError::InvalidEffectRange { clip: id });
        }
    }
    if !clip.adjust.is_valid() {
        return Err(ValidationError::InvalidClipAdjust { clip: id });
    }
    match &clip.content {
        ClipContent::Title { text, design } => {
            if text.trim().is_empty() || !is_title_text(text) || !design.is_valid() {
                return Err(ValidationError::InvalidTitle { clip: id });
            }
            if track.kind != TrackKind::Title {
                return Err(ValidationError::IncompatibleTrack {
                    clip: id,
                    track: track.id,
                });
            }
        }
        ClipContent::Media {
            media: media_id,
            source,
        } => {
            let info = media.get(*media_id).ok_or(ValidationError::UnknownMedia {
                clip: id,
                media: *media_id,
            })?;
            info.validate()?;
            let compatible = match track.kind {
                TrackKind::Video => info.has_video,
                TrackKind::Audio => info.has_audio,
                TrackKind::Title => false,
            };
            if !compatible {
                return Err(ValidationError::IncompatibleTrack {
                    clip: id,
                    track: track.id,
                });
            }
            if source.anchor.time_base != info.time_base {
                return Err(ValidationError::TimeBaseMismatch { clip: id });
            }
            let inside = SrcRange {
                start: info.available_start,
                end: info.available_end,
            }
            .contains_mapped_range(
                *source,
                clip.seq
                    .checked_duration()
                    .ok_or(ValidationError::InvalidSourceMap {
                        clip: id,
                        error: SourceMapError::Overflow,
                    })?,
            )
            .map_err(|error| ValidationError::InvalidSourceMap { clip: id, error })?;
            if !inside {
                return Err(ValidationError::SourceOutOfMediaRange { clip: id });
            }
        }
    }
    // Audio metadata validation (gain/fade) — unconditional.
    // The fields always exist on Clip and must always be valid regardless of
    // whether the media has audio. A clip without audio still carries the
    // fields (defaults: 0dB gain, ZERO fades); if they are corrupt the
    // project is invalid. This prevents silent data corruption from bypassing
    // validation on non-audio clips.
    if clip.audio_gain_db.is_nan()
        || (clip.audio_gain_db.abs() > f64::EPSILON
            && !(-60.0..=12.0).contains(&clip.audio_gain_db))
    {
        return Err(ValidationError::GainOutOfRange {
            clip: id,
            gain_db: clip.audio_gain_db,
        });
    }
    if clip.audio_fade_in.0 < 0 {
        return Err(ValidationError::NegativeFadeIn {
            clip: id,
            duration: clip.audio_fade_in,
        });
    }
    if clip.audio_fade_out.0 < 0 {
        return Err(ValidationError::NegativeFadeOut {
            clip: id,
            duration: clip.audio_fade_out,
        });
    }
    let half_duration = clip.seq.saturating_duration().0 / 2;
    if clip.audio_fade_in.0 > half_duration || clip.audio_fade_out.0 > half_duration {
        let duration = if clip.audio_fade_in.0 > half_duration {
            clip.audio_fade_in
        } else {
            clip.audio_fade_out
        };
        return Err(ValidationError::FadeExceedsHalfDuration { clip: id, duration });
    }
    let audio_grid = AUDIO_GRID.sample_flicks();
    if clip.audio_fade_in.0 % audio_grid != 0 || clip.audio_fade_out.0 % audio_grid != 0 {
        let duration = if clip.audio_fade_in.0 % audio_grid != 0 {
            clip.audio_fade_in
        } else {
            clip.audio_fade_out
        };
        return Err(ValidationError::FadeMisaligned { clip: id, duration });
    }
    Ok(())
}

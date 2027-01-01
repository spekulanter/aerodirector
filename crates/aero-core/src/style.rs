//! How a film looks beyond its cuts: speed ramps, slow digital camera moves,
//! colour adjustments, the finishing pass and titles.
//!
//! Everything here is a closed set or a bounded integer. The renderer turns
//! these values into its own fixed filters, so no caller supplies filter text.

use crate::graphic::{Spot, WHOLE};
use serde::{Deserialize, Serialize};

pub fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

/// How the speed changes inside one clip. The clip's own speed stays the
/// average, so the ramp never changes which part of the source is used, only
/// how its frames are spread over the clip.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum SpeedRamp {
    #[default]
    None,
    /// Starts at half the clip's speed and ends at one and a half times it.
    SpeedUp,
    /// Starts at one and a half times the clip's speed and ends at half of it.
    SlowDown,
    /// Rushes in, slows down in the middle and rushes out again.
    Dip,
    /// Slow at both ends and fast in the middle.
    Surge,
    /// Plays through the clip and holds its last picture for the rest.
    Freeze,
    /// Drawn by hand.
    Own(SpeedCurve),
}

/// How fast a clip is at evenly spaced moments from its start to its end. The
/// numbers only compare the moments with each other: the clip's own speed stays
/// the average.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct SpeedCurve(pub [u8; SpeedCurve::POINTS]);

impl SpeedCurve {
    pub const POINTS: usize = 9;
    /// Slower would need more pictures than any drone takes.
    pub const LEAST: u8 = 5;
    pub const MOST: u8 = 100;
}

impl SpeedRamp {
    /// The ready-made ones.
    pub const ALL: [Self; 6] = [
        Self::None,
        Self::SpeedUp,
        Self::SlowDown,
        Self::Dip,
        Self::Surge,
        Self::Freeze,
    ];

    /// How much of the clip `Freeze` moves, in percent.
    pub const FREEZE_MOVES_PCT: u16 = 70;

    /// Speeds at evenly spaced moments of the clip, compared with each other.
    /// Between them the speed changes evenly. Empty when it stays the same or
    /// the picture freezes.
    pub fn speeds(&self) -> &[u8] {
        match self {
            Self::None | Self::Freeze => &[],
            Self::SpeedUp => &[50, 150],
            Self::SlowDown => &[150, 50],
            Self::Dip => &[160, 40, 160],
            Self::Surge => &[40, 160, 40],
            Self::Own(curve) => &curve.0,
        }
    }

    /// `(speed, average)` in the same unit, for the speed at one of those
    /// moments.
    fn against_average(&self, speed: u8) -> (u32, u32) {
        let speeds = self.speeds();
        let parts = u32::try_from(speeds.len().saturating_sub(1)).unwrap_or(0);
        let sum: u32 = speeds
            .windows(2)
            .map(|w| u32::from(w[0]) + u32::from(w[1]))
            .sum();
        if parts == 0 || sum == 0 {
            (1, 1)
        } else {
            (u32::from(speed) * 2 * parts, sum)
        }
    }

    /// Slowest speed of moving pictures inside a clip with this average speed,
    /// in percent.
    pub fn slowest_pct(self, average: u16) -> u16 {
        let slowest = self.speeds().iter().copied().min().unwrap_or(1);
        let (speed, usual) = self.against_average(slowest);
        u16::try_from(u32::from(average) * speed / usual).unwrap_or(average)
    }

    /// Speed at the end of the clip, as a fraction of its average speed.
    pub fn last(&self) -> (u32, u32) {
        self.against_average(self.speeds().last().copied().unwrap_or(1))
    }

    pub fn is_valid(&self) -> bool {
        match self {
            Self::Own(curve) => curve
                .0
                .iter()
                .all(|v| (SpeedCurve::LEAST..=SpeedCurve::MOST).contains(v)),
            _ => true,
        }
    }
}

/// A digital camera move inside the frame, for shots that stand still.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum ClipMotion {
    #[default]
    None,
    PushIn,
    PullOut,
    DriftLeft,
    DriftRight,
    DriftUp,
    DriftDown,
    /// A sudden zoom at the start of the clip.
    SnapIn,
    /// The horizon slowly tilts to one side.
    RollLeft,
    RollRight,
    /// To a place of the picture that somebody marked.
    To(Closer),
}

/// How the picture gets to a marked place.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum CloserWay {
    /// From the whole picture to the place.
    #[default]
    In,
    /// From the place to the whole picture.
    Out,
    /// There and back again.
    Return,
    /// The place fills the picture for the whole clip.
    Stay,
}

impl CloserWay {
    pub const ALL: [Self; 4] = [Self::In, Self::Out, Self::Return, Self::Stay];
}

/// A part of the picture the digital camera goes to.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct Closer {
    /// The middle of the marked part.
    pub spot: Spot,
    /// How large the picture gets, in percent.
    pub zoom: u16,
    pub way: CloserWay,
    /// In a blink, not over the whole clip.
    pub quick: bool,
}

impl Closer {
    pub const LEAST: u16 = 105;
    pub const MOST: u16 = 300;
    /// When nothing is said.
    pub const USUAL: u16 = 160;

    pub fn is_valid(&self) -> bool {
        let inside = 0..=WHOLE;
        (Self::LEAST..=Self::MOST).contains(&self.zoom)
            && inside.contains(&self.spot.x)
            && inside.contains(&self.spot.y)
    }
}

impl ClipMotion {
    pub fn is_valid(&self) -> bool {
        match self {
            Self::To(closer) => closer.is_valid(),
            _ => true,
        }
    }

    /// What both parts of a divided clip do, so that a marked place is reached
    /// once and not twice.
    pub fn halves(self) -> (Self, Self) {
        let Self::To(closer) = self else {
            return (self, self);
        };
        let way = |way| Self::To(Closer { way, ..closer });
        match closer.way {
            CloserWay::In => (self, way(CloserWay::Stay)),
            CloserWay::Out => (way(CloserWay::Stay), self),
            CloserWay::Return => (way(CloserWay::In), way(CloserWay::Out)),
            CloserWay::Stay => (self, self),
        }
    }

    /// The ready-made moves.
    pub const ALL: [Self; 10] = [
        Self::None,
        Self::PushIn,
        Self::PullOut,
        Self::DriftLeft,
        Self::DriftRight,
        Self::DriftUp,
        Self::DriftDown,
        Self::SnapIn,
        Self::RollLeft,
        Self::RollRight,
    ];
}

/// Something that happens to the picture, for the whole clip or a part of it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum ClipEffect {
    #[default]
    None,
    /// A small zoom on every beat of the music.
    Pulse,
    /// A short shake on every beat of the music.
    Shake,
    /// Sharp only in a band, so the land looks like a model.
    Miniature,
    /// Bright parts glow softly.
    Dream,
    /// Warm sunlight falls into the lens from a corner.
    Sunlight,
    /// Starts black and white; the colour spreads from the middle.
    ColorReturns,
    /// Only reds, oranges and yellows keep their colour.
    OnlyWarm,
    /// Only greens keep their colour.
    OnlyGreen,
    /// Only blues keep their colour.
    OnlyBlue,
    /// The clip is a photograph with a white edge over its own blurred picture.
    Photo,
    /// A window into colour opens in a dim black and white picture.
    Window,
    /// Nothing but black. At the end of a clip it makes the next one hit.
    Blackout,
}

impl ClipEffect {
    /// The picture jumps on every beat, which looks like a fault. Films that
    /// have it still play, but nothing puts it into a film any more.
    pub fn jolts(self) -> bool {
        matches!(self, Self::Pulse | Self::Shake)
    }

    /// Whether it can be seen in a part of a clip only.
    pub fn has_range(self) -> bool {
        self != Self::None && !self.jolts()
    }

    pub const ALL: [Self; 13] = [
        Self::None,
        Self::Pulse,
        Self::Shake,
        Self::Miniature,
        Self::Dream,
        Self::Sunlight,
        Self::ColorReturns,
        Self::OnlyWarm,
        Self::OnlyGreen,
        Self::OnlyBlue,
        Self::Photo,
        Self::Window,
        Self::Blackout,
    ];
}

/// Manual colour adjustments, each from -100 to 100 with 0 meaning untouched.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields, default)]
pub struct ColorAdjust {
    #[serde(skip_serializing_if = "is_default")]
    pub exposure: i8,
    #[serde(skip_serializing_if = "is_default")]
    pub contrast: i8,
    #[serde(skip_serializing_if = "is_default")]
    pub highlights: i8,
    #[serde(skip_serializing_if = "is_default")]
    pub shadows: i8,
    /// Negative is cooler, positive warmer.
    #[serde(skip_serializing_if = "is_default")]
    pub temperature: i8,
    /// Negative is greener, positive more magenta.
    #[serde(skip_serializing_if = "is_default")]
    pub tint: i8,
    #[serde(skip_serializing_if = "is_default")]
    pub saturation: i8,
    /// Saturation of the muted colours only.
    #[serde(skip_serializing_if = "is_default")]
    pub vibrance: i8,
}

impl ColorAdjust {
    pub const LIMIT: i8 = 100;

    pub fn is_valid(&self) -> bool {
        [
            self.exposure,
            self.contrast,
            self.highlights,
            self.shadows,
            self.temperature,
            self.tint,
            self.saturation,
            self.vibrance,
        ]
        .iter()
        .all(|v| (-Self::LIMIT..=Self::LIMIT).contains(v))
    }
}

/// Black bars that give the picture a wider, cinema-like shape.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum Bars {
    #[default]
    None,
    /// 2:1.
    Wide,
    /// 2.39:1.
    Cinema,
}

/// The finishing pass over the whole film.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields, default)]
pub struct Finish {
    /// How much of the creative look is used, 0 to 100 percent.
    pub look_strength: u8,
    /// Film grain, 0 to 100.
    #[serde(skip_serializing_if = "is_default")]
    pub grain: u8,
    /// Darkened corners, 0 to 100.
    #[serde(skip_serializing_if = "is_default")]
    pub vignette: u8,
    #[serde(skip_serializing_if = "is_default")]
    pub bars: Bars,
    /// Fade from black at the start, in frames.
    #[serde(skip_serializing_if = "is_default")]
    pub fade_in_frames: u16,
    /// Fade to black at the end, in frames.
    #[serde(skip_serializing_if = "is_default")]
    pub fade_out_frames: u16,
}

impl Default for Finish {
    fn default() -> Self {
        Self {
            look_strength: 100,
            grain: 0,
            vignette: 0,
            bars: Bars::None,
            fade_in_frames: 0,
            fade_out_frames: 0,
        }
    }
}

impl Finish {
    /// Longest opening or closing fade, in frames.
    pub const MAX_FADE_FRAMES: u16 = 300;

    pub fn is_valid(&self) -> bool {
        self.look_strength <= 100
            && self.grain <= 100
            && self.vignette <= 100
            && self.fade_in_frames <= Self::MAX_FADE_FRAMES
            && self.fade_out_frames <= Self::MAX_FADE_FRAMES
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum TitleStyle {
    /// Widely spaced capitals, for the name of the film.
    #[default]
    Cinematic,
    /// A light serif, for quiet films.
    Elegant,
    /// Tall heavy capitals, for fast films.
    Bold,
    /// A small line of text, for places and dates.
    Caption,
}

impl TitleStyle {
    pub const ALL: [Self; 4] = [Self::Cinematic, Self::Elegant, Self::Bold, Self::Caption];
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum TitlePosition {
    #[default]
    Center,
    LowerLeft,
    LowerCenter,
    UpperLeft,
}

/// How the letters of a title arrive. All of them leave by fading out.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum TitleAnimation {
    /// The quiet movement that belongs to the style.
    #[default]
    Own,
    /// Letter by letter, as if typed.
    Typing,
    /// Each letter fades in after the one before.
    Letters,
    /// Word by word.
    Words,
    /// Rises from behind an invisible edge.
    Rise,
    /// From blurred to sharp.
    Focus,
    /// Lands from large to its size, for a beat.
    Slam,
    /// Uncovered from left to right.
    Wipe,
}

impl TitleAnimation {
    pub const ALL: [Self; 8] = [
        Self::Own,
        Self::Typing,
        Self::Letters,
        Self::Words,
        Self::Rise,
        Self::Focus,
        Self::Slam,
        Self::Wipe,
    ];
}

/// Colour of the main line. The second one stays white.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum TitleColor {
    #[default]
    White,
    Gold,
    Coral,
    Sky,
    Mint,
    Red,
}

impl TitleColor {
    pub const ALL: [Self; 6] = [
        Self::White,
        Self::Gold,
        Self::Coral,
        Self::Sky,
        Self::Mint,
        Self::Red,
    ];

    /// Red, green and blue. The preview has the same numbers.
    pub const fn rgb(self) -> [u8; 3] {
        match self {
            Self::White => [0xfc, 0xfa, 0xf6],
            Self::Gold => [0xf2, 0xc9, 0x6b],
            Self::Coral => [0xff, 0x9a, 0x7a],
            Self::Sky => [0x9f, 0xd4, 0xf5],
            Self::Mint => [0xa8, 0xe6, 0xc1],
            Self::Red => [0xff, 0x4b, 0x3e],
        }
    }
}

/// What is drawn around a title. Every one of them comes and goes in a way of
/// its own.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum TitleDecor {
    /// Only letters.
    #[default]
    None,
    /// Two thin lines that open from the middle; the note stands above.
    Lines,
    /// A frame along the edges with the second line above and the note below.
    Frame,
    /// The outline of mountains, then the name.
    Ridge,
    /// A round stamp: the name and the second line run along it.
    Stamp,
    /// A big day, a line and the name beside it.
    Calendar,
    /// Written by hand and underlined.
    Diary,
    /// A strip with the name of a place.
    Tag,
    /// Rows such as the music and the drone, and a last word.
    Credits,
}

impl TitleDecor {
    pub const ALL: [Self; 9] = [
        Self::None,
        Self::Lines,
        Self::Frame,
        Self::Ridge,
        Self::Stamp,
        Self::Calendar,
        Self::Diary,
        Self::Tag,
        Self::Credits,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Lines => "lines",
            Self::Frame => "frame",
            Self::Ridge => "ridge",
            Self::Stamp => "stamp",
            Self::Calendar => "calendar",
            Self::Diary => "diary",
            Self::Tag => "tag",
            Self::Credits => "credits",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|d| d.name() == name)
    }

    /// Where its anchor is when nobody moved it, in ten-thousandths of the
    /// picture: the middle, or the lower left corner of what stands there.
    pub const fn usual_spot(self) -> Spot {
        let (x, y) = match self {
            Self::Ridge => (5000, 5300),
            Self::Diary => (5000, 4800),
            Self::Calendar | Self::Tag => (620, 8400),
            _ => (5000, 5000),
        };
        Spot { x, y }
    }

    /// The letters that suit it: a style, and a font of the computer or none.
    pub const fn face(self) -> (TitleStyle, &'static str) {
        match self {
            Self::None | Self::Lines => (TitleStyle::Cinematic, ""),
            Self::Frame | Self::Calendar | Self::Credits => (TitleStyle::Elegant, ""),
            Self::Ridge | Self::Stamp => (TitleStyle::Bold, ""),
            Self::Diary => (TitleStyle::Elegant, "Segoe Script"),
            Self::Tag => (TitleStyle::Caption, ""),
        }
    }

    pub const fn color(self) -> TitleColor {
        match self {
            Self::Tag => TitleColor::Gold,
            _ => TitleColor::White,
        }
    }

    /// Whether a day has a place of its own there, the note.
    pub const fn day_in_note(self) -> bool {
        matches!(
            self,
            Self::Lines | Self::Frame | Self::Stamp | Self::Calendar
        )
    }

    /// A title with this decoration and `below` as its second line, or as its
    /// note when that is a day.
    pub fn design(self, below: &str) -> TitleDesign {
        let (style, font) = self.face();
        let is_day = self.day_in_note() && below.chars().any(|c| c.is_ascii_digit());
        let (note, subtitle) = if is_day { (below, "") } else { ("", below) };
        TitleDesign {
            subtitle: subtitle.to_owned(),
            style,
            font: font.to_owned(),
            color: self.color(),
            decor: self,
            note: note.to_owned(),
            ..TitleDesign::default()
        }
    }
}

/// One row of closing credits, such as "Hudba" and the name of a track.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields, default)]
pub struct TitleRow {
    pub name: String,
    pub value: String,
}

/// Most rows of credits, and the longest name or value in characters.
pub const MAX_TITLE_ROWS: usize = 8;
pub const MAX_ROW_CHARS: usize = 60;

/// Percent of the size a style usually has.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct TitleSize(pub u16);

impl Default for TitleSize {
    fn default() -> Self {
        Self(100)
    }
}

impl TitleSize {
    pub const LEAST: u16 = 50;
    pub const MOST: u16 = 250;
}

/// A font that comes with Windows, for a theme. The app does not bring it
/// along; the export and the preview take it from the computer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ThemeFont {
    /// The word an AI uses.
    pub name: &'static str,
    pub family: &'static str,
    /// Percent; some fonts are drawn small in their square.
    pub scale: u16,
    /// Width of a wide line, a letter in thousandths of the size.
    pub letter: u16,
}

const fn theme_font(
    name: &'static str,
    family: &'static str,
    scale: u16,
    letter: u16,
) -> ThemeFont {
    ThemeFont {
        name,
        family,
        scale,
        letter,
    }
}

/// All of them have the letters of Slovak and Czech.
pub const THEME_FONTS: [ThemeFont; 9] = [
    theme_font("script", "Segoe Script", 125, 480),
    theme_font("handwriting", "Ink Free", 105, 490),
    theme_font("festive", "Gabriola", 200, 240),
    theme_font("typewriter", "Courier New", 100, 535),
    theme_font("poster", "Impact", 95, 410),
    theme_font("modern", "Bahnschrift", 100, 490),
    theme_font("heavy", "Segoe UI Black", 100, 500),
    theme_font("light", "Segoe UI Light", 110, 410),
    theme_font("classic", "Georgia", 95, 560),
];

/// Whether `name` can be the name of a font. It is written into a subtitle
/// file, so nothing in it may give orders there.
pub fn is_font_name(name: &str) -> bool {
    name.chars().count() <= 64
        && name.trim() == name
        && !name.starts_with(['@', '-', '.'])
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || " -_.&'+".contains(c))
}

/// Everything about a title except its main text.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields, default)]
pub struct TitleDesign {
    /// Smaller second line, may be empty.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub subtitle: String,
    #[serde(skip_serializing_if = "is_default")]
    pub style: TitleStyle,
    #[serde(skip_serializing_if = "is_default")]
    pub position: TitlePosition,
    #[serde(skip_serializing_if = "is_default")]
    pub animation: TitleAnimation,
    /// Quiet keys are heard while `typing` writes the letters.
    #[serde(skip_serializing_if = "is_default")]
    pub keys: bool,
    /// Family name of a font on this computer. Empty is the font of the style.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub font: String,
    #[serde(skip_serializing_if = "is_default")]
    pub size: TitleSize,
    #[serde(skip_serializing_if = "is_default")]
    pub color: TitleColor,
    #[serde(skip_serializing_if = "is_default")]
    pub decor: TitleDecor,
    /// A third short text, usually the day of filming. Only some decorations
    /// have a place for it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub note: String,
    /// Rows of the credits.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<TitleRow>,
    /// Where somebody moved it. A plain title is held there by the same point
    /// as at its `position`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spot: Option<Spot>,
}

impl TitleDesign {
    /// Whether its keys are heard: what is drawn arrives in a way of its own.
    pub fn is_heard(&self) -> bool {
        self.keys && self.animation == TitleAnimation::Typing && self.decor == TitleDecor::None
    }

    pub fn is_valid(&self) -> bool {
        let short = |t: &str| is_title_text(t) && t.chars().count() <= MAX_ROW_CHARS;
        let inside = |v: i32| (0..=WHOLE).contains(&v);
        is_title_text(&self.subtitle)
            && is_title_text(&self.note)
            && self.rows.len() <= MAX_TITLE_ROWS
            && self.rows.iter().all(|r| short(&r.name) && short(&r.value))
            && self.spot.is_none_or(|s| inside(s.x) && inside(s.y))
            && is_font_name(&self.font)
            && (TitleSize::LEAST..=TitleSize::MOST).contains(&self.size.0)
    }
}

/// Longest title line, in characters.
pub const MAX_TITLE_CHARS: usize = 120;

/// Whether `text` can be one line of a title: short and without control
/// characters (line breaks included).
pub fn is_title_text(text: &str) -> bool {
    text.chars().count() <= MAX_TITLE_CHARS && !text.chars().any(char::is_control)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_serialize_to_almost_nothing() {
        assert_eq!(
            serde_json::to_string(&ColorAdjust::default()).unwrap(),
            "{}"
        );
        assert_eq!(
            serde_json::to_string(&TitleDesign::default()).unwrap(),
            "{}"
        );
        let finish: Finish = serde_json::from_str("{}").unwrap();
        assert_eq!(finish, Finish::default());
    }

    #[test]
    fn limits_are_checked() {
        let too_much = ColorAdjust {
            contrast: -101,
            ..ColorAdjust::default()
        };
        assert!(!too_much.is_valid());
        assert!(
            !Finish {
                grain: 101,
                ..Finish::default()
            }
            .is_valid()
        );
        assert!(is_title_text("Západ nad jazerom"));
        assert!(!is_title_text("dva\nriadky"));
        assert!(!is_title_text(&"a".repeat(121)));
        assert!(THEME_FONTS.iter().all(|f| is_font_name(f.family)));
        assert!(is_font_name("") && is_font_name("Písmo č. 5"));
        for wrong in ["a\\b", "a{b", "a}b", "a,b", "a\nb", " a", "@a"] {
            assert!(!is_font_name(wrong), "{wrong}");
        }
        let mut design = TitleDesign::default();
        assert!(design.is_valid());
        // What has its usual value is not written, so older files stay the same.
        assert_eq!(serde_json::to_string(&design).unwrap(), "{}");
        design.size = TitleSize(251);
        assert!(!design.is_valid());
    }
}

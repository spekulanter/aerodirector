//! How a film looks beyond its cuts: speed ramps, slow digital camera moves,
//! colour adjustments, the finishing pass and titles.
//!
//! Everything here is a closed set or a bounded integer. The renderer turns
//! these values into its own fixed filters, so no caller supplies filter text.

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
}

impl ClipMotion {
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

/// Something that happens to the picture for the whole clip.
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
}

impl ClipEffect {
    /// The picture jumps on every beat, which looks like a fault. Films that
    /// have it still play, but nothing puts it into a film any more.
    pub fn jolts(self) -> bool {
        matches!(self, Self::Pulse | Self::Shake)
    }

    pub const ALL: [Self; 12] = [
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
    /// Family name of a font on this computer. Empty is the font of the style.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub font: String,
    #[serde(skip_serializing_if = "is_default")]
    pub size: TitleSize,
    #[serde(skip_serializing_if = "is_default")]
    pub color: TitleColor,
}

impl TitleDesign {
    pub fn is_valid(&self) -> bool {
        is_title_text(&self.subtitle)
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

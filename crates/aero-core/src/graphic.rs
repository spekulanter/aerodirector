//! Moving graphics over the picture: marks that hold their place in a shot,
//! such as an arrow to a house, and things that stand on the screen, such as a
//! strip with a name.
//!
//! Places are ten-thousandths of the picture from its left upper corner, so
//! they mean the same in a preview and in the export.

use crate::ids::MediaId;
use crate::style::{TitleColor, TitleSize, TitleStyle, is_default, is_font_name, is_title_text};
use serde::{Deserialize, Serialize};
use std::ops::RangeInclusive;

const LONGEST_MS: u32 = 4 * 3_600_000;
const MOST_GRAPHICS: usize = 120;
pub const MOST_SPOTS: usize = 12;
/// Enough for a key on every frame of a long shot.
const MOST_KEYS: usize = 3600;
/// The whole picture.
pub const WHOLE: i32 = 10_000;
/// How far outside the picture something it follows may go.
const FURTHEST: i32 = 10 * WHOLE;
pub const REACHES: RangeInclusive<u16> = 100..=6000;

/// What is drawn.
#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum GraphicKind {
    /// A dot with a line to a name.
    #[default]
    Label,
    /// A map pin that falls on its place.
    Pin,
    /// Rings that spread from a place.
    Beacon,
    /// A speech bubble.
    Bubble,
    /// A drawn arrow that points at a place.
    Arrow,
    /// A circle drawn by hand around a place.
    Circle,
    /// Corners that close in on a place.
    Target,
    /// A frame around something, from corner to corner.
    Box,
    /// Everything around a place goes dark.
    Spotlight,
    /// A path that draws itself through places.
    Route,
    /// The outline of a piece of land with a light fill.
    Area,
    /// A measure between two places.
    Distance,
    /// A measure from the ground up, with a number that rises.
    Height,
    /// A strip with a name in the lower corner.
    Bar,
    /// A big number that counts up.
    Counter,
    /// The view through a camera that records.
    Viewfinder,
    /// A thin frame along the edges.
    Frame,
    Confetti,
    /// A thin line at the lower edge that fills while the film plays.
    Progress,
}

/// How the places of a graphic follow the picture.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hold {
    /// Each place on its own.
    Each,
    /// The first place; the others keep their distance from it.
    First,
    /// All of them as one thing that also grows and shrinks.
    Whole,
}

impl GraphicKind {
    pub const ALL: [Self; 19] = [
        Self::Label,
        Self::Pin,
        Self::Beacon,
        Self::Bubble,
        Self::Arrow,
        Self::Circle,
        Self::Target,
        Self::Box,
        Self::Spotlight,
        Self::Route,
        Self::Area,
        Self::Distance,
        Self::Height,
        Self::Bar,
        Self::Counter,
        Self::Viewfinder,
        Self::Frame,
        Self::Confetti,
        Self::Progress,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Self::Label => "label",
            Self::Pin => "pin",
            Self::Beacon => "beacon",
            Self::Bubble => "bubble",
            Self::Arrow => "arrow",
            Self::Circle => "circle",
            Self::Target => "target",
            Self::Box => "box",
            Self::Spotlight => "spotlight",
            Self::Route => "route",
            Self::Area => "area",
            Self::Distance => "distance",
            Self::Height => "height",
            Self::Bar => "bar",
            Self::Counter => "counter",
            Self::Viewfinder => "viewfinder",
            Self::Frame => "frame",
            Self::Confetti => "confetti",
            Self::Progress => "progress",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.name() == name)
    }

    /// How many places it needs. None for what stands on the screen.
    pub const fn spots(self) -> RangeInclusive<usize> {
        match self {
            // The second place is where the text stands or the arrow begins.
            Self::Label | Self::Bubble | Self::Arrow => 1..=2,
            Self::Pin | Self::Beacon | Self::Circle | Self::Target | Self::Spotlight => 1..=1,
            Self::Box | Self::Distance | Self::Height => 2..=2,
            Self::Route => 2..=MOST_SPOTS,
            Self::Area => 3..=MOST_SPOTS,
            Self::Bar
            | Self::Counter
            | Self::Viewfinder
            | Self::Frame
            | Self::Confetti
            | Self::Progress => 0..=0,
        }
    }

    /// Whether it marks something in the picture.
    pub const fn marks(self) -> bool {
        *self.spots().start() > 0
    }

    pub const fn hold(self) -> Hold {
        match self {
            Self::Route | Self::Area | Self::Distance | Self::Height => Hold::Each,
            Self::Box | Self::Circle | Self::Target | Self::Spotlight => Hold::Whole,
            _ => Hold::First,
        }
    }
}

/// A place in the picture.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Spot {
    pub x: i32,
    pub y: i32,
}

impl Spot {
    fn is_near(self) -> bool {
        let fine = |v: i32| (-FURTHEST..=FURTHEST).contains(&v);
        fine(self.x) && fine(self.y)
    }
}

/// Where the places are in one frame of a video. Between two keys they move
/// evenly.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Key {
    pub frame: u32,
    pub spots: Vec<Spot>,
    /// How much bigger the place looks than where it was marked, in
    /// thousandths.
    #[serde(default = "usual_zoom", skip_serializing_if = "is_usual_zoom")]
    pub zoom: u16,
}

pub const USUAL_ZOOM: u16 = 1000;

const fn usual_zoom() -> u16 {
    USUAL_ZOOM
}

#[allow(
    clippy::trivially_copy_pass_by_ref,
    reason = "the signature serde calls"
)]
const fn is_usual_zoom(zoom: &u16) -> bool {
    *zoom == USUAL_ZOOM
}

/// When a graphic is seen.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum GraphicPlace {
    /// As long as the film shows this part of a video, so it follows its shot.
    Shot {
        media_id: MediaId,
        from: u32,
        to: u32,
        /// Where its places are while the picture moves. Without them it
        /// stands still on the screen.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        keys: Vec<Key>,
    },
    /// At a fixed time, whatever the picture shows. Counted from the end of a
    /// ready-made opening, like the music.
    Film { at_ms: u32, length_ms: u32 },
}

/// One moving graphic over the film.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Graphic {
    pub id: u32,
    pub kind: GraphicKind,
    #[serde(default, skip_serializing_if = "is_default")]
    pub text: String,
    /// A smaller second line.
    #[serde(default, skip_serializing_if = "is_default")]
    pub subtitle: String,
    /// Which letters it uses.
    #[serde(default = "plain_letters")]
    pub style: TitleStyle,
    /// Another font of this computer instead of that of the style.
    #[serde(default, skip_serializing_if = "is_default")]
    pub font: String,
    #[serde(default, skip_serializing_if = "is_default")]
    pub size: TitleSize,
    #[serde(default, skip_serializing_if = "is_default")]
    pub color: TitleColor,
    /// Half the width of a circle, corners or a light, against the width of
    /// the picture.
    #[serde(default = "usual_reach")]
    pub reach: u16,
    /// Its places as they were marked.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spots: Vec<Spot>,
    pub place: GraphicPlace,
    /// The person's own work; automatic edits leave it alone.
    #[serde(default, skip_serializing_if = "is_default")]
    pub protected: bool,
}

pub const USUAL_REACH: u16 = 600;

const fn usual_reach() -> u16 {
    USUAL_REACH
}

const fn plain_letters() -> TitleStyle {
    TitleStyle::Caption
}

impl Default for Graphic {
    fn default() -> Self {
        Self {
            id: 1,
            kind: GraphicKind::Label,
            text: String::new(),
            subtitle: String::new(),
            style: plain_letters(),
            font: String::new(),
            size: TitleSize::default(),
            color: TitleColor::default(),
            reach: USUAL_REACH,
            spots: Vec::new(),
            place: GraphicPlace::Film {
                at_ms: 0,
                length_ms: 4000,
            },
            protected: false,
        }
    }
}

impl Graphic {
    pub fn is_valid(&self) -> bool {
        let text = |t: &str| t.is_empty() || is_title_text(t);
        let many = self.spots.len();
        let place = match &self.place {
            GraphicPlace::Film { at_ms, length_ms } => *at_ms <= LONGEST_MS && *length_ms > 0,
            GraphicPlace::Shot { from, to, keys, .. } => {
                from < to
                    && keys.len() <= MOST_KEYS
                    && keys.is_sorted_by(|a, b| a.frame < b.frame)
                    && keys.iter().all(|k| {
                        k.spots.len() == many
                            && k.spots.iter().all(|s| s.is_near())
                            && (20..=50_000).contains(&k.zoom)
                    })
            }
        };
        place
            && text(&self.text)
            && text(&self.subtitle)
            && (self.font.is_empty() || is_font_name(&self.font))
            && (TitleSize::LEAST..=TitleSize::MOST).contains(&self.size.0)
            && REACHES.contains(&self.reach)
            && self.kind.spots().contains(&many)
            && self.spots.iter().all(|s| s.is_near())
    }

    pub fn media(&self) -> Option<MediaId> {
        match self.place {
            GraphicPlace::Shot { media_id, .. } => Some(media_id),
            GraphicPlace::Film { .. } => None,
        }
    }
}

/// Every graphic is sound, its number is its own and there are not too many.
pub fn are_valid(graphics: &[Graphic]) -> bool {
    let mut ids: Vec<u32> = graphics.iter().map(|g| g.id).collect();
    ids.sort_unstable();
    ids.dedup();
    ids.len() == graphics.len()
        && graphics.len() <= MOST_GRAPHICS
        && graphics.iter().all(Graphic::is_valid)
}

/// The next free number.
pub fn next_id(graphics: &[Graphic]) -> u32 {
    graphics.iter().map(|g| g.id).max().map_or(1, |id| id + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arrow() -> Graphic {
        Graphic {
            kind: GraphicKind::Arrow,
            text: "Náš dom".into(),
            spots: vec![Spot { x: 5000, y: 4000 }],
            place: GraphicPlace::Shot {
                media_id: MediaId(3),
                from: 10,
                to: 90,
                keys: vec![Key {
                    frame: 10,
                    spots: vec![Spot { x: 5000, y: 4000 }],
                    zoom: USUAL_ZOOM,
                }],
            },
            ..Graphic::default()
        }
    }

    #[test]
    fn a_graphic_is_stored_short_and_comes_back() {
        let graphic = arrow();
        assert!(graphic.is_valid());
        let text = serde_json::to_string(&graphic).unwrap();
        assert!(
            !text.contains("zoom") && !text.contains("subtitle"),
            "{text}"
        );
        assert_eq!(serde_json::from_str::<Graphic>(&text).unwrap(), graphic);
        assert_eq!(
            GraphicKind::from_name("spotlight"),
            Some(GraphicKind::Spotlight)
        );
        for kind in GraphicKind::ALL {
            let named = serde_json::to_string(&kind).unwrap();
            assert_eq!(named, format!("\"{}\"", kind.name()));
        }
    }

    #[test]
    fn wrong_graphics_are_refused() {
        let with = |change: &dyn Fn(&mut Graphic)| {
            let mut graphic = arrow();
            change(&mut graphic);
            graphic.is_valid()
        };
        assert!(!with(&|g| g.spots.clear()));
        assert!(!with(&|g| g.kind = GraphicKind::Area));
        assert!(!with(&|g| g.kind = GraphicKind::Bar));
        assert!(!with(&|g| g.text = "a\nb".into()));
        assert!(!with(&|g| g.font = "a{b}".into()));
        assert!(!with(&|g| g.reach = 0));
        assert!(!with(&|g| g.spots[0].x = 200_000));
        assert!(!with(&|g| {
            if let GraphicPlace::Shot { keys, .. } = &mut g.place {
                keys.push(keys[0].clone());
            }
        }));
        assert!(!are_valid(&[arrow(), arrow()]));
    }
}

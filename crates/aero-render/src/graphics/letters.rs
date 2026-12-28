//! Fonts of moving graphics and how wide their letters are, so that a line can
//! be as long as the name above it. The interface has the same table.

use aero_core::style::{THEME_FONTS, TitleStyle};
use std::{borrow::Cow, collections::BTreeMap, sync::LazyLock};

#[derive(serde::Deserialize)]
struct Table {
    letters: String,
    faces: BTreeMap<String, Measured>,
}

#[derive(serde::Deserialize)]
struct Measured {
    /// Part of a subtitle's size that is the em square.
    em: f64,
    /// Height of the line above the letters' foot, in ems.
    rise: f64,
    /// Thousandths of an em, in the order of `letters`.
    widths: Vec<u16>,
}

static TABLE: LazyLock<Table> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../fonts/widths.json"))
        .expect("the table is part of the program")
});

/// A letter of a font nobody measured, in ems.
const USUAL: f64 = 0.56;

/// One way of writing.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Face<'a> {
    pub font: &'a str,
    pub capitals: bool,
    /// Fonts look differently big at the same size.
    pub scale: f64,
    /// Space between letters, in ems.
    pub spacing: f64,
}

impl<'a> Face<'a> {
    pub(crate) fn of(style: TitleStyle, font: &'a str) -> Self {
        let face = |font, capitals, scale, spacing| Face {
            font,
            capitals,
            scale,
            spacing,
        };
        if !font.is_empty() {
            let scale = THEME_FONTS
                .iter()
                .find(|f| f.family == font)
                .map_or(100, |f| f.scale);
            let em = TABLE.faces.get(font).map_or(0.78, |f| f.em);
            // As big as the plain letters next to it.
            return face(font, false, f64::from(scale) / 100.0 * em / 0.78, 0.01);
        }
        match style {
            TitleStyle::Cinematic => face("Marcellus", true, 0.84, 0.12),
            TitleStyle::Elegant => face("Gilda Display", false, 1.02, 0.01),
            TitleStyle::Bold => face("Bebas Neue", true, 1.28, 0.025),
            TitleStyle::Caption => PLAIN,
        }
    }

    /// The text as it is written.
    pub(crate) fn written<'t>(&self, text: &'t str) -> Cow<'t, str> {
        if self.capitals {
            text.to_uppercase().into()
        } else {
            text.into()
        }
    }

    /// Width of a written text at this size of the em square.
    pub(crate) fn width(&self, text: &str, size: f64) -> f64 {
        let measured = TABLE.faces.get(self.font);
        text.chars()
            .map(|c| {
                let letter = measured.and_then(|m| {
                    let at = TABLE.letters.chars().position(|l| l == c)?;
                    m.widths.get(at)
                });
                letter.map_or(USUAL, |w| f64::from(*w) / 1000.0) + self.spacing
            })
            .sum::<f64>()
            * size
    }

    /// Size of a subtitle whose em square is `size`, and how far its upper
    /// edge is above the foot of the letters.
    pub(crate) fn subtitle(&self, size: f64) -> (f64, f64) {
        let (em, rise) = TABLE
            .faces
            .get(self.font)
            .map_or((0.78, 0.95), |m| (m.em, m.rise));
        (size / em, size * rise)
    }
}

/// Small texts and second lines.
pub(crate) const PLAIN: Face<'static> = Face {
    font: "Barlow Medium",
    capitals: false,
    scale: 1.0,
    spacing: 0.01,
};

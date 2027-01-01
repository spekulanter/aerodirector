//! The colours of a film as one lookup table.
//!
//! Adjustments and creative looks are computed here and nowhere else: the
//! renderer writes the table to a `.cube` file for FFmpeg and the live preview
//! puts the same numbers into a texture, so both show the same colours.
//!
//! Values are gamma-encoded BT.709 RGB from 0 to 1.
#![allow(
    clippy::float_arithmetic,
    reason = "colour maths, no time or frame arithmetic"
)]

use aero_core::{model::CreativeLook, style::ColorAdjust};
use std::fmt::Write;

type Rgb = [f32; 3];

/// Points along one side of the table.
pub const SIZE: usize = 33;

/// Everything that colours one shot, in the order it is applied.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Grade {
    clip: Key,
    clip_look: u8,
    film: Key,
    film_look: u8,
    strength: u8,
}

type Key = [i8; 8];

fn key(a: ColorAdjust) -> Key {
    [
        a.exposure,
        a.contrast,
        a.highlights,
        a.shadows,
        a.temperature,
        a.tint,
        a.saturation,
        a.vibrance,
    ]
}

fn look_index(look: CreativeLook) -> u8 {
    CreativeLook::ALL
        .iter()
        .position(|l| *l == look)
        .and_then(|i| u8::try_from(i).ok())
        .unwrap_or(0)
}

impl Grade {
    /// The clip's own adjustments and look, then the film's. `strength` is the
    /// percentage of the film look that is used.
    pub fn new(
        clip: ColorAdjust,
        clip_look: CreativeLook,
        film: ColorAdjust,
        film_look: CreativeLook,
        strength: u8,
    ) -> Self {
        let film_look = if strength == 0 {
            0
        } else {
            look_index(film_look)
        };
        Self {
            clip: key(clip),
            clip_look: look_index(clip_look),
            film: key(film),
            film_look,
            strength: if film_look == 0 { 0 } else { strength.min(100) },
        }
    }

    /// Whether the picture stays exactly as shot.
    pub fn is_neutral(&self) -> bool {
        *self == Self::default()
    }

    pub fn apply(&self, rgb: Rgb) -> Rgb {
        let mut c = adjust(rgb, &self.clip);
        c = look(c, CreativeLook::ALL[usize::from(self.clip_look)]);
        c = adjust(c, &self.film);
        let graded = look(c, CreativeLook::ALL[usize::from(self.film_look)]);
        mix(c, graded, f32::from(self.strength) / 100.0).map(|v| v.clamp(0.0, 1.0))
    }

    /// The table with red changing fastest, as `.cube` files store it.
    pub fn table(&self) -> Vec<Rgb> {
        let last = (SIZE - 1) as f32;
        let mut out = Vec::with_capacity(SIZE * SIZE * SIZE);
        for b in 0..SIZE {
            for g in 0..SIZE {
                for r in 0..SIZE {
                    out.push(self.apply([r as f32 / last, g as f32 / last, b as f32 / last]));
                }
            }
        }
        out
    }

    /// The table as the text of a `.cube` file.
    pub fn cube(&self) -> String {
        let mut text = format!("LUT_3D_SIZE {SIZE}\n");
        for [r, g, b] in self.table() {
            let _ = writeln!(text, "{r:.6} {g:.6} {b:.6}");
        }
        text
    }
}

fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb {
    [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * t)
}

fn luma([r, g, b]: Rgb) -> f32 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn smooth(from: f32, to: f32, v: f32) -> f32 {
    let t = ((v - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Contrast as an S-curve that keeps black, white and `pivot` in place.
/// `amount` 1 changes nothing, more steepens the middle.
fn contrast(v: f32, amount: f32, pivot: f32) -> f32 {
    let v = v.clamp(0.0, 1.0);
    if v <= pivot {
        pivot * (v / pivot).powf(amount)
    } else {
        1.0 - (1.0 - pivot) * ((1.0 - v) / (1.0 - pivot)).powf(amount)
    }
}

fn saturate(c: Rgb, amount: f32) -> Rgb {
    let y = luma(c);
    c.map(|v| (y + (v - y) * amount).clamp(0.0, 1.0))
}

/// How colourful a colour is, 0 for grey to 1 for pure.
fn chroma(c: Rgb) -> f32 {
    let high = c[0].max(c[1]).max(c[2]);
    let low = c[0].min(c[1]).min(c[2]);
    if high <= 0.0 {
        0.0
    } else {
        (high - low) / high
    }
}

/// Hue in degrees, 0 for red, 120 for green, 240 for blue.
fn hue([r, g, b]: Rgb) -> f32 {
    let high = r.max(g).max(b);
    let range = high - r.min(g).min(b);
    if range <= 1e-6 {
        return 0.0;
    }
    let sector = if high == r {
        ((g - b) / range).rem_euclid(6.0)
    } else if high == g {
        (b - r) / range + 2.0
    } else {
        (r - g) / range + 4.0
    };
    sector * 60.0
}

/// 1 at `center`, falling smoothly to 0 at `width` degrees away.
fn near_hue(hue: f32, center: f32, width: f32) -> f32 {
    let away = (hue - center + 180.0).rem_euclid(360.0) - 180.0;
    1.0 - smooth(0.0, width, away.abs())
}

/// Turn the hue by `degrees`, keeping brightness.
fn turn_hue(c: Rgb, degrees: f32) -> Rgb {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let y = luma(c);
    // Rotation around the grey axis.
    let k = (1.0 - cos) / 3.0;
    let s = sin / 3f32.sqrt();
    let d = c.map(|v| v - y);
    let turned = [
        d[0] * (cos + k) + d[1] * (k - s) + d[2] * (k + s),
        d[0] * (k + s) + d[1] * (cos + k) + d[2] * (k - s),
        d[0] * (k - s) + d[1] * (k + s) + d[2] * (cos + k),
    ];
    let shift = luma(turned);
    turned.map(|v| (v - shift + y).clamp(0.0, 1.0))
}

fn adjust(c: Rgb, k: &Key) -> Rgb {
    if *k == Key::default() {
        return c;
    }
    let [
        exposure,
        contrast_by,
        highlights,
        shadows,
        temperature,
        tint,
        saturation,
        vibrance,
    ] = k.map(|v| f32::from(v) / 100.0);
    // Light is added and white balance is changed in linear light.
    let gain = 2f32.powf(exposure * 1.5);
    let mut balance = [
        1.0 + 0.28 * temperature + 0.10 * tint,
        1.0 - 0.16 * tint,
        1.0 - 0.30 * temperature + 0.10 * tint,
    ];
    let level = luma(balance);
    balance = balance.map(|v| v / level);
    let mut c = [0, 1, 2].map(|i| {
        let peak = gain * balance[i];
        let linear = c[i].clamp(0.0, 1.0).powf(2.2) * peak;
        // Highlights roll off to white instead of clipping.
        let rolled = if peak > 1.0 && linear > 0.6 {
            let roll = |v: f32| 1.0 - (-(v - 0.6) / 0.4).exp();
            0.6 + 0.4 * roll(linear) / roll(peak)
        } else {
            linear
        };
        rolled.powf(1.0 / 2.2)
    });
    let y = luma(c);
    // Each curve bends one end and leaves black, white and the other end where
    // they are; neither can turn a gradient around.
    let bend = |away: f32| {
        let t = (away / 0.6).min(1.0);
        away * (1.0 - t) * (1.0 - t)
    };
    let lift = shadows * 0.85 * bend(y) + highlights * 0.75 * bend(1.0 - y);
    if y > 1e-4 {
        c = c.map(|v| (v * (1.0 + lift / y)).clamp(0.0, 1.0));
    }
    if contrast_by != 0.0 {
        c = c.map(|v| contrast(v, 2f32.powf(contrast_by * 0.8), 0.45));
    }
    let muted = 1.0 - chroma(c);
    saturate(
        c,
        (1.0 + saturation) * (1.0 + vibrance * 0.9 * muted * smooth(0.02, 0.2, chroma(c))),
    )
}

/// What a creative look does, in the order it does it.
struct Recipe {
    contrast: f32,
    pivot: f32,
    /// Turn, saturation and brightness of greens (woods, meadows).
    greens: (f32, f32, f32),
    /// The same for blues (sky, water).
    blues: (f32, f32, f32),
    /// The same for reds and oranges (roofs, soil, skin, low sun).
    warms: (f32, f32, f32),
    saturation: f32,
    /// Colour added to the dark, middle and bright parts.
    shadows: Rgb,
    middle: Rgb,
    lights: Rgb,
    /// Black and white points of the finished picture.
    black: f32,
    white: f32,
}

const PLAIN: Recipe = Recipe {
    contrast: 1.0,
    pivot: 0.42,
    greens: (0.0, 1.0, 0.0),
    blues: (0.0, 1.0, 0.0),
    warms: (0.0, 1.0, 0.0),
    saturation: 1.0,
    shadows: [0.0; 3],
    middle: [0.0; 3],
    lights: [0.0; 3],
    black: 0.0,
    white: 1.0,
};

fn recipe(look: CreativeLook) -> Recipe {
    match look {
        CreativeLook::None | CreativeLook::BlackWhite => PLAIN,
        CreativeLook::NaturalPop => Recipe {
            contrast: 1.12,
            greens: (-4.0, 1.04, 0.0),
            blues: (-3.0, 1.12, -0.03),
            saturation: 1.10,
            lights: [0.006, 0.002, -0.004],
            ..PLAIN
        },
        CreativeLook::WarmCinematic => Recipe {
            contrast: 1.20,
            pivot: 0.40,
            greens: (-14.0, 0.78, -0.02),
            blues: (-10.0, 0.86, -0.04),
            warms: PLAIN.warms,
            saturation: 1.02,
            shadows: [-0.012, 0.004, 0.018],
            middle: [0.020, 0.004, -0.014],
            lights: [0.034, 0.012, -0.034],
            black: 0.018,
            white: 0.985,
        },
        CreativeLook::Vivid => Recipe {
            contrast: 1.20,
            greens: (3.0, 1.18, 0.0),
            blues: (-4.0, 1.24, -0.05),
            saturation: 1.20,
            ..PLAIN
        },
        CreativeLook::CoolTeal => Recipe {
            contrast: 1.22,
            pivot: 0.40,
            greens: (22.0, 0.62, -0.03),
            blues: (-20.0, 1.05, -0.04),
            warms: PLAIN.warms,
            saturation: 1.0,
            shadows: [-0.034, 0.010, 0.030],
            middle: [0.004, 0.0, 0.0],
            lights: [0.040, 0.010, -0.036],
            black: 0.012,
            white: 0.99,
        },
        CreativeLook::OrangeTeal => Recipe {
            contrast: 1.24,
            pivot: 0.41,
            greens: (-18.0, 0.62, -0.03),
            blues: (-26.0, 1.06, -0.05),
            warms: (4.0, 1.24, 0.02),
            saturation: 1.05,
            shadows: [-0.036, 0.008, 0.028],
            middle: [0.010, 0.0, -0.006],
            lights: [0.042, 0.014, -0.034],
            black: 0.012,
            white: 0.99,
        },
        CreativeLook::GoldenHour => Recipe {
            contrast: 1.08,
            pivot: 0.44,
            greens: (-20.0, 0.92, 0.01),
            blues: (-6.0, 0.70, 0.0),
            warms: PLAIN.warms,
            saturation: 1.06,
            shadows: [0.016, 0.0, -0.008],
            middle: [0.046, 0.012, -0.040],
            lights: [0.052, 0.022, -0.060],
            black: 0.012,
            white: 1.0,
        },
        CreativeLook::Moody => Recipe {
            contrast: 1.42,
            pivot: 0.50,
            greens: (-10.0, 0.52, -0.05),
            blues: (-8.0, 0.66, -0.06),
            warms: PLAIN.warms,
            saturation: 0.82,
            shadows: [-0.014, 0.0, 0.020],
            middle: [0.0, 0.0, 0.004],
            lights: [0.012, 0.004, -0.010],
            black: 0.020,
            white: 0.93,
        },
        CreativeLook::Faded => Recipe {
            contrast: 0.96,
            pivot: 0.45,
            greens: (-12.0, 0.72, 0.0),
            blues: (-14.0, 0.76, 0.0),
            warms: PLAIN.warms,
            saturation: 0.86,
            shadows: [0.010, 0.006, 0.026],
            middle: [0.014, 0.004, -0.008],
            lights: [0.016, 0.008, -0.024],
            black: 0.075,
            white: 0.955,
        },
    }
}

fn look(c: Rgb, look: CreativeLook) -> Rgb {
    if look == CreativeLook::None {
        return c;
    }
    if look == CreativeLook::BlackWhite {
        // Like a yellow filter in front of the lens: skies darken, woods stay
        // open.
        let y = (0.36 * c[0] + 0.58 * c[1] + 0.06 * c[2]).clamp(0.0, 1.0);
        let y = 0.015 + 0.975 * contrast(y, 1.24, 0.44);
        return [y; 3];
    }
    let r = recipe(look);
    let mut c = c.map(|v| v.clamp(0.0, 1.0));
    let colourful = smooth(0.05, 0.25, chroma(c));
    for (center, width, (turn, saturation, light)) in [
        (105.0, 65.0, r.greens),
        (215.0, 60.0, r.blues),
        (22.0, 42.0, r.warms),
    ] {
        if (turn, saturation, light) == PLAIN.warms {
            continue;
        }
        let near = near_hue(hue(c), center, width) * colourful;
        if near > 0.0 {
            c = turn_hue(c, turn * near);
            c = saturate(c, 1.0 + (saturation - 1.0) * near);
            c = c.map(|v| (v * (1.0 + light * near * 2.0)).clamp(0.0, 1.0));
        }
    }
    c = c.map(|v| contrast(v, r.contrast, r.pivot));
    c = saturate(c, r.saturation);
    let y = luma(c);
    let dark = 1.0 - smooth(0.0, 0.5, y);
    let bright = smooth(0.45, 1.0, y);
    let middle = (1.0 - dark - bright).max(0.0);
    [0, 1, 2].map(|i| {
        let toned = c[i] + r.shadows[i] * dark + r.middle[i] * middle + r.lights[i] * bright;
        r.black + (r.white - r.black) * toned.clamp(0.0, 1.0)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn film(look: CreativeLook, strength: u8) -> Grade {
        Grade::new(
            ColorAdjust::default(),
            CreativeLook::None,
            ColorAdjust::default(),
            look,
            strength,
        )
    }

    fn adjusted(adjust: ColorAdjust) -> Grade {
        Grade::new(
            adjust,
            CreativeLook::None,
            ColorAdjust::default(),
            CreativeLook::None,
            100,
        )
    }

    #[test]
    fn untouched_colours_need_no_table() {
        assert!(film(CreativeLook::None, 100).is_neutral());
        assert!(film(CreativeLook::Moody, 0).is_neutral());
        assert!(!film(CreativeLook::Moody, 1).is_neutral());
        for c in Grade::default().table() {
            assert_eq!(c, Grade::default().apply(c));
        }
    }

    #[test]
    fn greys_never_go_backwards_and_stay_in_range() {
        for look in CreativeLook::ALL {
            for strength in [50, 100] {
                let grade = film(look, strength);
                let mut before = -1.0;
                for step in 0..=255 {
                    let v = step as f32 / 255.0;
                    let y = luma(grade.apply([v; 3]));
                    assert!(y + 1e-4 >= before, "{look:?} at {step}");
                    before = y;
                }
            }
        }
        for value in [-100, 100] {
            for field in 0..8 {
                let mut k = Key::default();
                k[field] = value;
                let mut before = -1.0;
                for step in 0..=255 {
                    let y = luma(adjust([step as f32 / 255.0; 3], &k).map(|v| v.clamp(0.0, 1.0)));
                    assert!(y + 2e-3 >= before, "field {field} {value} at {step}");
                    before = y;
                }
            }
        }
    }

    #[test]
    fn neighbouring_colours_stay_neighbours() {
        // A jump in the table shows as a hard edge in a smooth sky.
        for look in CreativeLook::ALL {
            let table = film(look, 100).table();
            for (i, c) in table.iter().enumerate() {
                if i % SIZE != SIZE - 1 {
                    let next = table[i + 1];
                    let jump = (0..3).map(|k| (c[k] - next[k]).abs()).fold(0.0, f32::max);
                    assert!(jump < 0.16, "{look:?} jumps by {jump} at {i}");
                }
            }
        }
    }

    #[test]
    fn adjustments_do_what_they_say() {
        let grey = [0.5, 0.5, 0.5];
        let warm = adjusted(ColorAdjust {
            temperature: 60,
            ..ColorAdjust::default()
        })
        .apply(grey);
        assert!(warm[0] > 0.52 && warm[2] < 0.48, "{warm:?}");
        let bright = adjusted(ColorAdjust {
            exposure: 40,
            ..ColorAdjust::default()
        })
        .apply(grey);
        assert!(luma(bright) > 0.55, "{bright:?}");
        let blue = [0.35, 0.5, 0.8];
        let bw = film(CreativeLook::BlackWhite, 100).apply(blue);
        assert!(bw[0] == bw[1] && bw[1] == bw[2]);
        let dull = adjusted(ColorAdjust {
            saturation: -100,
            ..ColorAdjust::default()
        })
        .apply(blue);
        assert!((dull[0] - dull[2]).abs() < 1e-3, "{dull:?}");
    }

    #[test]
    fn the_file_has_one_line_per_point() {
        let cube = film(CreativeLook::Vivid, 100).cube();
        assert!(cube.starts_with("LUT_3D_SIZE 33\n"));
        assert_eq!(cube.lines().count(), 1 + SIZE.pow(3));
    }

    /// The live preview computes the same table in TypeScript. Both sides are
    /// held to these numbers.
    #[test]
    fn the_live_preview_has_the_same_colours() {
        let colours = [
            [0.0, 0.0, 0.0],
            [1.0, 1.0, 1.0],
            [0.5, 0.5, 0.5],
            [0.9, 0.2, 0.1],
            [0.2, 0.45, 0.15],
            [0.35, 0.55, 0.85],
            [0.8, 0.7, 0.55],
            [0.06, 0.09, 0.12],
        ];
        let odd = ColorAdjust {
            exposure: 25,
            contrast: 30,
            highlights: -40,
            shadows: 35,
            temperature: 20,
            tint: -15,
            saturation: 10,
            vibrance: 45,
        };
        let mut rows = Vec::new();
        for film in CreativeLook::ALL {
            for (clip, clip_look, strength) in [
                (ColorAdjust::default(), CreativeLook::None, 100),
                (odd, CreativeLook::Faded, 60),
            ] {
                let grade = Grade::new(clip, clip_look, ColorAdjust::default(), film, strength);
                rows.push(serde_json::json!({
                    "clip": clip, "clip_look": clip_look, "film_look": film, "strength": strength,
                    "out": colours.map(|c| grade.apply(c).map(|v| (v * 10_000.0).round() as i32)),
                }));
            }
        }
        let wanted = serde_json::json!({ "colours": colours, "rows": rows });
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/desktop/ui/src/player/grade.vectors.json");
        if std::env::var_os("AERODIRECTOR_GENERATE_VECTORS").is_some() {
            std::fs::write(&path, format!("{wanted}\n")).unwrap();
        }
        let kept: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert_eq!(kept["rows"], wanted["rows"]);
    }
}

//! Bringing the colours of one shot to those of another.
//!
//! Two drones, or one drone an hour later, film the same meadow in different
//! colours. What is compared is how bright and how contrasty a picture is, how
//! strong its colours are and which way its grey parts lean. Roads, roofs and
//! clouds tell the white balance: a wood may stay green next to a lake, and a
//! picture without anything grey keeps its balance. The answer is a set of the
//! usual adjustments, so a person can go on from there.
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_precision_loss,
    clippy::cast_sign_loss,
    reason = "colour maths, no time or frame arithmetic"
)]

use crate::color::Grade;
use aero_core::{model::CreativeLook, style::ColorAdjust};

/// Red, green and blue from 0 to 1.
pub type Rgb = [f32; 3];

/// What is measured, each from 0 to about 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tone {
    of: [f32; 5],
    /// How much of the picture is grey, 1 when it is enough to be sure.
    sure: f32,
}

/// Which adjustment moves which measure, and how far one step of it goes at
/// most when shots are matched.
const WAYS: [(usize, i8); 5] = [
    (LIGHT, 32),
    (SPREAD, 14),
    (WARM, 28),
    (GREEN, 12),
    (STRENGTH, 20),
];
const LIGHT: usize = 0;
const SPREAD: usize = 1;
const WARM: usize = 2;
const GREEN: usize = 3;
const STRENGTH: usize = 4;

/// Differences larger than these come from what was filmed, not from the
/// camera, and are only partly evened out: an evening stays an evening.
const FAR: [f32; 5] = [0.16, 0.16, 0.05, 0.03, 0.05];
/// How much of a difference is the camera's: what is in the picture changes its
/// contrast more than its white balance.
const SHARE: [f32; 5] = [0.7, 0.4, 1.0, 1.0, 0.5];
/// Colour up to which a pixel may be a grey one, and the part of the picture
/// that has to be grey.
const GREY: f32 = 0.055;
const ENOUGH: f32 = 0.15;

fn luma([r, g, b]: Rgb) -> f32 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn mean(values: impl Iterator<Item = f32>) -> f32 {
    let (sum, n) = values.fold((0.0, 0u32), |(sum, n), v| (sum + v, n + 1));
    if n == 0 { 0.0 } else { sum / n as f32 }
}

impl Tone {
    /// Measure pixels with values from 0 to 1.
    pub fn of(pixels: &[Rgb]) -> Self {
        let mut lights: Vec<f32> = pixels.iter().map(|p| luma(*p)).collect();
        lights.sort_by(f32::total_cmp);
        let at = |part: f32| {
            lights
                .get(((lights.len().saturating_sub(1)) as f32 * part) as usize)
                .copied()
                .unwrap_or(0.0)
        };
        // Blue and red compared with the light of the pixel.
        let colors: Vec<(f32, f32, f32)> = pixels
            .iter()
            .filter(|p| (0.12..0.96).contains(&luma(**p)))
            .map(|p| {
                let y = luma(*p);
                let (blue, red) = ((p[2] - y) / 1.8556, (p[0] - y) / 1.5748);
                (blue.hypot(red), blue, red)
            })
            .collect();
        let grey = || colors.iter().filter(|c| c.0 < GREY);
        let (blue, red) = (mean(grey().map(|c| c.1)), mean(grey().map(|c| c.2)));
        let of = [
            (at(0.25) + at(0.5) + at(0.75)) / 3.0,
            at(0.9) - at(0.1),
            red - blue,
            -red - blue,
            mean(colors.iter().map(|c| c.0)),
        ];
        let share = grey().count() as f32 / pixels.len().max(1) as f32;
        Self {
            of,
            sure: (share / ENOUGH).min(1.0),
        }
    }

    /// How differently two shots look, 0 for the same.
    pub fn distance(&self, other: &Self) -> f32 {
        (0..5)
            .map(|i| ((self.of[i] - other.of[i]) / FAR[i]).powi(2))
            .sum::<f32>()
            .sqrt()
    }

    /// This tone on its way to `other`: `strength` of a small difference, less
    /// of a large one.
    fn towards(&self, other: &Self, strength: f32) -> [f32; 5] {
        let sure = self.sure.min(other.sure);
        std::array::from_fn(|i| {
            let away = (other.of[i] - self.of[i]) / FAR[i];
            let sure = if matches!(i, WARM | GREEN) { sure } else { 1.0 };
            self.of[i] + strength * SHARE[i] * sure * FAR[i] * away.tanh()
        })
    }
}

fn field(adjust: &mut ColorAdjust, measure: usize) -> &mut i8 {
    match measure {
        LIGHT => &mut adjust.exposure,
        SPREAD => &mut adjust.contrast,
        WARM => &mut adjust.temperature,
        GREEN => &mut adjust.tint,
        _ => &mut adjust.saturation,
    }
}

/// Pixels from three bytes each: red, green, blue.
pub fn pixels(rgb: &[u8]) -> Vec<Rgb> {
    let whole = rgb.as_chunks::<3>().0.iter();
    whole.map(|p| p.map(|v| f32::from(v) / 255.0)).collect()
}

/// The pixels as they are seen with these adjustments.
pub fn seen(pixels: &[Rgb], adjust: ColorAdjust, look: CreativeLook) -> Vec<Rgb> {
    let grade = Grade::new(
        adjust,
        look,
        ColorAdjust::default(),
        CreativeLook::None,
        100,
    );
    pixels.iter().map(|p| grade.apply(*p)).collect()
}

/// Adjustments that bring `pixels` near to `wanted`. Highlights, shadows and
/// vibrance of `kept` stay as they are. `strength` is in percent.
pub fn matched(
    pixels: &[Rgb],
    kept: ColorAdjust,
    look: CreativeLook,
    wanted: &Tone,
    strength: u8,
) -> ColorAdjust {
    let mut adjust = ColorAdjust {
        exposure: 0,
        contrast: 0,
        temperature: 0,
        tint: 0,
        saturation: 0,
        ..kept
    };
    let measure = |adjust: ColorAdjust| Tone::of(&seen(pixels, adjust, look));
    let mut now = measure(adjust);
    let goal = now.towards(wanted, f32::from(strength.min(100)) / 100.0);
    // Each measure is moved mostly by one adjustment, so a few rounds of
    // walking along one after the other are enough.
    for _ in 0..6 {
        let before = adjust;
        for (i, most) in WAYS {
            let missing = goal[i] - now.of[i];
            let was = *field(&mut adjust, i);
            // How much the measure changes with the adjustment, looked up around
            // the place where it is.
            let probe = if was < 50 { 8 } else { -8 };
            let mut tried = adjust;
            *field(&mut tried, i) = was + probe;
            let slope = (measure(tried).of[i] - now.of[i]) / f32::from(probe);
            if slope.abs() < 1e-5 {
                continue;
            }
            let step = (missing / slope).round().clamp(-25.0, 25.0) as i8;
            *field(&mut adjust, i) = (was + step).clamp(-most, most);
            now = measure(adjust);
        }
        if adjust == before {
            break;
        }
    }
    // What nobody would see is no change.
    for (i, _) in WAYS {
        let value = field(&mut adjust, i);
        if value.abs() < 2 {
            *value = 0;
        }
    }
    adjust
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A small landscape: sky, a wood, a grey road and a bright house.
    fn land() -> Vec<Rgb> {
        let mut out = Vec::new();
        for i in 0..400 {
            let t = i as f32 / 400.0;
            out.push([0.45 + 0.3 * t, 0.58 + 0.25 * t, 0.78 + 0.12 * t]);
            out.push([0.10 + 0.25 * t, 0.18 + 0.32 * t, 0.08 + 0.18 * t]);
            let grey = 0.25 + 0.45 * t;
            out.push([grey, grey * 0.99, grey * 0.97]);
        }
        out
    }

    #[test]
    fn a_shot_of_another_camera_gets_the_colours_of_the_first() {
        let first = land();
        let wanted = Tone::of(&first);
        for other in [
            ColorAdjust {
                temperature: 18,
                exposure: -14,
                ..ColorAdjust::default()
            },
            ColorAdjust {
                temperature: -14,
                tint: 10,
                saturation: -20,
                contrast: 12,
                ..ColorAdjust::default()
            },
        ] {
            let shot = seen(&first, other, CreativeLook::None);
            let far = Tone::of(&shot).distance(&wanted);
            let adjust = matched(
                &shot,
                ColorAdjust::default(),
                CreativeLook::None,
                &wanted,
                100,
            );
            let near = Tone::of(&seen(&shot, adjust, CreativeLook::None)).distance(&wanted);
            assert!(
                near < far * 0.6,
                "{other:?}: {far} to {near} with {adjust:?}"
            );
            assert!(adjust.is_valid());
        }
    }

    #[test]
    fn a_shot_that_fits_stays_as_it_is_and_an_evening_stays_an_evening() {
        let noon = land();
        let wanted = Tone::of(&noon);
        let same = matched(
            &noon,
            ColorAdjust::default(),
            CreativeLook::None,
            &wanted,
            100,
        );
        assert_eq!(same, ColorAdjust::default());
        let sun = ColorAdjust {
            temperature: 90,
            exposure: -50,
            ..ColorAdjust::default()
        };
        let evening = seen(&noon, sun, CreativeLook::None);
        let kept = ColorAdjust {
            shadows: 20,
            ..ColorAdjust::default()
        };
        let adjust = matched(&evening, kept, CreativeLook::None, &wanted, 70);
        assert_eq!(adjust.shadows, 20);
        let warmth = |pixels: &[Rgb]| mean(pixels.iter().map(|p| p[0] - p[2]));
        let after = seen(&evening, adjust, CreativeLook::None);
        let left = (warmth(&after) - warmth(&noon)) / (warmth(&evening) - warmth(&noon));
        assert!(left > 0.5, "{left} of the evening is left with {adjust:?}");
    }
}

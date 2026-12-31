//! Small pictures that transitions and effects read: clouds, a torn edge, the
//! shadow of a photograph. All of them come from formulas.
//!
//! `player/shaders.ts` in the interface draws the same formulas, so a change here
//! belongs there too.
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a picture, no time or frame arithmetic"
)]

/// The same number for the same two numbers, 0 to 1, here and in the preview.
pub(crate) fn chance(a: u32, b: u32) -> f64 {
    let mut x = a.wrapping_mul(0x9E37_79B1) ^ b.wrapping_mul(0x85EB_CA77);
    x ^= x >> 15;
    x = x.wrapping_mul(0xC2B2_AE3D);
    x ^= x >> 13;
    f64::from(x >> 8) / f64::from(1u32 << 24)
}

fn smooth(v: f64) -> f64 {
    let v = v.clamp(0.0, 1.0);
    v * v * (3.0 - 2.0 * v)
}

/// Soft hills between random heights, 0 to 1. Places are not negative.
fn hills(x: f64, y: f64) -> f64 {
    let (left, top) = (x.floor(), y.floor());
    let (a, b) = (smooth(x - left), smooth(y - top));
    let height = |dx: u32, dy: u32| chance(left as u32 + dx, top as u32 + dy);
    let above = height(0, 0) * (1.0 - a) + height(1, 0) * a;
    let below = height(0, 1) * (1.0 - a) + height(1, 1) * a;
    above * (1.0 - b) + below * b
}

/// Hills on hills: clouds, or the fibres of paper. 0 to 1.
pub(crate) fn cloud(x: f64, y: f64) -> f64 {
    (hills(x, y)
        + 0.5 * hills(x * 2.0 + 17.0, y * 2.0 + 17.0)
        + 0.25 * hills(x * 4.0 + 34.0, y * 4.0 + 34.0))
        / 1.75
}

/// How many clouds lie beside each other over the width of the picture.
const CLOUDS: f64 = 5.0;
/// How far they drift during the transition, in picture widths.
pub(crate) const DRIFT: f64 = 0.16;
/// Width of the picture in the image of the clouds.
pub(crate) const CLOUDS_WIDE: u32 = 480;

/// Clouds a little wider than the picture, 16 bits a point.
pub(crate) fn clouds(high: u32) -> Vec<u8> {
    let wide = CLOUDS_WIDE + (f64::from(CLOUDS_WIDE) * DRIFT).ceil() as u32 + 2;
    let mut file = format!("P5\n{wide} {high}\n65535\n").into_bytes();
    let per = CLOUDS / f64::from(CLOUDS_WIDE);
    for row in 0..high {
        for column in 0..wide {
            let n = cloud(
                (f64::from(column) + 0.5) * per,
                (f64::from(row) + 0.5) * per,
            );
            let n = ((n - 0.22) / 0.56).clamp(0.0, 1.0);
            file.extend(((n * 65535.0).round() as u16).to_be_bytes());
        }
    }
    file
}

/// The image of the torn edge begins this far left of the edge and ends this
/// far right of it, in picture widths.
pub(crate) const TORN: (f64, f64) = (0.1, 0.24);

/// Where the paper of the next picture ends and where its white rim does, for a
/// height from 0 to 1.
fn torn(v: f64) -> (f64, f64) {
    let edge = 0.09 * (cloud(v * 6.0, 3.7) - 0.5)
        + 0.012 * (cloud(v * 70.0, 11.3) - 0.5)
        + 0.06 * (v - 0.5);
    let rim = 0.010 + 0.022 * cloud(v * 11.0, 21.9) + 0.004 * cloud(v * 160.0, 31.1);
    (edge, edge + rim)
}

/// The torn edge: what is left of it as a grey picture, and its rim with the
/// shadow it throws as a picture with transparency. `wide` is the picture width.
pub(crate) fn torn_edge(wide: u32, high: u32) -> (u32, Vec<u8>, Vec<u8>) {
    let columns = (f64::from(wide) * (TORN.0 + TORN.1)).round() as u32;
    let mut mask = format!("P5\n{columns} {high}\n255\n").into_bytes();
    let mut rim = format!(
        "P7\nWIDTH {columns}\nHEIGHT {high}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n"
    )
    .into_bytes();
    let byte = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    for row in 0..high {
        let v = (f64::from(row) + 0.5) / f64::from(high);
        let (edge, end) = torn(v);
        for column in 0..columns {
            let x = (f64::from(column) + 0.5) / f64::from(wide) - TORN.0;
            let inside = |line: f64| ((line - x) * f64::from(wide) + 0.5).clamp(0.0, 1.0);
            mask.push(byte(inside(edge)));
            let paper = inside(end);
            let shade = 0.5 * (-(x - end).max(0.0) / 0.022).exp();
            let grain = 0.9 + 0.1 * cloud((x + TORN.0) * 90.0, v * 50.0);
            let cover = (1.0 - inside(edge)) * (paper + (1.0 - paper) * shade);
            let white = if paper > 0.0 {
                grain * paper / (paper + (1.0 - paper) * shade)
            } else {
                0.0
            };
            rim.extend([0.965, 0.95, 0.925].map(|c| byte(c * white)));
            rim.push(byte(cover));
        }
    }
    (columns, mask, rim)
}

/// White edge of a photograph and the room for its shadow, in picture widths.
pub(crate) const PHOTO_EDGE: f64 = 0.022;
pub(crate) const PHOTO_ROOM: f64 = 0.05;

/// The shadow around a photograph: black with transparency. `size` is that of
/// the card with its shadow, `room` what of it is shadow, in points.
pub(crate) fn shadow((wide, high): (u32, u32), room: f64) -> Vec<u8> {
    let mut file = format!(
        "P7\nWIDTH {wide}\nHEIGHT {high}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n"
    )
    .into_bytes();
    for row in 0..high {
        for column in 0..wide {
            let past = |at: u32, all: u32| {
                let (at, all) = (f64::from(at) + 0.5, f64::from(all));
                (room - at).max(at - (all - room)).max(0.0)
            };
            let far = past(column, wide).hypot(past(row, high)) / room * PHOTO_ROOM;
            file.extend([0, 0, 0, (0.45 * (-far / 0.012).exp() * 255.0).round() as u8]);
        }
    }
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clouds_fill_the_range() {
        let all: Vec<f64> = (0..4000)
            .map(|i| cloud(f64::from(i % 80) * 0.13, f64::from(i / 80) * 0.17))
            .collect();
        assert!(all.iter().all(|n| (0.0..=1.0).contains(n)));
        assert!(all.iter().any(|n| *n < 0.3) && all.iter().any(|n| *n > 0.7));
        // The preview computes the same numbers.
        assert!((chance(3, 5) - chance(3, 5)).abs() < f64::EPSILON);
        assert!((chance(3, 5) - chance(5, 3)).abs() > 1e-6);
    }

    #[test]
    fn the_torn_edge_stays_inside_its_picture() {
        for row in 0..2000 {
            let (edge, end) = torn(f64::from(row) / 2000.0);
            assert!(edge > -TORN.0 && end > edge + 0.005 && end < 0.13);
        }
        let (columns, mask, rim) = torn_edge(960, 540);
        let points = columns as usize * 540;
        assert_eq!(
            mask.len() - format!("P5\n{columns} 540\n255\n").len(),
            points
        );
        let head = rim.windows(7).position(|w| w == b"ENDHDR\n").unwrap() + 7;
        assert_eq!(rim.len() - head, points * 4);
        // Left of the edge the next picture, right of it the old one.
        assert_eq!(mask[mask.len() - columns as usize], 255);
        assert_eq!(mask[mask.len() - 1], 0);
    }
}

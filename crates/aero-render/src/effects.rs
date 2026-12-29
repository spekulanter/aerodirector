//! Digital moves inside the frame and effects that last a whole clip.
//!
//! `player/shaders.ts` in the interface draws the same formulas, so a change here
//! belongs there too.
#![allow(
    clippy::float_arithmetic,
    reason = "a picture, no time or frame arithmetic"
)]

use aero_core::{
    style::{ClipEffect, ClipMotion},
    time::Rational32,
};

/// How much closer a slow move gets, in percent.
const MOTION_PERCENT: u32 = 8;
/// Beats closer together than this many tenths of a second count as one.
const BEAT_GAP_TENTHS: u64 = 4;

/// The frame being drawn, from 0. FFmpeg's `perspective` counts from 1.
pub(crate) const FRAME: &str = "(on-1)";

/// Everything an effect needs to know about its clip.
pub(crate) struct Shown<'a> {
    pub size: (u32, u32),
    pub rate: Rational32,
    pub pixels: &'static str,
    /// Frames of the clip, with those under the next transition.
    pub frames: u64,
    /// Frames of the clip on which a beat falls.
    pub hits: &'a [u64],
}

/// Frames in which something should happen in a clip that starts at `first`:
/// the beats of the music, or every half second when there are none.
pub(crate) fn hits(beats: &[u64], first: u64, frames: u64, rate: Rational32) -> Vec<u64> {
    let per_second = |tenths: u64| {
        (tenths * u64::from(rate.num.unsigned_abs()))
            .div_ceil(10 * u64::from(rate.den.unsigned_abs()))
            .max(1)
    };
    let gap = per_second(BEAT_GAP_TENTHS);
    let mut found: Vec<u64> = Vec::new();
    // A cut on the beat can sit a frame beside it.
    for beat in beats
        .iter()
        .filter(|b| **b + 2 >= first && **b < first + frames)
    {
        let at = beat.saturating_sub(first);
        if found.last().is_none_or(|last| at >= last + gap) {
            found.push(at);
        }
    }
    if found.is_empty() {
        let half = per_second(5) as usize;
        found = (0..frames).step_by(half).collect();
    }
    found
}

/// Strength of what follows each beat: `shape` of the seconds since it.
fn after_beats(shown: &Shown<'_>, shape: &str) -> String {
    let (num, den) = (shown.rate.num, shown.rate.den);
    let parts: Vec<String> = shown
        .hits
        .iter()
        .enumerate()
        .map(|(i, at)| {
            let end = shown
                .hits
                .get(i + 1)
                .copied()
                .unwrap_or(shown.frames.max(at + 1));
            let since = format!("(({FRAME}-{at})*{den}/{num})");
            format!(
                "between({FRAME},{at},{})*{}",
                end - 1,
                shape.replace('T', &since)
            )
        })
        .collect();
    format!("({})", parts.join("+"))
}

/// The digital camera: a move and what the beats do to it. The corners of the
/// visible part move by fractions of a pixel, so the picture never steps.
/// `None` when the whole picture stands still.
pub(crate) fn camera(motion: ClipMotion, effect: ClipEffect, shown: &Shown<'_>) -> Option<String> {
    let on_beat = matches!(effect, ClipEffect::Pulse | ClipEffect::Shake);
    if motion == ClipMotion::None && !on_beat {
        return None;
    }
    let last = shown.frames.saturating_sub(1).max(1);
    let p = format!("min({FRAME}/{last},1)");
    let half = || "0.5".to_owned();
    // Part of the width and height that is cut off, and where the visible part
    // sits inside it (0.5 is the middle).
    let most = format!("({MOTION_PERCENT}/{})", 100 + MOTION_PERCENT);
    let (mut cut, x, y) = match motion {
        ClipMotion::None => ("0".into(), half(), half()),
        ClipMotion::PushIn => (format!("{most}*{p}"), half(), half()),
        ClipMotion::PullOut => (format!("{most}*(1-{p})"), half(), half()),
        ClipMotion::DriftLeft => (most, format!("(1-{p})"), half()),
        ClipMotion::DriftRight => (most, p.clone(), half()),
        ClipMotion::DriftUp => (most, half(), format!("(1-{p})")),
        ClipMotion::DriftDown => (most, half(), p.clone()),
        ClipMotion::SnapIn => (
            format!(
                "0.2*(1-pow(1-min({FRAME}*{}/({}*0.4),1),3))",
                shown.rate.den, shown.rate.num
            ),
            half(),
            half(),
        ),
        ClipMotion::RollLeft | ClipMotion::RollRight => ("0.1".into(), half(), half()),
    };
    let turn = match motion {
        ClipMotion::RollLeft => Some(format!("((1-2*{p})*0.0611)")),
        ClipMotion::RollRight => Some(format!("((2*{p}-1)*0.0611)")),
        _ => None,
    };
    let (mut aside, mut down) = (String::new(), String::new());
    match effect {
        ClipEffect::Pulse => {
            let near = after_beats(shown, "exp(-6*T)");
            cut = format!("(1-(1-{cut})/(1+0.07*{near}))");
        }
        ClipEffect::Shake => {
            // The visible part shrinks around its own middle, so it has room on
            // every side even at the end of a move.
            let throw = |place: &str, swing: &str| {
                let shape = format!("exp(-7*T)*sin({swing})");
                format!(
                    "+(0.03*(1-{cut})*(0.5-{place})+0.012*{})",
                    after_beats(shown, &shape)
                )
            };
            aside = throw(&x, "69*T");
            down = throw(&y, "50*T+1");
            cut = format!("(1-(1-{cut})*0.97)");
        }
        _ => {}
    }
    let corners = if let Some(turn) = turn {
        let corner = |dx: &str, dy: &str| {
            let (dx, dy) = (format!("({dx}W/2)"), format!("({dy}H/2)"));
            (
                format!(
                    "W*({cut}*{x}+(1-{cut})/2{aside})+(1-{cut})*(cos{turn}*{dx}+sin{turn}*{dy})"
                ),
                format!(
                    "H*({cut}*{y}+(1-{cut})/2{down})+(1-{cut})*(cos{turn}*{dy}-sin{turn}*{dx})"
                ),
            )
        };
        [
            corner("-", "-"),
            corner("", "-"),
            corner("-", ""),
            corner("", ""),
        ]
    } else {
        let left = format!("W*({cut}*{x}{aside})");
        let right = format!("W-W*({cut}*(1-{x}){})", aside.replacen('+', "-", 1));
        let top = format!("H*({cut}*{y}{down})");
        let bottom = format!("H-H*({cut}*(1-{y}){})", down.replacen('+', "-", 1));
        [
            (left.clone(), top.clone()),
            (right.clone(), top),
            (left, bottom.clone()),
            (right, bottom),
        ]
    };
    let places: Vec<String> = corners
        .iter()
        .enumerate()
        .map(|(i, (x, y))| format!("x{i}='{x}':y{i}='{y}'"))
        .collect();
    Some(format!(
        "perspective={}:interpolation=cubic:eval=frame",
        places.join(":")
    ))
}

/// What the digital camera sees in one frame: the same numbers as `camera`
/// gives FFmpeg.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct View {
    /// The visible part of the picture: left, top, width, height.
    pub window: [f64; 4],
    /// How far the picture is turned, in radians.
    pub turn: f64,
}

impl View {
    /// Where a place of the picture is on the screen, both from 0 to 1.
    pub(crate) fn seen(&self, (x, y): (f64, f64), aspect: f64) -> (f64, f64) {
        let [left, top, width, height] = self.window;
        let dx = (x - left - width / 2.0) / width * aspect;
        let dy = (y - top - height / 2.0) / height;
        let (sin, cos) = self.turn.sin_cos();
        (
            (cos * dx - sin * dy) / aspect + 0.5,
            sin * dx + cos * dy + 0.5,
        )
    }

    /// The other way: which place of the picture is at a place of the screen.
    pub(crate) fn under(&self, (x, y): (f64, f64), aspect: f64) -> (f64, f64) {
        let [left, top, width, height] = self.window;
        let (dx, dy) = ((x - 0.5) * aspect, y - 0.5);
        let (sin, cos) = self.turn.sin_cos();
        (
            (cos * dx + sin * dy) / aspect * width + left + width / 2.0,
            (cos * dy - sin * dx) * height + top + height / 2.0,
        )
    }
}

/// `part` is how much of the clip has been shown, `beat` the seconds since the
/// last beat in it.
pub(crate) fn view(
    motion: ClipMotion,
    effect: ClipEffect,
    part: f64,
    seconds: f64,
    beat: Option<f64>,
) -> View {
    let p = part.clamp(0.0, 1.0);
    let most = f64::from(MOTION_PERCENT) / f64::from(100 + MOTION_PERCENT);
    let (mut cut, x, y, turn) = match motion {
        ClipMotion::None => (0.0, 0.5, 0.5, 0.0),
        ClipMotion::PushIn => (most * p, 0.5, 0.5, 0.0),
        ClipMotion::PullOut => (most * (1.0 - p), 0.5, 0.5, 0.0),
        ClipMotion::DriftLeft => (most, 1.0 - p, 0.5, 0.0),
        ClipMotion::DriftRight => (most, p, 0.5, 0.0),
        ClipMotion::DriftUp => (most, 0.5, 1.0 - p, 0.0),
        ClipMotion::DriftDown => (most, 0.5, p, 0.0),
        ClipMotion::SnapIn => (
            0.2 * (1.0 - (1.0 - (seconds / 0.4).min(1.0)).powi(3)),
            0.5,
            0.5,
            0.0,
        ),
        ClipMotion::RollLeft => (0.1, 0.5, 0.5, (1.0 - 2.0 * p) * ROLL),
        ClipMotion::RollRight => (0.1, 0.5, 0.5, (2.0 * p - 1.0) * ROLL),
    };
    let (mut aside, mut down) = (0.0, 0.0);
    match effect {
        ClipEffect::Pulse => {
            let near = beat.map_or(0.0, |t| (-6.0 * t).exp());
            cut = 1.0 - (1.0 - cut) / (1.0 + 0.07 * near);
        }
        ClipEffect::Shake => {
            let room = 0.03 * (1.0 - cut);
            aside = room * (0.5 - x);
            down = room * (0.5 - y);
            cut += room;
            if let Some(t) = beat {
                let left = 0.012 * (-7.0 * t).exp();
                aside += left * (69.0 * t).sin();
                down += left * (50.0 * t + 1.0).sin();
            }
        }
        _ => {}
    }
    View {
        window: [cut * x + aside, cut * y + down, 1.0 - cut, 1.0 - cut],
        turn,
    }
}

/// How far the horizon tilts, in radians.
const ROLL: f64 = 0.0611;

/// Into and out of the colours that light is added in.
pub(crate) const TO_LIGHT: &str =
    "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709,format=gbrp10le";
pub(crate) const FROM_LIGHT: &str = "scale=out_color_matrix=bt709:out_range=tv";

/// A `geq` formula that survives a fault of FFmpeg: next to other filters the
/// first pixel that a thread works out can come out as no number, and was drawn
/// as a dot of a wrong colour at the left edge. The second attempt is right.
pub(crate) fn steady(formula: &str) -> String {
    format!("st(9,{formula});if(isnan(ld(9)),{formula},ld(9))")
}

/// A soft moving light, drawn small and enlarged. The three formulas give red,
/// green and blue from 0 to 1 for the place `u`, `v` in frame `N`.
pub(crate) fn light(
    [red, green, blue]: [String; 3],
    (width, height): (u32, u32),
    rate: Rational32,
    frames: u64,
) -> String {
    let small = (96 * height).div_ceil(width).max(2);
    let whole = |color: &str| {
        let place = color
            .replace('u', "((X+0.5)/W)")
            .replace('v', "((Y+0.5)/H)");
        steady(&format!("1023*min(1,{place})"))
    };
    format!(
        "color=c=black:s=96x{small}:r={}/{},format=gbrp10le,geq=r='{}':g='{}':b='{}',trim=end_frame={frames},scale={width}:{height}:flags=bicubic",
        rate.num,
        rate.den,
        whole(&red),
        whole(&green),
        whole(&blue)
    )
}

/// `exp` of the squared distance from a place, both in picture widths.
pub(crate) fn spot(x: &str, y: &str, size: f64, (width, height): (u32, u32)) -> String {
    let flat = f64::from(height) / f64::from(width);
    format!("exp(-(pow(u-({x}),2)+pow((v-({y}))*{flat:.5},2))/{size})")
}

/// What the effect of a clip adds to the end of its chain. `i` keeps the names
/// of its parts apart from those of other clips.
pub(crate) fn finish(
    effect: ClipEffect,
    i: usize,
    shown: &Shown<'_>,
    files: &mut Vec<(String, Vec<u8>)>,
) -> Option<String> {
    let (width, height) = shown.size;
    let back = format!("{FROM_LIGHT},format={}", shown.pixels);
    // Blur is soft anyway, so it is made on a quarter of the pixels.
    let blurred = |part: f64| {
        format!(
            "scale={}:{}:flags=area,gblur=sigma={:.2}:steps=2,scale={width}:{height}:flags=bicubic",
            width / 4 * 2,
            height / 4 * 2,
            f64::from(width) * part / 2.0
        )
    };
    match effect {
        ClipEffect::None | ClipEffect::Pulse | ClipEffect::Shake => None,
        ClipEffect::Miniature => {
            let name = "miniature.pgm";
            if !files.iter().any(|(n, _)| n == name) {
                files.push((name.into(), sharp_band()));
            }
            Some(format!(
                "{TO_LIGHT},split[xs{i}][xb{i}];[xb{i}]{}[xd{i}];movie=filename={name},format=gray,scale={width}:{height}:flags=bicubic,format=gbrp10le,loop=loop=-1:size=1,setpts=N*{}/({}*TB),trim=end_frame={}[xm{i}];[xs{i}][xd{i}][xm{i}]maskedmerge,{back}",
                blurred(0.006),
                shown.rate.den,
                shown.rate.num,
                shown.frames
            ))
        }
        ClipEffect::Dream => Some(format!(
            "{TO_LIGHT},split[xs{i}][xb{i}];[xb{i}]{}[xd{i}];[xs{i}][xd{i}]blend=all_mode=screen:all_opacity=0.38,{back}",
            blurred(0.012)
        )),
        ClipEffect::Sunlight => {
            let last = shown.frames.saturating_sub(1).max(1);
            let part = format!("(N/{last})");
            let (x, y) = (format!("0.96-0.22*{part}"), format!("-0.06+0.1*{part}"));
            let wide = format!(
                "(0.62+0.06*sin(2.1*N*{}/{}))*{}",
                shown.rate.den,
                shown.rate.num,
                spot(&x, &y, 0.2, shown.size)
            );
            let core = format!("0.35*{}", spot(&x, &y, 0.02, shown.size));
            let color = |a: f64, b: f64| format!("({a}*{wide}+{b}*{core})");
            let sun = light(
                [color(1.0, 1.0), color(0.7, 0.92), color(0.36, 0.75)],
                shown.size,
                shown.rate,
                shown.frames,
            );
            Some(format!(
                "{TO_LIGHT}[xs{i}];{sun}[xl{i}];[xs{i}][xl{i}]blend=all_mode=screen,{back}"
            ))
        }
    }
}

/// How blurred each row of a miniature is: black stays sharp.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a picture of values between 0 and 255"
)]
fn sharp_band() -> Vec<u8> {
    const ROWS: u32 = 360;
    let mut file = format!("P5\n16 {ROWS}\n255\n").into_bytes();
    for row in 0..ROWS {
        let far = ((f64::from(row) + 0.5) / f64::from(ROWS) - 0.56).abs();
        let t = ((far - 0.1) / 0.24).clamp(0.0, 1.0);
        file.extend([(t * t * (3.0 - 2.0 * t) * 255.0).round() as u8; 16]);
    }
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: Rational32 = Rational32::new(30, 1);

    #[test]
    fn beats_fall_into_the_clip_they_belong_to() {
        let beats = [15, 30, 45, 60, 75, 90];
        assert_eq!(hits(&beats, 30, 40, RATE), [0, 15, 30]);
        // A beat one frame before the cut still opens the clip.
        assert_eq!(hits(&beats, 31, 40, RATE), [0, 14, 29]);
        // Beats faster than anyone wants to see are thinned out.
        assert_eq!(hits(&[0, 6, 12, 18, 24], 0, 30, RATE), [0, 12, 24]);
        // Without music something still happens.
        assert_eq!(hits(&[], 100, 40, RATE), [0, 15, 30]);
    }

    #[test]
    fn a_still_clip_needs_no_camera() {
        let shown = Shown {
            size: (1920, 1080),
            rate: RATE,
            pixels: "yuv420p",
            frames: 30,
            hits: &[0, 15],
        };
        assert_eq!(camera(ClipMotion::None, ClipEffect::Dream, &shown), None);
        let pulse = camera(ClipMotion::None, ClipEffect::Pulse, &shown).unwrap();
        assert!(pulse.contains("between((on-1),0,14)*exp(-6*(((on-1)-0)*1/30))"));
        assert!(pulse.contains("between((on-1),15,29)"));
    }
}

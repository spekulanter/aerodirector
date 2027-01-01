//! Digital moves inside the frame and effects of a clip or a part of it.
//!
//! `player/shaders.ts` in the interface draws the same formulas, so a change here
//! belongs there too.
#![allow(
    clippy::float_arithmetic,
    reason = "a picture, no time or frame arithmetic"
)]

use crate::{RenderSegment, color::Grade};
use aero_core::{
    graphic::WHOLE,
    model::CreativeLook,
    style::{ClipEffect, ClipMotion, Closer, CloserWay, ColorAdjust},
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

/// The part of a clip in which its effect is seen, in frames of the clip with
/// those under the next transition.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Part {
    from: u64,
    to: u64,
    /// Frames in which it comes, and goes: none where the clip starts or ends.
    comes: u64,
    goes: u64,
}

impl Part {
    pub fn of(segment: &RenderSegment, tail: u64, rate: Rational32) -> Self {
        let all = segment.frame_count + tail;
        let (from, to) = match segment.effect_range {
            Some((from, to)) if to < segment.frame_count => (from, to),
            Some((from, _)) => (from, all),
            None => (0, all),
        };
        // The interface has the same in `player/effects.ts`.
        let soft =
            u64::from(rate.num.unsigned_abs()) * 2 / (u64::from(rate.den.unsigned_abs()) * 5);
        let soft = soft.min((to - from) / 3).max(1);
        Self {
            from,
            to,
            comes: if from > 0 { soft } else { 0 },
            goes: if to < all { soft } else { 0 },
        }
    }

    pub fn frames(self) -> u64 {
        self.to - self.from
    }

    /// The filters `more` for this part only, blended with the plain picture
    /// where the part starts and ends inside the clip.
    pub fn apply(self, i: usize, more: &str, clip: &Shown<'_>) -> String {
        let Self {
            from,
            to,
            comes,
            goes,
        } = self;
        if comes == 0 && goes == 0 {
            return more.to_owned();
        }
        let long = seconds(1, clip.rate);
        let even = format!("fps={}/{}", clip.rate.num, clip.rate.den);
        let blend = |frames: u64, at: u64| {
            format!(
                "xfade=transition=fade:duration={}:offset={}",
                frames as f64 * long,
                at as f64 * long
            )
        };
        let before =
            (comes > 0).then(|| format!("[ea{i}]trim=end_frame={},{even}[ep{i}];", from + comes));
        let after = (goes > 0).then(|| {
            format!(
                "[ec{i}]trim=start_frame={},setpts=PTS-STARTPTS,{even}[en{i}];",
                to - goes
            )
        });
        let outputs = [
            before.as_ref().map(|_| format!("[ea{i}]")),
            Some(format!("[eb{i}]")),
            after.as_ref().map(|_| format!("[ec{i}]")),
        ];
        let outputs: Vec<String> = outputs.into_iter().flatten().collect();
        let mut out = format!("split={}{};", outputs.len(), outputs.concat());
        out.push_str(before.as_deref().unwrap_or_default());
        out.push_str(after.as_deref().unwrap_or_default());
        // The rate is set before the effect: after a blend with a still picture
        // it would drop the last frame.
        out.push_str(&format!(
            "[eb{i}]trim=start_frame={from}:end_frame={to},setpts=PTS-STARTPTS,{even},{more}[ee{i}];"
        ));
        match (before, after) {
            (Some(_), Some(_)) => out.push_str(&format!(
                "[ep{i}][ee{i}]{},{even}[ej{i}];[ej{i}][en{i}]{}",
                blend(comes, from),
                blend(goes, to - goes)
            )),
            (Some(_), None) => {
                out.push_str(&format!("[ep{i}][ee{i}]{}", blend(comes, from)));
            }
            _ => out.push_str(&format!("[ee{i}][en{i}]{}", blend(goes, to - goes))),
        }
        out
    }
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

fn seconds(frames: u64, rate: Rational32) -> f64 {
    frames as f64 * f64::from(rate.den) / f64::from(rate.num.max(1))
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

/// Seconds of a quick way to a marked place.
const QUICK: f64 = 0.7;

/// The way to a marked place, for the export and for what follows the picture.
struct Aim {
    /// Part of the width and height that is seen at the place.
    wide: f64,
    /// Where the marked part sits inside what is cut off.
    x: f64,
    y: f64,
    /// Parts of the clip in which the camera goes there and back again.
    there: Option<(f64, f64)>,
    back: Option<(f64, f64)>,
}

impl Aim {
    fn new(to: Closer, length: f64) -> Self {
        let wide = 100.0 / f64::from(to.zoom.max(Closer::LEAST));
        let place = |v: i32| {
            ((f64::from(v) / f64::from(WHOLE) - wide / 2.0) / (1.0 - wide)).clamp(0.0, 1.0)
        };
        let q = (QUICK / length.max(0.01)).min(0.3);
        let (there, back) = match (to.way, to.quick) {
            (CloserWay::Stay, _) => (None, None),
            (CloserWay::In, false) => (Some((0.0, 1.0)), None),
            (CloserWay::In, true) => (Some((0.0, q)), None),
            (CloserWay::Out, false) => (None, Some((0.0, 1.0))),
            (CloserWay::Out, true) => (None, Some((0.35, 0.35 + q))),
            (CloserWay::Return, false) => (Some((0.0, 0.4)), Some((0.6, 1.0))),
            (CloserWay::Return, true) => (Some((0.15, 0.15 + q)), Some((0.85 - q, 0.85))),
        };
        Self {
            wide,
            x: place(to.spot.x),
            y: place(to.spot.y),
            there,
            back,
        }
    }

    /// How near the camera is: 0 shows everything, 1 the marked part.
    fn near(&self, p: f64) -> f64 {
        let way = |(from, to): (f64, f64)| {
            let u = ((p - from) / (to - from)).clamp(0.0, 1.0);
            u * u * (3.0 - 2.0 * u)
        };
        self.there.map_or(1.0, way) * (1.0 - self.back.map_or(0.0, way))
    }

    /// What is cut off. The size changes by the same share in every frame, so
    /// the way looks even from its start to its end.
    fn cut(&self, p: f64) -> f64 {
        1.0 - self.wide.powf(self.near(p))
    }

    /// The same as a formula, `p` being how much of the clip has been shown.
    fn formula(&self, p: &str) -> String {
        let way = |(from, to): (f64, f64)| {
            let u = format!("clip(({p}-{from:.6})/{:.6},0,1)", to - from);
            format!("({u}*{u}*(3-2*{u}))")
        };
        let near = match (self.there.map(way), self.back.map(way)) {
            (None, None) => "1".into(),
            (Some(there), None) => there,
            (None, Some(back)) => format!("(1-{back})"),
            (Some(there), Some(back)) => format!("({there}*(1-{back}))"),
        };
        format!("(1-pow({:.8},{near}))", self.wide)
    }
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
        ClipMotion::To(to) => {
            let aim = Aim::new(to, seconds(last, shown.rate));
            (
                aim.formula(&p),
                format!("{:.8}", aim.x),
                format!("{:.8}", aim.y),
            )
        }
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

/// `part` is how much of the clip has been shown, which is `length` seconds
/// long, `beat` the seconds since the last beat in it.
pub(crate) fn view(
    motion: ClipMotion,
    effect: ClipEffect,
    part: f64,
    (seconds, length): (f64, f64),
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
        ClipMotion::To(to) => {
            let aim = Aim::new(to, length);
            (aim.cut(p), aim.x, aim.y, 0.0)
        }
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
        ClipEffect::Blackout => Some(format!("{TO_LIGHT},lutrgb=r=0:g=0:b=0,{back}")),
        ClipEffect::Miniature => {
            let name = "miniature.pgm";
            if !files.iter().any(|(n, _)| n == name) {
                files.push((name.into(), sharp_band()));
                files.push(("painted.cube".into(), painted()));
            }
            Some(format!(
                "{TO_LIGHT},split[xs{i}][xb{i}];[xb{i}]{}[xd{i}];movie=filename={name},format=gray,scale={width}:{height}:flags=bicubic,format=gbrp10le,loop=loop=-1:size=1,setpts=N*{}/({}*TB),trim=end_frame={}[xm{i}];[xs{i}][xd{i}][xm{i}]maskedmerge,lut3d=file=painted.cube:interp=tetrahedral,{back}",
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
        ClipEffect::OnlyWarm | ClipEffect::OnlyGreen | ClipEffect::OnlyBlue => {
            let name = format!("{effect:?}.cube").to_lowercase();
            if !files.iter().any(|(n, _)| *n == name) {
                files.push((name.clone(), one_colour(kept(effect))));
            }
            Some(format!(
                "{TO_LIGHT},lut3d=file={name}:interp=tetrahedral,{back}"
            ))
        }
        ClipEffect::ColorReturns => {
            let small = (320 * height).div_ceil(width).max(2);
            let far = format!(
                "(hypot((X+0.5)/W-0.5,((Y+0.5)/H-0.5)*{0:.5})/{1:.5})",
                f64::from(height) / f64::from(width),
                0.5 * (f64::from(height) / f64::from(width)).hypot(1.0)
            );
            let mask = steady(&format!(
                "st(0,{})*0+st(1,clip((ld(0)*1.4-{far})/0.4,0,1))*0+1023*ld(1)*ld(1)*(3-2*ld(1))",
                eased_part(shown, 0.06, 0.6)
            ));
            Some(format!(
                "{TO_LIGHT},split[xs{i}][xb{i}];[xb{i}]{GREY}[xd{i}];color=c=black:s=320x{small}:{0},format=gray10le,geq=lum='{mask}',scale={width}:{height}:flags=bicubic,mergeplanes=0x000000:gbrp10le[xm{i}];[xd{i}][xs{i}][xm{i}]maskedmerge,{back}",
                timing(shown)
            ))
        }
        ClipEffect::Photo => {
            let even = |part: f64, of: u32| (f64::from(of) * part / 2.0).round() as u32 * 2;
            let (wide, high) = (even(PHOTO_SIZE, width), even(PHOTO_SIZE, height));
            let edge = even(PHOTO_EDGE, width);
            let name = "photo.pgm";
            if !files.iter().any(|(n, _)| n == name) {
                files.push((
                    name.into(),
                    photo_shade(f64::from(height) / f64::from(width)),
                ));
            }
            let still = format!(
                "movie=filename={name},format=gray,scale={width}:{height}:flags=bicubic,format=gbrp10le,loop=loop=-1:size=1,setpts=N*{}/({}*TB),trim=end_frame={}",
                shown.rate.den, shown.rate.num, shown.frames
            );
            Some(format!(
                "split[xs{i}][xb{i}];[xb{i}]crop={}:{},{TO_LIGHT},{}[xd{i}];{still}[xm{i}];[xd{i}][xm{i}]blend=all_mode=multiply,{back}[xe{i}];[xs{i}]scale={wide}:{high}:flags=area,pad={}:{}:{edge}:{edge}:color=white,format={}[xf{i}];[xe{i}][xf{i}]overlay=(W-w)/2:(H-h)/2:eof_action=repeat",
                even(0.8, width),
                even(0.8, height),
                blurred(0.02),
                wide + 2 * edge,
                high + 2 * edge,
                shown.pixels
            ))
        }
        ClipEffect::Window => {
            let open = eased_part(shown, 0.1, 0.65);
            // The window is a row and a column that are multiplied, so only two
            // thin pictures have to be worked out.
            let side = |of: u32, axis: char, from: f64, more: f64| {
                let half = format!("(({from}+{:.4}*{open}+{more})*{of})", WINDOW_LAST - from);
                let line = steady(&format!("1023*clip({half}-abs({axis}+0.5-{of}/2)+0.5,0,1)"));
                let size = if axis == 'X' {
                    format!("{of}x2")
                } else {
                    format!("2x{of}")
                };
                format!(
                    "color=c=black:s={size}:{},format=gray10le,geq=lum='{line}',scale={width}:{height}:flags=neighbor",
                    timing(shown)
                )
            };
            let flat = f64::from(width) / f64::from(height);
            let mask = |name: &str, more: f64| {
                format!(
                    "{}[{name}x{i}];{}[{name}y{i}];[{name}x{i}][{name}y{i}]blend=all_mode=multiply,mergeplanes=0x000000:gbrp10le[{name}{i}]",
                    side(width, 'X', WINDOW_FIRST.0, more),
                    side(height, 'Y', WINDOW_FIRST.1, more * flat)
                )
            };
            Some(format!(
                "{TO_LIGHT},split[xs{i}][xb{i}];[xb{i}]{GREY},lutrgb=r=val*{WINDOW_DIM}:g=val*{WINDOW_DIM}:b=val*{WINDOW_DIM}[xd{i}];color=c=white:s={width}x{height}:{0},format=gbrp10le[xw{i}];{1};{2};[xd{i}][xw{i}][xo{i}]maskedmerge[xe{i}];[xe{i}][xs{i}][xm{i}]maskedmerge,{back}",
                timing(shown),
                mask("xo", WINDOW_LINE),
                mask("xm", 0.0)
            ))
        }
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

/// Models are painted in strong colours.
fn painted() -> Vec<u8> {
    let strong = ColorAdjust {
        saturation: 28,
        contrast: 12,
        ..ColorAdjust::default()
    };
    let plain = (ColorAdjust::default(), CreativeLook::None);
    Grade::new(strong, CreativeLook::None, plain.0, plain.1, 100)
        .cube()
        .into_bytes()
}

/// Every colour becomes its lightness.
const GREY: &str =
    "colorchannelmixer=0.2126:0.7152:0.0722:0:0.2126:0.7152:0.0722:0:0.2126:0.7152:0.0722:0";

/// Size of a photograph in the picture, and its white edge in picture widths.
const PHOTO_SIZE: f64 = 0.76;
const PHOTO_EDGE: f64 = 0.008;

/// Half of the window when it starts to open, across and down, and at the end,
/// when its line is outside of the picture.
const WINDOW_FIRST: (f64, f64) = (0.17, 0.33);
const WINDOW_LAST: f64 = 0.505;
const WINDOW_LINE: f64 = 0.0016;
const WINDOW_DIM: f64 = 0.55;

/// Rate and length of a picture made for a clip.
fn timing(shown: &Shown<'_>) -> String {
    format!(
        "r={}/{},trim=end_frame={}",
        shown.rate.num, shown.rate.den, shown.frames
    )
}

/// Slow, fast, slow from 0 to 1: starts after `from` of the clip and takes
/// `long` of it.
fn eased_part(shown: &Shown<'_>, from: f64, long: f64) -> String {
    let last = shown.frames.saturating_sub(1).max(1);
    let t = format!("clip((N/{last}-{from})/{long},0,1)");
    format!("({t}*{t}*(3-2*{t}))")
}

/// Middle of the colours that stay and how far they reach, in degrees.
fn kept(effect: ClipEffect) -> (f64, f64) {
    match effect {
        ClipEffect::OnlyGreen => (105.0, 40.0),
        ClipEffect::OnlyBlue => (212.0, 36.0),
        _ => (24.0, 34.0),
    }
}

/// A colour table that turns everything grey except the colours around one.
fn one_colour((middle, reach): (f64, f64)) -> Vec<u8> {
    const POINTS: u32 = 33;
    let mut file = format!("LUT_3D_SIZE {POINTS}\n");
    let smooth = |from: f64, to: f64, v: f64| {
        let t = ((v - from) / (to - from)).clamp(0.0, 1.0);
        t * t * (3.0 - 2.0 * t)
    };
    let part = |n: u32| f64::from(n) / f64::from(POINTS - 1);
    for blue in 0..POINTS {
        for green in 0..POINTS {
            for red in 0..POINTS {
                let (r, g, b) = (part(red), part(green), part(blue));
                let (most, least) = (r.max(g).max(b), r.min(g).min(b));
                let strong = most - least;
                let hue = if strong <= 0.0 {
                    0.0
                } else if most == r {
                    ((g - b) / strong).rem_euclid(6.0) * 60.0
                } else if most == g {
                    ((b - r) / strong + 2.0) * 60.0
                } else {
                    ((r - g) / strong + 4.0) * 60.0
                };
                let off = (hue - middle).abs();
                let off = off.min(360.0 - off);
                let stays = (1.0 - smooth(reach, reach + 22.0, off)) * smooth(0.05, 0.17, strong);
                let grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                let [r, g, b] = [r, g, b].map(|c| grey + (c - grey) * stays);
                file.push_str(&format!("{r:.6} {g:.6} {b:.6}\n"));
            }
        }
    }
    file.into_bytes()
}

/// How bright the blurred picture around a photograph is, with the shadow of the
/// photograph. `flat` is the height for a width of one.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a picture of values between 0 and 255"
)]
fn photo_shade(flat: f64) -> Vec<u8> {
    const WIDE: u32 = 960;
    let high = (f64::from(WIDE) * flat).round() as u32;
    let mut file = format!("P5\n{WIDE} {high}\n255\n").into_bytes();
    for row in 0..high {
        for column in 0..WIDE {
            let x = ((f64::from(column) + 0.5) / f64::from(WIDE) - 0.5).abs();
            let y = ((f64::from(row) + 0.5) / f64::from(high) - 0.5).abs() * flat;
            let far = (x - PHOTO_SIZE / 2.0 - PHOTO_EDGE)
                .max(0.0)
                .hypot((y - PHOTO_SIZE / 2.0 * flat - PHOTO_EDGE).max(0.0));
            file.push((0.62 * (1.0 - 0.5 * (-far / 0.02).exp()) * 255.0).round() as u8);
        }
    }
    file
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

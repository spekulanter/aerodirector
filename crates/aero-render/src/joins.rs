//! Transitions that FFmpeg does not have. Each gets the last frames of one clip
//! and the first frames of the next, equally many, and makes one picture of
//! every two.
//!
//! `player/shaders.ts` in the interface draws the same formulas, so a change here
//! belongs there too.
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    reason = "a picture, no time or frame arithmetic"
)]

use crate::{
    effects::{FRAME, FROM_LIGHT, TO_LIGHT, light, spot, steady},
    textures::{self, chance},
};
use aero_core::{model::TransitionKind, time::Rational32};
use std::f64::consts::PI;

/// Moments that are averaged into one frame of a fast move.
const MOMENTS: u64 = 12;
/// Part of a frame during which a thrown camera draws its trail.
const TRAIL: f64 = 0.6;
/// Torn stripes of a glitch.
const STRIPES: u32 = 18;
/// Shorter transitions leave no room for a move.
pub(crate) const LEAST_FRAMES: u64 = 4;

pub(crate) struct Join<'a> {
    pub kind: TransitionKind,
    pub frames: u64,
    pub size: (u32, u32),
    pub rate: Rational32,
    pub pixels: &'static str,
    /// Keeps the names of its parts apart from those of other transitions.
    pub index: usize,
    pub files: &'a mut Vec<(String, Vec<u8>)>,
}

/// Slow, fast, slow: 0 to 1.
fn eased(p: f64) -> f64 {
    let p = p.clamp(0.0, 1.0);
    p * p * p * (p * (p * 6.0 - 15.0) + 10.0)
}

impl Join<'_> {
    /// Filters from the labels `[ja{i}]` and `[jb{i}]` to `[jo{i}]`.
    pub fn steps(&mut self) -> Vec<String> {
        use TransitionKind as T;
        match self.kind {
            T::WhipLeft | T::WhipRight | T::WhipUp | T::WhipDown => self.whip(),
            T::ZoomThrough => self.rush(None),
            T::Spin => self.rush(Some(50.0)),
            T::LightLeak => self.light_leak(),
            T::Glitch => self.glitch(),
            T::BeatZoom => self.beat_zoom(),
            T::Portal => self.portal(),
            T::ZoomBlend => self.zoom_blend(),
            T::ZoomPunch => self.zoom_punch(),
            T::Lens => self.lens(false),
            T::LensClose => self.lens(true),
            T::Negative => self.negative(),
            T::Slices => self.slices(),
            T::TornPaper => self.torn_paper(),
            T::Mist => self.mist(),
            T::Snapshot => self.snapshot(),
            _ => self.blur(),
        }
    }

    /// The film's pixels with colour for every one of them. A trail drawn on
    /// smaller colour planes would be twice as long in them.
    fn full_colour(&self) -> &'static str {
        if self.pixels == "yuv420p" {
            "yuv444p"
        } else {
            "yuv444p10le"
        }
    }

    fn fps(&self) -> String {
        format!("fps={}/{}", self.rate.num, self.rate.den)
    }

    /// First frame that shows the next clip when the two are cut.
    fn cut(&self) -> u64 {
        self.frames.div_ceil(2)
    }

    /// Commands that change one number of a filter from frame to frame.
    fn commands(&mut self, value: impl Fn(u64) -> String) -> String {
        self.commands_of("", value)
    }

    /// The same when a transition has several such filters: each reads its own.
    fn commands_of(&mut self, part: &str, value: impl Fn(u64) -> String) -> String {
        let name = format!("join{}{part}.cmd", self.index);
        let second = f64::from(self.rate.den) / f64::from(self.rate.num);
        let lines: String = (0..self.frames)
            .map(|k| {
                let at = ((k as f64 - 0.3) * second).max(0.0);
                format!("{at:.5} {};\n", value(k))
            })
            .collect();
        self.files.push((name.clone(), lines.into_bytes()));
        name
    }

    /// Both pictures lie side by side and the camera is thrown from one to the
    /// other. The trail is as long as the way of the camera.
    fn whip(&mut self) -> Vec<String> {
        use TransitionKind as T;
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        let flat = matches!(self.kind, T::WhipLeft | T::WhipRight);
        let forward = matches!(self.kind, T::WhipLeft | T::WhipUp);
        let long = if flat { width } else { height };
        let trail = |k: u64| {
            let way = eased((k + 1) as f64 / n as f64) - eased(k as f64 / n as f64);
            ((f64::from(long) * way * TRAIL / 2.0).round() as u32).clamp(1, 1024)
        };
        let from = (0..n).find(|k| trail(*k) > 1).unwrap_or(0);
        let to = (0..n).rfind(|k| trail(*k) > 1).unwrap_or(0);
        let option = if flat { "sizeX" } else { "sizeY" };
        let commands = self.commands(|k| format!("avgblur@w{i} {option} {}", trail(k)));
        let p = format!("(n/{n})");
        let way = format!("({p}*{p}*{p}*({p}*({p}*6-15)+10))");
        let way = if forward { way } else { format!("(1-{way})") };
        let (first, second) = if forward { ("ja", "jb") } else { ("jb", "ja") };
        let (stack, x, y) = if flat {
            ("hstack", format!("{width}*{way}"), "0".to_owned())
        } else {
            ("vstack", "0".to_owned(), format!("{height}*{way}"))
        };
        vec![format!(
            "[{first}{i}][{second}{i}]{stack},format={},crop={width}:{height}:x='{x}':y='{y}',sendcmd=f={commands},avgblur@w{i}=sizeX=1:sizeY=1:enable='between(n,{from},{to})',format={}[jo{i}]",
            self.full_colour(),
            self.pixels,
        )]
    }

    /// Rushes into the first picture and out of the second, turning by
    /// `degrees`. Every frame is an average of moments, which is what the
    /// shutter of a real camera does.
    fn rush(&mut self, degrees: Option<f64>) -> Vec<String> {
        let (i, n) = (self.index, self.frames);
        // The picture is never sharp here. Half of a 4K picture is enough and
        // four times as fast.
        let (width, height) = self.size;
        let half = width.max(height) > 2560;
        let (w, h) = if half {
            (width / 4 * 2, height / 4 * 2)
        } else {
            (width, height)
        };
        let (side, above) = (w / 8 * 2, h / 8 * 2);
        let whole = n * MOMENTS;
        let first = self.cut() * MOMENTS;
        // How far each half is, 0 to 1, squared so that it starts gently.
        let q = format!("pow(2*{FRAME}/{whole},2)");
        let r = format!("pow(2-2*{FRAME}/{whole},2)");
        let (scale, turn) = match degrees {
            None => (
                format!("if(lt({FRAME},{first}),pow(2.2,{q}),pow(1.5,-{r}))"),
                None,
            ),
            Some(d) => (
                format!("if(lt({FRAME},{first}),1+0.45*{q},1+0.45*{r})"),
                Some(format!(
                    "({:.5}*if(lt({FRAME},{first}),{q},-{r}))",
                    d.to_radians()
                )),
            ),
        };
        let corner = |dx: &str, dy: &str| {
            let (dx, dy) = (format!("({dx}W/2)"), format!("({dy}H/2)"));
            match &turn {
                None => (format!("W/2+{dx}/({scale})"), format!("H/2+{dy}/({scale})")),
                Some(t) => (
                    format!("W/2+(cos{t}*{dx}+sin{t}*{dy})/({scale})"),
                    format!("H/2+(cos{t}*{dy}-sin{t}*{dx})/({scale})"),
                ),
            }
        };
        let places: Vec<String> = [("-", "-"), ("", "-"), ("-", ""), ("", "")]
            .iter()
            .enumerate()
            .map(|(k, (dx, dy))| {
                let (x, y) = corner(dx, dy);
                format!("x{k}='{x}':y{k}='{y}'")
            })
            .collect();
        let (num, den) = (self.rate.num, self.rate.den);
        let shrink = if half {
            format!("scale={w}:{h}:flags=area,")
        } else {
            String::new()
        };
        let enlarge = if half {
            format!(",scale={width}:{height}:flags=bicubic")
        } else {
            String::new()
        };
        let cut = self.cut();
        vec![
            format!("[ja{i}]trim=end_frame={cut}[jc{i}]"),
            format!("[jb{i}]trim=start_frame={cut},setpts=PTS-STARTPTS[jd{i}]"),
            format!(
                "[jc{i}][jd{i}]concat=n=2:v=1:a=0,{},{shrink}pad={}:{}:{side}:{above},fillborders=left={side}:right={side}:top={above}:bottom={above}:mode=mirror,fps={}/{den},perspective={}:interpolation=linear:eval=frame,crop={w}:{h},tmix=frames={MOMENTS},select='eq(mod(n,{MOMENTS}),{})',setpts=N*{den}/({num}*TB){enlarge},{}[jo{i}]",
                self.fps(),
                w + 2 * side,
                h + 2 * above,
                num * MOMENTS as i32,
                places.join(":"),
                MOMENTS - 1,
                self.fps(),
            ),
        ]
    }

    /// One of the pictures as a zooming camera sees it, an average of moments
    /// like the shutter makes. `scale` is a formula of the part `P` that has
    /// passed, 0 to 1. Outside of the picture is its mirror image, or `around`.
    fn zoomed(&self, from: &str, to: &str, scale: &str, around: Option<&str>) -> String {
        let n = self.frames;
        // The picture moves all the time. Half of a 4K picture is enough.
        let (width, height) = self.size;
        let half = width.max(height) > 2560;
        let (w, h) = if half {
            (width / 4 * 2, height / 4 * 2)
        } else {
            (width, height)
        };
        let (side, above) = (w / 16 * 6, h / 16 * 6);
        let scale = scale.replace('P', &format!("({FRAME}/{})", n * MOMENTS));
        let places: Vec<String> = [("-", "-"), ("", "-"), ("-", ""), ("", "")]
            .iter()
            .enumerate()
            .map(|(k, (x, y))| {
                format!("x{k}='W/2+({x}W/2)/({scale})':y{k}='H/2+({y}H/2)/({scale})'")
            })
            .collect();
        let (num, den) = (self.rate.num, self.rate.den);
        let (wide, high) = (w + 2 * side, h + 2 * above);
        let border = match around {
            Some(colour) => format!("pad={wide}:{high}:{side}:{above}:color={colour}"),
            None => format!(
                "pad={wide}:{high}:{side}:{above},fillborders=left={side}:right={side}:top={above}:bottom={above}:mode=mirror"
            ),
        };
        let (shrink, enlarge) = if half {
            (
                format!("scale={w}:{h}:flags=area,"),
                format!(",scale={width}:{height}:flags=bicubic"),
            )
        } else {
            (String::new(), String::new())
        };
        format!(
            "[{from}]{},{shrink}{border},fps={}/{den},perspective={}:interpolation=linear:eval=frame,crop={w}:{h},tmix=frames={MOMENTS},select='eq(mod(n,{MOMENTS}),{})',setpts=N*{den}/({num}*TB){enlarge},{}[{to}]",
            self.fps(),
            num * MOMENTS as i32,
            places.join(":"),
            MOMENTS - 1,
            self.fps(),
        )
    }

    /// Rushes into the first picture; the second one comes to rest softly.
    fn beat_zoom(&mut self) -> Vec<String> {
        let i = self.index;
        let mut steps = vec![
            self.zoomed(&format!("ja{i}"), &format!("jp{i}"), RUSH_IN, None),
            self.zoomed(&format!("jb{i}"), &format!("jq{i}"), LANDING, None),
        ];
        steps.extend(self.blend_of(["jp", "jq"], (0.34, 0.48), &format!("[jo{i}]")));
        steps
    }

    /// Four frames of a violent rush into the first picture, a hard cut, and the
    /// second one comes to rest from a little further away.
    fn zoom_punch(&mut self) -> Vec<String> {
        let i = self.index;
        // The same frame as in the preview.
        let cut = ((self.frames * 2 + 2) / 5).clamp(1, self.frames - 1);
        vec![
            self.zoomed(&format!("ja{i}"), &format!("jp{i}"), PUNCH, None),
            self.zoomed(&format!("jb{i}"), &format!("jq{i}"), REST, None),
            format!("[jp{i}]trim=end_frame={cut}[jc{i}]"),
            format!("[jq{i}]trim=start_frame={cut},setpts=PTS-STARTPTS[jd{i}]"),
            format!("[jc{i}][jd{i}]concat=n=2:v=1:a=0,{}[jo{i}]", self.fps()),
        ]
    }

    /// Both cameras fly forward and the pictures melt into each other.
    fn zoom_blend(&mut self) -> Vec<String> {
        let i = self.index;
        let mut steps = vec![
            self.zoomed(&format!("ja{i}"), &format!("jp{i}"), AWAY, None),
            self.zoomed(&format!("jb{i}"), &format!("jq{i}"), CLOSER, None),
        ];
        steps.extend(self.blend_of(["jp", "jq"], (0.2, 0.8), &format!("[jo{i}]")));
        steps
    }

    /// The next picture is a small window in the middle of this one, and the
    /// camera flies through it.
    fn portal(&mut self) -> Vec<String> {
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        let (num, den) = (self.rate.num, self.rate.den);
        let grown = format!("({WINDOW}*pow(1/{WINDOW},{EASED}))");
        let near = format!("pow(1/{WINDOW},{EASED})");
        let as_light = format!(
            "{},format=gbrp",
            TO_LIGHT.trim_end_matches(",format=gbrp10le")
        );
        // A white window with a soft edge a little outside of the picture.
        let soft = f64::from(width) * PORTAL_EDGE;
        vec![
            self.zoomed(&format!("ja{i}"), &format!("jp{i}"), &near, None),
            self.zoomed(&format!("jb{i}"), &format!("jq{i}"), &grown, None),
            format!(
                "color=c=white:s={width}x{height}:r={num}/{den},format=gbrp,trim=end_frame={n}[jw{i}]"
            ),
            self.zoomed(
                &format!("jw{i}"),
                &format!("jx{i}"),
                &format!("({grown}*{:.4})", 1.0 + 4.0 * PORTAL_EDGE),
                Some("black"),
            ),
            format!("[jx{i}]format=gbrp,gblur=sigma={soft:.2}:steps=2,fade=t=in:s=0:n=3[jm{i}]"),
            format!("[jp{i}]{as_light}[jc{i}]"),
            format!("[jq{i}]{as_light}[jd{i}]"),
            format!(
                "[jc{i}][jd{i}][jm{i}]maskedmerge,{FROM_LIGHT},format={},{}[jo{i}]",
                self.pixels,
                self.fps()
            ),
        ]
    }

    /// The next picture is seen through a round hole that opens. Its size is that
    /// of the hole in the lens at the end of the ready-made openings which fly
    /// into the camera, frame by frame, so it must not change on its own.
    /// `closing` is the same backwards, at the start of the closings that leave a
    /// lens: the clip before is in the hole and gets small.
    fn lens(&mut self, closing: bool) -> Vec<String> {
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        let (num, den) = (self.rate.num, self.rate.den);
        // Drawn small and enlarged: the edge is soft.
        let (w, h) = (480, (480 * height).div_ceil(width).max(2));
        // A shorter one is the part of the whole flight that is next to the film,
        // because the video of the opening flies at its own pace.
        let most = i64::try_from(TransitionKind::Lens.longest_ms()).unwrap_or(0);
        let whole = u64::try_from(most * i64::from(num) / (1000 * i64::from(den)))
            .unwrap_or(n)
            .max(n);
        let gone = whole - n;
        let (p, flown) = if closing {
            (format!("(({n}-N)/{n})"), format!("(({whole}-N)/{whole})"))
        } else {
            (format!("(N/{n})"), format!("((N+{gone})/{whole})"))
        };
        let hole = LENS_HOLE.replace('P', &flown);
        let far = "(hypot(X+0.5-W/2,Y+0.5-H/2)/W)";
        let edge = format!("clip(({hole}-{far})/({LENS_EDGE}*{hole}),0,1)");
        let come = format!("clip({p}/{LENS_COMES},0,1)");
        // `ld` keeps the numbers that are needed more than once.
        let mask = steady(&format!(
            "st(0,{edge})*0+st(1,{come})*0+255*ld(0)*ld(0)*(3-2*ld(0))*ld(1)*ld(1)*(3-2*ld(1))"
        ));
        let as_light = format!(
            "{},format=gbrp",
            TO_LIGHT.trim_end_matches(",format=gbrp10le")
        );
        let (around, inside) = if closing { ("jb", "ja") } else { ("ja", "jb") };
        let flight = if closing {
            format!("(({whole}-{n}*P)/{whole})")
        } else {
            format!("(({gone}+{n}*P)/{whole})")
        };
        vec![
            self.zoomed(
                &format!("{inside}{i}"),
                &format!("jq{i}"),
                &lens_scale(&flight),
                None,
            ),
            format!(
                "color=c=black:s={w}x{h}:r={num}/{den},format=gray,geq=lum='{mask}',trim=end_frame={n},scale={width}:{height}:flags=bicubic,mergeplanes=0x000000:gbrp[jm{i}]"
            ),
            format!("[{around}{i}]{as_light}[jc{i}]"),
            format!("[jq{i}]{as_light}[jd{i}]"),
            format!(
                "[jc{i}][jd{i}][jm{i}]maskedmerge,{FROM_LIGHT},format={},{}[jo{i}]",
                self.pixels,
                self.fps()
            ),
        ]
    }

    /// A soft blend over the middle of the transition.
    fn blend(&self, from: f64, output: &str) -> Vec<String> {
        self.blend_of(["ja", "jb"], (from, 1.0 - from), output)
    }

    /// A soft blend between two parts of the transition.
    fn blend_of(
        &self,
        [first, second]: [&str; 2],
        (from, to): (f64, f64),
        output: &str,
    ) -> Vec<String> {
        let (i, n) = (self.index, self.frames);
        let start = ((n as f64 * from).round() as u64).min(n - 1);
        let end = ((n as f64 * to).round() as u64).clamp(start + 1, n);
        let long = f64::from(self.rate.den) / f64::from(self.rate.num);
        vec![
            format!("[{first}{i}]trim=end_frame={end},{}[jc{i}]", self.fps()),
            format!(
                "[{second}{i}]trim=start_frame={start},setpts=PTS-STARTPTS,{}[jd{i}]",
                self.fps()
            ),
            format!(
                "[jc{i}][jd{i}]xfade=transition=fade:duration={}:offset={}{output}",
                (end - start) as f64 * long,
                start as f64 * long
            ),
        ]
    }

    /// The lens loses focus and finds it in the next picture.
    fn blur(&mut self) -> Vec<String> {
        let (i, n, width) = (self.index, self.frames, self.size.0);
        let size = |k: u64| {
            let away = 1.0 - (2.0 * k as f64 / n as f64 - 1.0).abs();
            let soft = away * away * (3.0 - 2.0 * away);
            ((f64::from(width) * 0.02 * soft).round() as u32).clamp(1, 1024)
        };
        let from = (0..n).find(|k| size(*k) > 1).unwrap_or(0);
        let to = (0..n).rfind(|k| size(*k) > 1).unwrap_or(0);
        let commands = self.commands(|k| {
            let s = size(k);
            format!(
                "avgblur@w{i} sizeX {s}, avgblur@w{i} sizeY {s}, avgblur@x{i} sizeX {s}, avgblur@x{i} sizeY {s}"
            )
        });
        let filter =
            |name: char| format!("avgblur@{name}{i}=1:15:1:enable='between(n,{from},{to})'");
        let mut steps = self.blend(0.3, &format!("[je{i}]"));
        steps.push(format!(
            "[je{i}]sendcmd=f={commands},{},{}[jo{i}]",
            filter('w'),
            filter('x')
        ));
        steps
    }

    /// Two warm lights cross the picture and hide the change behind them.
    fn light_leak(&mut self) -> Vec<String> {
        let (i, n) = (self.index, self.frames);
        let p = format!("(N/{n})");
        let e = format!("sin(PI*{p})");
        let one = spot(&format!("-0.15+1.3*{p}"), "0.3", 0.16, self.size);
        let two = spot(&format!("1.1-1.1*{p}"), "0.85", 0.1, self.size);
        let color = |all: f64, a: f64, b: f64, flood: f64| {
            // Strong light washes out instead of turning yellow.
            format!("(1-exp(-1.7*({all}*{e}*({a}*{one}+{b}*{two})+{flood}*pow({e},4))))")
        };
        let lights = light(
            [
                color(1.0, 1.0, 0.9, 0.5),
                color(1.0, 0.42, 0.55, 0.5),
                color(1.0, 0.16, 0.28, 0.44),
            ],
            self.size,
            self.rate,
            n,
        );
        let mut steps = self.blend(0.3, &format!(",{TO_LIGHT}[je{i}]"));
        steps.push(format!("{lights}[jl{i}]"));
        steps.push(format!(
            "[je{i}][jl{i}]blend=all_mode=screen,{FROM_LIGHT},format={}[jo{i}]",
            self.pixels
        ));
        steps
    }

    /// A still picture from a file, shown for the whole transition. `made` is
    /// what happens to it once.
    fn still(&self, file: &str, made: &str) -> String {
        let (n, num, den) = (self.frames, self.rate.num, self.rate.den);
        format!(
            "movie=filename={file},{made},loop=loop=-1:size=1,setpts=N*{den}/({num}*TB),{},trim=end_frame={n}",
            self.fps()
        )
    }

    /// The first picture turns into a cool negative from the middle, and the
    /// second one comes out of its own the same way. A plain blend would pass
    /// through a grey picture.
    fn negative(&mut self) -> Vec<String> {
        let (i, n, cut) = (self.index, self.frames, self.cut());
        let (width, height) = self.size;
        let (num, den) = (self.rate.num, self.rate.den);
        let grey = [0.2126, 0.7152, 0.0722];
        let mix: Vec<String> = NEGATIVE_TINT
            .iter()
            .enumerate()
            .map(|(row, tint)| {
                grey.iter()
                    .enumerate()
                    .map(|(column, part)| {
                        let own = if row == column { NEGATIVE_OWN } else { 0.0 };
                        format!("{:.5}", own + (1.0 - NEGATIVE_OWN) * tint * part)
                    })
                    .chain(["0".to_owned()])
                    .collect::<Vec<_>>()
                    .join(":")
            })
            .collect();
        let turned = format!("negate,colorchannelmixer={}", mix.join(":"));
        let small = (320 * height).div_ceil(width).max(2);
        let flat = f64::from(height) / f64::from(width);
        let far = format!(
            "(hypot((X+0.5)/W-0.5,((Y+0.5)/H-0.5)*{flat:.5})/{:.5})",
            0.5 * flat.hypot(1.0)
        );
        // How much of the negative there is: it comes, then it goes.
        let (come, stay) = NEGATIVE_PARTS;
        let round = |q: String| format!("clip(({q}*1.4-{far})/0.4,0,1)");
        let mask = steady(&format!(
            "st(0,if(lt(N,{cut}),{},1-{}))*0+1023*ld(0)*ld(0)*(3-2*ld(0))",
            round(format!("clip((N+1)/{n}/{come},0,1)")),
            round(format!("clip((N/{n}-{stay})/(1-{stay}),0,1)"))
        ));
        vec![
            format!("[ja{i}]trim=end_frame={cut}[jc{i}]"),
            format!("[jb{i}]trim=start_frame={cut},setpts=PTS-STARTPTS[jd{i}]"),
            format!(
                "[jc{i}][jd{i}]concat=n=2:v=1:a=0,{},{TO_LIGHT},split[je{i}][jf{i}]",
                self.fps()
            ),
            format!("[jf{i}]{turned}[jg{i}]"),
            format!(
                "color=c=black:s=320x{small}:r={num}/{den},trim=end_frame={n},format=gray10le,geq=lum='{mask}',scale={width}:{height}:flags=bicubic,mergeplanes=0x000000:gbrp10le[jm{i}]"
            ),
            format!(
                "[je{i}][jg{i}][jm{i}]maskedmerge,{FROM_LIGHT},format={},{}[jo{i}]",
                self.pixels,
                self.fps()
            ),
        ]
    }

    /// Five upright strips, each thrown up or down on its own. The trail is as
    /// long as the way of a strip.
    fn slices(&mut self) -> Vec<String> {
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        let (count, full) = (SLICES.len(), self.full_colour());
        let edge = |k: usize| (f64::from(width) * k as f64 / count as f64 / 2.0).round() as u32 * 2;
        let parts =
            |kind: &str| -> String { (0..count).map(|k| format!("[{kind}{i}s{k}]")).collect() };
        let mut steps = vec![
            format!("[ja{i}]format={full},split={count}{}", parts("jk")),
            format!("[jb{i}]format={full},split={count}{}", parts("jl")),
        ];
        for (k, late) in SLICES.into_iter().enumerate() {
            let way = |at: f64| eased((at - late) / SLICE_LASTS);
            let trail = |f: u64| {
                let far = way((f + 1) as f64 / n as f64) - way(f as f64 / n as f64);
                ((f64::from(height) * far * TRAIL / 2.0).round() as u32).clamp(1, 1024)
            };
            let from = (0..n).find(|f| trail(*f) > 1).unwrap_or(0);
            let to = (0..n).rfind(|f| trail(*f) > 1).unwrap_or(0);
            let commands = self.commands_of(&format!("s{k}"), |f| {
                format!("avgblur@w{i}s{k} sizeY {}", trail(f))
            });
            let p = format!("clip((n/{n}-{late})/{SLICE_LASTS},0,1)");
            let way = format!("({p}*{p}*{p}*({p}*({p}*6-15)+10))");
            let (first, second, way) = if k % 2 == 0 {
                ("jk", "jl", way)
            } else {
                ("jl", "jk", format!("(1-{way})"))
            };
            let (left, wide) = (edge(k), edge(k + 1) - edge(k));
            for kind in ["jk", "jl"] {
                steps.push(format!(
                    "[{kind}{i}s{k}]crop={wide}:{height}:{left}:0[{kind}{i}c{k}]"
                ));
            }
            steps.push(format!(
                "[{first}{i}c{k}][{second}{i}c{k}]vstack,crop={wide}:{height}:x=0:y='{height}*{way}',sendcmd=f={commands},avgblur@w{i}s{k}=sizeX=1:sizeY=1:enable='between(n,{from},{to})'[jm{i}s{k}]"
            ));
        }
        steps.push(format!(
            "{}hstack={count},format={}[jo{i}]",
            parts("jm"),
            self.pixels
        ));
        steps
    }

    /// The next picture is a sheet of paper that is pushed over this one. Its
    /// torn edge shows the white of the paper and throws a shadow.
    fn torn_paper(&mut self) -> Vec<String> {
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        // Paper has no finer detail than this.
        let wide = width.min(1920);
        let high = (wide * height).div_ceil(width);
        let (columns, mask, rim) = textures::torn_edge(wide, high);
        let (mask_file, rim_file) = (format!("join{i}.pgm"), format!("join{i}.pam"));
        self.files.push((mask_file.clone(), mask));
        self.files.push((rim_file.clone(), rim));
        let strip = columns * width / wide / 2 * 2;
        let (before, after) = textures::TORN;
        // Where the edge is, in picture widths.
        // Counted by the time, because `overlay` counts one frame ahead.
        let p = format!("(round(t*{}/{})/{n})", self.rate.num, self.rate.den);
        let place = format!("({:.4}*{p}*{p}*(3-2*{p})-{after})", 1.1 + after);
        let left = format!("({width}*({place}-{before}))");
        let light = format!(
            "{},format=gbrp",
            TO_LIGHT.trim_end_matches(",format=gbrp10le")
        );
        vec![
            format!(
                "{},crop={width}:{height}:x='{width}-{left}':y=0,mergeplanes=0x000000:gbrp[jm{i}]",
                self.still(
                    &mask_file,
                    &format!(
                        "format=gray,scale={strip}:{height}:flags=bicubic,pad={}:{height}:{width}:0,fillborders=left={width}:right={}:mode=smear",
                        strip + 2 * width + 2,
                        width + 2
                    )
                )
            ),
            format!(
                "{}[jn{i}]",
                self.still(
                    &rim_file,
                    &format!("format=gbrap,scale={strip}:{height}:flags=bicubic")
                )
            ),
            format!("[ja{i}]{light}[jc{i}]"),
            format!("[jb{i}]{light}[jd{i}]"),
            format!("[jc{i}][jd{i}][jm{i}]maskedmerge[je{i}]"),
            format!(
                "[je{i}][jn{i}]overlay=x='{left}':y=0:format=gbrp:eof_action=repeat,{FROM_LIGHT},format={},{},trim=end_frame={n}[jo{i}]",
                self.pixels,
                self.fps()
            ),
        ]
    }

    /// Clouds drift by; the next picture is behind them.
    fn mist(&mut self) -> Vec<String> {
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        let (num, den) = (self.rate.num, self.rate.den);
        let wide = textures::CLOUDS_WIDE;
        let high = (wide * height).div_ceil(width).max(2);
        let name = format!("join{i}.pgm");
        self.files.push((name.clone(), textures::clouds(high)));
        let p = format!("(N/{n})");
        let drift = f64::from(wide) * textures::DRIFT;
        // The first numbers of the thickness of the cloud here, 0 to 1.
        let thick = format!("(p(X+{drift:.2}*{p},Y)/1023)");
        let hole = steady(&format!(
            "st(0,clip(({p}*(1+{MIST_EDGE})-{thick})/{MIST_EDGE},0,1))*0+1023*ld(0)*ld(0)*(3-2*ld(0))"
        ));
        let veil = steady(&format!(
            "1023*{MIST_WHITE}*pow(sin(PI*{p}),2)*(0.35+0.65*{thick})"
        ));
        let grown = format!(
            "crop={wide}:{high}:0:0,scale={width}:{height}:flags=bicubic,mergeplanes=0x000000:gbrp10le"
        );
        vec![
            format!(
                "{},split[jk{i}][jl{i}]",
                self.still(&name, "format=gray10le")
            ),
            format!("[jk{i}]geq=lum='{hole}',{grown}[jm{i}]"),
            format!("[jl{i}]geq=lum='{veil}',{grown}[jn{i}]"),
            format!("[ja{i}]{TO_LIGHT}[jc{i}]"),
            format!("[jb{i}]{TO_LIGHT}[jd{i}]"),
            format!("[jc{i}][jd{i}][jm{i}]maskedmerge[je{i}]"),
            format!(
                "color=c=0xDBE3ED:s={width}x{height}:r={num}/{den},format=gbrp10le,trim=end_frame={n}[jf{i}]"
            ),
            format!(
                "[je{i}][jf{i}][jn{i}]maskedmerge,{FROM_LIGHT},format={},{}[jo{i}]",
                self.pixels,
                self.fps()
            ),
        ]
    }

    /// A flash; the picture is a photograph that gets smaller, hangs for a moment
    /// over the next one and falls out of it.
    fn snapshot(&mut self) -> Vec<String> {
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        let even = |part: f64| (f64::from(width) * part / 2.0).round() as u32 * 2;
        let (edge, room) = (even(textures::PHOTO_EDGE), even(textures::PHOTO_ROOM));
        let (wide, high) = (width + 2 * (edge + room), height + 2 * (edge + room));
        // A shadow is soft, so it is made small.
        let small = (wide / 8, high / 8);
        let name = format!("join{i}.pam");
        self.files.push((
            name.clone(),
            textures::shadow(
                small,
                f64::from(room) * f64::from(small.0) / f64::from(wide),
            ),
        ));
        let p = format!("({FRAME}/{n})");
        let back = format!("(1-pow(1-clip(({p}-0.03)/0.4,0,1),3))");
        let fall = format!("pow(clip(({p}-0.6)/0.4,0,1),2)");
        let scale = format!("(1-0.36*{back})");
        let turn = format!("(0.3*{fall}-0.07*{back})");
        let places: Vec<String> = [("-", "-"), ("", "-"), ("-", ""), ("", "")]
            .iter()
            .enumerate()
            .map(|(k, (x, y))| {
                let (x, y) = (format!("({x}W/2)"), format!("({y}H/2)"));
                format!(
                    "x{k}='W/2+{:.1}*{fall}+{scale}*(cos{turn}*{x}-sin{turn}*{y})':y{k}='H/2+{:.1}*{fall}+{scale}*(sin{turn}*{x}+cos{turn}*{y})'",
                    f64::from(width) * 0.1,
                    f64::from(height) * 1.35
                )
            })
            .collect();
        let long = f64::from(self.rate.den) / f64::from(self.rate.num);
        let flash = ((n as f64 * SNAPSHOT_FLASH).round() as u64).max(1);
        vec![
            format!(
                "{}[jm{i}]",
                self.still(
                    &name,
                    &format!("format=yuva444p,scale={wide}:{high}:flags=bicubic")
                )
            ),
            format!(
                "[ja{i}]format=yuva444p,pad={}:{}:{edge}:{edge}:color=white[jn{i}]",
                width + 2 * edge,
                height + 2 * edge
            ),
            format!(
                "[jm{i}][jn{i}]overlay={room}:{room}:format=yuv444,perspective={}:interpolation=linear:sense=destination:eval=frame,crop={width}:{height}[jp{i}]",
                places.join(":")
            ),
            format!(
                "[jb{i}][jp{i}]overlay=0:0:eof_action=repeat,format={},{},trim=end_frame={n},split[jx{i}][jy{i}]",
                self.pixels,
                self.fps()
            ),
            format!(
                "[jx{i}]drawbox=color=white@{SNAPSHOT_WHITE}:t=fill,trim=end_frame={flash},{}[jz{i}]",
                self.fps()
            ),
            format!("[jy{i}]{}[ju{i}]", self.fps()),
            format!(
                "[jz{i}][ju{i}]xfade=transition=fade:duration={}:offset=0[jo{i}]",
                flash as f64 * long
            ),
        ]
    }

    /// Stripes of the picture jump aside and the colours come apart.
    fn glitch(&mut self) -> Vec<String> {
        let (i, n, (width, height)) = (self.index, self.frames, self.size);
        // One displacement reaches 127 pixels, a large picture needs more.
        let far = GLITCH_REACH * f64::from(width);
        let times = (far / 127.0).ceil().max(1.0);
        let name = format!("join{i}.ppm");
        self.files
            .push((name.clone(), stripes(n, f64::from(width) / times)));
        let (num, den, cut) = (self.rate.num, self.rate.den, self.cut());
        let map = format!("crop=1:{STRIPES}:n:0,scale={width}:{height}:flags=neighbor,format=gbrp");
        let times = times as usize;
        let labels =
            |kind: &str| -> String { (0..times).map(|k| format!("[{kind}{i}x{k}]")).collect() };
        let mut steps = vec![
            format!("[ja{i}]trim=end_frame={cut}[jc{i}]"),
            format!("[jb{i}]trim=start_frame={cut},setpts=PTS-STARTPTS[jd{i}]"),
            format!(
                "[jc{i}][jd{i}]concat=n=2:v=1:a=0,{},{},format=gbrp[jg{i}x0]",
                self.fps(),
                TO_LIGHT.trim_end_matches("10le"),
            ),
            format!(
                "movie=filename={name},loop=loop=-1:size=1,setpts=N*{den}/({num}*TB),{},trim=end_frame={n},{map},split={times}{}",
                self.fps(),
                labels("jm")
            ),
            format!(
                "color=c=0x808080:s={width}x{height}:r={num}/{den},format=gbrp,trim=end_frame={n},split={times}{}",
                labels("jn")
            ),
        ];
        for k in 0..times {
            let out = if k + 1 == times {
                format!(",{FROM_LIGHT},format={}[jo{i}]", self.pixels)
            } else {
                format!("[jg{i}x{}]", k + 1)
            };
            steps.push(format!(
                "[jg{i}x{k}][jm{i}x{k}][jn{i}x{k}]displace=edge=mirror{out}"
            ));
        }
        steps
    }
}

/// How much of its own colours a negative keeps, and the tint of the rest.
const NEGATIVE_OWN: f64 = 0.45;
const NEGATIVE_TINT: [f64; 3] = [0.8, 0.93, 1.12];
/// The first part of the transition brings the negative; it goes from here on.
const NEGATIVE_PARTS: (f64, f64) = (0.26, 0.58);

/// When each upright strip leaves, as a part of the transition, and for how long
/// it is on its way.
const SLICES: [f64; 5] = [0.2, 0.0, 0.3, 0.1, 0.4];
const SLICE_LASTS: f64 = 0.6;

/// Softness of the edge of a cloud, and how white it gets inside.
const MIST_EDGE: f64 = 0.45;
const MIST_WHITE: f64 = 0.85;

/// How long the flash of a photograph fades, and how white it is.
const SNAPSHOT_FLASH: f64 = 0.18;
const SNAPSHOT_WHITE: f64 = 0.85;

// Scales of the zooming cameras. `P` is the part of the transition that passed.
const RUSH_IN: &str = "pow(2.1,pow(min(1,P/0.48),2))";
const LANDING: &str = "(1-0.4*exp(-2.6*max(0,P-0.3)/0.7)*(1-max(0,P-0.3)/0.7))";
const PUNCH: &str = "pow(4.2,pow(min(1,P/0.4),2))";
const REST: &str = "(1-0.1*pow(1-max(0,P-0.4)/0.6,2))";
const AWAY: &str = "(1+0.38*P*P)";
const CLOSER: &str = "(1-0.24*pow(1-P,2))";
const EASED: &str = "(P*P*(3-2*P))";
/// Size of the window through which the next picture is first seen.
const WINDOW: f64 = 0.07;
/// Softness of its edge as a part of the width.
const PORTAL_EDGE: f64 = 0.012;

/// Radius of the lens hole as a part of the width: from a twentieth until all of
/// the picture is inside, nearly as fast at the end as at the start.
const LENS_HOLE: &str = "(0.05*pow(15,P+0.8*P*P-0.8*P*P*P))";
/// Softness of its edge as a part of the radius, and when the picture is there.
const LENS_EDGE: &str = "0.1";
const LENS_COMES: &str = "0.22";

/// The picture in the hole is as high as the hole and never larger than itself.
/// `flight` is how far through the lens it is.
fn lens_scale(flight: &str) -> String {
    format!("(1-(1-pow(1+pow(0.27/{LENS_HOLE},4),-0.25))*(1-pow(P,4)))").replace('P', flight)
}

/// Part of the width that a stripe can jump, with the split colours.
const GLITCH_REACH: f64 = 0.065;

/// How far a stripe jumps in a frame, in picture widths, and how far red and
/// blue come apart.
fn jump(stripe: u32, frame: u64, frames: u64) -> (f64, f64) {
    // It stutters: the same tear stays for two frames.
    let tick = u32::try_from(frame / 2).unwrap_or(0);
    let strength = ((PI * (frame as f64 + 0.5) / frames as f64).sin() * 1.8).min(1.0);
    let torn = chance(stripe, tick) > 0.5;
    let aside = if torn {
        (chance(stripe + 64, tick) - 0.5) * 0.11 * strength
    } else {
        0.0
    };
    (aside, 0.009 * strength)
}

/// A picture with a column for every frame and a row for every stripe. Grey
/// leaves a pixel where it is.
fn stripes(frames: u64, width: f64) -> Vec<u8> {
    let mut file = format!("P6\n{frames} {STRIPES}\n255\n").into_bytes();
    for stripe in 0..STRIPES {
        for frame in 0..frames {
            let (aside, apart) = jump(stripe, frame, frames);
            for part in [aside - apart, aside, aside + apart] {
                file.push((128.0 + (part * width).round()).clamp(1.0, 255.0) as u8);
            }
        }
    }
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_thrown_camera_starts_and_lands_gently() {
        assert_eq!((eased(0.0), eased(1.0)), (0.0, 1.0));
        assert!((eased(0.5) - 0.5).abs() < 1e-9);
        assert!(eased(0.1) < 0.02 && eased(0.9) > 0.98);
    }

    #[test]
    fn a_formula_that_gives_no_number_is_tried_again() {
        let mut files = Vec::new();
        let mut join = Join {
            kind: TransitionKind::Lens,
            frames: 41,
            size: (1920, 1080),
            rate: Rational32::new(30_000, 1_001),
            pixels: "yuv420p",
            index: 1,
            files: &mut files,
        };
        let mask = join.lens(false).swap_remove(1);
        assert!(mask.contains("if(isnan(ld(9)),"), "{mask}");
        // All three colours get the same mask.
        assert!(mask.contains("mergeplanes=0x000000:gbrp"), "{mask}");
        let sun = light(
            ["u", "v", "u"].map(String::from),
            (1920, 1080),
            Rational32::new(30, 1),
            30,
        );
        assert_eq!(sun.matches("if(isnan(ld(9)),").count(), 3, "{sun}");
    }

    #[test]
    fn a_blend_always_has_a_frame() {
        let mut files = Vec::new();
        let join = Join {
            kind: TransitionKind::BeatZoom,
            frames: LEAST_FRAMES,
            size: (1920, 1080),
            rate: Rational32::new(30, 1),
            pixels: "yuv420p",
            index: 1,
            files: &mut files,
        };
        for part in [(0.34, 0.48), (0.2, 0.8), (0.9, 0.95)] {
            let steps = join.blend_of(["jp", "jq"], part, "[jo1]");
            assert!(!steps[2].contains("duration=0:"), "{}", steps[2]);
        }
    }

    #[test]
    fn stripes_tear_differently_and_never_too_far() {
        let jumps: Vec<(f64, f64)> = (0..STRIPES).map(|s| jump(s, 7, 15)).collect();
        assert!(jumps.iter().any(|(a, _)| *a == 0.0));
        assert!(jumps.iter().filter(|(a, _)| a.abs() > 0.005).count() > 3);
        assert!(jumps.iter().all(|(a, b)| a.abs() + b <= GLITCH_REACH));
    }
}

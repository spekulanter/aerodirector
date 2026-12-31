//! What each moving graphic looks like at one moment. `player/draw.ts` in
//! the interface draws the same shapes; a test compares the two, so a change
//! here belongs there too.
//!
//! Lengths are pixels of a canvas whose short side is 1080, times are seconds.

use super::letters::{Face, PLAIN};
use aero_core::graphic::GraphicKind;
use std::f64::consts::{PI, TAU};

pub(crate) type Point = (f64, f64);

pub(super) const WHITE: [u8; 3] = [252, 250, 246];
pub(super) const DARK: [u8; 3] = [18, 20, 24];
pub(super) const BLACK: [u8; 3] = [0, 0, 0];
const RED: [u8; 3] = [255, 59, 48];

/// One thing to paint, in the order of painting.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Mark {
    /// Closed outlines that belong together. Those running the other way round
    /// are holes.
    Shape {
        rings: Vec<Vec<Point>>,
        color: [u8; 3],
        opacity: f64,
        /// How soft the edge is.
        blur: f64,
        /// Whether a soft shadow lies under it.
        shadow: bool,
    },
    Words {
        text: String,
        font: String,
        /// Size of the em square.
        size: f64,
        spacing: f64,
        /// Left end, middle or right end of the foot of the letters.
        at: Point,
        align: Align,
        color: [u8; 3],
        opacity: f64,
        /// How strong the dark glow is that keeps it readable. Letters may be
        /// clear and only their glow be seen.
        glow: f64,
        /// Only what is inside is seen: left, top, right, bottom.
        window: Option<[f64; 4]>,
        /// Leaning to the right around `at`, in degrees.
        turn: f64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Align {
    Left,
    Middle,
    Right,
}

/// A graphic at one moment.
#[derive(Clone, Debug)]
pub(crate) struct Scene<'a> {
    pub kind: GraphicKind,
    pub text: &'a str,
    pub subtitle: &'a str,
    pub face: Face<'a>,
    /// 1 for the usual size.
    pub size: f64,
    pub color: [u8; 3],
    /// Half the width of a circle, corners or a light.
    pub reach: f64,
    pub places: Vec<Point>,
    pub canvas: Point,
    /// Since it came and until it goes.
    pub at: f64,
    pub length: f64,
}

pub(super) fn part(value: f64) -> f64 {
    value.clamp(0.0, 1.0)
}
/// Fast first, then slower.
pub(super) fn settle(p: f64) -> f64 {
    1.0 - (1.0 - part(p)).powi(3)
}
/// Slow at both ends.
pub(super) fn glide(p: f64) -> f64 {
    let p = part(p);
    p * p * (3.0 - 2.0 * p)
}
/// Goes a little too far and comes back.
fn spring(p: f64) -> f64 {
    let p = part(p) - 1.0;
    1.0 + 2.70158 * p * p * p + 1.70158 * p * p
}
/// Falls and jumps up again, lower each time.
fn bounce(p: f64) -> f64 {
    let p = part(p);
    let (n, d) = (7.5625, 2.75);
    if p < 1.0 / d {
        n * p * p
    } else if p < 2.0 / d {
        n * (p - 1.5 / d).powi(2) + 0.75
    } else if p < 2.5 / d {
        n * (p - 2.25 / d).powi(2) + 0.9375
    } else {
        n * (p - 2.625 / d).powi(2) + 0.984_375
    }
}
pub(super) fn mix(a: f64, b: f64, p: f64) -> f64 {
    a + (b - a) * p
}
fn between(a: Point, b: Point, p: f64) -> Point {
    (mix(a.0, b.0, p), mix(a.1, b.1, p))
}
fn far(a: Point, b: Point) -> f64 {
    (b.0 - a.0).hypot(b.1 - a.1)
}

/// The same numbers from 0 to 1 every time, for things that look random.
fn chance(x: u32, y: u32) -> f64 {
    let mut h = x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77);
    h ^= h >> 15;
    h = h.wrapping_mul(0xC2B2_AE3D);
    h ^= h >> 13;
    f64::from(h >> 8) / 16_777_216.0
}

fn area(ring: &[Point]) -> f64 {
    ring.iter()
        .zip(ring.iter().cycle().skip(1))
        .map(|(a, b)| a.0 * b.1 - b.0 * a.1)
        .sum::<f64>()
        / 2.0
}
/// The outline running so that it is filled.
fn solid(mut ring: Vec<Point>) -> Vec<Point> {
    if area(&ring) < 0.0 {
        ring.reverse();
    }
    ring
}
fn hole(ring: Vec<Point>) -> Vec<Point> {
    let mut ring = solid(ring);
    ring.reverse();
    ring
}

fn oval(centre: Point, (rx, ry): Point) -> Vec<Point> {
    let steps = ((rx.max(ry).max(1.0).sqrt() * 5.0) as u32).clamp(16, 120);
    (0..steps)
        .map(|i| {
            let turn = TAU * f64::from(i) / f64::from(steps);
            (centre.0 + rx * turn.cos(), centre.1 + ry * turn.sin())
        })
        .collect()
}
pub(super) fn disc(centre: Point, r: f64) -> Vec<Point> {
    solid(oval(centre, (r, r)))
}
pub(super) fn band(centre: Point, r: f64, wide: f64) -> Vec<Vec<Point>> {
    let mut rings = vec![disc(centre, r + wide / 2.0)];
    if r > wide / 2.0 {
        rings.push(hole(disc(centre, r - wide / 2.0)));
    }
    rings
}
pub(super) fn block(left: f64, top: f64, right: f64, bottom: f64) -> Vec<Point> {
    solid(vec![
        (left, top),
        (right, top),
        (right, bottom),
        (left, bottom),
    ])
}
fn rounded(left: f64, top: f64, right: f64, bottom: f64, r: f64) -> Vec<Point> {
    let r = r
        .min((right - left).abs() / 2.0)
        .min((bottom - top).abs() / 2.0);
    let mut ring = Vec::with_capacity(28);
    for (i, (x, y)) in [
        (right - r, bottom - r),
        (left + r, bottom - r),
        (left + r, top + r),
        (right - r, top + r),
    ]
    .into_iter()
    .enumerate()
    {
        for step in 0..=6u32 {
            let turn = PI / 2.0 * (i as f64 + f64::from(step) / 6.0);
            ring.push((x + r * turn.cos(), y + r * turn.sin()));
        }
    }
    solid(ring)
}

/// A line through `points` as wide as said at each, with round ends.
pub(super) fn line(points: &[Point], wide: impl Fn(f64) -> f64) -> Vec<Vec<Point>> {
    let mut path: Vec<Point> = Vec::with_capacity(points.len());
    for p in points {
        if path.last().is_none_or(|l| far(*l, *p) > 0.05) {
            path.push(*p);
        }
    }
    let last = path.len().saturating_sub(1);
    if last == 0 {
        return path
            .first()
            .map(|p| disc(*p, wide(0.0) / 2.0))
            .into_iter()
            .collect();
    }
    let way = |a: Point, b: Point| {
        let d = far(a, b);
        ((b.0 - a.0) / d, (b.1 - a.1) / d)
    };
    let (mut one, mut other) = (Vec::new(), Vec::new());
    for (i, p) in path.iter().enumerate() {
        let before = way(
            path[i.saturating_sub(1).min(last - 1)],
            path[i.clamp(1, last)],
        );
        let after = way(path[i.min(last - 1)], path[(i + 1).min(last)]);
        let (x, y) = (before.0 + after.0, before.1 + after.1);
        let size = x.hypot(y);
        let (x, y) = if size < 0.2 {
            after
        } else {
            (x / size, y / size)
        };
        // Wider at a bend, so that the line keeps its width there.
        let bend = (x * after.0 + y * after.1).clamp(0.55, 1.0);
        let half = wide(i as f64 / last as f64) / 2.0 / bend;
        one.push((p.0 - y * half, p.1 + x * half));
        other.push((p.0 + y * half, p.1 - x * half));
    }
    other.reverse();
    one.extend(other);
    let (first, end) = (path[0], path[last]);
    vec![
        solid(one),
        disc(first, wide(0.0) / 2.0),
        disc(end, wide(1.0) / 2.0),
    ]
}
pub(super) fn straight(a: Point, b: Point, wide: f64) -> Vec<Vec<Point>> {
    line(&[a, b], |_| wide)
}

/// The first part of a path, `p` of its length.
pub(super) fn begun(path: &[Point], p: f64) -> Vec<Point> {
    let total: f64 = path.windows(2).map(|w| far(w[0], w[1])).sum();
    let mut left = total * part(p);
    let mut out = vec![path[0]];
    for w in path.windows(2) {
        let long = far(w[0], w[1]);
        if left < long {
            out.push(between(w[0], w[1], left / long.max(1e-9)));
            return out;
        }
        out.push(w[1]);
        left -= long;
    }
    out
}

/// A soft curve through all points.
fn curved(points: &[Point], closed: bool) -> Vec<Point> {
    let count = points.len();
    if count < 3 {
        return points.to_vec();
    }
    let at = |i: isize| {
        if closed {
            points[i.rem_euclid(count as isize) as usize]
        } else {
            points[i.clamp(0, count as isize - 1) as usize]
        }
    };
    let pieces = if closed { count } else { count - 1 };
    let mut out = vec![points[0]];
    for i in 0..pieces as isize {
        let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        for step in 1..=12u32 {
            let t = f64::from(step) / 12.0;
            let one = |a: f64, b: f64, c: f64, d: f64| {
                b + 0.5
                    * t
                    * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)))
            };
            out.push((one(a.0, b.0, c.0, d.0), one(a.1, b.1, c.1, d.1)));
        }
    }
    out
}

/// A text whose first number has only got this far. `120 m` at a half is
/// `60 m`.
pub(crate) fn counted(text: &str, p: f64) -> String {
    let letters: Vec<char> = text.chars().collect();
    let digit = |i: usize| letters.get(i).is_some_and(char::is_ascii_digit);
    let Some(start) = (0..letters.len()).find(|i| digit(*i)) else {
        return text.into();
    };
    let is_gap = |i: usize| matches!(letters.get(i), Some(' ' | '\u{a0}'));
    let mut end = start;
    let mut whole = 0.0f64;
    let mut spaced = false;
    while digit(end) || (is_gap(end) && (1..=3).all(|n| digit(end + n)) && !digit(end + 4)) {
        match letters[end].to_digit(10) {
            Some(d) => whole = whole * 10.0 + f64::from(d),
            None => spaced = true,
        }
        end += 1;
    }
    let mut decimals = 0u32;
    let mut sign = ',';
    if matches!(letters.get(end), Some(',' | '.')) && digit(end + 1) {
        sign = letters[end];
        end += 1;
        while digit(end) {
            whole = whole * 10.0 + f64::from(letters[end].to_digit(10).unwrap_or(0));
            decimals += 1;
            end += 1;
        }
    }
    let now = (whole * part(p) + 0.5).floor();
    let tens = 10f64.powi(decimals as i32);
    let head = format!("{:.0}", (now / tens).floor());
    let mut number = String::new();
    for (i, c) in head.chars().enumerate() {
        if spaced && i > 0 && (head.len() - i).is_multiple_of(3) {
            number.push(' ');
        }
        number.push(c);
    }
    if decimals > 0 {
        let rest = now - (now / tens).floor() * tens;
        number.push(sign);
        number.push_str(&format!("{rest:0width$.0}", width = decimals as usize));
    }
    let before: String = letters[..start].iter().collect();
    let after: String = letters[end..].iter().collect();
    format!("{before}{number}{after}")
}

pub(super) struct Pen<'a> {
    pub scene: &'a Scene<'a>,
    pub marks: Vec<Mark>,
    /// How much of everything is left while it goes away.
    pub left: f64,
    /// Pixels of one unit of the design.
    pub unit: f64,
    /// Short graphics hurry.
    pub pace: f64,
}

impl Pen<'_> {
    /// How far something is that starts at `from` and takes `long`.
    pub(super) fn since(&self, from: f64, long: f64) -> f64 {
        part((self.scene.at / self.pace - from) / long)
    }

    pub(super) fn fill(&mut self, rings: Vec<Vec<Point>>, color: [u8; 3], opacity: f64) {
        self.paint(rings, color, opacity, 0.0, true);
    }

    /// The same in one colour for things far apart: one drawing over the whole
    /// picture takes the export much longer than several small ones.
    pub(super) fn fill_pieces(
        &mut self,
        pieces: Vec<Vec<Vec<Point>>>,
        color: [u8; 3],
        opacity: f64,
    ) {
        for piece in &pieces {
            self.paint(
                piece.clone(),
                BLACK,
                opacity * super::SHADOW,
                super::SHADOW_BLUR,
                false,
            );
        }
        for piece in pieces {
            self.paint(piece, color, opacity, 0.0, false);
        }
    }

    pub(super) fn paint(
        &mut self,
        rings: Vec<Vec<Point>>,
        color: [u8; 3],
        opacity: f64,
        blur: f64,
        shadow: bool,
    ) {
        let opacity = opacity * self.left;
        if opacity > 0.004 && !rings.is_empty() {
            self.marks.push(Mark::Shape {
                rings,
                color,
                opacity,
                blur,
                shadow,
            });
        }
    }

    #[allow(clippy::too_many_arguments, reason = "what a text needs")]
    fn write(
        &mut self,
        text: &str,
        face: &Face<'_>,
        size: f64,
        at: Point,
        align: Align,
        opacity: f64,
        window: Option<[f64; 4]>,
    ) {
        self.letters(text, face, size, at, align, (WHITE, true), opacity, window);
    }

    #[allow(clippy::too_many_arguments, reason = "what a text needs")]
    pub(super) fn letters(
        &mut self,
        text: &str,
        face: &Face<'_>,
        size: f64,
        at: Point,
        align: Align,
        (color, glow): ([u8; 3], bool),
        opacity: f64,
        window: Option<[f64; 4]>,
    ) {
        let glow = if glow { opacity } else { 0.0 };
        self.words(
            text,
            face,
            size,
            at,
            align,
            color,
            (opacity, glow),
            0.0,
            window,
        );
    }

    /// Letters as they are needed: how much of them and of their glow is seen,
    /// and how much they lean to the right around `at`, in degrees.
    #[allow(clippy::too_many_arguments, reason = "what a text needs")]
    pub(super) fn words(
        &mut self,
        text: &str,
        face: &Face<'_>,
        size: f64,
        at: Point,
        align: Align,
        color: [u8; 3],
        (opacity, glow): (f64, f64),
        turn: f64,
        window: Option<[f64; 4]>,
    ) {
        let (opacity, glow) = (opacity * self.left, glow * self.left);
        if opacity.max(glow) > 0.004 && !text.is_empty() && size > 0.5 {
            self.marks.push(Mark::Words {
                text: face.written(text).into_owned(),
                font: face.font.into(),
                size,
                spacing: face.spacing * size,
                at,
                align,
                color,
                opacity,
                glow,
                window,
                turn,
            });
        }
    }

    /// Size of the main text and its width, small enough for the picture.
    pub(super) fn main(&self, size: f64) -> (f64, f64) {
        let face = &self.scene.face;
        let size = size * self.unit * face.scale;
        let wide = face.width(&face.written(self.scene.text), size);
        let most = self.scene.canvas.0 * 0.8;
        let shrink = (most / wide.max(1.0)).min(1.0);
        (size * shrink, wide * shrink)
    }

    fn second(&self, size: f64) -> (f64, f64) {
        let size = size * self.unit;
        let wide = PLAIN.width(self.scene.subtitle, size);
        let shrink = (self.scene.canvas.0 * 0.8 / wide.max(1.0)).min(1.0);
        (size * shrink, wide * shrink)
    }

    /// Two lines under each other around the middle `x`. `foot` is that of the
    /// first one.
    fn centred(&mut self, x: f64, foot: f64, size: f64, from: f64) {
        let (big, wide) = self.main(size);
        let x = self.inside(x, wide.max(self.second(size * 0.6).1));
        let p = settle(self.since(from, 0.5));
        let face = self.scene.face.clone();
        let low = foot + (1.0 - p) * 18.0 * self.unit;
        self.write(
            self.scene.text,
            &face,
            big,
            (x, low),
            Align::Middle,
            p,
            None,
        );
        let q = settle(self.since(from + 0.15, 0.5));
        let (small, _) = self.second(size * 0.6);
        let foot = if self.scene.text.is_empty() {
            foot
        } else {
            foot + small * 1.35
        };
        self.write(
            self.scene.subtitle,
            &PLAIN,
            small,
            (x, foot),
            Align::Middle,
            q * 0.9,
            None,
        );
    }

    /// A middle such that something this wide stays in the picture, as long as
    /// its place does.
    fn inside(&self, x: f64, wide: f64) -> f64 {
        let edge = wide / 2.0 + 30.0;
        let width = self.scene.canvas.0;
        if x < 0.0 || x > width || edge * 2.0 > width {
            x
        } else {
            x.clamp(edge, width - edge)
        }
    }

    fn has_words(&self) -> bool {
        !self.scene.text.is_empty() || !self.scene.subtitle.is_empty()
    }
}

/// Where the text of a mark goes when nobody said: towards the middle and up.
fn beside(at: Point, canvas: Point, (x, y): Point) -> Point {
    let right = if at.0 < canvas.0 * 0.58 { 1.0 } else { -1.0 };
    let down = if at.1 > canvas.1 * 0.3 { -1.0 } else { 1.0 };
    (at.0 + x * right, at.1 + y * down)
}

/// The usual second place of a graphic that has only the first.
pub(crate) fn usual_second(kind: GraphicKind, at: Point, canvas: Point, unit: f64) -> Point {
    let away = match kind {
        GraphicKind::Bubble => (90.0, 190.0),
        GraphicKind::Arrow => (230.0, 170.0),
        _ => (110.0, 120.0),
    };
    beside(at, canvas, (away.0 * unit, away.1 * unit))
}

/// Everything there is to paint at this moment.
pub(crate) fn draw(scene: &Scene<'_>) -> Vec<Mark> {
    let pace = (scene.length / 2.4).clamp(0.25, 1.0);
    let mut pen = Pen {
        scene,
        marks: Vec::new(),
        left: part((scene.length - scene.at) / (0.4 * pace)),
        unit: scene.size * scene.canvas.0.min(scene.canvas.1) / 1080.0,
        pace,
    };
    let places = &scene.places;
    if places.len() < *scene.kind.spots().start() {
        return pen.marks;
    }
    let first = places.first().copied().unwrap_or_default();
    match scene.kind {
        GraphicKind::Label => label(&mut pen, first),
        GraphicKind::Pin => pin(&mut pen, first),
        GraphicKind::Beacon => beacon(&mut pen, first),
        GraphicKind::Bubble => bubble(&mut pen, first),
        GraphicKind::Arrow => arrow(&mut pen, first),
        GraphicKind::Circle => circle(&mut pen, first),
        GraphicKind::Target => target(&mut pen, first),
        GraphicKind::Box => frame_around(&mut pen, first, places[1]),
        GraphicKind::Spotlight => spotlight(&mut pen, first),
        GraphicKind::Route => route(&mut pen),
        GraphicKind::Area => land(&mut pen),
        GraphicKind::Distance => distance(&mut pen, first, places[1]),
        GraphicKind::Height => height(&mut pen, first, places[1]),
        GraphicKind::Bar => bar(&mut pen),
        GraphicKind::Counter => counter(&mut pen),
        GraphicKind::Viewfinder => viewfinder(&mut pen),
        GraphicKind::Frame => thin_frame(&mut pen),
        GraphicKind::Confetti => confetti(&mut pen),
        GraphicKind::Progress => progress(&mut pen),
    }
    pen.marks
}

fn second_place(pen: &Pen<'_>, first: Point) -> Point {
    let scene = pen.scene;
    scene
        .places
        .get(1)
        .copied()
        .unwrap_or_else(|| usual_second(scene.kind, first, scene.canvas, pen.unit))
}

fn label(pen: &mut Pen<'_>, at: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let elbow = second_place(pen, at);
    let right = elbow.0 >= at.0;
    let way = if right { 1.0 } else { -1.0 };
    let (big, wide) = pen.main(48.0);
    let (small, less) = pen.second(29.0);
    let long = wide.max(less).max(60.0 * u) + 10.0 * u;

    let pop = spring(pen.since(0.0, 0.4));
    pen.fill(vec![disc(at, 7.5 * u * pop)], color, 1.0);
    pen.fill(band(at, 18.0 * u * pop, 4.0 * u), color, 1.0);
    let away = far(at, elbow).max(1.0);
    let start = between(at, elbow, (18.0 * u / away).min(1.0));
    let p = settle(pen.since(0.15, 0.4));
    if p > 0.0 {
        let end = (elbow.0 + way * long, elbow.1);
        let path = begun(&[start, elbow, end], settle(pen.since(0.15, 0.7)));
        pen.fill(line(&path, |_| 4.0 * u), color, 1.0);
    }
    let align = if right { Align::Left } else { Align::Right };
    let x = elbow.0 + way * 5.0 * u;
    let (left, end) = if right {
        (x - 20.0, x + long + 40.0)
    } else {
        (x - long - 40.0, x + 20.0)
    };
    let q = settle(pen.since(0.5, 0.5));
    let face = pen.scene.face.clone();
    let foot = elbow.1 - 14.0 * u;
    pen.write(
        pen.scene.text,
        &face,
        big,
        (x, foot + (1.0 - q) * big * 1.3),
        align,
        if q > 0.0 { 1.0 } else { 0.0 },
        Some([left, foot - big * 1.6, end, elbow.1 - 2.0 * u]),
    );
    let r = settle(pen.since(0.65, 0.5));
    let foot = elbow.1 + 12.0 * u + small * 0.78;
    pen.write(
        pen.scene.subtitle,
        &PLAIN,
        small,
        (x, foot - (1.0 - r) * small * 1.2),
        align,
        if r > 0.0 { 0.92 } else { 0.0 },
        Some([left, elbow.1 + 2.0 * u, end, foot + small]),
    );
}

fn pin(pen: &mut Pen<'_>, at: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let fall = bounce(pen.since(0.0, 0.85));
    let lift = (1.0 - fall) * 320.0 * u;
    // A ring runs over the ground where it lands.
    let hit = pen.since(0.3, 0.9);
    if hit > 0.0 && hit < 1.0 {
        let r = mix(8.0, 78.0, settle(hit)) * u;
        let wide = 5.0 * u * (1.0 - hit) + 1.0;
        pen.paint(
            vec![
                solid(oval(at, (r + wide, (r + wide) * 0.4))),
                hole(oval(at, (r, r * 0.4))),
            ],
            color,
            (1.0 - hit) * 0.9,
            0.0,
            false,
        );
    }
    let near = 1.0 - (1.0 - fall) * 0.7;
    pen.paint(
        vec![solid(oval(at, (26.0 * u * near, 9.0 * u * near)))],
        BLACK,
        0.45 * near,
        5.0 * u,
        false,
    );
    let tip = (at.0, at.1 - lift);
    let head = (tip.0, tip.1 - 86.0 * u);
    let r = 38.0 * u;
    // From the head's sides in soft curves down to the tip.
    let mut ring: Vec<Point> = (0..=24u32)
        .map(|i| {
            let turn = PI * (0.85 + 1.3 * f64::from(i) / 24.0);
            (head.0 + r * turn.cos(), head.1 + r * turn.sin())
        })
        .collect();
    let (right, left) = (ring[24], ring[0]);
    for i in 1..8u32 {
        let t = f64::from(i) / 8.0;
        let bend = (tip.0 + 9.0 * u, tip.1 - 26.0 * u);
        ring.push(between(between(right, bend, t), between(bend, tip, t), t));
    }
    ring.push(tip);
    for i in 1..8u32 {
        let t = f64::from(i) / 8.0;
        let bend = (tip.0 - 9.0 * u, tip.1 - 26.0 * u);
        ring.push(between(between(tip, bend, t), between(bend, left, t), t));
    }
    let shown = part(pen.since(0.0, 0.12) * 1.0);
    pen.fill(vec![solid(ring), hole(disc(head, 15.0 * u))], color, shown);
    pen.paint(vec![disc(head, 15.0 * u)], DARK, 0.75 * shown, 0.0, false);
    let small = if pen.scene.subtitle.is_empty() || pen.scene.text.is_empty() {
        0.0
    } else {
        36.0 * u
    };
    pen.centred(at.0, at.1 - 146.0 * u - small, 46.0, 0.55);
}

fn beacon(pen: &mut Pen<'_>, at: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let now = pen.scene.at;
    for i in 0..3u32 {
        let age = now / 2.1 - f64::from(i) / 3.0;
        if age < 0.0 {
            continue;
        }
        let age = age.fract();
        let r = mix(12.0, 105.0, settle(age * 0.9)) * u;
        let left = (1.0 - age).powf(1.4);
        pen.paint(
            band(at, r, mix(8.0, 2.0, age) * u),
            color,
            left * 0.95,
            0.0,
            true,
        );
    }
    let beat = 1.0 + 0.12 * (now * TAU / 2.1).sin();
    let pop = spring(pen.since(0.0, 0.4)) * beat;
    pen.paint(vec![disc(at, 24.0 * u * pop)], color, 0.35, 8.0 * u, false);
    pen.fill(vec![disc(at, 12.0 * u * pop)], color, 1.0);
    if pen.has_words() {
        pen.centred(at.0, at.1 + 92.0 * u, 44.0, 0.35);
    }
}

fn bubble(pen: &mut Pen<'_>, at: Point) {
    let u = pen.unit;
    let centre = second_place(pen, at);
    let (big, wide) = pen.main(42.0);
    let (small, less) = pen.second(27.0);
    let (has_text, has_more) = (!pen.scene.text.is_empty(), !pen.scene.subtitle.is_empty());
    let inner = if has_text { big * 0.74 } else { 0.0 }
        + if has_more { small * 0.74 } else { 0.0 }
        + if has_text && has_more { 17.0 * u } else { 0.0 };
    let half = (
        wide.max(less).max(30.0 * u) / 2.0 + 30.0 * u,
        inner.max(20.0 * u) / 2.0 + 25.0 * u,
    );
    let centre = (pen.inside(centre.0, half.0 * 2.0), centre.1);
    let grow = spring(pen.since(0.0, 0.45));
    let sway = 3.0 * u * (pen.scene.at * 1.7).sin();
    // It grows out of its place.
    let put = |p: Point| {
        (
            at.0 + (p.0 - at.0) * grow,
            at.1 + (p.1 + sway - at.1) * grow,
        )
    };
    let color = pen.scene.color;
    let plate = rounded(
        centre.0 - half.0,
        centre.1 - half.1,
        centre.0 + half.0,
        centre.1 + half.1,
        22.0 * u,
    );
    let foot = (
        at.0.clamp(
            centre.0 - half.0 + 44.0 * u,
            (centre.0 + half.0 - 44.0 * u).max(centre.0 - half.0 + 44.0 * u),
        ),
        if at.1 > centre.1 {
            centre.1 + half.1 - 2.0 * u
        } else {
            centre.1 - half.1 + 2.0 * u
        },
    );
    let away = far(foot, at).max(1.0);
    let tip = between(at, foot, (12.0 * u / away).min(1.0));
    let rings = vec![
        plate.into_iter().map(put).collect(),
        solid(vec![
            put((foot.0 - 17.0 * u, foot.1)),
            put((foot.0 + 17.0 * u, foot.1)),
            put(tip),
        ]),
    ];
    pen.fill(rings, color, 1.0);
    let face = pen.scene.face.clone();
    let mut foot = centre.1 - inner / 2.0;
    if has_text {
        foot += big * 0.74;
        pen.letters(
            pen.scene.text,
            &face,
            big * grow,
            put((centre.0, foot)),
            Align::Middle,
            (DARK, false),
            1.0,
            None,
        );
        foot += 17.0 * u;
    }
    pen.letters(
        pen.scene.subtitle,
        &PLAIN,
        small * grow,
        put((centre.0, foot + small * 0.74)),
        Align::Middle,
        (DARK, false),
        0.75,
        None,
    );
}

fn arrow(pen: &mut Pen<'_>, at: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let tail = second_place(pen, at);
    let away = far(at, tail).max(1.0);
    let way = ((at.0 - tail.0) / away, (at.1 - tail.1) / away);
    // Bent upwards, like a throw.
    let side = if way.0 >= 0.0 { 1.0 } else { -1.0 };
    let bend = (
        (at.0 + tail.0) / 2.0 + way.1 * side * away * 0.24,
        (at.1 + tail.1) / 2.0 - way.0 * side * away * 0.24,
    );
    let drawn = pen.since(0.0, 0.65);
    let nudge = part(pen.since(0.9, 0.4)) * 8.0 * u * (pen.scene.at * TAU / 1.3).sin();
    let into = far(bend, at).max(1.0);
    let into = ((at.0 - bend.0) / into, (at.1 - bend.1) / into);
    let push = (into.0 * nudge, into.1 * nudge);
    let tip = (at.0 - into.0 * 20.0 * u, at.1 - into.1 * 20.0 * u);
    let path: Vec<Point> = (0..=28u32)
        .map(|i| {
            let t = f64::from(i) / 28.0;
            let p = between(between(tail, bend, t), between(bend, tip, t), t);
            (p.0 + push.0, p.1 + push.1)
        })
        .collect();
    let p = settle(drawn);
    let shaft = begun(&path, p);
    let mut rings = line(&shaft, |t| mix(5.0, 10.0, t * p) * u);
    let head = settle(pen.since(0.4, 0.35));
    if head > 0.0 {
        let end = path[path.len() - 1];
        for turn in [0.5f64, -0.5] {
            let (sin, cos) = (PI + turn).sin_cos();
            let to = (
                end.0 + (into.0 * cos - into.1 * sin) * 52.0 * u * head,
                end.1 + (into.0 * sin + into.1 * cos) * 52.0 * u * head,
            );
            rings.extend(line(&[end, to], |t| mix(10.5, 7.0, t) * u));
        }
    }
    pen.fill(rings, color, 1.0);
    if pen.has_words() {
        let above = tail.1 <= at.1;
        let more = !pen.scene.subtitle.is_empty() && !pen.scene.text.is_empty();
        let foot = if above {
            tail.1 - 26.0 * u - if more { 36.0 * u } else { 0.0 }
        } else {
            tail.1 + 56.0 * u
        };
        pen.centred(tail.0, foot, 48.0, 0.05);
    }
}

fn circle(pen: &mut Pen<'_>, at: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let r = pen.scene.reach;
    let p = glide(pen.since(0.0, 0.8));
    let count = 72u32;
    let path: Vec<Point> = (0..=count)
        .map(|i| {
            let t = f64::from(i) / f64::from(count);
            let turn = -2.2 + t * TAU * 1.12;
            let off = 1.0 + 0.035 * (2.0 * turn + 0.6).sin() + 0.07 * t;
            (
                at.0 + r * off * turn.cos(),
                at.1 + r * 0.86 * off * turn.sin(),
            )
        })
        .collect();
    if p > 0.0 {
        pen.fill(
            line(&begun(&path, p), |t| {
                (5.0 + 4.0 * (PI * part(t * p)).sin()) * u
            }),
            color,
            1.0,
        );
    }
    if pen.has_words() {
        under(pen, at, r * 0.95, 48.0, 0.5);
    }
}

/// A text below something, or above it when there is no room.
fn under(pen: &mut Pen<'_>, at: Point, half: f64, size: f64, from: f64) {
    let u = pen.unit;
    let more = !pen.scene.subtitle.is_empty() && !pen.scene.text.is_empty();
    let low = at.1 + half + (size + 12.0) * u;
    let room = if more { size * 0.9 * u } else { 0.0 };
    let foot = if low + room < pen.scene.canvas.1 * 0.96 {
        low
    } else {
        at.1 - half - 22.0 * u - room
    };
    pen.centred(at.0, foot, size, from);
}

fn target(pen: &mut Pen<'_>, at: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let p = settle(pen.since(0.0, 0.55));
    let r = pen.scene.reach * mix(1.9, 1.0, p);
    let turn = (1.0 - p) * 0.8;
    // Locked: two short blinks.
    let since = pen.scene.at / pen.pace - 0.55;
    let blink = if (0.0..0.36).contains(&since) && (since / 0.09) as u32 % 2 == 1 {
        0.25
    } else {
        1.0
    };
    let (sin, cos) = turn.sin_cos();
    let put = |x: f64, y: f64| (at.0 + cos * x - sin * y, at.1 + sin * x + cos * y);
    let long = r * 0.42;
    let mut rings = Vec::new();
    for (x, y) in [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)] {
        rings.extend(line(
            &[
                put(x * (r - long), y * r),
                put(x * r, y * r),
                put(x * r, y * (r - long)),
            ],
            |_| 6.0 * u,
        ));
    }
    pen.fill(rings, color, part(p * 3.0) * blink);
    let cross = 9.0 * u;
    let mut rings = straight((at.0 - cross, at.1), (at.0 + cross, at.1), 2.5 * u);
    rings.extend(straight(
        (at.0, at.1 - cross),
        (at.0, at.1 + cross),
        2.5 * u,
    ));
    let shown = settle(pen.since(0.4, 0.3));
    pen.fill(rings, color, shown * 0.9);
    if pen.has_words() {
        let r = pen.scene.reach;
        under(pen, at, r, 42.0, 0.7);
    }
}

fn frame_around(pen: &mut Pen<'_>, a: Point, b: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let (left, right) = (a.0.min(b.0), a.0.max(b.0));
    let (top, bottom) = (a.1.min(b.1), a.1.max(b.1));
    let p = glide(pen.since(0.0, 0.7));
    let shade = settle(pen.since(0.4, 0.5));
    pen.paint(
        vec![block(left, top, right, bottom)],
        color,
        0.1 * shade,
        0.0,
        false,
    );
    if p > 0.0 {
        let corner = (left, top);
        let end = (right, bottom);
        let mut rings = line(&begun(&[corner, (right, top), end], p), |_| 4.5 * u);
        rings.extend(line(&begun(&[corner, (left, bottom), end], p), |_| 4.5 * u));
        pen.fill(rings, color, 1.0);
    }
    if !pen.has_words() {
        return;
    }
    let (big, wide) = pen.main(36.0);
    let (small, less) = pen.second(27.0);
    let q = settle(pen.since(0.45, 0.45));
    if !pen.scene.text.is_empty() {
        let high = 54.0 * u;
        let (low, up) = if top > high + 20.0 {
            (top, top - high)
        } else {
            (top + high, top)
        };
        let long = (wide + 32.0 * u) * q;
        pen.fill(
            vec![block(left - 2.2 * u, up, left + long, low)],
            color,
            1.0,
        );
        let face = pen.scene.face.clone();
        pen.letters(
            pen.scene.text,
            &face,
            big,
            (left + 15.0 * u, (low + up) / 2.0 + big * 0.36),
            Align::Left,
            (DARK, false),
            1.0,
            Some([left - 4.0, up - 10.0, left + long, low + 10.0]),
        );
    }
    let r = settle(pen.since(0.65, 0.45));
    let x = left.min(pen.scene.canvas.0 - less - 30.0);
    pen.write(
        pen.scene.subtitle,
        &PLAIN,
        small,
        (x, bottom + small * 1.3),
        Align::Left,
        r * 0.92,
        None,
    );
}

fn spotlight(pen: &mut Pen<'_>, at: Point) {
    let (w, h) = pen.scene.canvas;
    let p = glide(pen.since(0.0, 0.9));
    let r = pen.scene.reach * mix(2.6, 1.0, settle(pen.since(0.0, 1.1)));
    let out = 300.0;
    pen.paint(
        vec![block(-out, -out, w + out, h + out), hole(disc(at, r))],
        BLACK,
        0.66 * p,
        (r * 0.09).clamp(4.0, 40.0),
        false,
    );
    if pen.has_words() {
        let r = pen.scene.reach;
        under(pen, at, r * 1.08, 46.0, 0.6);
    }
}

fn route(pen: &mut Pen<'_>) {
    let (u, color) = (pen.unit, pen.scene.color);
    let path = curved(&pen.scene.places, false);
    let long = (pen.scene.length * 0.55).clamp(0.8, 5.0) / pen.pace;
    let p = glide(pen.since(0.25, long));
    let total: f64 = path.windows(2).map(|w| far(w[0], w[1])).sum();
    // The whole way as dots first.
    let gap = 26.0 * u;
    let mut dots = Vec::new();
    let count = ((total / gap) as u32).min(160);
    for i in 0..=count {
        let part = f64::from(i) / f64::from(count.max(1));
        if part > p {
            let to = begun(&path, part);
            dots.push(disc(to[to.len() - 1], 3.2 * u));
        }
    }
    let seen = settle(pen.since(0.0, 0.4));
    pen.paint(dots, WHITE, 0.6 * seen, 0.0, true);
    let start = path[0];
    pen.fill(
        band(start, 11.0 * u * spring(pen.since(0.0, 0.4)), 5.0 * u),
        color,
        1.0,
    );
    if p > 0.0 {
        let done = begun(&path, p);
        let head = done[done.len() - 1];
        pen.fill(line(&done, |_| 7.0 * u), color, 1.0);
        if p < 1.0 {
            pen.paint(vec![disc(head, 24.0 * u)], color, 0.35, 7.0 * u, false);
            pen.fill(vec![disc(head, 11.0 * u)], WHITE, 1.0);
        }
    }
    let there = pen.since(0.25 + long * 0.94, 0.45);
    if there > 0.0 {
        let end = path[path.len() - 1];
        let pop = spring(there);
        pen.fill(vec![disc(end, 15.0 * u * pop)], color, 1.0);
        pen.fill(vec![disc(end, 6.5 * u * pop)], WHITE, 1.0);
        let ring = part(there);
        pen.paint(
            band(end, mix(15.0, 60.0, settle(ring)) * u, 3.0 * u),
            color,
            1.0 - ring,
            0.0,
            false,
        );
    }
    if pen.has_words() {
        let end = path[path.len() - 1];
        let more = !pen.scene.subtitle.is_empty() && !pen.scene.text.is_empty();
        let foot = end.1 - 34.0 * u - if more { 34.0 * u } else { 0.0 };
        pen.centred(end.0, foot, 44.0, 0.25 + long * 0.94);
    }
}

fn land(pen: &mut Pen<'_>) {
    let (u, color) = (pen.unit, pen.scene.color);
    let places = pen.scene.places.clone();
    let mut path = places.clone();
    path.push(places[0]);
    let long = 1.1;
    let p = glide(pen.since(0.1, long));
    let filled = settle(pen.since(long * 0.8, 0.7));
    pen.paint(
        vec![solid(places.clone())],
        color,
        0.26 * filled,
        0.0,
        false,
    );
    if p > 0.0 {
        pen.fill(line(&begun(&path, p), |_| 5.0 * u), color, 1.0);
    }
    for (i, place) in places.iter().enumerate() {
        let from = 0.1 + long * i as f64 / places.len() as f64 * 0.9;
        let pop = spring(pen.since(from, 0.35));
        if pen.since(from, 0.35) > 0.0 {
            pen.fill(vec![disc(*place, 8.0 * u * pop)], WHITE, 1.0);
        }
    }
    if pen.has_words() {
        let size = area(&places) * 6.0;
        let middle = if size.abs() > 60.0 {
            let mut sum = (0.0, 0.0);
            for (a, b) in places.iter().zip(places.iter().cycle().skip(1)) {
                let cross = a.0 * b.1 - b.0 * a.1;
                sum = (sum.0 + (a.0 + b.0) * cross, sum.1 + (a.1 + b.1) * cross);
            }
            (sum.0 / size, sum.1 / size)
        } else {
            places[0]
        };
        pen.centred(middle.0, middle.1 + 6.0 * u, 48.0, long * 0.8);
    }
}

fn distance(pen: &mut Pen<'_>, a: Point, b: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let long = far(a, b).max(1.0);
    let way = ((b.0 - a.0) / long, (b.1 - a.1) / long);
    let p = settle(pen.since(0.0, 0.7));
    let middle = between(a, b, 0.5);
    let (from, to) = (between(middle, a, p), between(middle, b, p));
    let mut rings = straight(from, to, 4.0 * u);
    for end in [from, to] {
        let half = 17.0 * u;
        rings.extend(straight(
            (end.0 - way.1 * half, end.1 + way.0 * half),
            (end.0 + way.1 * half, end.1 - way.0 * half),
            4.0 * u,
        ));
    }
    pen.fill(rings, color, part(p * 4.0));
    if !pen.has_words() {
        return;
    }
    let (big, wide) = pen.main(46.0);
    let (small, less) = pen.second(28.0);
    // Clear of the line, however steep it is.
    let steep = way.1.abs();
    let more = if pen.scene.subtitle.is_empty() {
        0.0
    } else {
        small * 1.35
    };
    let q = settle(pen.since(0.3, 0.4));
    let face = pen.scene.face.clone();
    let text = counted(pen.scene.text, settle(pen.since(0.3, 0.9)));
    let (at, align) = if steep < 0.5 {
        let up = middle.1 - (30.0 + 60.0 * steep) * u - more;
        ((pen.inside(middle.0, wide.max(less)), up), Align::Middle)
    } else if middle.0 + wide.max(less) + 60.0 * u < pen.scene.canvas.0 {
        ((middle.0 + 32.0 * u, middle.1 + 10.0 * u), Align::Left)
    } else {
        ((middle.0 - 32.0 * u, middle.1 + 10.0 * u), Align::Right)
    };
    pen.write(&text, &face, big, at, align, q, None);
    pen.write(
        pen.scene.subtitle,
        &PLAIN,
        small,
        (at.0, at.1 + small * 1.35),
        align,
        q * 0.9,
        None,
    );
}

fn height(pen: &mut Pen<'_>, ground: Point, top: Point) {
    let (u, color) = (pen.unit, pen.scene.color);
    let p = glide(pen.since(0.1, 1.2));
    let head = between(ground, top, p);
    let long = far(ground, top).max(1.0);
    let way = ((top.0 - ground.0) / long, (top.1 - ground.1) / long);
    let across = |at: Point, half: f64| {
        (
            (at.0 - way.1 * half, at.1 + way.0 * half),
            (at.0 + way.1 * half, at.1 - way.0 * half),
        )
    };
    let mut rings = straight(ground, head, 4.0 * u);
    let base = settle(pen.since(0.0, 0.3));
    let (a, b) = across(ground, 30.0 * u * base);
    rings.extend(straight(a, b, 4.5 * u));
    let (a, b) = across(head, 22.0 * u * base);
    rings.extend(straight(a, b, 4.5 * u));
    for i in 1..8u32 {
        let t = f64::from(i) / 8.0;
        if t < p {
            let half = if i == 4 { 13.0 } else { 8.0 };
            let (a, b) = across(between(ground, top, t), half * u);
            rings.extend(straight(a, b, 3.0 * u));
        }
    }
    pen.fill(rings, color, part(base * 2.0));
    if !pen.has_words() {
        return;
    }
    let (big, wide) = pen.main(54.0);
    let (small, less) = pen.second(27.0);
    let right = head.0 + wide.max(less) + 80.0 * u < pen.scene.canvas.0;
    let (x, align) = if right {
        (head.0 + 42.0 * u, Align::Left)
    } else {
        (head.0 - 42.0 * u, Align::Right)
    };
    let q = settle(pen.since(0.15, 0.3));
    let face = pen.scene.face.clone();
    let text = counted(pen.scene.text, p);
    let foot = head.1 + big * 0.36;
    pen.write(&text, &face, big, (x, foot), align, q, None);
    let r = settle(pen.since(0.9, 0.4));
    pen.write(
        pen.scene.subtitle,
        &PLAIN,
        small,
        (x, foot + small * 1.4),
        align,
        r * 0.92,
        None,
    );
}

fn bar(pen: &mut Pen<'_>) {
    let (u, color) = (pen.unit, pen.scene.color);
    let (big, wide) = pen.main(56.0);
    let (small, less) = pen.second(31.0);
    let (has_text, has_more) = (!pen.scene.text.is_empty(), !pen.scene.subtitle.is_empty());
    let inner = if has_text { big * 0.74 } else { 0.0 }
        + if has_more { small * 0.8 } else { 0.0 }
        + if has_text && has_more { 22.0 * u } else { 0.0 };
    let high = inner.max(30.0 * u) + 46.0 * u;
    let (w, h) = pen.scene.canvas;
    let (left, bottom) = (w * 0.062, h * 0.875);
    let top = bottom - high;
    let p = settle(pen.since(0.0, 0.4));
    let q = settle(pen.since(0.2, 0.6));
    let long = (wide.max(less) + 74.0 * u) * q;
    pen.paint(
        vec![block(left, top, left + long, bottom)],
        DARK,
        0.62,
        0.0,
        false,
    );
    let middle = (top + bottom) / 2.0;
    pen.fill(
        vec![block(
            left - 9.0 * u,
            middle - high / 2.0 * p,
            left,
            middle + high / 2.0 * p,
        )],
        color,
        1.0,
    );
    let window = Some([left, top, left + long, bottom]);
    let mut foot = top + (high - inner) / 2.0;
    let face = pen.scene.face.clone();
    let slide = |r: f64| (1.0 - r) * 46.0 * u;
    if has_text {
        foot += big * 0.74;
        let r = settle(pen.since(0.35, 0.6));
        let at = (left + 34.0 * u - slide(r), foot);
        pen.letters(
            pen.scene.text,
            &face,
            big,
            at,
            Align::Left,
            (WHITE, false),
            r,
            window,
        );
        foot += 22.0 * u;
    }
    let r = settle(pen.since(0.5, 0.6));
    let at = (left + 34.0 * u - slide(r), foot + small * 0.76);
    pen.letters(
        pen.scene.subtitle,
        &PLAIN,
        small,
        at,
        Align::Left,
        (WHITE, false),
        r * 0.85,
        window,
    );
}

fn counter(pen: &mut Pen<'_>) {
    let (u, color) = (pen.unit, pen.scene.color);
    let (w, h) = pen.scene.canvas;
    let (big, _) = pen.main(190.0);
    let (small, less) = pen.second(42.0);
    let counts = (pen.scene.length * 0.5).clamp(0.4, 2.2) / pen.pace;
    let text = counted(pen.scene.text, settle(pen.since(0.1, counts)));
    let p = settle(pen.since(0.0, 0.5));
    let face = pen.scene.face.clone();
    let foot = h * 0.5 + big * 0.2;
    pen.letters(
        &text,
        &face,
        big * mix(0.86, 1.0, p),
        (w / 2.0, foot),
        Align::Middle,
        (color, true),
        p,
        None,
    );
    let q = settle(pen.since(0.35, 0.6));
    let half = (less / 2.0).max(70.0 * u) * q;
    let y = foot + 44.0 * u;
    if q > 0.0 {
        pen.fill(
            straight((w / 2.0 - half, y), (w / 2.0 + half, y), 3.0 * u),
            color,
            1.0,
        );
    }
    let r = settle(pen.since(0.5, 0.6));
    pen.write(
        pen.scene.subtitle,
        &PLAIN,
        small,
        (w / 2.0, y + small * 1.45),
        Align::Middle,
        r,
        None,
    );
}

fn viewfinder(pen: &mut Pen<'_>) {
    let u = pen.unit;
    let color = pen.scene.color;
    let (w, h) = pen.scene.canvas;
    let p = settle(pen.since(0.0, 0.4));
    let edge = 62.0 * mix(0.6, 1.0, p);
    let long = 74.0 * u;
    let mut pieces = Vec::new();
    for (x, y, dx, dy) in [
        (edge, edge, 1.0, 1.0),
        (w - edge, edge, -1.0, 1.0),
        (w - edge, h - edge, -1.0, -1.0),
        (edge, h - edge, 1.0, -1.0),
    ] {
        pieces.push(vec![
            block(x, y, x + dx * long, y + dy * 4.0 * u),
            block(x, y, x + dx * 4.0 * u, y + dy * long),
        ]);
    }
    pen.fill_pieces(pieces, color, p * 0.95);
    let (cx, cy) = (w / 2.0, h / 2.0);
    let mut rings = Vec::new();
    for (dx, dy) in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)] {
        rings.extend(straight(
            (cx + dx * 12.0 * u, cy + dy * 12.0 * u),
            (cx + dx * 34.0 * u, cy + dy * 34.0 * u),
            2.5 * u,
        ));
    }
    pen.fill(rings, color, p * 0.95);
    for t in [1.0 / 3.0, 2.0 / 3.0] {
        let down = block(w * t - 0.75, edge + 20.0, w * t + 0.75, h - edge - 20.0);
        pen.paint(vec![down], WHITE, 0.2 * p, 0.0, false);
        let across = block(edge + 20.0, h * t - 0.75, w - edge - 20.0, h * t + 0.75);
        pen.paint(vec![across], WHITE, 0.2 * p, 0.0, false);
    }
    let foot = edge + 58.0 * u;
    let size = 34.0 * u;
    if pen.scene.at.fract() < 0.62 {
        pen.fill(
            vec![disc((edge + 44.0 * u, foot - 12.0 * u), 11.0 * u)],
            RED,
            p,
        );
    }
    pen.write(
        "REC",
        &PLAIN,
        size,
        (edge + 68.0 * u, foot),
        Align::Left,
        p,
        None,
    );
    let now = pen.scene.at.max(0.0);
    let whole = now as u32;
    let time = format!(
        "{:02}:{:02}:{:02}",
        whole / 60,
        whole % 60,
        ((now.fract()) * 100.0) as u32
    );
    pen.write(
        &time,
        &PLAIN,
        size,
        (w - edge - 28.0 * u, foot),
        Align::Right,
        p,
        None,
    );
    let low = h - edge - 34.0 * u;
    let face = pen.scene.face.clone();
    let (big, _) = pen.main(34.0);
    pen.write(
        pen.scene.text,
        &face,
        big,
        (edge + 30.0 * u, low),
        Align::Left,
        p,
        None,
    );
    let (small, _) = pen.second(30.0);
    pen.write(
        pen.scene.subtitle,
        &PLAIN,
        small,
        (w - edge - 28.0 * u, low),
        Align::Right,
        p,
        None,
    );
}

fn thin_frame(pen: &mut Pen<'_>) {
    let (u, color) = (pen.unit, pen.scene.color);
    let (w, h) = pen.scene.canvas;
    let edge = 48.0;
    let p = glide(pen.since(0.0, 1.3));
    if p <= 0.0 {
        return;
    }
    let (big, wide) = pen.main(30.0);
    let gap = if pen.scene.text.is_empty() {
        0.0
    } else {
        wide / 2.0 + 28.0 * u
    };
    let top = (w / 2.0, edge);
    let mut pieces = Vec::new();
    for x in [edge, w - edge] {
        let end = if x < w / 2.0 {
            w / 2.0 - gap
        } else {
            w / 2.0 + gap
        };
        let way = begun(&[top, (x, edge), (x, h - edge), (end, h - edge)], p);
        pieces.extend(way.windows(2).map(|w| straight(w[0], w[1], 3.0 * u)));
    }
    pen.fill_pieces(pieces, color, 0.95);
    let q = settle(pen.since(0.9, 0.6));
    let face = pen.scene.face.clone();
    pen.write(
        pen.scene.text,
        &face,
        big,
        (w / 2.0, h - edge + big * 0.35),
        Align::Middle,
        q,
        None,
    );
}

/// Colours of confetti.
const PAPERS: [[u8; 3]; 6] = [
    [242, 201, 107],
    [255, 154, 122],
    [159, 212, 245],
    [168, 230, 193],
    [255, 255, 255],
    [255, 105, 97],
];

fn confetti(pen: &mut Pen<'_>) {
    let u = pen.unit;
    let (w, h) = pen.scene.canvas;
    let now = pen.scene.at;
    let spread = (pen.scene.length * 0.35).min(2.0);
    for (nr, color) in (0u32..).zip(PAPERS) {
        for i in 0..22u32 {
            let any = |n: u32| chance(nr * 100 + i, n);
            let age = now - any(1) * spread;
            if age < 0.0 {
                continue;
            }
            let y = -40.0 + age * mix(230.0, 420.0, any(2)) * h / 1080.0;
            if y > h + 40.0 {
                continue;
            }
            let x = any(3) * w + (age * mix(1.2, 2.8, any(4)) + any(5) * TAU).sin() * 46.0;
            let turn = any(6) * TAU + age * mix(-3.0, 3.0, any(7));
            let flip = (any(8) * TAU + age * mix(4.0, 9.0, any(9))).cos();
            let half = (
                mix(7.0, 12.0, any(10)) * u,
                mix(4.0, 7.0, any(11)) * u * (0.15 + 0.85 * flip.abs()),
            );
            let (sin, cos) = turn.sin_cos();
            let corner = |a: f64, b: f64| {
                let (a, b) = (a * half.0, b * half.1);
                (x + cos * a - sin * b, y + sin * a + cos * b)
            };
            let paper = solid(vec![
                corner(-1.0, -1.0),
                corner(1.0, -1.0),
                corner(1.0, 1.0),
                corner(-1.0, 1.0),
            ]);
            pen.paint(vec![paper], color, 0.95, 0.0, false);
        }
    }
    if pen.has_words() {
        pen.centred(w / 2.0, h * 0.52, 96.0, 0.1);
    }
}

fn progress(pen: &mut Pen<'_>) {
    let color = pen.scene.color;
    let (w, h) = pen.scene.canvas;
    let high = 8.0 * pen.unit;
    let p = part(pen.scene.at / pen.scene.length.max(0.01));
    pen.paint(vec![block(0.0, h - high, w, h)], WHITE, 0.22, 0.0, false);
    pen.paint(vec![block(0.0, h - high, w * p, h)], color, 1.0, 0.0, false);
}

#[cfg(test)]
mod tests {
    use super::counted;

    #[test]
    fn numbers_count_up_and_keep_their_shape() {
        assert_eq!(counted("120 m", 0.5), "60 m");
        assert_eq!(counted("120 m", 1.0), "120 m");
        assert_eq!(counted("asi 1 250 km", 1.0), "asi 1 250 km");
        assert_eq!(counted("asi 1 250 km", 0.5), "asi 625 km");
        assert_eq!(counted("3,5 km", 1.0), "3,5 km");
        assert_eq!(counted("3,5 km", 0.0), "0,0 km");
        assert_eq!(counted("12.05", 1.0), "12.05");
        assert_eq!(counted("bez čísla", 0.3), "bez čísla");
        assert_eq!(counted("rok 2026", 1.0), "rok 2026");
    }
}

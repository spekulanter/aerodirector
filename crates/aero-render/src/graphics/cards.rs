//! What a decorated title looks like at one moment. `player/cards.ts` in the
//! interface draws the same; a test compares the two, so a change here belongs
//! there too.
//!
//! Lengths are pixels of a canvas whose short side is 1080, times are seconds.

use super::{
    draw::{
        Align, BLACK, DARK, Mark, Pen, Point, Scene, WHITE, band, begun, block, disc, glide, line,
        mix, part, settle, straight,
    },
    letters::{Face, PLAIN},
};
use aero_core::{
    graphic::GraphicKind,
    style::{TitleDecor, TitleRow, TitleStyle},
};
use std::f64::consts::PI;

/// Height of capitals, in ems. Good enough for every font here.
const CAP: f64 = 0.7;
const GREY: [u8; 3] = [195, 201, 207];

/// A decorated title at one moment.
#[derive(Clone, Debug)]
pub(crate) struct Card<'a> {
    pub decor: TitleDecor,
    pub text: &'a str,
    pub subtitle: &'a str,
    pub note: &'a str,
    pub rows: &'a [TitleRow],
    pub face: Face<'a>,
    /// 1 for the usual size.
    pub size: f64,
    pub color: [u8; 3],
    /// Its anchor on the canvas.
    pub spot: Point,
    pub canvas: Point,
    /// Height of the black bars above and below the picture.
    pub bar: f64,
    /// Since it came and until it goes.
    pub at: f64,
    pub length: f64,
}

/// Small letters with wide spaces, as they stand on maps and posters.
const fn spaced(spacing: f64) -> Face<'static> {
    Face {
        capitals: true,
        spacing,
        ..PLAIN
    }
}

/// One line of small letters.
struct Small<'a> {
    text: &'a str,
    face: Face<'a>,
    size: f64,
    wide: f64,
}

/// Letters of this size, or smaller when they would be wider than `most`.
fn fit<'a>(text: &'a str, face: Face<'a>, size: f64, most: f64) -> Small<'a> {
    let wide = face.width(&face.written(text), size);
    let shrink = (most / wide.max(1.0)).min(1.0);
    Small {
        text,
        face,
        size: size * shrink,
        wide: wide * shrink,
    }
}

impl Small<'_> {
    /// Around the middle `x`; the space after the last letter does not count.
    fn middle(&self, pen: &mut Pen<'_>, at: Point, color: [u8; 3], opacity: f64) {
        self.around(pen, at, color, (opacity, opacity));
    }

    /// The same without a glow, where the ground is dark already.
    fn plain(&self, pen: &mut Pen<'_>, at: Point, color: [u8; 3], opacity: f64) {
        self.around(pen, at, color, (opacity, 0.0));
    }

    fn around(&self, pen: &mut Pen<'_>, (x, foot): Point, color: [u8; 3], shown: (f64, f64)) {
        let at = (x + self.face.spacing * self.size / 2.0, foot);
        self.put(pen, at, Align::Middle, color, shown, None);
    }

    fn put(
        &self,
        pen: &mut Pen<'_>,
        at: Point,
        align: Align,
        color: [u8; 3],
        shown: (f64, f64),
        window: Option<[f64; 4]>,
    ) {
        pen.words(
            self.text, &self.face, self.size, at, align, color, shown, 0.0, window,
        );
    }

    /// The name of the title. What uncovers it cuts only the letters: a cut
    /// glow would be seen as a box. `shown` is how much there is of the letters
    /// and how much of the glow, which comes later.
    fn name(
        &self,
        pen: &mut Pen<'_>,
        at: Point,
        align: Align,
        (letters, glow): (f64, f64),
        turn: f64,
        window: Option<[f64; 4]>,
    ) {
        let color = pen.scene.color;
        for (shown, window) in [((0.0, glow * SOFT), None), ((letters, 0.0), window)] {
            pen.words(
                self.text, &self.face, self.size, at, align, color, shown, turn, window,
            );
        }
    }
}

/// How strong the glow of a name is: large letters need less of it.
const SOFT: f64 = 0.62;

/// The name in its own letters, `size` for the usual ones.
fn named<'a>(pen: &Pen<'_>, card: &Card<'a>, size: f64) -> Small<'a> {
    let face = card.face.clone();
    let size = size * pen.unit * face.scale;
    fit(card.text, face, size, most(pen))
}

/// `5. jún 2020` is `5.` and `jún 2020`.
fn first_word(text: &str) -> (&str, &str) {
    let text = text.trim();
    text.split_once(' ')
        .map_or((text, ""), |(a, b)| (a, b.trim()))
}
/// `5. jún 2020` is `5. jún` and `2020`.
fn last_word(text: &str) -> (&str, &str) {
    let text = text.trim();
    text.rsplit_once(' ')
        .map_or(("", text), |(a, b)| (a.trim(), b))
}

/// A path as one drawing, with sharp corners kept.
fn drawn(path: &[Point], wide: f64) -> Vec<Vec<Point>> {
    path.windows(2)
        .flat_map(|w| straight(w[0], w[1], wide))
        .collect()
}

/// The outline of mountains, 246 wide, with its foot at 58.
const RIDGE: [Point; 7] = [
    (4.0, 58.0),
    (52.0, 24.0),
    (72.0, 38.0),
    (118.0, 4.0),
    (158.0, 36.0),
    (178.0, 22.0),
    (246.0, 58.0),
];
/// Snow under the highest top.
const SNOW: [Point; 5] = [
    (104.0, 15.0),
    (112.0, 24.0),
    (119.0, 18.0),
    (128.0, 26.0),
    (136.0, 19.0),
];

/// Mountains over the middle of `foot`, `scale` pixels for one of theirs.
fn mountains(pen: &mut Pen<'_>, foot: Point, scale: f64, from: f64) {
    let color = pen.scene.color;
    let place = |p: &Point| {
        (
            foot.0 + (p.0 - 125.0) * scale,
            foot.1 + (p.1 - 58.0) * scale,
        )
    };
    for (path, wide, start, long) in [
        (&RIDGE[..], 2.6, from, 1.1),
        (&SNOW[..], 1.8, from + 0.9, 0.4),
    ] {
        let p = glide(pen.since(start, long));
        if p > 0.0 {
            let points: Vec<Point> = path.iter().map(place).collect();
            pen.fill(drawn(&begun(&points, p), wide * scale), color, 1.0);
        }
    }
}

/// Everything there is to paint at this moment.
pub(crate) fn draw(card: &Card<'_>) -> Vec<Mark> {
    let scene = Scene {
        kind: GraphicKind::Frame,
        text: card.text,
        subtitle: card.subtitle,
        face: card.face.clone(),
        size: card.size,
        color: card.color,
        reach: 0.0,
        places: vec![card.spot],
        canvas: card.canvas,
        at: card.at,
        length: card.length,
    };
    let pace = (card.length / 3.0).clamp(0.3, 1.0);
    let mut pen = Pen {
        scene: &scene,
        marks: Vec::new(),
        left: part((card.length - card.at) / (0.5 * pace)),
        unit: card.size * card.canvas.0.min(card.canvas.1) / 1080.0,
        pace,
    };
    match card.decor {
        TitleDecor::None => {}
        TitleDecor::Lines => lines(&mut pen, card),
        TitleDecor::Frame => frame(&mut pen, card),
        TitleDecor::Ridge => ridge(&mut pen, card),
        TitleDecor::Stamp => stamp(&mut pen, card),
        TitleDecor::Calendar => calendar(&mut pen, card),
        TitleDecor::Diary => diary(&mut pen, card),
        TitleDecor::Tag => tag(&mut pen, card),
        TitleDecor::Credits => credits(&mut pen, card),
    }
    pen.marks
}

/// Widest line of text in this picture.
fn most(pen: &Pen<'_>) -> f64 {
    pen.scene.canvas.0 * 0.8
}

fn lines(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (u, color, (x, y)) = (pen.unit, card.color, card.spot);
    let title = named(pen, card, 170.0);
    let away = title.size * (CAP / 2.0 + 0.42);
    // The name opens from the middle.
    let q = glide(pen.since(0.3, 0.9));
    let half = (title.wide / 2.0 + title.size * 0.2) * q;
    let window = (q < 1.0).then_some([x - half, 0.0, x + half, pen.scene.canvas.1]);
    let at = (
        x + title.face.spacing * title.size / 2.0,
        y + title.size * CAP / 2.0,
    );
    let shown = (part(pen.since(0.3, 0.4)), glide(pen.since(0.8, 0.6)));
    title.name(pen, at, Align::Middle, shown, 0.0, window);
    // Over the glow of the name, not under it.
    let half = (title.wide * 0.68).max(260.0 * u) / 2.0 * glide(pen.since(0.0, 0.9));
    if half > 0.0 {
        let row = |at: f64| straight((x - half, at), (x + half, at), 3.6 * u);
        pen.fill_pieces(vec![row(y - away), row(y + away)], color, 1.0);
    }
    let r = settle(pen.since(0.95, 0.6));
    let rise = (1.0 - r) * 14.0 * u;
    let widest = most(pen);
    let above = (x, y - away - 36.0 * u + rise);
    fit(card.note, spaced(0.4), 40.0 * u, widest).middle(pen, above, WHITE, r);
    let below = (x, y + away + 64.0 * u - rise);
    fit(card.subtitle, spaced(0.3), 40.0 * u, widest).middle(pen, below, WHITE, r);
}

fn frame(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (u, color) = (pen.unit, card.color);
    let (w, h) = pen.scene.canvas;
    let edge = 64.0;
    // The frame belongs to the picture, not to the black bars.
    let (up, down) = (card.bar + edge, h - card.bar - edge);
    let top = fit(card.subtitle, spaced(0.3), 39.0 * u, w * 0.5);
    let low = fit(card.note, spaced(0.3), 39.0 * u, w * 0.5);
    let gap = |t: &Small<'_>| {
        if t.text.is_empty() {
            0.0
        } else {
            t.wide / 2.0 + 44.0 * u
        }
    };
    let p = glide(pen.since(0.0, 1.4));
    let mut pieces = Vec::new();
    for side in [-1.0, 1.0] {
        let x = w / 2.0 + side * (w / 2.0 - edge);
        let path = [
            (w / 2.0 + side * gap(&top), up),
            (x, up),
            (x, down),
            (w / 2.0 + side * gap(&low), down),
        ];
        let way = begun(&path, p);
        pieces.extend(way.windows(2).map(|s| straight(s[0], s[1], 4.0)));
    }
    if p > 0.0 {
        pen.fill_pieces(pieces, color, 1.0);
    }
    let c = settle(pen.since(0.7, 0.7));
    let mut corners = Vec::new();
    for (sx, sy) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
        let (x, y) = (
            w / 2.0 + sx * (w / 2.0 - edge - 30.0),
            h / 2.0 + sy * (h / 2.0 - up - 30.0),
        );
        corners.push(drawn(
            &[(x - sx * 88.0 * c, y), (x, y), (x, y - sy * 88.0 * c)],
            7.4,
        ));
    }
    if c > 0.0 {
        pen.fill_pieces(corners, color, c);
    }
    let title = named(pen, card, 146.0);
    let q = settle(pen.since(0.8, 0.8));
    let at = (
        card.spot.0 + title.face.spacing * title.size / 2.0,
        card.spot.1 + title.size * CAP / 2.0 + (1.0 - q) * 24.0 * u,
    );
    title.name(pen, at, Align::Middle, (q, q), 0.0, None);
    let r = settle(pen.since(1.1, 0.6));
    let foot = |t: &Small<'_>| t.size * CAP / 2.0;
    top.middle(pen, (w / 2.0, up + foot(&top)), WHITE, r);
    low.middle(pen, (w / 2.0, down + foot(&low)), WHITE, r);
}

fn ridge(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (u, (x, y)) = (pen.unit, card.spot);
    let mut title = named(pen, card, 150.0);
    let half = title.size * CAP / 2.0;
    // The name lands: a little too big at first.
    let t = pen.since(0.75, 0.45);
    title.size *= mix(1.35, 1.0, settle(t));
    let at = (
        x + title.face.spacing * title.size / 2.0,
        y + title.size * CAP / 2.0,
    );
    title.name(
        pen,
        at,
        Align::Middle,
        (part(t * 2.5), settle(t)),
        0.0,
        None,
    );
    mountains(pen, (x, y - half - 60.0 * u), 2.46 * u, 0.0);
    let widest = most(pen);
    let mut foot = y + half + 92.0 * u;
    for (i, (text, size)) in [(card.subtitle, 44.0), (card.note, 36.0)]
        .into_iter()
        .filter(|(text, _)| !text.is_empty())
        .enumerate()
    {
        let r = settle(pen.since(1.15 + i as f64 * 0.15, 0.6));
        fit(text, spaced(0.24), size * u, widest).middle(pen, (x, foot), WHITE, r);
        foot += 66.0 * u;
    }
}

/// Letters along a circle around `centre`, each standing on it: above it from
/// left to right, or under it when `below`. `turn` moves them all, in radians.
fn along(pen: &mut Pen<'_>, text: &Small<'_>, centre: Point, r: f64, below: bool, turn: f64) {
    let written = text.face.written(text.text).into_owned();
    let color = pen.scene.color;
    let gap = text.face.spacing * text.size;
    let face = Face {
        spacing: 0.0,
        ..text.face.clone()
    };
    let mut from = (gap - text.wide) / 2.0;
    for letter in written.chars() {
        let one = letter.to_string();
        let wide = face.width(&one, text.size);
        let angle = (from + wide / 2.0) / r + turn;
        from += wide + gap;
        if letter == ' ' {
            continue;
        }
        let way = if below { 1.0 } else { -1.0 };
        let at = (centre.0 + r * angle.sin(), centre.1 + way * r * angle.cos());
        pen.words(
            &one,
            &face,
            text.size,
            at,
            Align::Middle,
            color,
            (1.0, 0.0),
            -way * angle * 180.0 / PI,
            None,
        );
    }
}

fn stamp(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (u, color, centre) = (pen.unit, card.color, card.spot);
    let shown = part(pen.since(0.0, 0.35));
    if shown <= 0.0 {
        return;
    }
    // All of it comes at once, a little too big.
    pen.left *= shown;
    let k = u * mix(1.22, 1.0, settle(pen.since(0.0, 0.6)));
    pen.paint(vec![disc(centre, 359.0 * k)], BLACK, 0.34, 0.0, false);
    pen.fill(band(centre, 359.0 * k, 6.0 * k), color, 1.0);
    pen.fill(band(centre, 256.0 * k, 3.7 * k), color, 1.0);
    let turn = -1.2 * (1.0 - settle(pen.since(0.1, 1.5)));
    let (upper, lower) = (290.0 * k, 327.0 * k);
    let title = fit(card.text, spaced(0.18), 54.0 * k, upper * 2.6);
    along(pen, &title, centre, upper, false, turn);
    let more = fit(card.subtitle, spaced(0.18), 54.0 * k, lower * 2.6);
    along(pen, &more, centre, lower, true, -turn);
    // Dots between the two texts, where there is room for them.
    if title.wide.max(more.wide) < upper * 2.4 {
        for side in [-1.0, 1.0] {
            let angle = PI / 2.0 * side + turn;
            let at = (
                centre.0 + 308.0 * k * angle.sin(),
                centre.1 - 308.0 * k * angle.cos(),
            );
            pen.fill(vec![disc(at, 10.0 * k)], color, 1.0);
        }
    }
    let (small, large) = last_word(card.note);
    if large.is_empty() {
        mountains(pen, (centre.0, centre.1 + 46.0 * k), 1.5 * k, 0.3);
        return;
    }
    let face = Face {
        capitals: true,
        ..card.face.clone()
    };
    let size = 166.0 * k * face.scale;
    let year = fit(large, face, size, 420.0 * k);
    let up = if small.is_empty() { 0.0 } else { 22.0 * k };
    let foot = centre.1 - up + year.size * CAP / 2.0;
    year.plain(pen, (centre.0, foot), color, 1.0);
    let month = fit(small, spaced(0.26), 47.0 * k, 360.0 * k);
    let foot = centre.1 + 116.0 * k + month.size * CAP / 2.0;
    month.plain(pen, (centre.0, foot), color, 1.0);
}

fn calendar(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (u, color, (x, y)) = (pen.unit, card.color, card.spot);
    let (w, h) = pen.scene.canvas;
    let high = 260.0 * u;
    let (first, rest) = first_word(card.note);
    let bare = first.trim_end_matches('.');
    let day = if bare.len() == 1 && bare.chars().all(|c| c.is_ascii_digit()) {
        format!("0{bare}")
    } else {
        bare.to_owned()
    };
    let mut from = x;
    if !day.is_empty() {
        let day = fit(&day, Face::of(TitleStyle::Bold, ""), 226.0 * u, w * 0.4);
        let month = fit(rest, spaced(0.2), 42.0 * u, w * 0.4);
        let wide = day.wide.max(month.wide);
        // The day rises out of the line under it.
        let p = settle(pen.since(0.0, 0.7));
        let foot = y - 90.0 * u;
        let window = (p < 1.0).then_some([0.0, 0.0, w, foot + 24.0 * u]);
        let middle = x + wide / 2.0;
        let at = (
            middle + day.face.spacing * day.size / 2.0,
            foot + (1.0 - p) * 150.0 * u,
        );
        let shown = (p, settle(pen.since(0.45, 0.6)));
        day.name(pen, at, Align::Middle, shown, 0.0, window);
        let r = settle(pen.since(0.3, 0.6));
        month.middle(pen, (middle, y - 4.0 * u), color, r);
        from = x + wide + 54.0 * u;
    }
    let left = from + 54.0 * u;
    let middle = y - high / 2.0;
    let room = (w * 0.96 - left).max(200.0);
    let face = card.face.clone();
    let size = 111.0 * u * face.scale;
    let title = fit(card.text, face, size, room);
    let more = fit(card.subtitle, PLAIN, 49.0 * u, room);
    let foot = if card.subtitle.is_empty() {
        middle + title.size * CAP / 2.0
    } else {
        middle + 4.0 * u
    };
    // Both lines come out of the upright one.
    let slide = |p: f64| (1.0 - p) * 90.0 * u;
    let window = |p: f64| (p < 1.0).then_some([from, 0.0, w, h]);
    let q = settle(pen.since(0.5, 0.8));
    let shown = (q, settle(pen.since(0.8, 0.6)));
    let at = (left - slide(q), foot);
    title.name(pen, at, Align::Left, shown, 0.0, window(q));
    let r = settle(pen.since(0.7, 0.8));
    let glow = settle(pen.since(1.0, 0.6));
    let at = (left - slide(r), middle + 86.0 * u);
    more.put(pen, at, Align::Left, WHITE, (0.0, glow), None);
    more.put(pen, at, Align::Left, WHITE, (r * 0.92, 0.0), window(r));
    let half = high / 2.0 * settle(pen.since(0.15, 0.7));
    if half > 0.0 {
        let line = straight((from, middle - half), (from, middle + half), 5.0 * u);
        pen.fill(line, color, 1.0);
    }
}

/// How much a diary leans, in degrees.
const LEAN: f64 = -4.0;

fn diary(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (u, color, centre) = (pen.unit, card.color, card.spot);
    let (sin, cos) = (LEAN * PI / 180.0).sin_cos();
    let put = |x: f64, y: f64| (centre.0 + x * cos - y * sin, centre.1 + x * sin + y * cos);
    let title = named(pen, card, 156.0);
    let (big, wide) = (title.size, title.wide);
    let letters = card.text.chars().count() as f64;
    let long = (0.5 + 0.055 * letters).min(2.0);
    let q = pen.since(0.1, long);
    let left = centre.0 - wide / 2.0 - big * 0.3;
    let reached = left + (wide + big * 0.6) * q;
    let window = (q < 1.0).then_some([left, 0.0, reached, pen.scene.canvas.1]);
    let foot = big * 0.25;
    if q > 0.0 {
        let shown = (1.0, glide(pen.since(long * 0.7, 0.6)));
        title.name(pen, put(0.0, foot), Align::Middle, shown, LEAN, window);
    }
    // Two strokes under it, as wide as a pen makes them.
    let f = (wide * 0.77).max(220.0 * u) / 456.0;
    let under = foot + 34.0 * u;
    for (curve, thick, from) in [
        (
            [(6.0, 20.0), (120.0, 2.0), (300.0, 4.0), (462.0, 14.0)],
            12.5,
            long + 0.15,
        ),
        (
            [(70.0, 30.0), (190.0, 18.0), (300.0, 18.0), (390.0, 25.0)],
            7.4,
            long + 0.45,
        ),
    ] {
        let p = glide(pen.since(from, 0.4));
        if p <= 0.0 {
            continue;
        }
        let path: Vec<Point> = (0..=24)
            .map(|i| {
                let t = f64::from(i) / 24.0;
                let s = 1.0 - t;
                let one = |a: f64, b: f64, c: f64, d: f64| {
                    a * s * s * s + 3.0 * b * s * s * t + 3.0 * c * s * t * t + d * t * t * t
                };
                let [a, b, c, d] = curve;
                put(
                    (one(a.0, b.0, c.0, d.0) - 234.0) * f,
                    under + one(a.1, b.1, c.1, d.1) * f,
                )
            })
            .collect();
        pen.fill(
            line(&begun(&path, p), |t| {
                thick * u * (0.5 + 0.5 * (PI * t).sin())
            }),
            color,
            1.0,
        );
    }
    let more = joined(card);
    let more = fit(&more, PLAIN, 46.0 * u, most(pen));
    let r = settle(pen.since(long + 0.6, 0.6));
    let at = put(0.0, under + 30.0 * f + 72.0 * u);
    pen.words(
        more.text,
        &more.face,
        more.size,
        at,
        Align::Middle,
        WHITE,
        (r * 0.95, r),
        LEAN,
        None,
    );
}

/// The second line and the note in one, where there is room for only one.
fn joined(card: &Card<'_>) -> String {
    [card.subtitle, card.note]
        .into_iter()
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

fn tag(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (u, color, (x, bottom)) = (pen.unit, card.color, card.spot);
    let title = named(pen, card, 84.0);
    let (big, wide) = (title.size, title.wide);
    let more = joined(card);
    let more = fit(&more, PLAIN, 47.0 * u, most(pen));
    let has_more = !more.text.is_empty();
    let inner = big * 0.74
        + if has_more {
            26.0 * u + more.size * 0.76
        } else {
            0.0
        };
    let high = inner + 62.0 * u;
    let top = bottom - high;
    let strip = 20.0 * u;
    let p = settle(pen.since(0.0, 0.4));
    if p > 0.0 {
        pen.fill(
            vec![block(x, bottom - high * p, x + strip, bottom)],
            color,
            1.0,
        );
    }
    let left = x + strip;
    let long = (wide.max(more.wide) + 113.0 * u) * settle(pen.since(0.2, 0.7));
    if long > 0.0 {
        pen.paint(
            vec![block(left, top, left + long, bottom)],
            DARK,
            0.86,
            0.0,
            false,
        );
    }
    let window = Some([left, top, left + long, bottom]);
    let slide = |r: f64| (1.0 - r) * 60.0 * u;
    let start = left + 49.0 * u;
    let foot = top + 31.0 * u + big * 0.74;
    let r = settle(pen.since(0.4, 0.7));
    let at = (start - slide(r), foot);
    title.put(pen, at, Align::Left, WHITE, (r, 0.0), window);
    let r = settle(pen.since(0.55, 0.7));
    let at = (start - slide(r), foot + 26.0 * u + more.size * 0.76);
    more.put(pen, at, Align::Left, color, (r, 0.0), window);
}

fn credits(pen: &mut Pen<'_>, card: &Card<'_>) {
    let (w, h) = pen.scene.canvas;
    let dark = settle(pen.since(0.0, 0.8));
    if dark > 0.0 {
        pen.paint(vec![block(0.0, 0.0, w, h)], BLACK, 0.62 * dark, 0.0, false);
    }
    let rows: Vec<&TitleRow> = card
        .rows
        .iter()
        .filter(|r| !r.value.trim().is_empty())
        .collect();
    let widest = |of: &dyn Fn(&TitleRow) -> &str, size: f64| {
        rows.iter()
            .map(|r| PLAIN.width(of(r), size))
            .fold(0.0, f64::max)
    };
    // Everything gets smaller together when there is too much of it.
    let u = pen.unit;
    let has_text = !card.text.is_empty();
    let more = joined(card);
    let count = rows.len() as f64;
    let whole = count * 94.0
        + if has_text { 190.0 } else { 0.0 }
        + if more.is_empty() { 0.0 } else { 80.0 };
    let long = widest(&|r| &r.name, 54.0) + widest(&|r| &r.value, 54.0) + 64.0;
    let k = u
        .min(h * 0.8 / whole.max(1.0))
        .min(w * 0.88 / long.max(1.0));
    let size = 54.0 * k;
    let (names, values) = (widest(&|r| &r.name, size), widest(&|r| &r.value, size));
    let x = card.spot.0;
    let seam = x - (names + 64.0 * k + values) / 2.0 + names;
    // They move up slowly all the time.
    let drift = mix(70.0, -70.0, part(card.at / card.length.max(0.1))) * k;
    let mut foot = card.spot.1 - whole * k / 2.0 + size * CAP + drift;
    for (i, row) in rows.iter().enumerate() {
        let r = settle(pen.since(0.25 + i as f64 * 0.12, 0.7));
        for (text, at, align, color) in [
            (&row.name, seam, Align::Right, GREY),
            (&row.value, seam + 64.0 * k, Align::Left, WHITE),
        ] {
            pen.words(
                text,
                &PLAIN,
                size,
                (at, foot),
                align,
                color,
                (r, 0.0),
                0.0,
                None,
            );
        }
        foot += 94.0 * k;
    }
    let from = 0.25 + count * 0.12;
    if has_text {
        let middle = foot - size * CAP + 18.0 * k;
        if count > 0.0 {
            let p = glide(pen.since(from, 0.7));
            if p > 0.0 {
                let mut pieces: Vec<Vec<Vec<Point>>> = [-1.0, 1.0]
                    .iter()
                    .map(|side| {
                        straight(
                            (x + side * 42.0 * k, middle),
                            (x + side * mix(42.0, 185.0, p) * k, middle),
                            3.7 * k,
                        )
                    })
                    .collect();
                let d = 15.0 * k * p;
                pieces.push(vec![vec![
                    (x, middle - d),
                    (x + d, middle),
                    (x, middle + d),
                    (x - d, middle),
                ]]);
                pen.fill_pieces(pieces, card.color, 1.0);
            }
        }
        let face = card.face.clone();
        let line = fit(card.text, face.clone(), 84.0 * k * face.scale, w * 0.8);
        foot = middle + 110.0 * k;
        let r = settle(pen.since(from + 0.25, 0.8));
        line.plain(pen, (x, foot), card.color, r);
        foot += 78.0 * k;
    }
    let line = fit(&more, PLAIN, 44.0 * k, w * 0.8);
    let r = settle(pen.since(from + 0.4, 0.8));
    line.plain(pen, (x, foot), WHITE, r * 0.92);
}

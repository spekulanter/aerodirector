//! Moving graphics of a film as a subtitle file: where each of them is in
//! every frame, and its shapes written as drawings.
#![allow(
    clippy::float_arithmetic,
    reason = "places in the picture; film frames stay whole numbers"
)]

mod cards;
mod draw;
mod letters;
#[cfg(test)]
mod tests;

use crate::{
    RenderGraph, RenderSegment,
    effects::{self, View},
    script::{music_frames, tail_frames},
    soundtrack::shown_part,
    titles::literal,
};
use aero_api::{MediaDescriptor, MediaRole, TimelineTitle};
use aero_core::{
    graphic::{Graphic, GraphicPlace, Key, Spot, USUAL_ZOOM, WHOLE},
    ids::MediaId,
    time::{FLICKS_PER_SECOND, Rational32},
};
use cards::Card;
use draw::{Align, Mark, Point, Scene};
use letters::Face;
use std::{collections::BTreeMap, fmt::Write as _};

/// Short side of the canvas the graphics are drawn on.
const SIDE: f64 = 1080.0;
/// The soft shadow under shapes.
const SHADOW: f64 = 0.5;
const SHADOW_BLUR: f64 = 7.0;
/// The dark glow around letters.
const GLOW: f64 = 0.55;

/// How the pictures of the clips lie in the film.
pub(crate) struct Layout<'a> {
    pub graph: &'a RenderGraph,
    pub media: &'a [MediaDescriptor],
    /// Size of the output.
    pub size: (u32, u32),
    /// Pictures of another shape are cut instead of framed.
    pub fill: bool,
    /// Film frames on which a beat falls.
    pub beats: &'a [u64],
}

/// Where the places of a graphic are in one frame of the film.
struct Moment {
    places: Vec<Point>,
    reach: f64,
}

/// Frames in a row in which a graphic is seen.
struct Run {
    first: u64,
    moments: Vec<Moment>,
    /// The frame of the video in the last of them, and its step.
    last: Option<(f64, f64)>,
}

fn canvas_of((width, height): (u32, u32)) -> Point {
    let (w, h) = (f64::from(width.max(1)), f64::from(height.max(1)));
    let scale = SIDE / w.min(h);
    (w * scale, h * scale)
}

/// The places between two keys.
fn at_frame(keys: &[Key], frame: f64) -> (Vec<Point>, f64) {
    let after = keys.partition_point(|k| f64::from(k.frame) <= frame);
    let near = &keys[after.saturating_sub(1)];
    let next = &keys[after.min(keys.len() - 1)];
    let long = f64::from(next.frame) - f64::from(near.frame);
    let p = if long > 0.0 {
        ((frame - f64::from(near.frame)) / long).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let mix = |a: f64, b: f64| a + (b - a) * p;
    let places = near
        .spots
        .iter()
        .zip(&next.spots)
        .map(|(a, b)| {
            let (a, b) = (share(*a), share(*b));
            (mix(a.0, b.0), mix(a.1, b.1))
        })
        .collect();
    let zoom = mix(f64::from(near.zoom), f64::from(next.zoom)) / f64::from(USUAL_ZOOM);
    (places, zoom)
}

fn share(spot: Spot) -> Point {
    (
        f64::from(spot.x) / f64::from(WHOLE),
        f64::from(spot.y) / f64::from(WHOLE),
    )
}

impl Layout<'_> {
    fn canvas(&self) -> Point {
        canvas_of(self.size)
    }

    fn rate(&self) -> Rational32 {
        self.graph.frame_rate
    }

    fn seconds(&self, frames: u64) -> f64 {
        frames as f64 * f64::from(self.rate().den) / f64::from(self.rate().num)
    }

    /// Size of the whole picture of a clip on the canvas and where its left
    /// upper corner is, before the digital camera.
    fn fitted(&self, segment: &RenderSegment) -> (Point, Point) {
        let canvas = self.canvas();
        let own = self
            .media
            .iter()
            .find(|m| m.id == segment.media_id)
            .map_or(canvas, |m| {
                (
                    f64::from(m.resolution.width.max(1)),
                    f64::from(m.resolution.height.max(1)),
                )
            });
        let (x, y) = (canvas.0 / own.0, canvas.1 / own.1);
        let scale = if self.fill { x.max(y) } else { x.min(y) };
        let size = (own.0 * scale, own.1 * scale);
        let focus = f64::from(segment.focus.min(1000)) / 1000.0;
        let start = |inside: f64, outside: f64| {
            if self.fill {
                -(inside * focus - outside / 2.0)
                    .min(inside - outside)
                    .max(0.0)
            } else {
                (outside - inside) / 2.0
            }
        };
        (size, (start(size.0, canvas.0), start(size.1, canvas.1)))
    }

    /// What the digital camera of a clip sees in one of its frames.
    fn view(&self, index: usize, local: u64, hits: &[u64]) -> View {
        let segment = &self.graph.segments[index];
        let frames = segment.frame_count + tail_frames(&self.graph.segments, index);
        let part = local as f64 / frames.saturating_sub(1).max(1) as f64;
        let beat = hits
            .iter()
            .rev()
            .find(|hit| **hit <= local)
            .map(|hit| self.seconds(local - hit));
        effects::view(
            segment.motion,
            segment.effect,
            part,
            (
                self.seconds(local),
                self.seconds(frames.saturating_sub(1).max(1)),
            ),
            beat,
        )
    }

    /// Everything on the canvas for places in the picture of a clip.
    fn moment(
        &self,
        graphic: &Graphic,
        keys: &[Key],
        frame: f64,
        index: usize,
        view: &View,
    ) -> Moment {
        let canvas = self.canvas();
        let (size, start) = self.fitted(&self.graph.segments[index]);
        let (places, zoom) = at_frame(keys, frame);
        let places = places
            .into_iter()
            .map(|(x, y)| {
                let at = (
                    (start.0 + x * size.0) / canvas.0,
                    (start.1 + y * size.1) / canvas.1,
                );
                let seen = view.seen(at, canvas.0 / canvas.1);
                (seen.0 * canvas.0, seen.1 * canvas.1)
            })
            .collect();
        Moment {
            places,
            reach: f64::from(graphic.reach) / f64::from(WHOLE) * size.0 * zoom / view.window[2],
        }
    }

    fn runs(&self, graphic: &Graphic) -> Vec<Run> {
        let canvas = self.canvas();
        let still = || Moment {
            places: graphic
                .spots
                .iter()
                .map(|s| {
                    let (x, y) = share(*s);
                    (x * canvas.0, y * canvas.1)
                })
                .collect(),
            reach: f64::from(graphic.reach) / f64::from(WHOLE) * canvas.0,
        };
        let (media_id, from, to, keys) = match &graphic.place {
            GraphicPlace::Film { at_ms, length_ms } => {
                let frames = |ms: u32| {
                    (f64::from(ms) * f64::from(self.rate().num)
                        / (1000.0 * f64::from(self.rate().den)))
                    .round() as u64
                };
                let first = music_frames(self.graph, self.media).start + frames(*at_ms);
                let end = (first + frames(*length_ms).max(1)).min(self.graph.total_frames);
                return vec![Run {
                    first,
                    moments: (first..end).map(|_| still()).collect(),
                    last: None,
                }];
            }
            GraphicPlace::Shot {
                media_id,
                from,
                to,
                keys,
            } => (*media_id, f64::from(*from), f64::from(*to), keys),
        };
        let mut runs: Vec<Run> = Vec::new();
        for (index, segment) in self.graph.segments.iter().enumerate() {
            if segment.media_id != media_id {
                continue;
            }
            let first = u64::try_from(segment.sequence_first_frame).unwrap_or(0);
            let frames = segment.frame_count + tail_frames(&self.graph.segments, index);
            let hits = effects::hits(self.beats, first, frames, self.rate());
            let start = segment.source_first_frame as f64;
            let span = segment.source_length();
            let shown = |local: u64| {
                start + span * shown_part(segment.ramp, local as f64 / segment.frame_count as f64)
            };
            // Under a transition two pictures are seen at once.
            let mut open = false;
            for local in segment.transition_in_frames..segment.frame_count {
                let frame = shown(local);
                if frame + 0.001 < from || frame >= to {
                    open = false;
                    continue;
                }
                let now = first + local;
                let step = (shown(local + 1) - frame).abs().max(1.0);
                let moment = if keys.is_empty() {
                    still()
                } else {
                    self.moment(graphic, keys, frame, index, &self.view(index, local, &hits))
                };
                // A clip cut in two plays on; its graphic does too.
                let goes_on = open
                    || (local == 0
                        && runs.last().is_some_and(|r| {
                            r.first + r.moments.len() as u64 == now
                                && r.last.is_some_and(|(f, s)| (frame - f - s).abs() < 1.5 * s)
                        }));
                match runs.last_mut().filter(|_| goes_on) {
                    Some(run) => {
                        run.moments.push(moment);
                        run.last = Some((frame, step));
                    }
                    None => runs.push(Run {
                        first: now,
                        moments: vec![moment],
                        last: Some((frame, step)),
                    }),
                }
                open = true;
            }
        }
        runs
    }

    /// The subtitle file with all graphics, when there is anything to see.
    pub(crate) fn subtitles(&self) -> Option<String> {
        let canvas = self.canvas();
        let mut out = format!(
            "[Script Info]\nScriptType: v4.00+\nPlayResX: {:.0}\nPlayResY: {:.0}\nWrapStyle: 2\nScaledBorderAndShadow: yes\nYCbCr Matrix: TV.709\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n{STYLE}\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n",
            canvas.0, canvas.1
        );
        let mut events = 0;
        for (index, graphic) in self.graph.graphics.iter().enumerate() {
            let face = Face::of(graphic.style, &graphic.font);
            for run in self.runs(graphic) {
                let count = run.moments.len() as u64;
                events += filmed(
                    &mut out,
                    index * LAYERS,
                    (run.first, count),
                    self.rate(),
                    |i| {
                        let moment = &run.moments[usize::try_from(i).unwrap_or(0)];
                        draw::draw(&Scene {
                            kind: graphic.kind,
                            text: &graphic.text,
                            subtitle: &graphic.subtitle,
                            face: face.clone(),
                            size: f64::from(graphic.size.0) / 100.0,
                            color: graphic.color.rgb(),
                            reach: moment.reach,
                            places: moment.places.clone(),
                            canvas,
                            at: self.seconds(i),
                            length: self.seconds(count),
                        })
                    },
                );
            }
        }
        (events > 0).then_some(out)
    }
}

/// The time from which a frame is the one to be shown, `h:mm:ss.cc`. A little
/// before the frame itself, so that rounding never hides it.
fn clock(frame: u64, rate: Rational32) -> String {
    let ms = u128::from(frame) * 1000 * u128::from(rate.den.unsigned_abs())
        / u128::from(rate.num.unsigned_abs().max(1));
    let centis = ms.saturating_sub(2) / 10;
    format!(
        "{}:{:02}:{:02}.{:02}",
        centis / 360_000,
        centis / 6000 % 60,
        centis / 100 % 60,
        centis % 100
    )
}

/// The style of a subtitle file that these lines belong to.
pub(crate) const STYLE: &str = "Style: G,Barlow Medium,40,&H00F6FAFC,&H00F6FAFC,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n";

/// Writes `count` frames from `first` on, each as `look` paints it. What stays
/// the same over several frames is one line. Returns how many lines it took.
fn filmed(
    out: &mut String,
    lowest: usize,
    (first, count): (u64, u64),
    rate: Rational32,
    look: impl Fn(u64) -> Vec<Mark>,
) -> usize {
    let mut events = 0;
    let mut open: BTreeMap<usize, (String, u64)> = BTreeMap::new();
    let mut close = |layer: usize, (body, from): (String, u64), to: u64| {
        let _ = writeln!(
            out,
            "Dialogue: {},{},{},G,,0,0,0,,{body}",
            lowest + layer,
            clock(from, rate),
            clock(to, rate),
        );
        events += 1;
    };
    for i in 0..count {
        let bodies: Vec<String> = look(i).iter().flat_map(written).collect();
        // What looks the same as before stays; the rest ends here.
        let gone: Vec<usize> = open
            .iter()
            .filter(|(layer, (body, _))| bodies.get(**layer) != Some(body))
            .map(|(layer, _)| *layer)
            .collect();
        for layer in gone {
            if let Some(event) = open.remove(&layer) {
                close(layer, event, first + i);
            }
        }
        for (layer, body) in bodies.into_iter().enumerate().take(LAYERS) {
            open.entry(layer).or_insert((body, first + i));
        }
    }
    for (layer, event) in open {
        close(layer, event, first + count);
    }
    events
}

/// The lines of a decorated title. `index` keeps several of them apart, `bar`
/// is the height of the black bars in pixels.
pub(crate) fn title(
    out: &mut String,
    index: usize,
    title: &TimelineTitle,
    size: (u32, u32),
    bar: u32,
    rate: Rational32,
) {
    let design = &title.design;
    let canvas = canvas_of(size);
    let frames = |ticks: i64| {
        let ticks = i128::from(ticks.max(0)) * i128::from(rate.num);
        let one = i128::from(FLICKS_PER_SECOND) * i128::from(rate.den.max(1));
        u64::try_from((ticks + one / 2) / one).unwrap_or(0)
    };
    let first = frames(title.sequence_start.0);
    let count = frames(title.sequence_start.0.saturating_add(title.duration.0)) - first;
    let seconds = |frames: u64| frames as f64 * f64::from(rate.den) / f64::from(rate.num);
    let (x, y) = share(design.spot.unwrap_or_else(|| design.decor.usual_spot()));
    filmed(
        out,
        TITLES + index * LAYERS,
        (first, count.max(1)),
        rate,
        |i| {
            cards::draw(&Card {
                decor: design.decor,
                text: title.text.trim(),
                subtitle: design.subtitle.trim(),
                note: design.note.trim(),
                rows: &design.rows,
                face: Face::of(design.style, &design.font),
                size: f64::from(design.size.0) / 100.0,
                color: design.color.rgb(),
                spot: (x * canvas.0, y * canvas.1),
                canvas,
                bar: f64::from(bar) * canvas.1 / f64::from(size.1.max(1)),
                at: seconds(i),
                length: seconds(count.max(1)),
            })
        },
    );
}

/// Plain titles are under this layer.
const TITLES: usize = 10;

/// A part of a video under places of the screen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Under {
    pub media_id: MediaId,
    pub from: u32,
    pub to: u32,
    /// The places in its frame `from`.
    pub spots: Vec<Spot>,
}

/// A stretch of the film in which a graphic is seen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stretch {
    pub first: u64,
    pub frames: u64,
    /// Where its places are on the screen when it comes.
    pub spots: Vec<Spot>,
}

fn whole((x, y): Point) -> Spot {
    // Something that far away needs no exact place.
    let share = |v: f64| (v.clamp(-9.0, 9.0) * f64::from(WHOLE)).round() as i32;
    Spot {
        x: share(x),
        y: share(y),
    }
}

fn plain<'a>(graph: &'a RenderGraph, media: &'a [MediaDescriptor]) -> Layout<'a> {
    Layout {
        graph,
        media,
        size: (graph.resolution.width, graph.resolution.height),
        fill: false,
        beats: &[],
    }
}

/// What the film shows from its frame `first` on, for as long as the clip there
/// lasts but at most `frames`, and what lies under these places of the screen.
/// `None` when the film is over or shows a ready-made part.
pub fn under(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    first: u64,
    frames: u64,
    places: &[Spot],
) -> Option<Under> {
    let index = graph.segments.iter().rposition(|s| {
        let start = u64::try_from(s.sequence_first_frame).unwrap_or(0);
        (start..start + s.frame_count).contains(&first)
    })?;
    let segment = &graph.segments[index];
    let video = media.iter().find(|m| m.id == segment.media_id)?;
    if video.role != MediaRole::Footage {
        return None;
    }
    let layout = plain(graph, media);
    let canvas = layout.canvas();
    let local = first - u64::try_from(segment.sequence_first_frame).unwrap_or(0);
    let end = (local + frames.max(1)).min(segment.frame_count);
    let span = segment.source_length();
    let shown = |local: u64| {
        segment.source_first_frame as f64
            + span * shown_part(segment.ramp, local as f64 / segment.frame_count as f64)
    };
    let from = shown(local).floor().max(0.0) as u32;
    // Its last frame is seen, the one after it is not, however slow it plays.
    let to = match (shown(end) + 0.01).floor() {
        whole if whole > shown(end - 1) => whole,
        _ => shown(end).ceil(),
    };
    let to = (to as u32).max(from + 1);
    let (size, start) = layout.fitted(segment);
    let view = layout.view(index, local, &[]);
    let spots = places
        .iter()
        .map(|spot| {
            let (x, y) = view.under(share(*spot), canvas.0 / canvas.1);
            whole((
                (x * canvas.0 - start.0) / size.0,
                (y * canvas.1 - start.1) / size.1,
            ))
        })
        .collect();
    Some(Under {
        media_id: segment.media_id,
        from,
        to,
        spots,
    })
}

/// When a graphic is seen in the film. Empty when its shot is not in it.
pub fn stretches(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    graphic: &Graphic,
) -> Vec<Stretch> {
    let layout = plain(graph, media);
    let canvas = layout.canvas();
    let runs = layout.runs(graphic);
    runs.iter()
        .filter(|run| !run.moments.is_empty())
        .map(|run| Stretch {
            first: run.first,
            frames: run.moments.len() as u64,
            spots: run.moments[0]
                .places
                .iter()
                .map(|(x, y)| whole((x / canvas.0, y / canvas.1)))
                .collect(),
        })
        .collect()
}

/// Most lines one graphic may need at a time.
const LAYERS: usize = 200;

fn colour([r, g, b]: [u8; 3]) -> String {
    format!("&H{b:02X}{g:02X}{r:02X}&")
}
fn clear(opacity: f64) -> String {
    format!(
        "&H{:02X}&",
        ((1.0 - opacity.clamp(0.0, 1.0)) * 255.0).round() as u8
    )
}

/// The lines of a subtitle file for one mark, the lowest first.
fn written(mark: &Mark) -> Vec<String> {
    match mark {
        Mark::Shape {
            rings,
            color,
            opacity,
            blur,
            shadow,
        } => {
            let mut path = String::new();
            let eighths = |v: f64| (v * 8.0).round() as i64;
            for ring in rings {
                for (i, (x, y)) in ring.iter().enumerate() {
                    let sign = match i {
                        0 => "m ",
                        1 => "l ",
                        _ => "",
                    };
                    let _ = write!(path, "{sign}{} {} ", eighths(*x), eighths(*y));
                }
            }
            let one = |color: [u8; 3], opacity: f64, blur: f64| {
                format!(
                    "{{\\pos(0,0)\\c{}\\1a{}\\blur{:.1}\\p4}}{path}",
                    colour(color),
                    clear(opacity),
                    blur / BLUR
                )
            };
            let mut all = Vec::new();
            if *shadow {
                all.push(one([0, 0, 0], opacity * SHADOW, SHADOW_BLUR));
            }
            all.push(one(*color, *opacity, *blur));
            all
        }
        Mark::Words {
            text,
            font,
            size,
            spacing,
            at,
            align,
            color,
            opacity,
            glow,
            window,
            turn,
        } => {
            let face = Face {
                font,
                ..letters::PLAIN
            };
            let (tall, rise) = face.subtitle(*size);
            let align = match align {
                Align::Left => 7,
                Align::Middle => 8,
                Align::Right => 9,
            };
            let mut tags = format!(
                "\\an{align}\\pos({:.1},{:.1})\\fn{font}\\fs{tall:.1}\\fsp{spacing:.1}",
                at.0,
                at.1 - rise
            );
            if *turn != 0.0 {
                let _ = write!(tags, "\\org({:.1},{:.1})\\frz{:.2}", at.0, at.1, -turn);
            }
            if let Some([left, top, right, bottom]) = window {
                let _ = write!(tags, "\\clip({left:.0},{top:.0},{right:.0},{bottom:.0})");
            }
            let text = literal(text);
            let mut all = Vec::new();
            if *glow > 0.004 {
                let wide = tall * 0.3;
                all.push(format!(
                    "{{{tags}\\1a&HFF&\\3c&H000000&\\3a{}\\bord{wide:.1}\\blur{:.1}}}{text}",
                    clear(glow * GLOW),
                    wide.min(60.0)
                ));
            }
            if *opacity > 0.004 {
                all.push(format!(
                    "{{{tags}\\c{}\\1a{}}}{text}",
                    colour(*color),
                    clear(*opacity)
                ));
            }
            all
        }
    }
}

/// How soft an edge a subtitle blur of 1 makes, as the usual deviation in
/// pixels.
const BLUR: f64 = 0.85;

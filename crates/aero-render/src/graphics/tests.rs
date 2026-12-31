//! Whether graphics are where the picture is, and the numbers the interface
//! compares its own drawing with.

use super::{
    Layout,
    cards::{self, Card},
    draw,
    letters::Face,
    written,
};
use crate::{
    RenderGraph, RenderSegment,
    script::tests::{graph, media, segment},
};
use aero_api::MediaDescriptor;
use aero_core::{
    graphic::{Graphic, GraphicKind, GraphicPlace, Key, Spot},
    ids::MediaId,
    style::{ClipEffect, ClipMotion, SpeedCurve, SpeedRamp, TitleDecor, TitleRow, TitleStyle},
};
use draw::{Mark, Point, Scene};
use serde_json::{Value, json};
use std::path::Path;

const CANVAS: Point = (1920.0, 1080.0);

/// Texts and places on which every branch of the drawings is taken.
fn scenes() -> Vec<(GraphicKind, &'static str, &'static str, Vec<Point>)> {
    use GraphicKind as K;
    let far_right = vec![(1700.0, 200.0)];
    vec![
        (K::Label, "Náš dom", "postavený 1968", vec![(700.0, 640.0)]),
        (
            K::Label,
            "Kostol",
            "",
            vec![(1500.0, 150.0), (1100.0, 400.0)],
        ),
        (K::Pin, "Podhradie", "obec", vec![(900.0, 700.0)]),
        (K::Beacon, "Štart", "", far_right.clone()),
        (K::Bubble, "Ahoj!", "tu som", vec![(800.0, 700.0)]),
        (K::Bubble, "", "", vec![(1850.0, 100.0)]),
        (K::Arrow, "Kostol", "z roku 1788", vec![(1000.0, 600.0)]),
        (K::Arrow, "", "", vec![(600.0, 300.0), (900.0, 700.0)]),
        (K::Circle, "Pozri sem", "", vec![(960.0, 900.0)]),
        (K::Target, "Cieľ", "120 m", vec![(960.0, 500.0)]),
        (
            K::Box,
            "Strecha",
            "nová",
            vec![(1300.0, 700.0), (600.0, 30.0)],
        ),
        (K::Spotlight, "Záhrada", "", vec![(700.0, 500.0)]),
        (
            K::Route,
            "Vyhliadka",
            "2 km",
            vec![
                (300.0, 900.0),
                (700.0, 640.0),
                (900.0, 700.0),
                (1500.0, 380.0),
            ],
        ),
        (
            K::Area,
            "Pozemok",
            "850 m²",
            vec![
                (500.0, 300.0),
                (1300.0, 260.0),
                (1500.0, 700.0),
                (640.0, 800.0),
            ],
        ),
        (
            K::Distance,
            "350,5 m",
            "od cesty",
            vec![(400.0, 640.0), (1500.0, 560.0)],
        ),
        (
            K::Distance,
            "35 m",
            "",
            vec![(1800.0, 900.0), (1700.0, 200.0)],
        ),
        (
            K::Height,
            "120 m",
            "nad zemou",
            vec![(860.0, 900.0), (860.0, 200.0)],
        ),
        (K::Bar, "Plavecký Peter", "Malé Karpaty", vec![]),
        (K::Counter, "1 250 m", "nad morom", vec![]),
        (K::Viewfinder, "Dron", "4K 30", vec![]),
        (K::Frame, "Leto 2026", "", vec![]),
        (K::Confetti, "Hurá!", "", vec![]),
        (K::Progress, "", "", vec![]),
    ]
}

/// Three decimals are enough for a picture.
fn short(v: f64) -> Value {
    json!((v * 1000.0).round() / 1000.0)
}

/// A drawing in a few numbers: how many outlines and corners there are, what
/// they add up to, and the area.
fn digest(mark: &Mark) -> Value {
    match mark {
        Mark::Shape {
            rings,
            color,
            opacity,
            blur,
            shadow,
        } => {
            let corners: Vec<&Point> = rings.iter().flatten().collect();
            let count = corners.len() as f64;
            let sum = |f: &dyn Fn(usize, &Point) -> f64| {
                short(
                    corners
                        .iter()
                        .enumerate()
                        .map(|(i, p)| f(i, p))
                        .sum::<f64>()
                        / count,
                )
            };
            json!([
                rings.len(),
                corners.len(),
                sum(&|_, p| p.0),
                sum(&|_, p| p.1),
                sum(&|i, p| (i % 7) as f64 * p.0 - (i % 5) as f64 * p.1),
                color,
                short(*opacity),
                short(*blur),
                shadow
            ])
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
        } => json!([
            text,
            font,
            short(*size),
            short(*spacing),
            short(at.0),
            short(at.1),
            format!("{align:?}").to_lowercase(),
            color,
            short(*opacity),
            short(*glow),
            window.map(|w| w.map(short)),
            short(*turn)
        ]),
    }
}

fn drawings() -> Vec<Value> {
    let mut out = Vec::new();
    for (i, (kind, text, subtitle, places)) in scenes().into_iter().enumerate() {
        let (style, font) = [
            (TitleStyle::Caption, ""),
            (TitleStyle::Bold, ""),
            (TitleStyle::Cinematic, ""),
            (TitleStyle::Elegant, "Georgia"),
        ][i % 4];
        let size = [1.0, 1.4][i % 2];
        for at in [0.13, 0.5, 1.03, 3.77] {
            let scene = Scene {
                kind,
                text,
                subtitle,
                face: Face::of(style, font),
                size,
                color: [242, 201, 107],
                reach: 130.0,
                places: places.clone(),
                canvas: CANVAS,
                at,
                length: 4.0,
            };
            out.push(json!({
                "kind": kind, "text": text, "subtitle": subtitle, "style": style, "font": font,
                "size": size, "places": places, "at": at,
                "marks": draw::draw(&scene).iter().map(digest).collect::<Vec<_>>(),
            }));
        }
    }
    out
}

/// Every decorated title with all its texts and with few, early, whole and
/// going away.
fn cards() -> Vec<Value> {
    let rows =
        [("Dron", "Mini 3"), ("Miesto", ""), ("Hudba", "Teplý večer")].map(|(n, v)| TitleRow {
            name: n.into(),
            value: v.into(),
        });
    let mut out = Vec::new();
    for decor in TitleDecor::ALL {
        for (i, (text, subtitle, note)) in [
            ("Pod kopcami", "Slovensko", "5. jún 2020"),
            ("Víkend v horách a pri veľkom jazere na severe", "", ""),
            ("Leto", "", "2026"),
        ]
        .into_iter()
        .enumerate()
        {
            let (style, font) = decor.face();
            let font = if i == 2 { "Georgia" } else { font };
            let size = [1.0, 0.8, 1.5][i];
            let spot = [(960.0, 540.0), (700.0, 800.0), (1200.0, 400.0)][i];
            for at in [0.1, 0.45, 1.02, 2.4, 3.87] {
                let marks = cards::draw(&Card {
                    decor,
                    text,
                    subtitle,
                    note,
                    rows: &rows[..3 - i],
                    face: Face::of(style, font),
                    size,
                    color: [242, 201, 107],
                    spot,
                    canvas: CANVAS,
                    bar: [0.0, 138.0, 60.0][i],
                    at,
                    length: 4.0,
                });
                out.push(json!({
                    "bar": ([0.0, 138.0, 60.0][i]),
                    "decor": decor, "text": text, "subtitle": subtitle, "note": note,
                    "rows": &rows[..3 - i], "style": style, "font": font, "size": size,
                    "spot": spot, "at": at,
                    "marks": marks.iter().map(digest).collect::<Vec<_>>(),
                }));
            }
        }
    }
    out
}

fn spots(places: &[(i32, i32)]) -> Vec<Spot> {
    places.iter().map(|&(x, y)| Spot { x, y }).collect()
}

fn following() -> Graphic {
    Graphic {
        kind: GraphicKind::Circle,
        spots: spots(&[(5000, 4000)]),
        reach: 800,
        place: GraphicPlace::Shot {
            media_id: MediaId(1),
            from: 104,
            to: 170,
            keys: vec![
                Key {
                    frame: 100,
                    spots: spots(&[(4000, 4000)]),
                    zoom: 1000,
                },
                Key {
                    frame: 180,
                    spots: spots(&[(8000, 3000)]),
                    zoom: 1500,
                },
            ],
        },
        ..Graphic::default()
    }
}

/// A film of five clips: two follow each other in the video, one plays it
/// again in a bend, one shows another video.
fn film() -> (RenderGraph, Vec<MediaDescriptor>) {
    let clip = |media: u64, from: i64, frames: u64, ramp, motion, effect, transition| {
        let mut one = segment(0, transition);
        one.media_id = MediaId(media);
        one.source_first_frame = from;
        one.source_end_frame = from + frames as i64;
        one.frame_count = frames;
        one.ramp = ramp;
        one.motion = motion;
        one.effect = effect;
        one
    };
    let own = SpeedRamp::Own(SpeedCurve([100, 80, 20, 10, 10, 20, 60, 90, 100]));
    let mut clips: Vec<RenderSegment> = vec![
        clip(
            2,
            0,
            20,
            SpeedRamp::None,
            ClipMotion::None,
            ClipEffect::None,
            0,
        ),
        clip(
            1,
            100,
            30,
            SpeedRamp::None,
            ClipMotion::PushIn,
            ClipEffect::None,
            8,
        ),
        clip(
            1,
            130,
            25,
            SpeedRamp::None,
            ClipMotion::RollLeft,
            ClipEffect::None,
            0,
        ),
        clip(1, 90, 60, own, ClipMotion::DriftUp, ClipEffect::Shake, 6),
        clip(
            2,
            10,
            20,
            SpeedRamp::None,
            ClipMotion::None,
            ClipEffect::None,
            10,
        ),
    ];
    let mut at = 0;
    for clip in &mut clips {
        clip.sequence_first_frame = at;
        at += clip.frame_count as i64;
    }
    let mut both = media(false);
    both.push(MediaDescriptor {
        id: MediaId(2),
        ..both[0].clone()
    });
    (graph(clips), both)
}

fn runs(graphic: &Graphic) -> Vec<super::Run> {
    let (graph, media) = film();
    Layout {
        graph: &graph,
        media: &media,
        size: (1920, 1080),
        fill: false,
        beats: &[],
    }
    .runs(graphic)
}

fn placings() -> Vec<Value> {
    let still = Graphic {
        kind: GraphicKind::Bar,
        spots: vec![],
        place: GraphicPlace::Shot {
            media_id: MediaId(2),
            from: 5,
            to: 15,
            keys: vec![],
        },
        ..Graphic::default()
    };
    let timed = Graphic {
        kind: GraphicKind::Counter,
        place: GraphicPlace::Film {
            at_ms: 1500,
            length_ms: 60_000,
        },
        ..still.clone()
    };
    [following(), still, timed]
        .iter()
        .map(|graphic| {
            let runs: Vec<Value> = runs(graphic)
                .iter()
                .map(|run| {
                    let seen: Vec<Value> = run
                        .moments
                        .iter()
                        .step_by(6)
                        .map(|m| {
                            json!([
                                m.places
                                    .iter()
                                    .map(|p| [short(p.0), short(p.1)])
                                    .collect::<Vec<_>>(),
                                short(m.reach)
                            ])
                        })
                        .collect();
                    json!({ "first": run.first, "count": run.moments.len(), "seen": seen })
                })
                .collect();
            json!({ "graphic": graphic, "runs": runs })
        })
        .collect()
}

/// The preview draws the same: its tests read these numbers. Written anew with
/// `AERODIRECTOR_GENERATE_VECTORS=1`.
#[test]
fn the_interface_has_the_same_drawings() {
    let (graph, _) = film();
    let clips: Vec<Value> = graph
        .segments
        .iter()
        .map(|s| {
            json!({
                "video": s.media_id, "from": s.source_first_frame, "frames": s.frame_count,
                "ramp": s.ramp, "motion": s.motion, "effect": s.effect,
                "transitionFrames": s.transition_in_frames,
            })
        })
        .collect();
    let wanted =
        json!({ "drawings": drawings(), "cards": cards(), "clips": clips, "placings": placings() });
    let player = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/ui/src/player");
    let path = player.join("draw.vectors.json");
    if std::env::var_os("AERODIRECTOR_GENERATE_VECTORS").is_some() {
        std::fs::write(&path, format!("{wanted}\n")).unwrap();
    }
    let kept: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert!(
        kept == wanted,
        "the drawings changed: change `draw.ts` too and write the numbers anew"
    );
    let widths = |path: &Path| -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    };
    assert_eq!(
        widths(&player.join("widths.json")),
        widths(&Path::new(env!("CARGO_MANIFEST_DIR")).join("fonts/widths.json"))
    );
}

#[test]
fn a_graphic_follows_its_shot_through_the_film() {
    let runs = runs(&following());
    // Frames 104 to 154 in two clips as one, under the transition not yet.
    // Then once more in the bent clip.
    assert_eq!(runs.len(), 2);
    assert_eq!((runs[0].first, runs[0].moments.len()), (28, 47));
    assert!(runs[1].first >= 75 + 6);
    // Half way between two keys and in the middle of the push in.
    let at = |run: &super::Run, i: usize| run.moments[i].places[0];
    let (x, y) = at(&runs[0], 0);
    let part = 8.0 / 29.0 * 8.0 / 108.0;
    let seen = |v: f64| (v - part / 2.0) / (1.0 - part);
    assert!((x - seen(0.44) * 1920.0).abs() < 0.5, "{x}");
    assert!((y - seen(0.39) * 1080.0).abs() < 0.5, "{y}");
}

#[test]
fn every_kind_draws_something_and_then_leaves() {
    for (kind, text, subtitle, places) in scenes() {
        let at = |at: f64| {
            draw::draw(&Scene {
                kind,
                text,
                subtitle,
                face: Face::of(TitleStyle::Caption, ""),
                size: 1.0,
                color: [255, 255, 255],
                reach: 115.0,
                places: places.clone(),
                canvas: CANVAS,
                at,
                length: 3.0,
            })
        };
        assert!(!at(1.5).is_empty(), "{kind:?}");
        assert!(at(3.0).is_empty(), "{kind:?} is still there at its end");
        for mark in at(1.5) {
            if let Mark::Shape { rings, .. } = mark {
                let fine = rings
                    .iter()
                    .flatten()
                    .all(|p| p.0.is_finite() && p.1.is_finite());
                assert!(fine, "{kind:?}");
            }
        }
    }
}

#[test]
fn texts_cannot_give_orders_to_the_subtitle_renderer() {
    let lines = written(&Mark::Words {
        text: "{\\b1}zlé\\N{x}".into(),
        font: "Barlow Medium".into(),
        size: 40.0,
        spacing: 0.0,
        at: (10.0, 10.0),
        align: draw::Align::Left,
        color: [255, 255, 255],
        opacity: 1.0,
        glow: 0.0,
        window: None,
        turn: 0.0,
    });
    let text = lines[0].split_once('}').unwrap().1;
    // Braces are letters, and no letter after a backslash means anything.
    assert_eq!(text, "\\{\\\u{2060}b1\\}zlé\\\u{2060}N\\{x\\}");
}

fn subtitles(graph: &RenderGraph, media: &[MediaDescriptor]) -> Option<String> {
    Layout {
        graph,
        media,
        size: (1920, 1080),
        fill: false,
        beats: &[],
    }
    .subtitles()
}

#[test]
fn frames_that_look_the_same_are_one_line() {
    let (mut graph, media) = film();
    graph.graphics = vec![Graphic {
        kind: GraphicKind::Bar,
        text: "Podhradie".into(),
        spots: vec![],
        place: GraphicPlace::Film {
            at_ms: 0,
            length_ms: 5000,
        },
        ..Graphic::default()
    }];
    let file = subtitles(&graph, &media).unwrap();
    let events = file.lines().filter(|l| l.starts_with("Dialogue")).count();
    // It arrives and leaves in about a second; three seconds stand still.
    assert!(events < 45 * 5, "{events}");
    graph.graphics.clear();
    assert!(subtitles(&graph, &media).is_none());
}

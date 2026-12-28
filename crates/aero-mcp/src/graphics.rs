//! The step `graphic` of `edit_film`: moving graphics that mark something in
//! the picture and stay on it, or stand on the screen.

use crate::{
    clock::{Seconds, decimal, frame, seconds},
    edit::{Desk, Step, name_of_font, named, needed, theme_font},
};
use aero_api::{EditRequest, ProjectSession};
use aero_core::{
    graphic::{
        Graphic, GraphicKind, GraphicPlace, Key, REACHES, Spot, USUAL_REACH, USUAL_ZOOM, next_id,
    },
    style::{TitleColor, TitleSize, TitleStyle},
};
use aero_render::{
    RenderGraph,
    graphics::{Stretch, stretches, under},
    soundtrack::music_span,
};
use aero_studio::film_graph;
use serde_json::{Value, json};

/// How each kind looks and how many milliseconds it stays when nothing else is
/// asked for.
const fn usual(kind: GraphicKind) -> (TitleStyle, TitleColor, i64) {
    use GraphicKind as K;
    use TitleColor as C;
    use TitleStyle::{Bold, Caption, Cinematic};
    match kind {
        K::Label | K::Arrow | K::Box => (Caption, C::Gold, 4000),
        K::Pin | K::Circle => (Caption, C::Red, 4000),
        K::Beacon => (Caption, C::Sky, 4000),
        K::Bubble | K::Spotlight | K::Distance => (Caption, C::White, 4000),
        K::Target => (Bold, C::Mint, 4000),
        K::Route => (Caption, C::Coral, 6000),
        K::Area => (Caption, C::Sky, 5000),
        K::Height => (Bold, C::Gold, 4000),
        K::Bar => (Caption, C::Gold, 5000),
        K::Counter => (Bold, C::White, 4000),
        K::Viewfinder => (Caption, C::White, 5000),
        K::Frame => (Cinematic, C::White, 6000),
        K::Confetti => (Bold, C::White, 5000),
        K::Progress => (Caption, C::Gold, 3_600_000),
    }
}

/// Without words these would show nothing worth seeing.
const fn needs_words(kind: GraphicKind) -> bool {
    use GraphicKind as K;
    matches!(
        kind,
        K::Label | K::Bubble | K::Bar | K::Counter | K::Distance | K::Height
    )
}

/// Percent of the screen, read as thousandths.
fn spot(x: Seconds, y: Seconds) -> Result<Spot, String> {
    let share = |v: Seconds| {
        i32::try_from(v.0 / 10)
            .ok()
            .filter(|v| (0..=10_000).contains(v))
            .ok_or("x and y are percent of the picture, 0 to 100")
    };
    Ok(Spot {
        x: share(x)?,
        y: share(y)?,
    })
}

fn places(step: &Step) -> Result<Option<Vec<Spot>>, String> {
    match (&step.points, step.x, step.y) {
        (Some(points), None, None) => points
            .iter()
            .map(|p| match p[..] {
                [x, y] => spot(x, y),
                _ => Err("every point is [x, y] in percent of the picture".into()),
            })
            .collect::<Result<_, String>>()
            .map(Some),
        (None, Some(x), Some(y)) => Ok(Some(vec![spot(x, y)?])),
        (None, None, None) => Ok(None),
        _ => Err("give either x and y, or points".into()),
    }
}

fn wrong_count(kind: GraphicKind) -> String {
    let many = kind.spots();
    match (*many.start(), *many.end()) {
        (0, _) => format!("a {} stands on the screen; leave out x and y", kind.name()),
        (1, _) => format!(
            "a {} marks one place: give x and y in percent, where it is in the picture at `at`; look_at_film with grid shows them",
            kind.name()
        ),
        (a, b) if a == b => format!("a {} needs `points` with {a} places", kind.name()),
        (a, b) => format!("a {} needs `points` with {a} to {b} places", kind.name()),
    }
}

impl Desk<'_> {
    pub fn delete_graphic(&self, step: &Step) -> Result<EditRequest, String> {
        let id = *needed(&step.graphic, "graphic")?;
        let mut graphics = self.session.graphics().to_vec();
        let before = graphics.len();
        graphics.retain(|g| g.id != id);
        if graphics.len() == before {
            return Err(format!("there is no graphic {id}"));
        }
        Ok(EditRequest::SetGraphics { graphics })
    }

    /// Put a graphic into the film, or change one it has.
    pub fn graphic(&self, step: &Step, notes: &mut Vec<String>) -> Result<EditRequest, String> {
        let mut graphics = self.session.graphics().to_vec();
        let old = match step.graphic {
            None => None,
            Some(id) => Some(
                graphics
                    .iter()
                    .position(|g| g.id == id)
                    .ok_or_else(|| format!("there is no graphic {id}"))?,
            ),
        };
        let kind = match (&step.kind, old) {
            (Some(name), _) => GraphicKind::from_name(&name.trim().to_lowercase())
                .ok_or("unknown kind; guide \"graphics\" lists them")?,
            (None, Some(i)) => graphics[i].kind,
            (None, None) => return Err("needs kind; guide \"graphics\" lists them".into()),
        };
        let (style, color, usual_length) = usual(kind);
        let mut graphic = old.map_or_else(
            || Graphic {
                id: next_id(&graphics),
                kind,
                text: String::new(),
                subtitle: String::new(),
                style,
                font: String::new(),
                size: TitleSize::default(),
                color,
                reach: USUAL_REACH,
                spots: Vec::new(),
                place: GraphicPlace::Film {
                    at_ms: 0,
                    length_ms: 1,
                },
                protected: false,
            },
            |i| graphics[i].clone(),
        );
        graphic.kind = kind;
        self.looks(step, &mut graphic)?;
        if needs_words(kind) && graphic.text.is_empty() {
            return Err(format!("a {} needs text", kind.name()));
        }

        let wanted = places(step)?;
        let changes_place = wanted.is_some()
            || step.at.is_some()
            || step.seconds.is_some()
            || step.tied.is_some()
            || old.is_none_or(|i| graphics[i].kind.hold() != kind.hold());
        if changes_place {
            let graph = film_graph(self.session)?;
            let now = old.and_then(|i| {
                stretches(&graph, self.session.media_list(), &graphics[i])
                    .into_iter()
                    .next()
            });
            if old.is_some() && now.is_none() && step.at.is_none() {
                return Err("its shot is not in the film now; give at".into());
            }
            let spots = wanted
                .or_else(|| now.as_ref().map(|s| s.spots.clone()))
                .unwrap_or_default();
            if !kind.spots().contains(&spots.len()) {
                return Err(wrong_count(kind));
            }
            self.put(
                step,
                &graph,
                now.as_ref(),
                usual_length,
                spots,
                &mut graphic,
                notes,
            )?;
        }
        if !graphic.is_valid() {
            return Err(format!(
                "this graphic cannot be drawn: size is {} to {} percent, text one short line",
                TitleSize::LEAST,
                TitleSize::MOST
            ));
        }
        match old {
            Some(i) => graphics[i] = graphic,
            None => graphics.push(graphic),
        }
        Ok(EditRequest::SetGraphics { graphics })
    }

    fn looks(&self, step: &Step, graphic: &mut Graphic) -> Result<(), String> {
        if let Some(text) = &step.text {
            text.trim().clone_into(&mut graphic.text);
        }
        if let Some(text) = &step.subtitle {
            text.trim().clone_into(&mut graphic.subtitle);
        }
        if let Some(name) = &step.style {
            graphic.style = named(name, "style")?;
        }
        match step.font.as_deref() {
            Some("own") => graphic.font = String::new(),
            Some(name) => graphic.font = theme_font(name)?,
            None => {}
        }
        if let Some(size) = step.size {
            graphic.size = TitleSize(size);
        }
        if let Some(name) = &step.color {
            graphic.color = named(name, "color")?;
        }
        if let Some(reach) = step.reach {
            graphic.reach = u16::try_from(reach.0 / 10)
                .ok()
                .filter(|r| REACHES.contains(r))
                .ok_or("reach is 1 to 60 percent of the width of the picture")?;
        }
        Ok(())
    }

    /// Ties the places to what the film shows there, or to the screen.
    #[allow(clippy::too_many_arguments, reason = "one place where it is used")]
    fn put(
        &self,
        step: &Step,
        graph: &RenderGraph,
        now: Option<&Stretch>,
        usual_length: i64,
        spots: Vec<Spot>,
        graphic: &mut Graphic,
        notes: &mut Vec<String>,
    ) -> Result<(), String> {
        let rate = self.rate();
        let media = self.session.media_list();
        let first = match (step.at, now) {
            (Some(at), _) => u64::try_from(frame(rate, at)).map_err(|_| "at cannot be negative")?,
            (None, Some(now)) => now.first,
            (None, None) => return Err("needs at, in seconds of the film".into()),
        };
        if first >= graph.total_frames {
            return Err("the film is shorter than that".into());
        }
        let frames = match (step.seconds, now) {
            (Some(length), _) => u64::try_from(frame(rate, length))
                .ok()
                .filter(|f| *f > 0)
                .ok_or("a graphic has to last a while")?,
            (None, Some(now)) => now.frames,
            (None, None) => frame(rate, Seconds(usual_length)).unsigned_abs(),
        };
        let on_screen = match step.tied.as_deref().map(str::trim) {
            Some("screen") => true,
            Some("picture") if !graphic.kind.marks() => {
                return Err(format!(
                    "a {} always stands on the screen",
                    graphic.kind.name()
                ));
            }
            Some("picture") => false,
            Some(_) => return Err("tied is picture or screen for a graphic".into()),
            None => {
                !graphic.kind.marks()
                    || (now.is_some() && matches!(graphic.place, GraphicPlace::Film { .. }))
            }
        };
        if on_screen {
            let (num, den) = rate.fps();
            let ms = |frames: u64| {
                u32::try_from(frames * den.unsigned_abs() * 1000 / num.unsigned_abs().max(1))
                    .map_err(|_| "that is too long".to_string())
            };
            graphic.place = GraphicPlace::Film {
                // Before the music begins there is a ready-made opening.
                at_ms: ms(first)?.saturating_sub(music_span(graph, media).start),
                length_ms: ms(frames)?.max(1),
            };
            graphic.spots = spots;
            return Ok(());
        }
        let there = under(graph, media, first, frames, &spots)
            .ok_or("the film shows a ready-made part there, not your footage; use another `at`, or tied \"screen\"")?;
        graphic.place = GraphicPlace::Shot {
            media_id: there.media_id,
            from: there.from,
            to: there.to,
            keys: vec![Key {
                frame: there.from,
                spots: there.spots.clone(),
                zoom: USUAL_ZOOM,
            }],
        };
        graphic.spots = there.spots;
        let held = self.studio.hold(media, graphic)?;
        if !held.sure {
            notes.push(format!(
                "graphic {}: there is little detail to hold on to in that place, so it may drift; look at it with look_at_film from its start to its end",
                graphic.id
            ));
        }
        if let GraphicPlace::Shot { keys, .. } = &mut graphic.place {
            *keys = held.keys;
        }
        Ok(())
    }
}

/// The graphics of the film as an AI sees them.
pub fn graphics_json(session: &ProjectSession) -> Vec<Value> {
    if session.graphics().is_empty() {
        return Vec::new();
    }
    // An empty film shows none of them.
    let graph = film_graph(session).ok();
    let media = session.media_list();
    let rate = session.sequence_settings().0;
    let percent = |v: i32| decimal(i64::from(v) / 10, 10);
    session
        .graphics()
        .iter()
        .map(|g| {
            let seen = graph
                .as_ref()
                .map_or_else(Vec::new, |graph| stretches(graph, media, g));
            let time = |frames: u64| seconds(rate, frames.cast_signed());
            let mut row = json!({
                "graphic": g.id,
                "kind": g.kind.name(),
                // Empty when its shot is not in the film.
                "seen": seen
                    .iter()
                    .map(|s| json!([time(s.first), time(s.first + s.frames)]))
                    .collect::<Vec<_>>(),
            });
            for (name, text) in [("text", &g.text), ("subtitle", &g.subtitle)] {
                if !text.is_empty() {
                    row[name] = json!(text);
                }
            }
            if let Some(first) = seen.first().filter(|s| !s.spots.is_empty()) {
                row["points"] = first
                    .spots
                    .iter()
                    .map(|s| json!([percent(s.x), percent(s.y)]))
                    .collect();
                row["tied"] = json!(match g.place {
                    GraphicPlace::Shot { .. } => "picture",
                    GraphicPlace::Film { .. } => "screen",
                });
            }
            let (style, color, _) = usual(g.kind);
            if g.style != style {
                row["style"] = json!(g.style);
            }
            if g.color != color {
                row["color"] = json!(g.color);
            }
            if !g.font.is_empty() {
                row["font"] = json!(name_of_font(&g.font));
            }
            if g.size != TitleSize::default() {
                row["size"] = json!(g.size.0);
            }
            if g.reach != USUAL_REACH {
                row["reach"] = percent(i32::from(g.reach));
            }
            if g.protected {
                row["protected"] = json!(true);
            }
            row
        })
        .collect()
}

//! The project as an AI reads it: seconds, short names, only what differs
//! from the usual.

use crate::{
    clock::{decimal, seconds, seconds_of},
    edit::name_of_font,
    graphics::graphics_json,
};
use aero_api::{MediaDescriptor, ProjectSession, ShotNote};
use aero_core::{
    model::CreativeLook,
    sound::SoundPlace,
    style::{ClipEffect, ClipMotion, ColorAdjust, SpeedRamp, TitleColor, TitleDecor, TitleSize},
    time::FrameRate,
};
use aero_planner::FilmShot;
use aero_render::{
    OutputResolution, RenderGraph,
    soundtrack::{heard, music_span},
};
use serde::Serialize;
use serde_json::{Map, Value, json};

pub fn file_name(path: &std::path::Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn name_of<T: Serialize>(value: T) -> Value {
    serde_json::to_value(value).unwrap_or(Value::Null)
}

/// Adjustments that are not zero.
fn adjust_json(adjust: ColorAdjust) -> Value {
    match name_of(adjust) {
        Value::Object(map) => map.into_iter().filter(|(_, v)| *v != json!(0)).collect(),
        other => other,
    }
}

pub fn film_seconds(session: &ProjectSession) -> Value {
    let rate = session.sequence_settings().0;
    let end = session
        .timeline_view()
        .ok()
        .and_then(|v| {
            v.clips
                .iter()
                .filter_map(|c| c.sequence_start.checked_add(c.duration))
                .max()
        })
        .and_then(|end| rate.seq_to_frame_exact(end))
        .unwrap_or(0);
    seconds(rate, end)
}

pub fn clips_json(session: &ProjectSession, shots: &[FilmShot]) -> Result<Vec<Value>, String> {
    let (rate, size) = session.sequence_settings();
    let view = session.timeline_view().map_err(|e| e.to_string())?;
    if view.clips.is_empty() {
        return Ok(Vec::new());
    }
    let graph = RenderGraph::from_session(
        session,
        rate,
        OutputResolution {
            width: size.width,
            height: size.height,
        },
    )
    .map_err(|e| e.to_string())?;
    let mut clips = view.clips;
    clips.sort_by_key(|c| c.sequence_start);
    let media = session.media_list();
    Ok(clips
        .iter()
        .zip(&graph.segments)
        .map(|(c, s)| {
            let mut row = Map::new();
            row.insert("clip".into(), json!(format!("c{}", c.clip_id.0)));
            row.insert("at".into(), seconds(rate, s.sequence_first_frame));
            row.insert("seconds".into(), seconds(rate, s.frame_count.cast_signed()));
            match aero_studio::shot_of(shots, s) {
                Some(shot) => {
                    row.insert("shot".into(), json!(shot.id));
                }
                None => {
                    let video = media.iter().find(|m| m.id == s.media_id);
                    if let Some(ready) = video.and_then(aero_studio::ready_id) {
                        row.insert("ready_made".into(), json!(ready));
                    } else {
                        row.insert("video".into(), json!(s.media_id.0));
                    }
                }
            }
            if let Some(m) = media.iter().find(|m| m.id == s.media_id) {
                row.insert(
                    "from".into(),
                    seconds_of(s.source_first_frame, video_rate(m)),
                );
            }
            if c.speed_pct != 100 {
                row.insert("percent".into(), json!(c.speed_pct));
            }
            match c.ramp {
                SpeedRamp::None => {}
                SpeedRamp::Own(curve) => {
                    row.insert("curve".into(), json!(curve.0));
                }
                ramp => {
                    row.insert("ramp".into(), name_of(ramp));
                }
            }
            if c.effect != ClipEffect::None {
                row.insert("effect".into(), name_of(c.effect));
                let frames = |time| rate.seq_to_frame_exact(time);
                if let Some(range) = c.effect_range
                    && let (Some(from), Some(to)) = (frames(range.start), frames(range.end))
                {
                    let at = s.sequence_first_frame + from;
                    row.insert("effect_at".into(), seconds(rate, at));
                    row.insert("effect_seconds".into(), seconds(rate, to - from));
                }
            }
            match c.motion {
                ClipMotion::None => {}
                ClipMotion::To(to) => {
                    row.insert("motion".into(), "to".into());
                    row.insert("x".into(), decimal(i64::from(to.spot.x), 100));
                    row.insert("y".into(), decimal(i64::from(to.spot.y), 100));
                    row.insert("zoom".into(), json!(to.zoom));
                    row.insert("way".into(), name_of(to.way));
                    if to.quick {
                        row.insert("quick".into(), json!(true));
                    }
                }
                motion => {
                    row.insert("motion".into(), name_of(motion));
                }
            }
            if c.transition_in_frames > 0 {
                row.insert("transition".into(), name_of(c.transition_kind));
                row.insert(
                    "transition_seconds".into(),
                    seconds(rate, c.transition_in_frames.cast_signed()),
                );
            }
            if c.look != CreativeLook::None {
                row.insert("look".into(), name_of(c.look));
            }
            if c.adjust != ColorAdjust::default() {
                row.insert("adjust".into(), adjust_json(c.adjust));
            }
            if c.protected {
                row.insert("protected".into(), json!(true));
            }
            Value::Object(row)
        })
        .collect())
}

pub fn video_rate(m: &MediaDescriptor) -> (i64, i64) {
    (i64::from(m.frame_rate.num), i64::from(m.frame_rate.den))
}

pub fn videos_json(media: &[MediaDescriptor], shots: &[FilmShot]) -> Vec<Value> {
    media
        .iter()
        .map(|m| {
            let (num, den) = video_rate(m);
            let mut row = json!({
                "video": m.id.0,
                "name": file_name(&m.original_path),
                "seconds": seconds_of(m.frame_count.cast_signed(), (num, den)),
                "fps": decimal((num * 100 + den / 2) / den.max(1), 100),
                "size": format!("{}x{}", m.resolution.width, m.resolution.height),
                "shots": shots.iter().filter(|s| s.media_id == m.id).count(),
            });
            if let Some(day) = &m.filmed_on {
                row["filmed"] = json!(day);
            }
            row
        })
        .collect()
}

pub fn note_json(note: &ShotNote) -> Value {
    let mut row = Map::new();
    row.insert("rating".into(), json!(note.rating));
    row.insert("role".into(), name_of(note.role));
    if !note.subject.is_empty() {
        row.insert("subject".into(), json!(note.subject));
    }
    if !note.note.is_empty() {
        row.insert("note".into(), json!(note.note));
    }
    Value::Object(row)
}

fn style_json(session: &ProjectSession, rate: FrameRate) -> Value {
    let style = session.style();
    let finish = style.finish;
    let mut row = Map::new();
    row.insert("look".into(), name_of(style.look));
    row.insert("look_strength".into(), json!(finish.look_strength));
    if style.adjust != ColorAdjust::default() {
        row.insert("adjust".into(), adjust_json(style.adjust));
    }
    row.insert("grain".into(), json!(finish.grain));
    row.insert("vignette".into(), json!(finish.vignette));
    row.insert("bars".into(), name_of(finish.bars));
    row.insert(
        "fade_in".into(),
        seconds(rate, i64::from(finish.fade_in_frames)),
    );
    row.insert(
        "fade_out".into(),
        seconds(rate, i64::from(finish.fade_out_frames)),
    );
    Value::Object(row)
}

/// The whole film without the footage list.
pub fn film_json(session: &ProjectSession, shots: &[FilmShot]) -> Result<Value, String> {
    let (rate, size) = session.sequence_settings();
    let state = session.revision_state();
    let view = session.timeline_view().map_err(|e| e.to_string())?;
    let titles: Vec<Value> = view
        .titles
        .iter()
        .map(|t| {
            let mut row = json!({
                "clip": format!("c{}", t.clip_id.0),
                "text": t.text,
                "subtitle": t.design.subtitle,
                "style": name_of(t.design.style),
                "place": name_of(t.design.position),
                "at": rate.seq_to_frame_exact(t.sequence_start).map(|f| seconds(rate, f)),
                "seconds": rate.seq_to_frame_exact(t.duration).map(|f| seconds(rate, f)),
                "protected": t.protected,
            });
            let design = &t.design;
            if !design.font.is_empty() {
                row["font"] = json!(name_of_font(&design.font));
            }
            if design.size != TitleSize::default() {
                row["size"] = json!(design.size.0);
            }
            if design.color != TitleColor::White {
                row["color"] = name_of(design.color);
            }
            if design.is_heard() {
                row["keys"] = json!(true);
            }
            if design.decor != TitleDecor::None {
                row["decor"] = name_of(design.decor);
            }
            if !design.note.is_empty() {
                row["note"] = json!(design.note);
            }
            if !design.rows.is_empty() {
                let rows = design.rows.iter().map(|r| [&r.name, &r.value]);
                row["rows"] = json!(rows.collect::<Vec<_>>());
            }
            if let Some(spot) = design.spot {
                row["x"] = decimal(i64::from(spot.x), 100);
                row["y"] = decimal(i64::from(spot.y), 100);
            }
            row
        })
        .collect();
    let (num, den) = rate.fps();
    Ok(json!({
        "revision": state.revision.0,
        "can_undo": state.can_undo,
        "can_redo": state.can_redo,
        "undo_depth": session.undo_depth(),
        "seconds": film_seconds(session),
        "fps": decimal((num * 100 + den / 2) / den, 100),
        "size": format!("{}x{}", size.width, size.height),
        "clips": clips_json(session, shots)?,
        "titles": titles,
        "style": style_json(session, rate),
        "music": music_json(session)?,
        "sounds": sounds_json(session)?,
        "graphics": graphics_json(session),
    }))
}

fn ms(at: u32) -> Value {
    decimal(i64::from(at), 1000)
}

fn db(tenths: i32) -> Value {
    decimal(i64::from(tenths), 10)
}

fn graph_of(session: &ProjectSession) -> Result<Option<RenderGraph>, String> {
    let empty = session
        .timeline_view()
        .map_err(|e| e.to_string())?
        .clips
        .is_empty();
    if empty {
        Ok(None)
    } else {
        aero_studio::film_graph(session).map(Some)
    }
}

/// The music with its cuts, volume curve and fades, in seconds of the film.
fn music_json(session: &ProjectSession) -> Result<Value, String> {
    let Some(music) = session.background_music() else {
        return Ok(Value::Null);
    };
    let mut row = json!({
        "file": file_name(&music.file_path),
        "volume_db": music.volume_db,
        "start": decimal(music.start.0 / 705_600, 1000),
    });
    let shape = &music.shape;
    let begins = graph_of(session)?.map_or(0, |g| music_span(&g, session.media_list()).start);
    let (joins, parts): (Vec<_>, Vec<_>) = shape.parts.iter().partition(|p| p.joined);
    if !joins.is_empty() {
        // Bars played again or left out, so that it lasts as long as the film.
        row["joined_at"] = joins.iter().map(|p| ms(begins + p.at_ms)).collect();
    }
    if shape.fixed {
        row["fixed"] = json!(true);
    }
    if !parts.is_empty() {
        row["parts"] = parts
            .iter()
            .map(|p| {
                json!({
                    "at": ms(begins + p.at_ms),
                    "file": p.file_path.as_deref().map_or("none".into(), file_name),
                    "start": ms(p.start_ms),
                    "blend": ms(p.blend_ms),
                })
            })
            .collect();
    }
    if !shape.volume.is_empty() {
        row["volume"] = shape
            .volume
            .iter()
            .map(|p| json!({"at": ms(begins + p.at_ms), "db": db(i32::from(p.db_tenths))}))
            .collect();
    }
    if !shape.muffled.is_empty() {
        row["muffled"] = shape
            .muffled
            .iter()
            .map(|m| json!([ms(begins + m.from_ms), ms(begins + m.to_ms)]))
            .collect();
    }
    for (name, fade) in [
        ("fade_in", shape.fade_in_ms),
        ("fade_out", shape.fade_out_ms),
    ] {
        if let Some(fade) = fade {
            row[name] = ms(fade);
        }
    }
    Ok(row)
}

fn sounds_json(session: &ProjectSession) -> Result<Vec<Value>, String> {
    if session.sounds().is_empty() {
        return Ok(Vec::new());
    }
    let heard = graph_of(session)?
        .map(|g| heard(&g, session.media_list()))
        .unwrap_or_default();
    Ok(session
        .sounds()
        .iter()
        .map(|s| {
            // Empty when its shot is not in the film.
            let at: Vec<Value> = heard
                .iter()
                .filter(|h| h.sound == s.id)
                .map(|h| json!([ms(h.at), ms(h.at + h.length)]))
                .collect();
            let mut row = json!({
                "sound": s.id,
                "name": s.name,
                "file": file_name(&s.file_path),
                "tied": match s.place {
                    SoundPlace::Moment { .. } => "moment",
                    SoundPlace::Shot { .. } => "shot",
                    SoundPlace::Film { .. } => "film",
                    SoundPlace::Cut { .. } => "cut",
                },
                "heard": at,
                "volume_db": db(i32::from(s.db_tenths)),
            });
            if s.duck_tenths > 0 {
                row["duck_db"] = db(i32::from(s.duck_tenths));
            }
            if let Some(clip) = s.cut() {
                row["clip"] = json!(format!("c{}", clip.0));
            }
            if s.side != 0 {
                row["side"] = json!(s.side);
            }
            if s.protected {
                row["protected"] = json!(true);
            }
            row
        })
        .collect())
}

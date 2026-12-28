//! The project as an AI reads it: seconds, short names, only what differs
//! from the usual.

use crate::clock::{decimal, seconds, seconds_of};
use aero_api::{MediaDescriptor, ProjectSession, ShotNote};
use aero_core::{
    model::CreativeLook,
    style::{ClipEffect, ClipMotion, ColorAdjust, SpeedRamp},
    time::FrameRate,
};
use aero_planner::FilmShot;
use aero_render::{OutputResolution, RenderGraph};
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
            if c.ramp != SpeedRamp::None {
                row.insert("ramp".into(), name_of(c.ramp));
            }
            if c.effect != ClipEffect::None {
                row.insert("effect".into(), name_of(c.effect));
            }
            if c.motion != ClipMotion::None {
                row.insert("motion".into(), name_of(c.motion));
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
            json!({
                "video": m.id.0,
                "name": file_name(&m.original_path),
                "seconds": seconds_of(m.frame_count.cast_signed(), (num, den)),
                "fps": decimal((num * 100 + den / 2) / den.max(1), 100),
                "size": format!("{}x{}", m.resolution.width, m.resolution.height),
                "shots": shots.iter().filter(|s| s.media_id == m.id).count(),
            })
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
            json!({
                "clip": format!("c{}", t.clip_id.0),
                "text": t.text,
                "subtitle": t.design.subtitle,
                "style": name_of(t.design.style),
                "place": name_of(t.design.position),
                "at": rate.seq_to_frame_exact(t.sequence_start).map(|f| seconds(rate, f)),
                "seconds": rate.seq_to_frame_exact(t.duration).map(|f| seconds(rate, f)),
                "protected": t.protected,
            })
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
        "music": session.background_music().map(|m| json!({
            "file": file_name(&m.file_path),
            "volume_db": m.volume_db,
            "start": decimal(m.start.0 / 705_600, 1000),
        })),
    }))
}

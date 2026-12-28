//! What a music generator or an AI composer needs from the film.

use crate::frames::seq_frame;
use aero_api::ProjectSession;
use rmcp::schemars;
use serde::Deserialize;
use serde_json::{Value, json};

/// What a music generator needs to know about the programme: length, pace and
/// mood, derived from the timeline (no analysis of the audio itself).
fn music_brief(session: &ProjectSession) -> Result<Value, String> {
    let (rate, _) = session.sequence_settings();
    let view = session.timeline_view().map_err(|e| e.to_string())?;
    let mut length = 0i64;
    for c in &view.clips {
        if let (Some(s), Some(d)) = (
            seq_frame(rate, c.sequence_start),
            seq_frame(rate, c.duration),
        ) {
            length = length.max(s + d);
        }
    }
    let (num, den) = rate.fps();
    let seconds = length * den / num.max(1);
    let clips = view.clips.len() as i64;
    let avg_tenths = if clips > 0 { seconds * 10 / clips } else { 0 };
    let cuts_per_minute = if seconds > 0 { clips * 60 / seconds } else { 0 };
    let (bpm_min, bpm_max, pace) = match cuts_per_minute {
        0..=5 => (70, 90, "slow and calm"),
        6..=14 => (90, 110, "steady"),
        _ => (110, 130, "fast and energetic"),
    };
    let look = serde_json::to_value(session.look()).map_err(|e| e.to_string())?;
    let mood = match look.as_str().unwrap_or("none") {
        "warm_cinematic" | "golden_hour" => "warm, uplifting, cinematic",
        "cool_teal" => "cool, atmospheric, modern",
        "moody" | "black_white" => "dark, dramatic, emotional",
        "vivid" | "natural_pop" => "bright, positive, adventurous",
        "faded" => "nostalgic, soft",
        _ => "neutral, cinematic",
    };
    Ok(json!({
        "duration_seconds": seconds,
        "clips": clips,
        "average_clip_seconds": format!("{}.{}", avg_tenths / 10, avg_tenths % 10),
        "cuts_per_minute": cuts_per_minute,
        "pace": pace,
        "suggested_bpm": [bpm_min, bpm_max],
        "mood": mood,
        "look": look,
        "has_soundtrack": session.background_music().is_some(),
        "note": "The soundtrack fades out over the last two seconds and is cut to the programme length, so generate a bit more than duration_seconds. Instrumental, no vocals, suits aerial drone footage.",
    }))
}

/// A text description for a music generator, with the programme length in
/// seconds. No file names, paths or footage details leave the computer.
pub fn music_prompt(session: &ProjectSession) -> Result<(String, u64), String> {
    let brief = music_brief(session)?;
    let seconds = brief["duration_seconds"].as_u64().unwrap_or(0);
    let bpm = brief["suggested_bpm"][0].as_u64().unwrap_or(90) + 10;
    let prompt = format!(
        "Instrumental background music for aerial drone footage, {} mood, {} pace, around {} BPM, no vocals, cinematic, clean mix, gentle ending.",
        brief["mood"].as_str().unwrap_or("cinematic"),
        brief["pace"].as_str().unwrap_or("steady"),
        bpm,
    );
    Ok((prompt, seconds))
}

#[derive(Deserialize, schemars::JsonSchema)]
pub struct ComposeParams {
    /// Short name for the track, letters, digits, dash and space, e.g. "calm flight".
    name: String,
    /// Tempo, 40 to 200 beats per minute (a beat is a quarter note).
    bpm: u32,
    /// Up to 6 tracks, each one instrument.
    tracks: Vec<ComposeTrack>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub struct ComposeTrack {
    /// pad (soft sustained chords), pluck (short plucked notes), bass, bell or lead.
    instrument: String,
    /// Level 0 to 100, default 70.
    level: Option<u8>,
    notes: Vec<ComposeNote>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub struct ComposeNote {
    /// MIDI pitch 24 (C1) to 96 (C7); 60 is middle C.
    pitch: u8,
    /// Start in eighth notes from the beginning (2 eighths = 1 beat).
    start: u32,
    /// Length in eighth notes, at least 1.
    length: u32,
}

/// Turn a written score into a file name and a WAV.
pub fn compose(p: ComposeParams) -> Result<(String, Vec<u8>, u32), String> {
    use aero_music::{Instrument, Note, Score, Track};
    let mut tracks = Vec::new();
    for t in p.tracks {
        let instrument: Instrument = serde_json::from_value(Value::String(t.instrument.clone()))
            .map_err(|_| {
                format!(
                    "unknown instrument {:?}; use pad, pluck, bass, bell or lead",
                    t.instrument
                )
            })?;
        tracks.push(Track {
            instrument,
            level: t.level.unwrap_or(70),
            notes: t
                .notes
                .iter()
                .map(|n| Note {
                    pitch: n.pitch,
                    start: n.start,
                    length: n.length,
                })
                .collect(),
        });
    }
    let score = Score { bpm: p.bpm, tracks };
    let seconds = score.seconds();
    let wav = aero_music::render_wav(&score).map_err(|e| e.to_string())?;
    let base: String = p
        .name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_lowercase();
    if base.is_empty() {
        return Err("give the track a name".into());
    }
    Ok((format!("{base}.wav"), wav, seconds))
}

//! A score a language model can write, and a small synthesiser that renders it.
//!
//! Note positions and lengths are whole eighth notes, so the score itself holds
//! no floating point time. The renderer uses floating point only for the audio
//! signal (oscillators and envelopes), which is not timeline time. The output
//! is deterministic: the same score always gives the same bytes.

// Audio synthesis is signal processing, not timeline arithmetic.
#![allow(clippy::float_arithmetic, clippy::cast_precision_loss)]

use serde::Deserialize;

mod accents;
pub mod beats;
mod compose;
mod keys;
pub use accents::{AccentSound, AccentTimes, accent_times, render_accent};
pub use compose::{ComposeSpec, Mood, compose};
pub use keys::{Stroke, keys_ms, render_keys};

pub const SAMPLE_RATE: u32 = 44_100;
pub const MAX_SECONDS: u32 = 300;
pub const MAX_TRACKS: usize = 6;
pub const MAX_NOTES: usize = 4_000;
pub const MIN_BPM: u32 = 40;
pub const MAX_BPM: u32 = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Instrument {
    /// Slow, warm sustained chords.
    Pad,
    /// Short plucked notes.
    Pluck,
    /// Low, round bass.
    Bass,
    /// Bright bell-like tone.
    Bell,
    /// Soft singing lead.
    Lead,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub struct Note {
    /// MIDI pitch, 24 (C1) to 96 (C7).
    pub pitch: u8,
    /// Start position in eighth notes from the beginning.
    pub start: u32,
    /// Length in eighth notes.
    pub length: u32,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Track {
    pub instrument: Instrument,
    /// Level 0 to 100 percent.
    #[serde(default = "default_level")]
    pub level: u8,
    pub notes: Vec<Note>,
}

fn default_level() -> u8 {
    70
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Score {
    pub bpm: u32,
    pub tracks: Vec<Track>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ScoreError {
    Empty,
    Tempo,
    TooManyTracks,
    TooManyNotes,
    Pitch,
    Level,
    ZeroLength,
    TooLong,
}

impl std::error::Error for ScoreError {}

impl std::fmt::Display for ScoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let text = match self {
            Self::Empty => "the score has no notes".to_string(),
            Self::Tempo => format!("bpm must be {MIN_BPM} to {MAX_BPM}"),
            Self::TooManyTracks => format!("at most {MAX_TRACKS} tracks"),
            Self::TooManyNotes => format!("at most {MAX_NOTES} notes"),
            Self::Pitch => "pitch must be 24 to 96".to_string(),
            Self::Level => "level must be 0 to 100".to_string(),
            Self::ZeroLength => "a note needs a length of at least 1".to_string(),
            Self::TooLong => format!("the piece must be at most {MAX_SECONDS} seconds"),
        };
        f.write_str(&text)
    }
}

impl Score {
    pub fn validate(&self) -> Result<(), ScoreError> {
        if !(MIN_BPM..=MAX_BPM).contains(&self.bpm) {
            return Err(ScoreError::Tempo);
        }
        if self.tracks.len() > MAX_TRACKS {
            return Err(ScoreError::TooManyTracks);
        }
        let mut total = 0usize;
        let mut end_eighths = 0u64;
        for t in &self.tracks {
            if t.level > 100 {
                return Err(ScoreError::Level);
            }
            total += t.notes.len();
            for n in &t.notes {
                if !(24..=96).contains(&n.pitch) {
                    return Err(ScoreError::Pitch);
                }
                if n.length == 0 {
                    return Err(ScoreError::ZeroLength);
                }
                end_eighths = end_eighths.max(u64::from(n.start) + u64::from(n.length));
            }
        }
        if total == 0 {
            return Err(ScoreError::Empty);
        }
        if total > MAX_NOTES {
            return Err(ScoreError::TooManyNotes);
        }
        // Eighth note = 30 / bpm seconds.
        if end_eighths * 30 > u64::from(MAX_SECONDS) * u64::from(self.bpm) {
            return Err(ScoreError::TooLong);
        }
        Ok(())
    }

    /// Length of the piece in whole seconds (rounded up), after validation.
    pub fn seconds(&self) -> u32 {
        let end = self
            .tracks
            .iter()
            .flat_map(|t| t.notes.iter())
            .map(|n| u64::from(n.start) + u64::from(n.length))
            .max()
            .unwrap_or(0);
        u32::try_from((end * 30).div_ceil(u64::from(self.bpm.max(1)))).unwrap_or(u32::MAX)
    }
}

fn frequency(pitch: u8) -> f32 {
    440.0 * 2f32.powf((f32::from(pitch) - 69.0) / 12.0)
}

/// (attack, release) in seconds and a decay rate: how fast the note fades.
fn envelope(instrument: Instrument) -> (f32, f32, f32) {
    match instrument {
        Instrument::Pad => (0.6, 1.2, 0.0),
        Instrument::Pluck => (0.005, 0.25, 6.0),
        Instrument::Bass => (0.02, 0.2, 1.5),
        Instrument::Bell => (0.003, 0.8, 2.2),
        Instrument::Lead => (0.08, 0.4, 0.4),
    }
}

fn voice(instrument: Instrument, hz: f32, t: f32) -> f32 {
    let tau = std::f32::consts::TAU;
    match instrument {
        Instrument::Pad => {
            // Three slightly detuned sines plus a quiet octave: a soft chorus.
            let a = (tau * hz * t).sin();
            let b = (tau * hz * 1.004 * t).sin();
            let c = (tau * hz * 0.996 * t).sin();
            let d = (tau * hz * 2.0 * t).sin() * 0.25;
            (a + b + c) / 3.0 + d * 0.5
        }
        Instrument::Pluck => {
            let x = (tau * hz * t).sin();
            let y = (tau * hz * 2.0 * t).sin() * 0.35;
            x + y
        }
        Instrument::Bass => {
            let x = (tau * hz * t).sin();
            let y = (tau * hz * 2.0 * t).sin() * 0.3;
            x + y
        }
        Instrument::Bell => {
            let x = (tau * hz * t).sin();
            let y = (tau * hz * 2.76 * t).sin() * 0.4;
            let z = (tau * hz * 5.4 * t).sin() * 0.15;
            x + y + z
        }
        Instrument::Lead => {
            // Gentle vibrato after the note has settled.
            let vib = (tau * 5.0 * t).sin() * 0.004 * (t * 2.0).min(1.0);
            let x = (tau * hz * (1.0 + vib) * t).sin();
            let y = (tau * hz * 2.0 * (1.0 + vib) * t).sin() * 0.2;
            x + y
        }
    }
}

/// Render the score to stereo 16-bit samples (interleaved) at `SAMPLE_RATE`.
/// A short echo tail and a two second fade-out finish the piece.
pub fn render(score: &Score) -> Result<Vec<i16>, ScoreError> {
    score.validate()?;
    let rate = SAMPLE_RATE as f32;
    let eighth = 30.0 / score.bpm as f32;
    let tail = 3.0f32;
    let total = ((score.seconds() as f32 + tail) * rate) as usize;
    let mut left = vec![0f32; total];
    let mut right = vec![0f32; total];
    let tracks = score.tracks.len().max(1) as f32;
    for (index, track) in score.tracks.iter().enumerate() {
        let (attack, release, decay) = envelope(track.instrument);
        let gain = f32::from(track.level) / 100.0 * 0.5 / tracks.sqrt();
        // Spread tracks across the stereo field, deterministically.
        let pan = if score.tracks.len() > 1 {
            index as f32 / (score.tracks.len() - 1) as f32
        } else {
            0.5
        };
        let (gl, gr) = ((1.0 - pan * 0.6) * gain, (0.4 + pan * 0.6) * gain);
        for note in &track.notes {
            let start = (note.start as f32 * eighth * rate) as usize;
            let hold = note.length as f32 * eighth;
            let samples = ((hold + release) * rate) as usize;
            let hz = frequency(note.pitch);
            for k in 0..samples {
                let at = start + k;
                if at >= total {
                    break;
                }
                let t = k as f32 / rate;
                let up = (t / attack).min(1.0);
                let down = if t > hold {
                    (1.0 - (t - hold) / release).max(0.0)
                } else {
                    1.0
                };
                let fade = (-decay * t).exp();
                let value = voice(track.instrument, hz, t) * up * down * fade;
                left[at] += value * gl;
                right[at] += value * gr;
            }
        }
    }
    // A simple echo gives some space.
    let delay = (0.28 * rate) as usize;
    for i in delay..total {
        left[i] += left[i - delay] * 0.28;
        right[i] += right[i - delay] * 0.28;
    }
    // Fade the last two seconds and keep the level safe.
    let fade_len = (2.0 * rate) as usize;
    let mut out = Vec::with_capacity(total * 2);
    for i in 0..total {
        let remaining = total - i;
        let f = if remaining < fade_len {
            remaining as f32 / fade_len as f32
        } else {
            1.0
        };
        for ch in [&left, &right] {
            let v = (ch[i] * f).clamp(-1.0, 1.0);
            out.push((v * 30_000.0) as i16);
        }
    }
    Ok(out)
}

/// Wrap stereo 16-bit samples in a WAV file.
pub fn wav_bytes(samples: &[i16]) -> Vec<u8> {
    let data_len = u32::try_from(samples.len() * 2).unwrap_or(u32::MAX);
    let mut out = Vec::with_capacity(44 + samples.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&2u16.to_le_bytes()); // stereo
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE * 4).to_le_bytes());
    out.extend_from_slice(&4u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// Render a score all the way to WAV bytes.
pub fn render_wav(score: &Score) -> Result<Vec<u8>, ScoreError> {
    Ok(wav_bytes(&render(score)?))
}

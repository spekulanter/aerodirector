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
pub mod refit;
mod tempo;
mod voices;
pub use accents::{AccentSound, AccentTimes, accent_times, render_accent};
pub use compose::{Band, ComposeSpec, Course, Mood, compose};
pub use keys::{Stroke, keys_ms, render_keys};
pub use tempo::tempo_for;

pub const SAMPLE_RATE: u32 = 44_100;
pub const MAX_SECONDS: u32 = 300;
pub const MAX_TRACKS: usize = 16;
pub const MAX_NOTES: usize = 16_000;
pub const MIN_BPM: u32 = 40;
pub const MAX_BPM: u32 = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Deserialize)]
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
    Piano,
    /// Electric piano.
    Keys,
    /// Acoustic guitar with steel strings.
    Guitar,
    /// Electric guitar with a warm, driven amplifier.
    ElectricGuitar,
    Harp,
    /// A section of bowed strings: low notes are cellos, high ones violins.
    Strings,
    Flute,
    /// Horns and trombones.
    Brass,
    /// A choir that sings "ah".
    Choir,
    /// Warm analogue synthesizer, for basses, runs and stabs.
    Synth,
    Marimba,
    /// The pitch picks the drum: 35 huge drum, 36 kick, 37 click, 38 snare,
    /// 39 clap, 40 brush, 41 to 50 toms, 42 closed and 46 open hat, 49 cymbal,
    /// 70 shaker.
    Drums,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub struct Note {
    /// MIDI pitch, 24 (C1) to 96 (C7).
    pub pitch: u8,
    /// Start position in eighth notes from the beginning.
    pub start: u32,
    /// Length in eighth notes.
    pub length: u32,
    /// How hard it is played, 1 to 100.
    #[serde(default = "default_force")]
    pub force: u8,
    /// Percent of an eighth note it comes later: 50 is a sixteenth, 33 swings.
    #[serde(default)]
    pub late: u8,
}

const fn default_force() -> u8 {
    80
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
    /// How much everything else gives way to the kick drum, in percent. This
    /// is what makes electronic music breathe.
    #[serde(default)]
    pub pump: u8,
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
    Force,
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
            Self::Level => "level and pump must be 0 to 100".to_string(),
            Self::Force => "force must be 1 to 100 and late 0 to 99".to_string(),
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
        if self.pump > 100 {
            return Err(ScoreError::Level);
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
                if !(1..=100).contains(&n.force) || n.late > 99 {
                    return Err(ScoreError::Force);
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

/// How loud the loudest second is, as a part of full scale.
const LOUDNESS: f32 = 0.15;

/// How much the rest gives way around each kick, sample by sample.
fn pumped(score: &Score, total: usize, eighth: f32) -> Option<Vec<f32>> {
    let depth = f32::from(score.pump) / 100.0;
    let kicks = score
        .tracks
        .iter()
        .filter(|t| t.instrument == Instrument::Drums)
        .flat_map(|t| &t.notes)
        .filter(|n| n.pitch == 36);
    let mut levels = (score.pump > 0).then(|| vec![1f32; total])?;
    let back = (eighth * 1.7 * SAMPLE_RATE as f32) as usize;
    for kick in kicks {
        let from = starts(kick, eighth);
        for (k, level) in levels.iter_mut().skip(from).take(back).enumerate() {
            let way = k as f32 / back as f32;
            *level = level.min(1.0 - depth * (1.0 - way).powi(2));
        }
    }
    Some(levels)
}

/// The notes of a track with their sounds, in order. Several processors work on
/// them, a few hundred at a time, so that a long piece fits into memory.
fn sounds(
    track: &Track,
    index: usize,
    eighth: f32,
) -> impl Iterator<Item = (&Note, Vec<[f32; 2]>)> {
    let hands = std::thread::available_parallelism()
        .map_or(4, std::num::NonZero::get)
        .min(12);
    let play = move |k: usize, note: &Note| {
        voices::play(
            track.instrument,
            note.pitch,
            note.length as f32 * eighth,
            f32::from(note.force) / 100.0,
            (index * 7_919 + k + 1) as u32,
        )
    };
    track
        .notes
        .chunks(hands * 16)
        .enumerate()
        .flat_map(move |(batch, notes)| {
            let first = batch * hands * 16;
            std::thread::scope(|scope| {
                let workers: Vec<_> = notes
                    .chunks(16)
                    .enumerate()
                    .map(|(hand, some)| {
                        scope.spawn(move || {
                            some.iter()
                                .enumerate()
                                .map(|(k, note)| (note, play(first + hand * 16 + k, note)))
                                .collect::<Vec<_>>()
                        })
                    })
                    .collect();
                workers
                    .into_iter()
                    .flat_map(|worker| worker.join().expect("a note is only arithmetic"))
                    .collect::<Vec<_>>()
            })
        })
}

/// The sample a note starts on.
fn starts(note: &Note, eighth: f32) -> usize {
    ((note.start as f32 + f32::from(note.late) / 100.0) * eighth * SAMPLE_RATE as f32) as usize
}

/// Render the score to stereo 16-bit samples (interleaved) at `SAMPLE_RATE`.
/// All instruments play in one room; a two second fade-out finishes the piece.
pub fn render(score: &Score) -> Result<Vec<i16>, ScoreError> {
    score.validate()?;
    let rate = SAMPLE_RATE as f32;
    let eighth = 30.0 / score.bpm as f32;
    let tail = 3.0f32;
    let total = ((score.seconds() as f32 + tail) * rate) as usize;
    let mut mix = vec![[0f32; 2]; total];
    let (mut room, mut echo) = (vec![[0f32; 2]; total], vec![[0f32; 2]; total]);
    let pump = pumped(score, total, eighth);
    for (index, track) in score.tracks.iter().enumerate() {
        let place = voices::place(track.instrument);
        // A second player of the same instrument sits on the other side.
        let twin = score.tracks[..index]
            .iter()
            .filter(|t| t.instrument == track.instrument)
            .count()
            % 2
            == 1;
        let side = if twin { -place.side } else { place.side };
        let drums = track.instrument == Instrument::Drums;
        for (note, sound) in sounds(track, index, eighth) {
            let (side, far) = if drums {
                voices::drum_place(note.pitch)
            } else {
                (side, place.room)
            };
            let gain = f32::from(track.level) / 100.0 * place.gain;
            let ears = [(1.0 - side).min(1.0) * gain, (1.0 + side).min(1.0) * gain];
            let from = starts(note, eighth);
            let give = pump.as_deref().filter(|_| !drums);
            for (at, x) in (from..total).zip(sound) {
                let level = give.map_or(1.0, |levels| levels[at]);
                for ear in 0..2 {
                    let x = x[ear] * ears[ear] * level;
                    mix[at][ear] += x;
                    room[at][ear] += x * far;
                    echo[at][ear] += x * place.echo;
                }
            }
        }
    }
    // The echo goes from ear to ear in time with the music.
    let delay = (eighth * 1.5 * rate) as usize;
    for at in delay..total {
        let before = echo[at - delay];
        for ear in 0..2 {
            let back = before[1 - ear] * 0.42;
            echo[at][ear] += back;
            mix[at][ear] += back;
            room[at][ear] += back * 0.3;
        }
    }
    for ear in 0..2 {
        let mut hall = accents::Room::new(ear, 0.86);
        for (out, x) in mix.iter_mut().zip(&room) {
            out[ear] += hall.run(x[ear] * 0.9 + x[1 - ear] * 0.25);
        }
    }
    polish(&mut mix);
    Ok(finish(&mix))
}

/// Takes away the rumble nobody hears and opens the top, as on a mixing desk.
fn polish(mix: &mut [[f32; 2]]) {
    for ear in 0..2 {
        let (mut rumble, mut air, mut shine) = (
            accents::Filter::default(),
            accents::Filter::default(),
            accents::Filter::default(),
        );
        for out in mix.iter_mut() {
            let x = rumble.run(out[ear], 34.0, 0.7).2;
            let clear = air.run(x, 1_700.0, 0.6).2;
            out[ear] = x + clear * 0.75 + shine.run(clear, 5_200.0, 0.6).2 * 0.9;
        }
    }
}

/// Brings every piece to the same loudness, keeps its peaks round and fades
/// the last two seconds.
fn finish(mix: &[[f32; 2]]) -> Vec<i16> {
    // Ears hear deep tones less, so they count less.
    let mut deep = [accents::Filter::default(), accents::Filter::default()];
    let loudest = mix
        .chunks(SAMPLE_RATE as usize)
        .map(|second| {
            let mut power = 0f32;
            for ears in second {
                for ear in 0..2 {
                    power += deep[ear].run(ears[ear], 110.0, 0.6).2.powi(2);
                }
            }
            (power / (second.len() * 2) as f32).sqrt()
        })
        .fold(1e-4, f32::max);
    let gain = LOUDNESS / loudest;
    let fade = 2 * SAMPLE_RATE as usize;
    let mut out = Vec::with_capacity(mix.len() * 2);
    for (n, ears) in mix.iter().enumerate() {
        let left = ((mix.len() - n) as f32 / fade as f32).min(1.0);
        for x in ears {
            let x = x * gain;
            // Straight up to a half of full scale, then ever flatter.
            let size = x.abs();
            let round = if size > 0.5 {
                0.5 + 0.46 * ((size - 0.5) / 0.46).tanh()
            } else {
                size
            };
            out.push((round.copysign(x) * left * 32_000.0) as i16);
        }
    }
    out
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

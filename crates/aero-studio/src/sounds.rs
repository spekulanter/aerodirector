//! The sound library, and which sound belongs to which moment of the film.

use crate::{
    Studio,
    accents::ACCENTS,
    belongs::Origin,
    file_fingerprint,
    music::{MusicError, is_music_name, store_in_library},
};
use aero_api::{MediaDescriptor, ProjectSession};
use aero_core::sound::{LOUDEST, QUIETEST, Sound, SoundPlace};
use aero_media::runner::quiet_command;
use aero_render::{
    OutputResolution, RenderGraph,
    soundtrack::{music_span, shot_shown, shown},
};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
};

const RATE: u32 = 22_050;
/// Longest part of a sound that is listened to.
const MAX_SECONDS: u32 = 600;
/// Samples of one step of the loudness: a hundredth of a second.
const STEP: usize = RATE as usize / 100;
/// Points of the loudness curve that is drawn.
const WAVE_POINTS: usize = 160;
/// Quieter than the loudest moment by this many decibels is as good as silent.
const SILENT_DB: f32 = 34.0;
/// How loud made sounds are, in decibels: something that happens in the
/// picture, and the air around it.
const EVENT_DB: f32 = -20.0;
const AIR_DB: f32 = -33.0;
/// A made sound is not lifted by more than this.
const MOST_GAIN_DB: f32 = 45.0;

/// What a sound is tied to.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum Tie {
    /// The moment something happens.
    #[default]
    Moment,
    /// The whole shot: its air.
    Shot,
    /// The film, whatever the picture shows.
    Film,
}

/// A sound of the library.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SoundCard {
    pub file: String,
    pub path: PathBuf,
    pub length_ms: u32,
    /// Between these it can be heard.
    pub from_ms: u32,
    pub to_ms: u32,
    /// The loudest moment, or where a bang begins.
    pub cue_ms: u32,
    /// Fades that let it come and go as something that happens. Short when the
    /// recording does it by itself.
    pub rise_ms: u32,
    pub fall_ms: u32,
    /// Loudness from 0 to 100, evenly spread over the file.
    pub wave: Vec<u8>,
    pub origin: Origin,
}

/// A sound that would suit the film and is not made yet.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SoundIdea {
    pub id: u32,
    /// For the person.
    pub name: String,
    /// For whoever makes it. Only this and the length leave the computer.
    pub description: String,
    pub tie: Tie,
    /// Where it belongs, also when the film changes in the meantime.
    pub place: SoundPlace,
    /// Millisecond of the film it was suggested for.
    pub at_ms: u32,
    pub length_ms: u32,
    pub db_tenths: i16,
}

/// What is known about the loudness of a file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Heard {
    length_ms: u32,
    from_ms: u32,
    to_ms: u32,
    cue_ms: u32,
    rise_ms: u32,
    fall_ms: u32,
    /// Loudest four tenths of a second, in tenths of a decibel.
    loud_tenths: i32,
    wave: Vec<u8>,
}

#[allow(clippy::float_arithmetic)] // loudness only, never time
fn decibels(power: f32) -> f32 {
    10.0 * (power + 1e-12).log10()
}

/// Mean of the steps around `at`.
#[allow(clippy::float_arithmetic)] // loudness only, never time
fn around(power: &[f32], at: usize, reach: usize) -> f32 {
    let part = &power[at.saturating_sub(reach)..(at + reach + 1).min(power.len())];
    part.iter().sum::<f32>() / part.len().max(1) as f32
}

fn loudest(values: impl Iterator<Item = f32>) -> (usize, f32) {
    values.enumerate().fold(
        (0, 0.0),
        |best, now| if now.1 > best.1 { now } else { best },
    )
}

#[allow(clippy::float_arithmetic, reason = "loudness, not time")]
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "small and not negative"
)]
fn hear(samples: &[f32]) -> Option<Heard> {
    let power: Vec<f32> = samples
        .chunks(STEP)
        .map(|part| part.iter().map(|v| v * v).sum::<f32>() / part.len() as f32)
        .collect();
    let (_, loud) = loudest((0..power.len()).map(|i| around(&power, i, 20)));
    if decibels(loud) < -90.0 {
        return None;
    }
    // A bang is much louder than what is around it, a passing car is not.
    let (bang, peak) = loudest(power.iter().copied());
    let is_bang = peak > 6.0 * around(&power, bang, 30);
    let cue = if is_bang {
        let start = power[..=bang]
            .iter()
            .rposition(|p| *p < peak / 30.0)
            .map_or(0, |i| i + 1);
        start.max(bang.saturating_sub(15))
    } else {
        loudest((0..power.len()).map(|i| around(&power, i, 30))).0
    };
    let quiet = decibels(loud) - SILENT_DB;
    let audible = |i: &usize| decibels(around(&power, *i, 2)) > quiet;
    let first = (0..power.len()).find(audible).unwrap_or(0);
    let last = (0..power.len()).rev().find(audible).unwrap_or(0);
    // A recording that begins or ends almost as loud as it gets has no moment
    // of its own: it passes in its middle, and fades make it come and go.
    let open = |at: usize| !is_bang && decibels(around(&power, at, 10)) > decibels(loud) - 9.0;
    let (rises, falls) = (!open(first + 10), !open(last.saturating_sub(10)));
    let audible = last.saturating_sub(first);
    let cue = match (rises, falls) {
        (true, true) => cue,
        _ => cue.clamp(first + audible * 7 / 20, first + audible * 13 / 20),
    };
    let length_ms = u32::try_from(samples.len() as u64 * 1000 / u64::from(RATE)).ok()?;
    let ms = |step: usize| (step as u32 * 10).min(length_ms);
    let points = power.len().div_ceil(WAVE_POINTS).max(1);
    Some(Heard {
        length_ms,
        from_ms: ms(first.saturating_sub(4)),
        to_ms: ms(last + 12),
        cue_ms: ms(cue),
        rise_ms: if rises { 30 } else { ms(cue - first) * 4 / 5 },
        fall_ms: if falls { 250 } else { ms(last - cue) * 4 / 5 },
        loud_tenths: (decibels(loud) * 10.0).round() as i32,
        wave: power
            .chunks(points)
            .map(|p| {
                let mean = p.iter().sum::<f32>() / p.len() as f32;
                ((mean / peak).sqrt() * 100.0).round().min(100.0) as u8
            })
            .collect(),
    })
}

impl Studio {
    /// File names in the sound library, sorted.
    pub fn sound_files(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(&self.places().sounds)
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .filter(|e| e.path().is_file())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| is_music_name(n))
            .collect();
        names.sort_by_key(|n| n.to_lowercase());
        names
    }

    /// Where a sound is. Only plain names of files in the library are taken.
    pub fn sound_path(&self, name: &str) -> Result<PathBuf, MusicError> {
        let library = &self.places().sounds;
        [library.clone(), library.join(ACCENTS)]
            .into_iter()
            .map(|folder| folder.join(name))
            .find(|path| is_music_name(name) && path.is_file())
            .ok_or_else(|| MusicError::Unknown(name.to_owned()))
    }

    pub fn sound(&self, name: &str) -> Result<SoundCard, MusicError> {
        let path = self.sound_path(name)?;
        let heard = self
            .hear_file(&path)
            .ok_or_else(|| MusicError::Unreadable(name.to_owned()))?;
        Ok(SoundCard {
            file: name.to_owned(),
            path,
            length_ms: heard.length_ms,
            from_ms: heard.from_ms,
            to_ms: heard.to_ms,
            cue_ms: heard.cue_ms,
            rise_ms: heard.rise_ms,
            fall_ms: heard.fall_ms,
            wave: heard.wave,
            origin: self.sound_origin(name, None),
        })
    }

    /// The whole library; what cannot be read is left out. `film` is the open
    /// film's name for its sounds.
    pub fn sounds(&self, film: Option<&str>) -> Vec<SoundCard> {
        self.sound_files()
            .iter()
            .filter_map(|name| {
                Some(SoundCard {
                    origin: self.sound_origin(name, film),
                    ..self.sound(name).ok()?
                })
            })
            .collect()
    }

    /// Loudness over the file, or nothing when it cannot be read.
    pub(crate) fn wave_of(&self, path: &Path) -> Vec<u8> {
        self.hear_file(path).map_or_else(Vec::new, |h| h.wave)
    }

    /// Listen to a sound, or remember what was heard last time. `None` when it
    /// cannot be read or is silent.
    fn hear_file(&self, path: &Path) -> Option<Heard> {
        let store = self
            .places()
            .cache
            .join("sound")
            .join(format!("{}-2.json", file_fingerprint(path)));
        if let Some(known) = std::fs::read(&store)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Heard>(&bytes).ok())
        {
            return Some(known);
        }
        let out = quiet_command(&self.places().ffmpeg)
            .args([
                "-v",
                "error",
                "-nostdin",
                "-protocol_whitelist",
                "file",
                "-i",
            ])
            .arg(path)
            .args(["-map", "0:a:0", "-ac", "1", "-ar", &RATE.to_string()])
            .args(["-t", &MAX_SECONDS.to_string(), "-f", "f32le", "-"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let samples: Vec<f32> = out
            .stdout
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect();
        let heard = hear(&samples)?;
        if let (Some(folder), Ok(text)) = (store.parent(), serde_json::to_vec(&heard)) {
            // Only a cache: without it the sound is heard again next time.
            let _ = std::fs::create_dir_all(folder);
            let _ = std::fs::write(&store, text);
        }
        Some(heard)
    }

    /// Copy a sound of the person into the library. The original is only read.
    pub fn add_sound(&self, file: &Path) -> Result<String, MusicError> {
        let name = file
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        let unreadable = || MusicError::Unreadable(name.to_owned());
        let bytes = std::fs::read(file).map_err(|_| unreadable())?;
        if std::fs::read(self.places().sounds.join(name)).is_ok_and(|there| there == bytes) {
            return Ok(name.to_owned());
        }
        self.hear_file(file).ok_or_else(unreadable)?;
        store_in_library(&self.places().sounds, name, &bytes)
    }

    /// Bring a newly made sound to the usual loudness and keep it under `name`.
    #[allow(clippy::float_arithmetic, reason = "loudness, not time")]
    pub fn keep_made_sound(
        &self,
        made: &Path,
        name: &str,
        tie: Tie,
    ) -> Result<SoundCard, MusicError> {
        let unreadable = || MusicError::Unreadable(name.to_owned());
        let heard = self.hear_file(made).ok_or_else(unreadable)?;
        let wanted = if tie == Tie::Moment { EVENT_DB } else { AIR_DB };
        let gain = (wanted - heard.loud_tenths as f32 / 10.0).clamp(-MOST_GAIN_DB, MOST_GAIN_DB);
        let out = quiet_command(&self.places().ffmpeg)
            .args([
                "-v",
                "error",
                "-nostdin",
                "-protocol_whitelist",
                "file",
                "-i",
            ])
            .arg(made)
            .args(["-map", "0:a:0", "-af"])
            .arg(format!(
                "volume={gain:.1}dB,alimiter=limit=0.84:level=0:latency=1"
            ))
            .args([
                "-ar", "48000", "-ac", "2", "-c:a", "flac", "-f", "flac", "-",
            ])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .map_err(|_| unreadable())?;
        if !out.status.success() || out.stdout.is_empty() {
            return Err(unreadable());
        }
        let name = store_in_library(&self.places().sounds, &format!("{name}.flac"), &out.stdout)?;
        self.sound(&name)
    }
}

/// The film as it is rendered, for finding what is on the screen when.
pub fn film_graph(session: &ProjectSession) -> Result<RenderGraph, String> {
    let (rate, size) = session.sequence_settings();
    RenderGraph::from_session(
        session,
        rate,
        OutputResolution {
            width: size.width,
            height: size.height,
        },
    )
    .map_err(|e| e.to_string())
}

/// What a sound at `at_ms` of the film belongs to, or `None` when the film
/// shows nothing there.
pub fn place_at(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    tie: Tie,
    at_ms: u32,
    length_ms: Option<u32>,
) -> Option<SoundPlace> {
    match tie {
        Tie::Moment => {
            shown(graph, at_ms).map(|(media_id, frame)| SoundPlace::Moment { media_id, frame })
        }
        Tie::Shot => shot_shown(graph, at_ms).map(|(media_id, from, to)| SoundPlace::Shot {
            media_id,
            from,
            to,
        }),
        Tie::Film => {
            shown(graph, at_ms)?;
            let music = music_span(graph, media);
            // Before the music begins there is a ready-made opening with a
            // sound of its own.
            let at = at_ms.max(music.start);
            Some(SoundPlace::Film {
                at_ms: at - music.start,
                length_ms: length_ms
                    .unwrap_or_else(|| music.end.saturating_sub(at))
                    .max(100),
            })
        }
    }
}

/// A number no sound of the film has.
pub fn next_sound_id(sounds: &[Sound]) -> u32 {
    sounds.iter().map(|s| s.id).max().map_or(1, |id| id + 1)
}

/// A sound of the library at a place of the film.
pub fn sound_from(
    card: &SoundCard,
    id: u32,
    name: &str,
    place: SoundPlace,
    db_tenths: i16,
) -> Sound {
    let moment = matches!(place, SoundPlace::Moment { .. });
    let (from, to) = if moment {
        (card.from_ms, card.to_ms.max(card.from_ms + 20))
    } else {
        (0, card.length_ms)
    };
    let to = to.min(card.length_ms);
    let length = to.saturating_sub(from);
    let name: String = name.trim().chars().take(80).collect();
    Sound {
        id,
        name: if name.is_empty() {
            sound_name(&card.file)
        } else {
            name
        },
        file_path: card.path.clone(),
        file_ms: card.length_ms,
        start_ms: from,
        length_ms: length,
        cue_ms: if moment {
            card.cue_ms.saturating_sub(from).min(length)
        } else {
            0
        },
        place,
        db_tenths: db_tenths.clamp(QUIETEST, LOUDEST),
        side: 0,
        fade_in_ms: if moment { card.rise_ms } else { 600 },
        fade_out_ms: if moment { card.fall_ms } else { 900 },
        duck_tenths: if moment { 30 } else { 0 },
        protected: false,
    }
}

/// `Prejazd auta (GPT).flac` is the sound `Prejazd auta`.
pub fn sound_name(file: &str) -> String {
    let stem = Path::new(file)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file);
    let name = stem.split(" (GPT)").next().unwrap_or(stem).trim();
    let short: String = name.chars().take(80).collect();
    if short.is_empty() {
        "zvuk".into()
    } else {
        short
    }
}

#[cfg(test)]
#[allow(clippy::float_arithmetic, reason = "test signals")]
mod tests {
    use super::*;

    /// Noise whose loudness follows `shape` over `seconds`.
    fn noise(seconds: f32, shape: impl Fn(f32) -> f32) -> Vec<f32> {
        let mut state = 7u32;
        (0..(seconds * RATE as f32) as usize)
            .map(|i| {
                state = state.wrapping_mul(1_103_515_245).wrapping_add(12_345);
                let value = (state >> 16) as f32 / 32768.0 - 1.0;
                value * shape(i as f32 / RATE as f32)
            })
            .collect()
    }

    #[test]
    fn the_middle_of_a_passing_car_is_found() {
        let car = noise(8.0, |t| 0.3 * (-(t - 5.0).powi(2) / 0.8).exp());
        let heard = hear(&car).unwrap();
        assert!(heard.cue_ms.abs_diff(5000) < 250, "{heard:?}");
        assert!((2500..3700).contains(&heard.from_ms), "{heard:?}");
        assert!((6300..7500).contains(&heard.to_ms), "{heard:?}");
        assert_eq!((heard.rise_ms, heard.fall_ms), (30, 250));
    }

    #[test]
    fn a_bang_begins_where_it_begins() {
        let bang = noise(6.0, |t| {
            let since = t - 2.0;
            if since < 0.0 {
                0.001
            } else {
                0.8 * (-since * 12.0).exp() + 0.02 * (-since).exp()
            }
        });
        let heard = hear(&bang).unwrap();
        assert!(heard.cue_ms.abs_diff(2000) <= 20, "{heard:?}");
        assert_eq!((heard.rise_ms, heard.fall_ms), (30, 250));
    }

    #[test]
    fn a_car_that_never_leaves_is_made_to_pass() {
        // Ever louder until the recording stops.
        let car = noise(4.0, |t| 0.05 + 0.04 * t);
        let heard = hear(&car).unwrap();
        assert!((2400..2700).contains(&heard.cue_ms), "{heard:?}");
        assert!((900..1200).contains(&heard.fall_ms), "{heard:?}");
    }

    #[test]
    fn silence_is_no_sound() {
        assert!(hear(&vec![0.0; RATE as usize]).is_none());
        assert!(hear(&[]).is_none());
    }

    #[test]
    fn sounds_get_a_plain_name() {
        assert_eq!(sound_name("Prejazd auta (GPT)-2.flac"), "Prejazd auta");
        assert_eq!(sound_name(".flac"), ".flac");
    }
}

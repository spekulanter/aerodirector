//! An algorithmic composer: from a seed, a tempo, a length and a mood it
//! writes a short instrumental with an arc (intro, build, peak, outro), so a
//! generated edit gets music without any model or network. The same inputs
//! always give the same score.

use crate::{Instrument, MAX_BPM, MAX_NOTES, MAX_SECONDS, MIN_BPM, Note, Score, Track};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mood {
    Epic,
    Calm,
    Warm,
    Dark,
    Bright,
}

impl Mood {
    pub const ALL: [Self; 5] = [Self::Epic, Self::Calm, Self::Warm, Self::Dark, Self::Bright];

    pub const fn name(self) -> &'static str {
        match self {
            Self::Epic => "epic",
            Self::Calm => "calm",
            Self::Warm => "warm",
            Self::Dark => "dark",
            Self::Bright => "bright",
        }
    }

    /// Semitone offsets of the seven scale degrees.
    const fn scale(self) -> [u8; 7] {
        match self {
            Self::Epic => [0, 2, 3, 5, 7, 8, 10],
            Self::Calm => [0, 2, 4, 6, 7, 9, 11],
            Self::Warm => [0, 2, 4, 5, 7, 9, 11],
            Self::Dark => [0, 1, 3, 5, 7, 8, 10],
            Self::Bright => [0, 2, 4, 5, 7, 9, 10],
        }
    }

    /// Four chords as scale degrees (0 = the first degree).
    const fn progression(self) -> [u8; 4] {
        match self {
            Self::Epic => [0, 5, 2, 6],
            Self::Calm => [0, 4, 5, 3],
            Self::Warm => [0, 5, 3, 4],
            Self::Dark => [0, 6, 5, 6],
            Self::Bright => [0, 6, 3, 4],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ComposeSpec {
    pub seed: u64,
    pub bpm: u32,
    /// Length of the picture the music is for; the piece runs a little longer
    /// and ends with the renderer's fade-out.
    pub seconds: u32,
    pub mood: Mood,
    /// Bar on which the music opens up; without it about two fifths in.
    pub peak_bar: Option<u32>,
}

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Part {
    Intro,
    Build,
    Peak,
    Outro,
}

/// MIDI pitch of scale degree `degree` (may exceed 6: it climbs an octave).
fn degree_pitch(root: u8, scale: &[u8; 7], degree: u32) -> u8 {
    let octave = degree / 7;
    let step = scale[(degree % 7) as usize];
    u8::try_from((u32::from(root) + octave * 12 + u32::from(step)).min(96)).unwrap_or(96)
}

pub fn compose(spec: &ComposeSpec) -> Score {
    let bpm = spec.bpm.clamp(MIN_BPM, MAX_BPM);
    let seconds = (spec.seconds + 2).min(MAX_SECONDS - 4);
    // One bar is eight eighth notes: 240 / bpm seconds.
    let bars = (seconds * bpm).div_ceil(240).max(4);
    let mut rng = Rng(spec.seed ^ 0xA5A5_5A5A_1234_4321);
    let scale = spec.mood.scale();
    let progression = spec.mood.progression();
    let root: u8 = 36 + u8::try_from(rng.below(7)).unwrap_or(0);
    let bass_pattern = rng.below(3);
    let melody_start = 7 + u32::try_from(rng.below(3)).unwrap_or(0);

    let peak = spec
        .peak_bar
        .unwrap_or((bars * 2).div_ceil(5))
        .clamp(1, bars - 1);
    let part = |bar: u32| {
        if bar >= peak {
            // The last third after the peak winds down.
            if (bar - peak) * 3 < (bars - peak) * 2 {
                Part::Peak
            } else {
                Part::Outro
            }
        } else if bar * 10 < peak * 3 {
            Part::Intro
        } else {
            Part::Build
        }
    };

    let (mut pad, mut bass, mut pluck, mut bell, mut lead) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut melody = melody_start;
    for bar in 0..bars {
        let start = bar * 8;
        let degree = u32::from(progression[(bar % 4) as usize]);
        let chord = [
            degree_pitch(root + 12, &scale, degree),
            degree_pitch(root + 12, &scale, degree + 2),
            degree_pitch(root + 12, &scale, degree + 4),
        ];
        let phase = part(bar);
        for pitch in chord {
            pad.push(Note {
                pitch,
                start,
                length: 8,
            });
        }
        if phase != Part::Intro {
            let low = degree_pitch(root, &scale, degree);
            let hits: &[(u32, u32)] = match bass_pattern {
                0 => &[(0, 4), (4, 4)],
                1 => &[(0, 3), (3, 2), (6, 2)],
                _ => &[(0, 2), (2, 2), (4, 2), (6, 2)],
            };
            let hits = if phase == Part::Outro {
                &[(0, 8)][..]
            } else {
                hits
            };
            for &(offset, length) in hits {
                bass.push(Note {
                    pitch: low,
                    start: start + offset,
                    length,
                });
            }
        }
        if matches!(phase, Part::Build | Part::Peak) {
            let climb = if phase == Part::Peak { 7 } else { 0 };
            for step in 0..8u32 {
                let tone = [0u32, 1, 2, 1][(step % 4) as usize];
                pluck.push(Note {
                    pitch: degree_pitch(root + 12, &scale, degree + climb + tone * 2),
                    start: start + step,
                    length: 1,
                });
            }
        }
        if phase == Part::Peak {
            bell.push(Note {
                pitch: degree_pitch(root + 24, &scale, degree + 4),
                start,
                length: 4,
            });
            if rng.below(2) == 0 {
                bell.push(Note {
                    pitch: degree_pitch(root + 24, &scale, degree + 2),
                    start: start + 4,
                    length: 4,
                });
            }
            let mut at = 0u32;
            while at < 8 {
                let length = if rng.below(3) == 0 { 4 } else { 2 };
                let step = rng.below(3);
                melody = match step {
                    0 => melody.saturating_sub(1).max(4),
                    1 => melody,
                    _ => (melody + 1).min(12),
                };
                lead.push(Note {
                    pitch: degree_pitch(root + 12, &scale, melody),
                    start: start + at,
                    length: length.min(8 - at),
                });
                at += length;
            }
        }
    }

    let mut tracks = vec![Track {
        instrument: Instrument::Pad,
        level: 55,
        notes: pad,
    }];
    for (instrument, level, notes) in [
        (Instrument::Bass, 62, bass),
        (Instrument::Pluck, 38, pluck),
        (Instrument::Bell, 34, bell),
        (Instrument::Lead, 42, lead),
    ] {
        if !notes.is_empty() {
            tracks.push(Track {
                instrument,
                level,
                notes,
            });
        }
    }
    let total: usize = tracks.iter().map(|t| t.notes.len()).sum();
    debug_assert!(total <= MAX_NOTES);
    Score { bpm, tracks }
}

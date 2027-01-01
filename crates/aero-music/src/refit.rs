//! Makes a track as long as the film without changing how it sounds: whole bars
//! are played again or left out, at places where the music goes on as if it had
//! been written so. The end of the track stays the end of the film, and what
//! was heard under a shot stays under it as well as bars allow.
//!
//! Every moment of the film, one bar long, plays one bar of the track. Going on
//! to the next bar costs nothing, a jump costs more the less the two places
//! sound alike, and being far from where the music was costs a little in every
//! bar. The cheapest way through is found by dynamic programming.

use crate::beats::{BEAT_SAMPLE_RATE, Rhythm};
use rustfft::{FftPlanner, num_complex::Complex};
use serde::{Deserialize, Serialize};

const WINDOW: usize = 4096;
const NOTES: usize = 12;
const BANDS: usize = 10;
/// Notes of both halves of a bar, its tone and how loud it is.
const FEATURES: usize = 2 * NOTES + BANDS + 1;
/// Music without beats is thought of in pieces this long.
const STILL_BAR_MS: u32 = 2_000;

/// What the bars of a track sound like.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bars {
    /// Where each begins. The last ones may be the sound dying away.
    pub at_ms: Vec<u32>,
    /// Where the track is silent for good.
    pub end_ms: u32,
    /// False for music without beats.
    pub beats: bool,
    sound: Vec<Vec<u8>>,
}

/// From here on this place of the track is heard.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Piece {
    /// Counted from where the music begins.
    pub at_ms: u32,
    pub start_ms: u32,
    pub blend_ms: u32,
}

/// What was heard from `at_ms` on for `long_ms`, in the film as it is now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Home {
    pub at_ms: u32,
    pub long_ms: u32,
    /// Place in the track.
    pub track_ms: u32,
}

/// How a film wants a track.
#[derive(Clone, Copy, Debug)]
pub struct Want<'a> {
    /// Where in the track the film begins.
    pub start_ms: u32,
    pub long_ms: u32,
    /// The film ends with the end of the track; otherwise it may fade out
    /// anywhere.
    pub ends: bool,
    /// In the order of the film.
    pub homes: &'a [Home],
}

impl Bars {
    /// Listen to mono samples at [`BEAT_SAMPLE_RATE`]. `None` for silence and
    /// for what is shorter than a few bars.
    pub fn listen(samples: &[f32], rhythm: Option<&Rhythm>) -> Option<Self> {
        let end_ms = audible(samples)?;
        let mut at_ms: Vec<u32> = match rhythm {
            Some(r) => r
                .beats_ms
                .iter()
                .enumerate()
                .filter(|(i, _)| r.is_bar(*i))
                .map(|(_, ms)| *ms)
                .collect(),
            None => (0..end_ms / STILL_BAR_MS)
                .map(|i| i * STILL_BAR_MS)
                .collect(),
        };
        at_ms.retain(|ms| *ms + 100 < end_ms);
        let usual = usual_bar(&at_ms)?;
        // The sound that dies away after the last bar is part of the music.
        while let Some(next) = at_ms.last().map(|last| last + usual)
            && next + usual / 4 < end_ms
        {
            at_ms.push(next);
        }
        if at_ms.len() < 4 {
            return None;
        }
        let ends = at_ms.iter().skip(1).copied().chain([end_ms]);
        let fft = FftPlanner::<f32>::new().plan_fft_forward(WINDOW);
        let hann: Vec<f32> = (0..WINDOW)
            .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / WINDOW as f32).cos())
            .collect();
        let sound = at_ms
            .iter()
            .zip(ends)
            .map(|(from, to)| heard(samples, *from, to, fft.as_ref(), &hann))
            .collect();
        Some(Bars {
            at_ms,
            end_ms,
            beats: rhythm.is_some(),
            sound,
        })
    }

    /// How differently two bars sound, 0 to about 1.
    fn apart(&self, a: usize, b: usize) -> f32 {
        let (a, b) = (&self.sound[a], &self.sound[b]);
        let notes = |half: usize| {
            let (x, y) = (&a[half * NOTES..][..NOTES], &b[half * NOTES..][..NOTES]);
            let dot = |x: &[u8], y: &[u8]| -> f32 {
                x.iter()
                    .zip(y)
                    .map(|(p, q)| f32::from(*p) * f32::from(*q))
                    .sum()
            };
            1.0 - dot(x, y) / (dot(x, x) * dot(y, y)).sqrt().max(1.0)
        };
        let tone: f32 = a[2 * NOTES..]
            .iter()
            .zip(&b[2 * NOTES..])
            .map(|(p, q)| f32::from(p.abs_diff(*q)))
            .sum::<f32>()
            / (255.0 * (BANDS + 1) as f32);
        (notes(0) + notes(1)) * 1.1 + tone * 2.5
    }

    /// What it costs to play bar `to` after bar `from`, as people hear it.
    fn jump(&self, from: usize, to: usize) -> f32 {
        // What follows is compared with what would have followed, and what came
        // before with what comes before the other place.
        let after = self.apart((from + 1).min(self.at_ms.len() - 1), to);
        // The very beginning is known as a beginning.
        let before = to.checked_sub(1).map_or(1.8, |b| self.apart(from, b));
        let by = (from + 1).abs_diff(to);
        // Most music is built of four bars.
        let phrase = match by % 4 {
            0 => 0.0,
            2 => 0.25,
            _ => 0.55,
        };
        // Music that has died away must not start again.
        let over = if from >= self.finale() { 6.0 } else { 0.0 };
        0.8 + 2.8 * after + 1.1 * before + phrase + over
    }

    /// The first bar of the ending: from there on it only gets quieter, or is
    /// over in a moment.
    fn finale(&self) -> usize {
        let loud = |i: usize| self.sound[i][FEATURES - 1];
        let count = self.at_ms.len();
        let mut usual: Vec<u8> = (0..count).map(loud).collect();
        usual.sort_unstable();
        let quiet = usual[count / 2].saturating_sub(18);
        let fading = (0..count).rev().take_while(|i| loud(*i) < quiet).count();
        count - fading.max(2)
    }

    /// Where the track is played from, so that it lasts as long as the film.
    /// The first piece begins with the film.
    pub fn refit(&self, want: &Want) -> Option<Vec<Piece>> {
        let bar = usual_bar(&self.at_ms)?;
        let count = self.at_ms.len();
        let first = self
            .at_ms
            .iter()
            .position(|at| *at + bar / 16 >= want.start_ms)?;
        let lead = self.at_ms[first].saturating_sub(want.start_ms);
        let begin = |start_ms| Piece {
            at_ms: 0,
            start_ms,
            blend_ms: 0,
        };
        let left = want.long_ms.saturating_sub(lead);
        let slots = left.div_ceil(bar) as usize;
        if slots < 2 {
            return Some(vec![begin(want.start_ms)]);
        }
        let jumps: Vec<f32> = (0..count * count)
            .map(|i| {
                let (from, to) = (i / count, i % count);
                if (from + 1).abs_diff(to) < 2 {
                    f32::INFINITY
                } else {
                    self.jump(from, to)
                }
            })
            .collect();
        let time = |slot: usize| lead + slot as u32 * bar;
        // Where the music was when the film had another length.
        let wanted = |slot: usize| {
            let at = time(slot) + bar / 8;
            let home = want
                .homes
                .iter()
                .find(|h| at >= h.at_ms && at < h.at_ms + h.long_ms)?;
            Some(i64::from(home.track_ms) + i64::from(time(slot)) - i64::from(home.at_ms))
        };
        // Under a new shot nothing is used up that belongs to the next ones,
        // such as the high point.
        let later = |slot: usize| {
            let at = time(slot) + bar / 8;
            let next = want.homes.iter().find(|h| h.at_ms > at)?;
            Some(next.track_ms)
        };
        let away = |slot: usize, play: usize| match wanted(slot) {
            Some(to) => {
                let off = (i64::from(self.at_ms[play]) - to).unsigned_abs() as f32 / bar as f32;
                0.16 * (off - 0.5).clamp(0.0, 6.0)
            }
            None if later(slot).is_some_and(|ms| self.at_ms[play] + bar / 4 >= ms) => 0.7,
            None => 0.0,
        };
        // A film that lost or got its first shots may begin somewhere else.
        let mut cost: Vec<f32> = (0..count)
            .map(|play| {
                let moved = if play == first {
                    0.0
                } else if self.at_ms[play] >= lead {
                    1.0
                } else {
                    f32::INFINITY
                };
                moved + away(0, play)
            })
            .collect();
        let mut from = vec![vec![usize::MAX; count]];
        for slot in 1..slots {
            // A jump right at the end would be heard as a mistake.
            let late = if slot + 2 >= slots { 0.9 } else { 0.0 };
            let mut next = vec![f32::INFINITY; count];
            let mut came = vec![usize::MAX; count];
            for play in 0..count {
                let mut best = (f32::INFINITY, usize::MAX);
                for (before, sum) in cost.iter().enumerate() {
                    if !sum.is_finite() {
                        continue;
                    }
                    let step = if before + 1 == play {
                        0.0
                    } else {
                        jumps[before * count + play] + late
                    };
                    if sum + step < best.0 {
                        best = (sum + step, before);
                    }
                }
                next[play] = best.0 + away(slot, play);
                came[play] = best.1;
            }
            cost = next;
            from.push(came);
        }
        // How well the film ends when it ends in this bar.
        let rest = i64::from(want.long_ms) - i64::from(time(slots - 1));
        let ending = |play: usize| {
            let sound = i64::from(self.end_ms) - i64::from(self.at_ms[play]);
            let over = (sound - rest) as f32 / bar as f32;
            if over < 0.0 {
                // Silence under the last pictures.
                -over * 1.3
            } else {
                // Without its last chord a film does not sound finished.
                let (each, most) = if want.ends { (1.3, 4.0) } else { (0.3, 0.5) };
                (over * each).min(most)
            }
        };
        let mut play = (0..count)
            .min_by(|a, b| (cost[*a] + ending(*a)).total_cmp(&(cost[*b] + ending(*b))))?;
        if !cost[play].is_finite() {
            return None;
        }
        let mut way = vec![play];
        for came in from.iter().skip(1).rev() {
            play = came[play];
            way.push(play);
        }
        way.reverse();
        // Real bars are not all equally long, so the times are counted again.
        let start = if way[0] == first {
            want.start_ms
        } else {
            self.at_ms[way[0]] - lead
        };
        let mut pieces = vec![begin(start)];
        for pair in way.windows(2) {
            let (before, play) = (pair[0], pair[1]);
            if before + 1 == play {
                continue;
            }
            let last = pieces[pieces.len() - 1];
            let over = self
                .at_ms
                .get(before + 1)
                .copied()
                .unwrap_or(self.at_ms[before] + bar);
            pieces.push(Piece {
                at_ms: last.at_ms + over.saturating_sub(last.start_ms),
                start_ms: self.at_ms[play],
                blend_ms: self.blend(before, play, bar),
            });
        }
        Some(pieces)
    }

    /// How long both places are heard together: a moment on a beat, longer in
    /// soft music.
    fn blend(&self, from: usize, to: usize, bar: u32) -> u32 {
        if !self.beats {
            return bar / 2;
        }
        let loud = self.sound[from][FEATURES - 1].min(self.sound[to][FEATURES - 1]);
        if loud > 120 { 70 } else { (bar / 8).min(260) }
    }
}

/// The middle length of a bar.
fn usual_bar(at_ms: &[u32]) -> Option<u32> {
    let mut long: Vec<u32> = at_ms.windows(2).map(|w| w[1] - w[0]).collect();
    long.sort_unstable();
    long.get(long.len() / 2).copied().filter(|ms| *ms >= 400)
}

fn level(samples: &[f32]) -> f32 {
    (samples.iter().map(|v| v * v).sum::<f32>() / samples.len().max(1) as f32).sqrt()
}

/// The last moment that is heard.
fn audible(samples: &[f32]) -> Option<u32> {
    let step = BEAT_SAMPLE_RATE as usize / 20;
    let levels: Vec<f32> = samples.chunks(step).map(level).collect();
    let most = levels.iter().copied().fold(0.0, f32::max);
    if most < 1e-4 {
        return None;
    }
    let last = levels.iter().rposition(|l| *l > most / 60.0)?;
    u32::try_from((last + 1) * 50).ok()
}

/// The notes of both halves, the tone and the loudness of a stretch.
fn heard(
    samples: &[f32],
    from_ms: u32,
    to_ms: u32,
    fft: &dyn rustfft::Fft<f32>,
    hann: &[f32],
) -> Vec<u8> {
    let at = |ms: u32| {
        ((u64::from(ms) * u64::from(BEAT_SAMPLE_RATE) / 1000) as usize).min(samples.len())
    };
    let (from, to) = (at(from_ms), at(to_ms));
    let middle = from.midpoint(to);
    let mut notes = [[0f32; NOTES]; 2];
    let mut bands = [0f32; BANDS];
    let mut windows = 0f32;
    let mut buffer = vec![Complex::default(); WINDOW];
    let mut start = from;
    while start < to {
        for (i, slot) in buffer.iter_mut().enumerate() {
            let v = samples.get(start + i).copied().unwrap_or(0.0);
            *slot = Complex::new(v * hann[i], 0.0);
        }
        fft.process(&mut buffer);
        let half = usize::from(start >= middle);
        for (bin, value) in buffer.iter().enumerate().take(WINDOW / 2).skip(8) {
            let hz = bin as f32 * BEAT_SAMPLE_RATE as f32 / WINDOW as f32;
            let strong = value.norm();
            if (80.0..=2500.0).contains(&hz) {
                let note = (12.0 * (hz / 440.0).log2()).round() as i32;
                notes[half][note.rem_euclid(NOTES as i32) as usize] += strong;
            }
            // Evenly spaced by ear from 43 Hz to 10 kHz.
            let band = ((hz / 43.0).log2() / 7.9 * BANDS as f32) as usize;
            bands[band.min(BANDS - 1)] += strong;
        }
        windows += 1.0;
        start += WINDOW / 2;
    }
    let mut out = Vec::with_capacity(FEATURES);
    for half in &notes {
        let most = half.iter().copied().fold(1e-6, f32::max);
        out.extend(half.iter().map(|v| (v / most * 255.0) as u8));
    }
    let scaled = |v: f32| ((1.0 + v).ln() * 40.0).clamp(0.0, 255.0) as u8;
    out.extend(bands.iter().map(|v| scaled(v / windows.max(1.0))));
    out.push(scaled(level(&samples[from..to]) * 400.0));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Eight bars of two seconds, each pair with its own chord, and a tail.
    fn song(chords: &[f32]) -> (Vec<f32>, Rhythm) {
        let rate = BEAT_SAMPLE_RATE as f32;
        let bars = chords.len();
        let samples: Vec<f32> = (0..(bars * 2 + 1) * BEAT_SAMPLE_RATE as usize)
            .map(|i| {
                let t = i as f32 / rate;
                let bar = ((t / 2.0) as usize).min(bars - 1);
                let dying = (1.0 - (t - bars as f32 * 2.0).max(0.0)).max(0.0);
                let beat = (t * 2.0).fract();
                let hit = (-beat * 30.0).exp() * (t * 60.0 * std::f32::consts::TAU).sin();
                let hz = chords[bar];
                let tone = (t * hz * std::f32::consts::TAU).sin()
                    + (t * hz * 1.5 * std::f32::consts::TAU).sin();
                (0.3 * hit + 0.12 * tone) * dying
            })
            .collect();
        let beats_ms: Vec<u32> = (0..bars as u32 * 4).map(|i| i * 500).collect();
        let rhythm = Rhythm {
            bpm_x100: 12_000,
            first_bar: 0,
            energy: vec![1000; beats_ms.len()],
            beats_ms,
            peak_ms: 0,
            length_ms: (bars as u32 * 2 + 1) * 1000,
        };
        (samples, rhythm)
    }

    const A: f32 = 220.0;
    const B: f32 = 293.7;
    const C: f32 = 349.2;

    fn bars(chords: &[f32]) -> Bars {
        let (samples, rhythm) = song(chords);
        Bars::listen(&samples, Some(&rhythm)).expect("music")
    }

    /// Chord heard at each bar of the film.
    fn played(chords: &[f32], pieces: &[Piece], long_ms: u32) -> Vec<f32> {
        (0..long_ms / 2000)
            .map(|i| {
                let at = i * 2000 + 1000;
                let p = pieces.iter().rev().find(|p| p.at_ms <= at).expect("piece");
                chords[((p.start_ms + at - p.at_ms) / 2000) as usize]
            })
            .collect()
    }

    fn ends_with_the_track(bars: &Bars, pieces: &[Piece], long_ms: u32) -> bool {
        let last = pieces[pieces.len() - 1];
        (last.start_ms + long_ms - last.at_ms).abs_diff(bars.end_ms) <= 1100
    }

    #[test]
    fn a_track_that_fits_is_left_alone() {
        let bars = bars(&[A, A, B, B, A, A, B, C]);
        let want = Want {
            start_ms: 0,
            long_ms: 17_000,
            ends: true,
            homes: &[],
        };
        assert_eq!(bars.refit(&want).expect("fits").len(), 1);
    }

    #[test]
    fn a_longer_film_hears_bars_again_where_they_sound_alike() {
        let chords = [A, B, C, B, A, B, C, B, A, B, C, A];
        let bars = bars(&chords);
        let long_ms = 24_000 + 8_000 + 1_000;
        let pieces = bars
            .refit(&Want {
                start_ms: 0,
                long_ms,
                ends: true,
                homes: &[],
            })
            .expect("fits");
        assert_eq!(pieces.len(), 2, "{pieces:?}");
        assert_eq!(pieces[1].at_ms - pieces[1].start_ms, 8_000);
        assert!(ends_with_the_track(&bars, &pieces, long_ms));
        // Nobody hears that something was added.
        let heard = played(&chords, &pieces, 32_000);
        for (i, pair) in heard.windows(2).enumerate() {
            let known = chords.windows(2).any(|w| w == pair);
            assert!(known, "{pair:?} at bar {i} of {heard:?}");
        }
    }

    #[test]
    fn a_shorter_film_keeps_its_ending() {
        let chords = [A, B, C, B, A, B, C, B, A, B, C, A];
        let bars = bars(&chords);
        let long_ms = 24_000 - 8_000 + 1_000;
        let pieces = bars
            .refit(&Want {
                start_ms: 0,
                long_ms,
                ends: true,
                homes: &[],
            })
            .expect("fits");
        assert_eq!(pieces.len(), 2, "{pieces:?}");
        assert!(ends_with_the_track(&bars, &pieces, long_ms));
    }

    #[test]
    fn what_was_heard_under_a_shot_stays_there() {
        // A shot of eight seconds came in after the first eight.
        let chords = [A; 16];
        let bars = bars(&chords);
        let homes = [
            Home {
                at_ms: 0,
                long_ms: 8_000,
                track_ms: 0,
            },
            Home {
                at_ms: 16_000,
                long_ms: 25_000,
                track_ms: 8_000,
            },
        ];
        let want = Want {
            start_ms: 0,
            long_ms: 41_000,
            ends: true,
            homes: &homes,
        };
        let pieces = bars.refit(&want).expect("fits");
        let at = |ms: u32| {
            let p = pieces.iter().rev().find(|p| p.at_ms <= ms).expect("piece");
            p.start_ms + ms - p.at_ms
        };
        assert_eq!(at(4_000), 4_000, "{pieces:?}");
        assert_eq!(at(20_000), 12_000, "{pieces:?}");
        assert_eq!(at(39_000), 31_000, "{pieces:?}");
    }

    #[test]
    fn a_new_shot_does_not_use_up_the_high_point() {
        // The last four bars are the strong ones; the new shot comes before them.
        let chords = [A, B, C, B, A, B, C, B, 440.0, 587.3, 698.5, 587.3];
        let bars = bars(&chords);
        let home = |at_ms, long_ms, track_ms| Home {
            at_ms,
            long_ms,
            track_ms,
        };
        let want = Want {
            start_ms: 0,
            long_ms: 33_000,
            ends: true,
            homes: &[home(0, 16_000, 0), home(24_000, 9_000, 16_000)],
        };
        let pieces = bars.refit(&want).expect("fits");
        let heard = played(&chords, &pieces, 32_000);
        assert_eq!(
            heard.iter().filter(|hz| **hz > 400.0).count(),
            4,
            "{heard:?}"
        );
    }

    #[test]
    fn a_film_without_its_first_shot_begins_later_in_the_track() {
        let bars = bars(&[A, B, C, B, A, B, C, B, A, B, C, A]);
        let homes = [Home {
            at_ms: 0,
            long_ms: 17_000,
            track_ms: 8_000,
        }];
        let want = Want {
            start_ms: 0,
            long_ms: 17_000,
            ends: true,
            homes: &homes,
        };
        let pieces = bars.refit(&want).expect("fits");
        assert_eq!(pieces.len(), 1, "{pieces:?}");
        assert_eq!(pieces[0].start_ms, 8_000);
    }

    #[test]
    fn music_without_beats_and_much_longer_films_work_too() {
        let (samples, _) = song(&[A, A, B, B, A, A, B, B]);
        let bars = Bars::listen(&samples, None).expect("sound");
        assert!(!bars.beats);
        let long_ms = 120_000;
        let want = Want {
            start_ms: 500,
            long_ms,
            ends: true,
            homes: &[],
        };
        let pieces = bars.refit(&want).expect("fits");
        assert!(pieces.len() > 5);
        for (i, p) in pieces.iter().enumerate() {
            let end = pieces.get(i + 1).map_or(long_ms, |n| n.at_ms);
            assert!(end > p.at_ms);
            assert!(
                p.start_ms + end - p.at_ms <= bars.end_ms + 1_500,
                "{pieces:?}"
            );
        }
        assert!(Bars::listen(&[0.0; 200_000], None).is_none());
    }
}

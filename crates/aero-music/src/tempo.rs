//! A tempo that suits a film which is cut already.

/// How far `ms` is from the nearest of the lines that come every `beats`
/// beats, in milliseconds.
fn off(ms: u32, bpm: u32, beats: u64) -> u64 {
    let long = 60_000 * beats;
    let phase = u64::from(ms) * u64::from(bpm) % long;
    phase.min(long - phase) / u64::from(bpm.max(1))
}

/// The tempo between `range` in beats per minute whose beats fall on most of the
/// cuts and whose bar on the high point, all in milliseconds of the music. A
/// film that was cut to a beat gets that beat again; of several that are about
/// as good the number picks one, so that the next track has another.
pub fn tempo_for(range: (u32, u32), cuts: &[u32], peak: Option<u32>, seed: u64) -> u32 {
    let mut all: Vec<(u64, u32)> = (range.0.max(1)..=range.1.max(range.0).max(1))
        .map(|bpm| {
            let sum: u64 = cuts.iter().map(|ms| off(*ms, bpm, 1)).sum();
            let mean = sum / cuts.len().max(1) as u64;
            // The cut of the high point can still move by so much.
            let high = peak.map_or(0, |ms| off(ms, bpm, 4).saturating_sub(200));
            (mean + high * 2, bpm)
        })
        .collect();
    if !cuts.is_empty() || peak.is_some() {
        all.sort_unstable();
        all.truncate(all.len().div_ceil(4));
        let good = all[0].0 * 3 / 2 + 30;
        all.retain(|(far, _)| *far <= good);
    }
    let pick = usize::try_from(seed % all.len() as u64).unwrap_or(0);
    all[pick].1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_beats_fall_on_the_cuts() {
        // Cuts on the beats of 96 a minute, the high point on a bar.
        let cuts: Vec<u32> = [4, 8, 14, 20, 22, 24, 30, 36]
            .iter()
            .map(|beat| beat * 60_000 / 96)
            .collect();
        let peak = Some(32 * 60_000 / 96);
        for n in 0..9 {
            assert_eq!(tempo_for((84, 110), &cuts, peak, n), 96);
        }
        // Cuts without a rhythm leave a choice.
        let loose = [3_100, 7_800, 9_950, 16_020, 21_700, 27_400, 33_333];
        let found: std::collections::BTreeSet<u32> = (0..9)
            .map(|n| tempo_for((84, 110), &loose, None, n))
            .collect();
        assert!(found.len() > 1, "{found:?}");
    }

    #[test]
    fn without_a_film_every_tempo_has_its_turn() {
        let found: std::collections::BTreeSet<u32> =
            (0..40).map(|n| tempo_for((70, 90), &[], None, n)).collect();
        assert_eq!(found.len(), 21);
        assert_eq!(tempo_for((80, 80), &[1_000], Some(5_000), 9), 80);
    }
}

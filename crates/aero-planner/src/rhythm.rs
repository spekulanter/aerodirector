//! How long the shots of an act are. Equal shots tire the eye, so lengths come
//! in phrases like music does: a long look, a few short ones, a rest. Before
//! the high point the cuts come faster and faster, on it the best shot stays.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Rhythm {
    /// By the place of the act in the film.
    #[default]
    Auto,
    /// Lengths straight from `beats`, for films that hit bar after bar.
    Steady,
    /// Settles into a place: a long first shot, then a shorter one.
    Open,
    /// Long and short take turns.
    Breathe,
    /// Shorter and shorter towards what comes next.
    Build,
    /// The first shot stays, then a run of short ones.
    Burst,
    /// Lets go: the last shot is the longest.
    Close,
}

impl Rhythm {
    /// What `Auto` means for act `index` of `count`; `peak` is the act with the
    /// high point.
    pub(crate) fn of(self, index: usize, count: usize, peak: Option<usize>) -> Self {
        match self {
            Self::Auto if Some(index) == peak => Self::Burst,
            Self::Auto if index == 0 => Self::Open,
            Self::Auto if index + 1 == count => Self::Close,
            Self::Auto if Some(index + 1) == peak => Self::Build,
            Self::Auto => Self::Breathe,
            other => other,
        }
    }
}

/// Phrases for calm, usual and fast films, in beats.
type Phrases = [&'static [&'static [usize]]; 3];

const OPEN: Phrases = [
    &[&[12, 4, 8], &[8, 4, 12], &[16, 4, 4], &[8, 6, 10], &[8, 4]],
    &[&[8, 4], &[8, 2, 2, 4], &[6, 2, 4]],
    &[&[4, 2, 2], &[4, 1, 1, 2]],
];
const BREATHE: Phrases = [
    &[
        &[12, 4, 8],
        &[4, 4, 12, 4],
        &[8, 4, 4, 16],
        &[6, 6, 12],
        &[16, 4, 4],
        &[4, 8],
    ],
    &[
        &[8, 2, 2, 4],
        &[4, 2, 2, 8],
        &[2, 2, 2, 2, 8],
        &[6, 2, 4, 4],
        &[4, 4, 2, 6],
    ],
    &[
        &[4, 1, 1, 2],
        &[2, 1, 1, 4],
        &[1, 1, 1, 1, 4],
        &[2, 2, 4],
        &[2, 4, 2],
    ],
];
const BURST: Phrases = [
    &[&[16, 4, 4, 8], &[12, 4, 4, 4, 8], &[12, 4, 8], &[12, 4]],
    &[
        &[8, 2, 2, 2, 2],
        &[8, 2, 2, 4],
        &[6, 2, 2, 2, 4],
        &[4, 2, 2, 8],
    ],
    &[
        &[4, 1, 1, 1, 1],
        &[4, 1, 1, 2],
        &[2, 1, 1, 4],
        &[4, 2, 1, 1],
    ],
];
const CLOSE: Phrases = [
    &[&[4, 4, 16], &[8, 16], &[6, 12], &[12]],
    &[&[2, 2, 8], &[4, 8], &[4, 2, 10], &[8]],
    &[&[2, 2, 8], &[1, 1, 2, 8], &[2, 6]],
];
/// From the slowest to the fastest cut; an act takes as many from the end as
/// it has room for.
const BUILD: [&[usize]; 3] = [
    &[16, 12, 8, 8, 6, 4, 4, 2, 2, 2],
    &[12, 8, 6, 4, 4, 2, 2, 2, 2],
    &[8, 4, 4, 2, 2, 1, 1, 1, 1],
];

/// Which phrases suit an act with these lengths, and how many times longer
/// than usual they are.
fn kind(beats: &[u32]) -> (usize, usize) {
    let sum: u32 = beats.iter().sum();
    let mean_tenths = sum * 10 / u32::try_from(beats.len().max(1)).unwrap_or(1);
    match mean_tenths {
        ..25 => (2, 1),
        25..55 => (1, 1),
        55..125 => (0, 1),
        _ => (0, 2),
    }
}

/// The shortest and the longest shot of an act with these lengths, in
/// milliseconds. Only the last picture of a film may stay longer.
pub(crate) fn bounds_ms(beats: &[u32]) -> (u64, u64) {
    match kind(beats) {
        // Wide land may be looked at for a long time.
        (0, 2) => (5000, 16_000),
        (0, _) => (1800, 9000),
        (1, _) => (900, 6500),
        _ => (450, 4500),
    }
}

/// Takes one of many and never the same twice in a row.
fn another(count: usize, last: Option<usize>, below: &mut impl FnMut(usize) -> usize) -> usize {
    match last {
        Some(last) if count > 1 => (last + 1 + below(count - 1)) % count,
        _ => below(count),
    }
}

/// Lengths in beats of an act that lasts `whole` beats, none shorter than
/// `least` and, where that is possible, none longer than `most`. `below(n)` is a number from 0 up to `n`, without `n`.
pub(crate) fn lengths(
    rhythm: Rhythm,
    beats: &[u32],
    whole: usize,
    (least, most): (usize, usize),
    below: &mut impl FnMut(usize) -> usize,
) -> Vec<usize> {
    if whole == 0 {
        return Vec::new();
    }
    if rhythm == Rhythm::Steady {
        let mut all = Vec::new();
        let mut left = whole;
        for beats in beats.iter().cycle() {
            let now = (*beats as usize).clamp(1, left);
            all.push(now);
            left -= now;
            if left == 0 {
                break;
            }
        }
        return all;
    }
    let (speed, times) = kind(beats);
    let phrases = match rhythm {
        Rhythm::Open => OPEN,
        Rhythm::Burst => BURST,
        Rhythm::Close => CLOSE,
        _ => BREATHE,
    }[speed];
    let mut all: Vec<usize> = Vec::new();
    if rhythm == Rhythm::Build {
        let steps = BUILD[speed];
        let mut left = whole;
        for step in steps.iter().rev().map(|s| s * times) {
            if step > left {
                break;
            }
            all.push(step);
            left -= step;
        }
        all.reverse();
        // More room than one run needs: it starts with calm phrases.
        let mut before = Vec::new();
        if left > all.first().map_or(0, |first| first / 2) {
            before = lengths(Rhythm::Breathe, beats, left, (least, most), below);
        } else if let Some(first) = all.first_mut() {
            *first += left;
        } else {
            all.push(left);
        }
        before.append(&mut all);
        all = before;
    } else if rhythm == Rhythm::Close {
        // The last phrase belongs to the end, whatever is before it is calm.
        let fitting: Vec<_> = phrases
            .iter()
            .filter(|p| p.iter().sum::<usize>() * times <= whole)
            .collect();
        if fitting.is_empty() {
            all.push(whole);
        } else {
            let end = fitting[below(fitting.len())];
            let long: usize = end.iter().sum::<usize>() * times;
            let left = whole - long;
            if left > long / 2 {
                all = lengths(Rhythm::Breathe, beats, left, (least, most), below);
            }
            all.extend(end.iter().map(|b| b * times));
            if left <= long / 2
                && let Some(last) = all.last_mut()
            {
                *last += left;
            }
            // Nothing before the end is longer than the end.
            let longest = (0..all.len()).max_by_key(|i| all[*i]).unwrap_or(0);
            let last = all.len() - 1;
            all.swap(longest, last);
        }
    } else {
        let mut left = whole;
        let mut last = None;
        let mut now = phrases;
        while left > 0 {
            let fitting: Vec<usize> = (0..now.len())
                .filter(|i| now[*i].iter().sum::<usize>() * times <= left)
                .collect();
            if fitting.is_empty() {
                break;
            }
            let seen = last.and_then(|l| fitting.iter().position(|i| *i == l));
            let index = fitting[another(fitting.len(), seen, below)];
            for b in now[index] {
                all.push(b * times);
                left -= b * times;
            }
            last = Some(index);
            if rhythm == Rhythm::Open {
                // Only the first phrase opens.
                now = BREATHE[speed];
                last = None;
            }
        }
        spread(&mut all, left);
    }
    at_least(&mut all, least);
    at_most(&mut all, (least, most), rhythm == Rhythm::Close);
    all
}

/// The shortest and the longest shot of runs taken from a model, in beats.
pub(crate) fn own_bounds(phrases: &[Vec<u32>]) -> (usize, usize) {
    let all = || phrases.iter().flatten().map(|b| *b as usize);
    (all().min().unwrap_or(1), all().max().unwrap_or(usize::MAX))
}

/// Lengths of an act of `whole` beats from runs that a model film has, so that
/// long and short follow each other as they do there.
pub(crate) fn own_lengths(
    phrases: &[Vec<u32>],
    whole: usize,
    (least, most): (usize, usize),
    below: &mut impl FnMut(usize) -> usize,
) -> Vec<usize> {
    let mut all: Vec<usize> = Vec::new();
    let mut left = whole;
    let mut last = None;
    while left > 0 && !phrases.is_empty() {
        let index = another(phrases.len(), last, below);
        last = Some(index);
        let mut fitted = false;
        for beats in &phrases[index] {
            let beats = *beats as usize;
            if beats > left {
                break;
            }
            all.push(beats);
            left -= beats;
            fitted = true;
        }
        if !fitted {
            break;
        }
    }
    spread(&mut all, left);
    at_least(&mut all, least);
    at_most(&mut all, (least, most), false);
    all
}

/// The same for exactly `count` shots.
pub(crate) fn own_for_shots(
    phrases: &[Vec<u32>],
    count: usize,
    below: &mut impl FnMut(usize) -> usize,
) -> Vec<usize> {
    let mut all = Vec::with_capacity(count);
    let mut last = None;
    while all.len() < count {
        let index = another(phrases.len(), last, below);
        last = Some(index);
        all.extend(phrases[index].iter().map(|b| *b as usize));
    }
    all.truncate(count);
    all
}

/// Beats that are left over make a shot of their own when there is none, and
/// the longest one longer otherwise.
fn spread(all: &mut Vec<usize>, left: usize) {
    if left == 0 {
        return;
    }
    let longest = all.iter().copied().max().unwrap_or(0);
    if longest == 0 || left > longest {
        all.push(left);
    } else if let Some(first) = all.iter_mut().find(|b| **b == longest) {
        *first += left;
    }
}

/// Shots too short to be seen join the one before them.
fn at_least(all: &mut Vec<usize>, least: usize) {
    let mut i = 0;
    while i < all.len() && all.len() > 1 {
        if all[i] >= least {
            i += 1;
            continue;
        }
        let short = all.remove(i);
        let into = i.saturating_sub(1);
        all[into] += short;
        i = into;
    }
}

/// Shots too long to stay interesting become a longer and a shorter one.
fn at_most(all: &mut Vec<usize>, (least, most): (usize, usize), keep_last: bool) {
    let mut i = 0;
    while i < all.len() {
        // Even numbers keep the cut on a strong beat.
        let first = (all[i] * 5 / 8).div_ceil(2) * 2;
        let end = keep_last && i + 1 == all.len();
        if all[i] <= most || end || first >= all[i] || all[i] - first < least.max(1) {
            i += 1;
            continue;
        }
        let second = all[i] - first;
        all[i] = first;
        all.insert(i + 1, second);
    }
}

/// Lengths for exactly `count` shots of an act, to be stretched later.
pub(crate) fn for_shots(
    rhythm: Rhythm,
    beats: &[u32],
    count: usize,
    below: &mut impl FnMut(usize) -> usize,
) -> Vec<usize> {
    let (speed, times) = kind(beats);
    let phrases = |table: Phrases, count: usize, below: &mut dyn FnMut(usize) -> usize| {
        let mut all = Vec::new();
        let mut last = None;
        while all.len() < count {
            let now = table[speed];
            let index = another(now.len(), last, &mut |n| below(n));
            all.extend(now[index].iter().map(|b| b * times));
            last = Some(index);
        }
        all.truncate(count);
        all
    };
    match rhythm {
        Rhythm::Steady => (0..count)
            .map(|i| beats[i % beats.len()] as usize)
            .collect(),
        Rhythm::Build => {
            let steps = BUILD[speed];
            let run = count.min(steps.len());
            let mut all = phrases(BREATHE, count - run, below);
            all.extend(steps[steps.len() - run..].iter().map(|b| b * times));
            all
        }
        Rhythm::Close => {
            let mut all = phrases(BREATHE, count, below);
            let longest = all.iter().copied().max().unwrap_or(8);
            if let Some(last) = all.last_mut() {
                *last = longest.max(8 * times);
            }
            all
        }
        Rhythm::Open => phrases(OPEN, count, below),
        Rhythm::Burst => phrases(BURST, count, below),
        _ => phrases(BREATHE, count, below),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A row of numbers that differ and are the same every time.
    fn dice() -> impl FnMut(usize) -> usize {
        let mut state = 7usize;
        move |n| {
            state = state.wrapping_mul(2_862_933_555).wrapping_add(17) % 1_000_003;
            state % n.max(1)
        }
    }

    const ALL: [Rhythm; 5] = [
        Rhythm::Open,
        Rhythm::Breathe,
        Rhythm::Build,
        Rhythm::Burst,
        Rhythm::Close,
    ];

    #[test]
    fn lengths_fill_the_act_exactly_and_are_never_too_short() {
        let mut below = dice();
        for rhythm in ALL {
            for beats in [&[8u32][..], &[4, 4, 8], &[2, 2], &[16]] {
                for whole in 1..90 {
                    for least in 1..4 {
                        let all = lengths(rhythm, beats, whole, (least, 99), &mut below);
                        assert_eq!(all.iter().sum::<usize>(), whole, "{rhythm:?} {beats:?}");
                        assert!(
                            all.len() == 1 || all.iter().all(|b| *b >= least),
                            "{rhythm:?} {beats:?} {whole}: {all:?}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn long_and_short_shots_take_turns() {
        let mut below = dice();
        for beats in [&[8u32][..], &[4], &[2]] {
            let all = lengths(Rhythm::Breathe, beats, 64, (1, 99), &mut below);
            let (short, long) = (all.iter().min().unwrap(), all.iter().max().unwrap());
            assert!(long >= &(short * 3), "{all:?}");
            assert!(!all.windows(5).any(|w| w.iter().all(|b| *b == w[0])));
        }
    }

    #[test]
    fn a_build_gets_faster_and_the_end_lets_go() {
        let mut below = dice();
        let build = lengths(Rhythm::Build, &[4], 28, (1, 99), &mut below);
        assert!(build.windows(2).all(|w| w[0] >= w[1]), "{build:?}");
        assert!(build.len() >= 6);
        for whole in 8..60 {
            let end = lengths(Rhythm::Close, &[8], whole, (1, 99), &mut below);
            assert_eq!(end.last(), end.iter().max(), "{end:?}");
        }
        let peak = lengths(Rhythm::Burst, &[4], 16, (1, 99), &mut below);
        assert!(peak[0] >= 4 && peak.len() >= 4, "{peak:?}");
    }

    #[test]
    fn no_shot_stays_until_it_bores() {
        let mut below = dice();
        for rhythm in ALL {
            for whole in 1..60 {
                let mut all = lengths(rhythm, &[8], whole, (2, 12), &mut below);
                assert_eq!(all.iter().sum::<usize>(), whole);
                if rhythm == Rhythm::Close {
                    all.pop();
                }
                assert!(all.iter().all(|b| *b <= 12), "{rhythm:?} {whole}: {all:?}");
            }
        }
    }

    #[test]
    fn runs_of_a_model_film_fill_an_act() {
        let mut below = dice();
        let phrases = vec![vec![20, 8, 14], vec![36], vec![6, 10, 10, 26]];
        assert_eq!(own_bounds(&phrases), (6, 36));
        for whole in 1..200 {
            let all = own_lengths(&phrases, whole, (6, 36), &mut below);
            assert_eq!(all.iter().sum::<usize>(), whole, "{all:?}");
            assert!(
                all.len() == 1 || all.iter().all(|b| (6..=41).contains(b)),
                "{all:?}"
            );
        }
        assert_eq!(own_for_shots(&phrases, 9, &mut below).len(), 9);
    }

    #[test]
    fn chosen_shots_get_one_length_each() {
        let mut below = dice();
        for rhythm in ALL.into_iter().chain([Rhythm::Steady]) {
            for count in 0..30 {
                assert_eq!(for_shots(rhythm, &[8, 4], count, &mut below).len(), count);
            }
        }
    }
}

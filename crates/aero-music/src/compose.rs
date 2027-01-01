//! The app's own composer: from a number, a tempo, a length and a mood it
//! writes an instrumental with a course (a quiet start, a build, a high point,
//! an end), so a film gets music without any model or network. The same order
//! always gives the same score; the next number gives other instruments, other
//! chords and another melody.

use crate::{Instrument, MAX_BPM, MAX_NOTES, MAX_SECONDS, MAX_TRACKS, MIN_BPM, Note, Score, Track};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mood {
    Epic,
    Calm,
    Warm,
    Dark,
    Bright,
}

/// Who plays, and how.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Band {
    /// Piano and a few strings.
    Piano,
    /// Electronic dance music with a steady kick.
    House,
    /// A flute, a harp and soft strings.
    Folk,
    /// A symphony orchestra with a choir.
    Orchestra,
    /// Electric piano, round bass and soft drums.
    Chill,
    /// Strummed guitars for the road.
    Guitar,
    /// Electronic music of the eighties.
    Synthwave,
    /// Long, airy sounds without a beat.
    Ambient,
    /// Big drums and a driving pattern.
    Drums,
}

/// How strong the music is from its start to its end.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Course {
    /// From a quiet start to the high point.
    #[default]
    Grows,
    Even,
    Strong,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ComposeSpec {
    pub seed: u64,
    pub bpm: u32,
    /// Length of the picture the music is for; the piece runs a little longer
    /// and ends with the renderer's fade-out.
    pub seconds: u32,
    pub mood: Mood,
    /// Bar on which the music opens up; without it about two fifths in.
    pub peak_bar: Option<u32>,
    /// Without it the number picks one that suits the mood and the tempo.
    pub band: Option<Band>,
    pub course: Course,
    /// Who has to play. The band keeps its way of playing, with these in place
    /// of its own instruments. Empty leaves it to the band.
    pub instruments: Vec<Instrument>,
    /// Whether there are drums; without it the band decides.
    pub drums: Option<bool>,
    /// Bars with which the picture turns to something else: another thought
    /// and other chords begin there.
    pub scenes: Vec<u32>,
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
            Self::Epic | Self::Dark => [0, 2, 3, 5, 7, 8, 10],
            Self::Calm | Self::Warm | Self::Bright => [0, 2, 4, 5, 7, 9, 11],
        }
    }

    /// Rows of four chords as scale degrees, 0 is the first one. The chord on
    /// the degree that sounds broken is in none of them.
    const fn rows(self) -> &'static [[i32; 4]] {
        match self {
            Self::Calm => &[
                [0, 3, 0, 4],
                [0, 2, 3, 0],
                [3, 0, 4, 5],
                [0, 5, 3, 0],
                [0, 4, 1, 3],
                [5, 3, 0, 4],
                [0, 1, 2, 3],
            ],
            Self::Warm => &[
                [0, 4, 5, 3],
                [0, 5, 3, 4],
                [5, 3, 0, 4],
                [0, 2, 5, 3],
                [3, 4, 2, 5],
                [0, 2, 3, 4],
                [1, 4, 0, 5],
            ],
            Self::Bright => &[
                [0, 3, 4, 3],
                [0, 4, 1, 3],
                [3, 4, 0, 5],
                [0, 3, 5, 4],
                [0, 4, 3, 4],
                [5, 4, 3, 4],
                [0, 2, 3, 4],
            ],
            Self::Epic => &[
                [0, 5, 2, 6],
                [0, 6, 5, 6],
                [0, 2, 6, 3],
                [5, 6, 0, 0],
                [0, 5, 3, 6],
                [0, 3, 5, 6],
                [5, 2, 6, 0],
            ],
            Self::Dark => &[
                [0, 5, 3, 4],
                [0, 0, 5, 6],
                [0, 3, 0, 4],
                [0, 4, 5, 3],
                [0, 6, 3, 5],
                [0, 5, 0, 4],
                [3, 0, 5, 4],
            ],
        }
    }

    /// Bands that suit it; neighbours are as different as they can be.
    const fn bands(self) -> &'static [Band] {
        match self {
            Self::Epic => &[
                Band::Orchestra,
                Band::Synthwave,
                Band::Drums,
                Band::Piano,
                Band::House,
            ],
            Self::Calm => &[
                Band::Piano,
                Band::Ambient,
                Band::Folk,
                Band::Chill,
                Band::Guitar,
                Band::Orchestra,
            ],
            Self::Warm => &[
                Band::Guitar,
                Band::Piano,
                Band::Chill,
                Band::Orchestra,
                Band::Folk,
                Band::House,
            ],
            Self::Dark => &[
                Band::Synthwave,
                Band::Orchestra,
                Band::Ambient,
                Band::Drums,
                Band::House,
                Band::Piano,
            ],
            Self::Bright => &[
                Band::House,
                Band::Guitar,
                Band::Folk,
                Band::Chill,
                Band::Drums,
                Band::Synthwave,
            ],
        }
    }
}

impl Band {
    /// Neighbours are as different as they can be, as they follow one another
    /// when nothing is chosen.
    pub const ALL: [Self; 9] = [
        Self::Guitar,
        Self::Orchestra,
        Self::House,
        Self::Piano,
        Self::Drums,
        Self::Chill,
        Self::Folk,
        Self::Synthwave,
        Self::Ambient,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Self::Piano => "piano",
            Self::House => "house",
            Self::Folk => "folk",
            Self::Orchestra => "orchestra",
            Self::Chill => "chill",
            Self::Guitar => "guitar",
            Self::Synthwave => "synthwave",
            Self::Ambient => "ambient",
            Self::Drums => "drums",
        }
    }

    /// The slowest and the fastest tempo it sounds well at.
    pub const fn tempo(self) -> (u32, u32) {
        match self {
            Self::Ambient => (60, 76),
            Self::Piano => (66, 88),
            Self::Orchestra => (74, 104),
            Self::Chill => (78, 94),
            Self::Folk => (76, 100),
            Self::Synthwave => (88, 112),
            Self::Drums => (92, 124),
            Self::Guitar => (92, 116),
            Self::House => (116, 128),
        }
    }

    /// Moods it can carry, its own one first.
    pub const fn moods(self) -> &'static [Mood] {
        match self {
            Self::Piano => &[Mood::Warm, Mood::Calm, Mood::Dark],
            Self::House => &[Mood::Bright, Mood::Warm, Mood::Dark],
            Self::Folk => &[Mood::Calm, Mood::Bright, Mood::Warm],
            Self::Orchestra => &[Mood::Epic, Mood::Warm, Mood::Dark],
            Self::Chill => &[Mood::Warm, Mood::Calm, Mood::Bright],
            Self::Guitar => &[Mood::Bright, Mood::Warm],
            Self::Synthwave => &[Mood::Dark, Mood::Epic],
            Self::Ambient => &[Mood::Calm, Mood::Dark],
            Self::Drums => &[Mood::Epic, Mood::Dark, Mood::Bright],
        }
    }

    /// The band for this number. The next number gives another one.
    pub fn pick(mood: Option<Mood>, bpm: Option<u32>, seed: u64) -> Self {
        let suits = mood.map_or(&Self::ALL[..], Mood::bands);
        let far = |band: &Self| {
            let (slow, fast) = band.tempo();
            bpm.map_or(0, |bpm| {
                bpm.saturating_sub(fast).max(slow.saturating_sub(bpm))
            })
        };
        let near: Vec<Self> = suits.iter().copied().filter(|b| far(b) <= 10).collect();
        if near.is_empty() {
            return suits.iter().copied().min_by_key(far).unwrap_or(Self::Piano);
        }
        near[usize::try_from(seed % near.len() as u64).unwrap_or(0)]
    }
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

    fn below(&mut self, n: u32) -> u32 {
        u32::try_from(self.next() % u64::from(n.max(1))).unwrap_or(0)
    }

    fn pick<T: Copy>(&mut self, from: &[T]) -> T {
        from[self.below(from.len() as u32) as usize]
    }
}

// Positions and lengths below are in sixteenth notes, 16 in a bar.

/// What one player does in a bar.
#[derive(Clone, Copy)]
enum Play {
    /// The chord held for the whole bar.
    Hold,
    /// The chord in a rhythm: position and length.
    Stab(&'static [(u32, u32)]),
    /// The chord across the strings: position, and whether upwards.
    Strum(&'static [(u32, bool)]),
    /// Single notes of the chord, one every so many sixteenths.
    Run(&'static [i32], u32),
    /// The lowest voice: position, length, and steps above the chord's root.
    Low(&'static [(u32, u32, i32)]),
    /// The melody.
    Tune,
    /// One long note a bar that sings against the melody.
    Answer,
    /// Drums as in a drum machine: x is loud, o softer, - very soft.
    Beat(&'static [(u8, &'static str)]),
}

#[derive(Clone, Copy)]
struct Layer {
    play: Play,
    instrument: Instrument,
    level: u8,
    /// The lowest note it may play.
    low: u8,
    /// Plays while the energy of the music is between these two.
    from: u8,
    to: u8,
}

const fn layer(play: Play, instrument: Instrument, level: u8, low: u8, from: u8) -> Layer {
    Layer {
        play,
        instrument,
        level,
        low,
        from,
        to: 4,
    }
}

const RUNS: [&[i32]; 8] = [
    &[0, 1, 2, 3, 2, 1, 2, 1],
    &[0, 2, 1, 2, 3, 2, 1, 2],
    &[0, 2, 3, 2, 4, 2, 3, 2],
    &[0, 3, 2, 1, 2, 3, 4, 3],
    &[0, 1, 2, 1, 3, 1, 2, 1],
    &[0, 2, 4, 5, 4, 2, 3, 1],
    &[0, 1, 3, 2, 4, 3, 2, 1],
    &[3, 2, 1, 0, 1, 2, 3, 2],
];
const PULSES: [&[i32]; 5] = [
    &[0, 3, 2, 0, 3, 2, 0, 3, 2, 0, 3, 2, 4, 3, 2, 1],
    &[0, 1, 2, 3, 0, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 4],
    &[0, 2, 3, 0, 2, 3, 0, 2, 4, 3, 2, 0, 2, 3, 2, 1],
    &[3, 0, 2, 0, 3, 0, 4, 0, 3, 0, 2, 0, 3, 0, 1, 0],
    &[0, 0, 3, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 2, 3, 2],
];
/// Short notes of strings that drive on.
const DRIVES: [&[i32]; 4] = [
    &[0, 0, 2, 0, 1, 0, 2, 0],
    &[0, 2, 0, 1, 0, 2, 0, 3],
    &[0, 0, 0, 1, 0, 0, 2, 1],
    &[2, 0, 1, 0, 2, 0, 3, 0],
];
const STRUMS: [&[(u32, bool)]; 4] = [
    &[
        (0, false),
        (4, false),
        (6, true),
        (10, true),
        (12, false),
        (14, true),
    ],
    &[
        (0, false),
        (3, false),
        (6, true),
        (8, false),
        (11, false),
        (14, true),
    ],
    &[
        (0, false),
        (4, false),
        (8, false),
        (10, true),
        (12, false),
        (14, true),
    ],
    &[(0, false), (6, true), (8, false), (14, true)],
];
const STABS: [&[(u32, u32)]; 5] = [
    &[(0, 5), (6, 6)],
    &[(0, 3), (3, 3), (10, 5)],
    &[(2, 4), (10, 4)],
    &[(0, 8), (7, 2), (10, 6)],
    &[(0, 2), (3, 2), (6, 2), (10, 2), (14, 2)],
];
const ROUND_BASS: [&[(u32, u32, i32)]; 5] = [
    &[(0, 6, 0), (6, 2, 0), (8, 8, 0)],
    &[(0, 7, 0), (10, 6, 4)],
    &[(0, 4, 0), (6, 4, 0), (12, 4, 4)],
    &[(0, 8, 0), (8, 6, 4), (14, 2, 7)],
    &[(0, 3, 0), (3, 3, 0), (8, 4, 0), (14, 2, 4)],
];
const LONG_BASS: [&[(u32, u32, i32)]; 3] = [
    &[(0, 16, 0)],
    &[(0, 12, 0), (12, 4, 4)],
    &[(0, 8, 0), (8, 8, 0)],
];
const OFF_BASS: [&[(u32, u32, i32)]; 3] = [
    &[(2, 2, 0), (6, 2, 0), (10, 2, 0), (14, 2, 0)],
    &[(2, 2, 0), (5, 2, 0), (7, 1, 7), (10, 2, 0), (13, 2, 4)],
    &[(0, 2, 0), (3, 2, 0), (6, 2, 7), (10, 2, 0), (14, 2, 4)],
];
const EIGHTH_BASS: [&[(u32, u32, i32)]; 3] = [
    &[
        (0, 2, 0),
        (2, 2, 0),
        (4, 2, 0),
        (6, 2, 0),
        (8, 2, 0),
        (10, 2, 0),
        (12, 2, 0),
        (14, 2, 0),
    ],
    &[
        (0, 2, 0),
        (2, 2, 7),
        (4, 2, 0),
        (6, 2, 7),
        (8, 2, 0),
        (10, 2, 7),
        (12, 2, 0),
        (14, 2, 7),
    ],
    &[
        (0, 2, 0),
        (2, 2, 0),
        (4, 2, 7),
        (6, 2, 0),
        (8, 2, 0),
        (10, 2, 7),
        (12, 2, 4),
        (14, 2, 0),
    ],
];

type Groove = &'static [(u8, &'static str)];
const SOFT_BEATS: [Groove; 3] = [
    &[
        (36, "x......o..x....."),
        (40, "....x.......x..-"),
        (42, "o.-.o.-.o.-.o.-."),
    ],
    &[
        (36, "x..o......x....."),
        (40, "....x..-....x..."),
        (42, "--o---o---o---o-"),
    ],
    &[
        (36, "x.........o.x..."),
        (37, "....o.......o..-"),
        (70, "o-o-o-o-o-o-o-o-"),
    ],
];
const HOUSE_KICK: Groove = &[(36, "x...x...x...x...")];
const HOUSE_TOPS: [Groove; 3] = [
    &[
        (39, "....x.......x..."),
        (46, "..o...o...o...o."),
        (42, "--.---.---.---.-"),
    ],
    &[
        (39, "....x.......x..o"),
        (42, "o.x.o.x.o.x.o.x."),
        (70, "-o-o-o-o-o-o-o-o"),
    ],
    &[
        (38, "....o.......o..."),
        (39, "....x.......x..."),
        (46, "..x...x...x...x."),
        (37, "...o..o....o..o."),
    ],
];
const ROCK_BEATS: [Groove; 3] = [
    &[
        (36, "x.....x.x......."),
        (38, "....x.......x..."),
        (42, "x.o.x.o.x.o.x.o."),
    ],
    &[
        (36, "x...x...x...x..."),
        (38, "....x.......x..."),
        (42, "oooooooooooooooo"),
    ],
    &[
        (36, "x..x..x...x....."),
        (38, "....x.......x..."),
        (46, "..o...o...o...o."),
    ],
];
const ROAD_LIGHT: [Groove; 2] = [
    &[(70, "o-x-o-x-o-x-o-x-")],
    &[(70, "x.o-x.o-x.o-x.o-"), (37, "....o.......o...")],
];
const ROAD_FULL: [Groove; 3] = [
    &[(36, "x...x...x...x..."), (39, "....x.......x...")],
    &[
        (36, "x.....o.x......."),
        (39, "....x.......x..o"),
        (47, "..............o."),
    ],
    &[(36, "x..o..x.x..o..x."), (39, "....x.......x...")],
];
const BIG_LIGHT: [Groove; 3] = [
    &[(35, "x...............")],
    &[(35, "x.........o.....")],
    &[(35, "x.............oo"), (45, "........o.......")],
];
const BIG_FULL: [Groove; 4] = [
    &[
        (35, "x.......x......."),
        (45, "...o..o....o..o."),
        (48, "............o.o."),
    ],
    &[
        (35, "x.....x...x....."),
        (43, "..o.o...o...o.o."),
        (47, "...............o"),
    ],
    &[
        (35, "x..x..x...x..x.."),
        (45, "..o..o..o..o..o."),
        (50, "....x.......x..."),
    ],
    &[
        (35, "x.....o.x......."),
        (38, "....o..-....o-oo"),
        (43, "x..o..x...o..o.."),
    ],
];
const FRAME_DRUM: [Groove; 3] = [
    &[(45, "x.....o.x...o..."), (70, "--o---o---o---o-")],
    &[
        (43, "x..o....x..o...."),
        (47, "......o.......o."),
        (70, "o...o...o...o..."),
    ],
    &[(45, "x...-.o...o.-..."), (37, "....o.......o...")],
];

/// Who plays what, from the quiet start to the high point.
fn parts(band: Band, rng: &mut Rng) -> Vec<Layer> {
    use Instrument as I;
    use Play::{Answer, Beat, Hold, Low, Run, Stab, Strum, Tune};
    let run = rng.pick(&RUNS);
    let other = rng.pick(&RUNS);
    let pulse = rng.pick(&PULSES);
    let drive = rng.pick(&DRIVES);
    let long = rng.pick(&LONG_BASS);
    let round = rng.pick(&ROUND_BASS);
    match band {
        Band::Piano => {
            let second = rng.pick(&[I::Harp, I::Bell, I::Piano]);
            vec![
                layer(Run(run, 2), I::Piano, 58, 50, 1),
                layer(Low(long), I::Piano, 54, 33, 1),
                layer(Tune, I::Piano, 66, 69, 2),
                layer(Answer, I::Strings, 44, 48, 2),
                layer(Hold, I::Strings, 40, 55, 3),
                layer(Low(long), I::Strings, 54, 31, 4),
                layer(Run(other, 2), second, 34, 67, 4),
                layer(Tune, I::Strings, 48, 69, 4),
            ]
        }
        Band::Ambient => {
            let light = rng.pick(&[I::Bell, I::Harp, I::Keys, I::Piano]);
            let high = rng.pick(&[I::Flute, I::Lead, I::ElectricGuitar, I::Piano]);
            let wide = rng.pick(&[I::Choir, I::Strings]);
            vec![
                layer(Hold, I::Pad, 62, 50, 1),
                layer(Run(run, rng.pick(&[3, 4])), light, 40, 64, 1),
                layer(Low(&[(0, 16, 0)]), I::Bass, 46, 33, 2),
                layer(Hold, wide, 40, 57, 3),
                layer(Tune, high, 42, 67, 3),
                layer(Answer, I::Strings, 36, 50, 4),
                layer(Beat(BIG_LIGHT[0]), I::Drums, 40, 0, 4),
            ]
        }
        Band::Guitar => {
            let strum = rng.pick(&STRUMS);
            let tune = rng.pick(&[I::Bell, I::Flute, I::Piano, I::ElectricGuitar, I::Marimba]);
            vec![
                Layer {
                    to: 3,
                    ..layer(Run(run, 2), I::Guitar, 62, 50, 1)
                },
                layer(Strum(strum), I::Guitar, 50, 45, 4),
                layer(Low(round), I::Bass, 52, 33, 2),
                layer(Beat(rng.pick(&ROAD_LIGHT)), I::Drums, 52, 0, 2),
                layer(Beat(rng.pick(&ROAD_FULL)), I::Drums, 62, 0, 4),
                layer(Tune, tune, 50, 69, 3),
                layer(Run(other, 2), I::Guitar, 40, 57, 4),
                layer(Hold, I::Strings, 34, 55, 4),
            ]
        }
        Band::Chill => {
            let tune = rng.pick(&[I::Marimba, I::Guitar, I::Flute, I::Keys, I::ElectricGuitar]);
            vec![
                layer(Stab(rng.pick(&STABS[..4])), I::Keys, 60, 52, 1),
                layer(Low(round), I::Bass, 60, 33, 2),
                Layer {
                    to: 3,
                    ..layer(
                        Beat(&[(70, "o-o-o-o-o-o-o-o-"), (37, "....o.......o...")]),
                        I::Drums,
                        44,
                        0,
                        2,
                    )
                },
                layer(Beat(rng.pick(&SOFT_BEATS)), I::Drums, 68, 0, 4),
                layer(Hold, I::Pad, 30, 55, 3),
                layer(Tune, tune, 56, 67, 4),
                layer(
                    Run(run, 2),
                    rng.pick(&[I::Guitar, I::Pluck, I::Harp]),
                    34,
                    64,
                    4,
                ),
            ]
        }
        Band::House => {
            let runs = rng.pick(&[I::Synth, I::Pluck, I::Marimba, I::Keys]);
            let tune = rng.pick(&[I::Lead, I::Flute, I::Synth, I::Piano]);
            vec![
                layer(Run(pulse, 1), runs, 42, 57, 1),
                layer(Hold, I::Pad, 44, 52, 1),
                Layer {
                    to: 3,
                    ..layer(Beat(&[(42, "..o...o...o...o.")]), I::Drums, 40, 0, 2)
                },
                layer(Beat(HOUSE_KICK), I::Drums, 80, 0, 3),
                layer(Low(rng.pick(&OFF_BASS)), I::Synth, 62, 33, 3),
                layer(Beat(rng.pick(&HOUSE_TOPS)), I::Drums, 54, 0, 4),
                layer(
                    Stab(rng.pick(&STABS)),
                    rng.pick(&[I::Piano, I::Synth]),
                    42,
                    57,
                    4,
                ),
                layer(Tune, tune, 46, 69, 4),
                layer(Hold, I::Strings, 30, 64, 4),
            ]
        }
        Band::Synthwave => vec![
            layer(Hold, I::Pad, 54, 50, 1),
            layer(Low(rng.pick(&EIGHTH_BASS)), I::Synth, 64, 33, 1),
            layer(Run(pulse, 1), I::Synth, 32, 64, 2),
            Layer {
                to: 3,
                ..layer(Beat(&[(42, "o.-.o.-.o.-.o.-.")]), I::Drums, 40, 0, 2)
            },
            layer(Beat(rng.pick(&ROCK_BEATS)), I::Drums, 72, 0, 4),
            layer(Stab(&[(0, 14)]), I::Brass, 34, 55, 4),
            layer(
                Tune,
                rng.pick(&[I::Lead, I::ElectricGuitar, I::Synth]),
                50,
                69,
                3,
            ),
        ],
        Band::Orchestra => {
            let solo = rng.pick(&[I::Flute, I::Harp, I::Piano]);
            vec![
                layer(Hold, I::Strings, 50, 50, 1),
                layer(Run(run, 2), rng.pick(&[I::Harp, I::Piano]), 40, 57, 1),
                layer(Run(drive, 2), I::Strings, 46, 45, 2),
                layer(Low(long), I::Strings, 58, 29, 2),
                Layer {
                    to: 3,
                    ..layer(Tune, solo, 52, 72, 2)
                },
                layer(Answer, I::Brass, 48, 48, 3),
                layer(Beat(rng.pick(&BIG_LIGHT)), I::Drums, 52, 0, 3),
                layer(Tune, I::Strings, 56, 69, 4),
                layer(Tune, I::Brass, 44, 53, 4),
                layer(Hold, I::Choir, 46, 57, 4),
                layer(Beat(rng.pick(&BIG_FULL)), I::Drums, 62, 0, 4),
            ]
        }
        Band::Drums => {
            let runs = rng.pick(&[I::Marimba, I::Guitar, I::Strings]);
            vec![
                layer(Hold, rng.pick(&[I::Strings, I::Pad]), 44, 48, 1),
                layer(Run(drive, 2), runs, 50, 52, 1),
                layer(Beat(rng.pick(&BIG_LIGHT)), I::Drums, 70, 0, 2),
                layer(Low(rng.pick(&ROUND_BASS)), I::Strings, 54, 31, 2),
                layer(Beat(rng.pick(&BIG_FULL)), I::Drums, 78, 0, 4),
                layer(Tune, rng.pick(&[I::Flute, I::Strings]), 50, 69, 3),
                layer(Tune, I::Brass, 52, 53, 4),
                layer(Beat(&[(70, "x-o-x-o-x-o-x-o-")]), I::Drums, 44, 0, 4),
            ]
        }
        Band::Folk => {
            let runs = rng.pick(&[I::Harp, I::Guitar]);
            vec![
                layer(Run(run, 2), runs, 58, 50, 1),
                layer(Tune, I::Flute, 50, 72, 2),
                layer(Low(rng.pick(&LONG_BASS)), I::Strings, 46, 36, 2),
                layer(Answer, I::Strings, 42, 52, 2),
                layer(Beat(rng.pick(&FRAME_DRUM)), I::Drums, 62, 0, 4),
                layer(Hold, I::Strings, 38, 57, 3),
                layer(Strum(rng.pick(&STRUMS)), I::Guitar, 32, 48, 4),
                layer(Tune, I::Strings, 44, 69, 4),
            ]
        }
    }
}

/// Whether an instrument is good at this.
const fn able(instrument: Instrument, play: Play) -> bool {
    use Instrument as I;
    match play {
        Play::Hold | Play::Answer => matches!(
            instrument,
            I::Strings | I::Choir | I::Brass | I::Pad | I::Synth | I::Flute
        ),
        Play::Stab(_) => matches!(
            instrument,
            I::Piano | I::Keys | I::Synth | I::Brass | I::ElectricGuitar | I::Guitar | I::Marimba
        ),
        Play::Strum(_) => matches!(instrument, I::Guitar | I::ElectricGuitar | I::Harp),
        Play::Run(..) => !matches!(
            instrument,
            I::Pad | I::Choir | I::Brass | I::Flute | I::Lead | I::Bass | I::Drums
        ),
        Play::Low(_) => matches!(
            instrument,
            I::Bass | I::Strings | I::Synth | I::Piano | I::Brass | I::ElectricGuitar
        ),
        Play::Tune => !matches!(instrument, I::Pad | I::Bass | I::Drums),
        Play::Beat(_) => matches!(instrument, I::Drums),
    }
}

/// Gives the parts of the band to the instruments the person wants.
fn cast(layers: &mut Vec<Layer>, wanted: &[Instrument], drums: Option<bool>, rng: &mut Rng) {
    let beat = |l: &Layer| matches!(l.play, Play::Beat(_));
    if !wanted.is_empty() {
        let players: Vec<Instrument> = wanted
            .iter()
            .copied()
            .filter(|i| *i != Instrument::Drums)
            .collect();
        let mut busy = vec![0u32; players.len()];
        layers.retain_mut(|l| {
            if beat(l) || players.is_empty() {
                return true;
            }
            let own = players.iter().position(|p| *p == l.instrument);
            let found = own.filter(|at| busy[*at] == 0).or_else(|| {
                (0..players.len())
                    .filter(|at| able(players[*at], l.play))
                    .min_by_key(|at| busy[*at])
            });
            match found {
                Some(at) => {
                    busy[at] += 1;
                    l.instrument = players[at];
                    true
                }
                // Somebody has to carry the low end.
                None => matches!(l.play, Play::Low(_)),
            }
        });
        // Nobody who was asked for sits idle.
        for (at, player) in players.iter().enumerate().filter(|(at, _)| busy[*at] == 0) {
            let from = if at == 0 { 1 } else { 3 };
            let run = Play::Run(rng.pick(&RUNS), 2);
            let (play, low) = if able(*player, run) {
                (run, 57)
            } else if able(*player, Play::Hold) {
                (Play::Hold, 55)
            } else if able(*player, Play::Tune) {
                (Play::Tune, 67)
            } else {
                (Play::Low(rng.pick(&LONG_BASS)), 33)
            };
            layers.push(layer(play, *player, 48, low, from));
        }
        // The film never starts in silence.
        if !layers.iter().any(|l| l.from == 1 && !beat(l))
            && let Some(first) = layers.iter_mut().find(|l| !beat(l))
        {
            first.from = 1;
        }
    }
    match drums {
        Some(false) => layers.retain(|l| !beat(l)),
        Some(true) if !layers.iter().any(beat) => {
            let soft = rng.pick(&SOFT_BEATS);
            layers.push(layer(Play::Beat(soft), Instrument::Drums, 56, 0, 2));
            let full = rng.pick(&ROAD_FULL);
            layers.push(layer(Play::Beat(full), Instrument::Drums, 50, 0, 4));
        }
        _ => {}
    }
}

/// The notes of the scale the piece is in.
struct Key {
    /// 0 is C.
    tonic: u8,
    scale: [u8; 7],
}

impl Key {
    /// The lowest first degree that is at least `low`.
    fn base(&self, low: u8) -> i32 {
        let low = i32::from(low);
        low + (i32::from(self.tonic) - low).rem_euclid(12)
    }

    fn pitch(&self, base: i32, degree: i32) -> u8 {
        let step = i32::from(self.scale[degree.rem_euclid(7) as usize]);
        let pitch = base + degree.div_euclid(7) * 12 + step;
        // An octave away is still the same note.
        let pitch = if pitch > 96 {
            pitch - ((pitch - 85) / 12) * 12
        } else if pitch < 24 {
            pitch + ((35 - pitch) / 12) * 12
        } else {
            pitch
        };
        u8::try_from(pitch).unwrap_or(60)
    }

    /// The notes of a chord, lowest first, in the order nearest to `before`.
    fn voiced(&self, chord: i32, colours: &[i32], low: u8, before: &[u8]) -> Vec<u8> {
        let classes: Vec<i32> = [0, 2, 4]
            .iter()
            .chain(colours)
            .map(|step| i32::from(self.pitch(self.base(60), chord + step)))
            .collect();
        let low = i32::from(low);
        let orders = classes.iter().map(|first| {
            let first = low + (first - low).rem_euclid(12);
            let mut notes: Vec<i32> = classes
                .iter()
                .map(|c| first + (c - first).rem_euclid(12))
                .collect();
            notes.sort_unstable();
            notes
        });
        let middle = |notes: &[i32]| notes.iter().sum::<i32>() * 12 / notes.len() as i32;
        let wanted = if before.is_empty() {
            (low + 9) * 12
        } else {
            before.iter().map(|p| i32::from(*p)).sum::<i32>() * 12 / before.len() as i32
        };
        orders
            .min_by_key(|notes| (middle(notes) - wanted).abs())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| u8::try_from(p.min(96)).ok())
            .collect()
    }
}

/// Rhythms of one bar of melody: position and length.
const TUNES: [&[(u32, u32)]; 9] = [
    &[(0, 8), (8, 4), (12, 4)],
    &[(0, 6), (6, 2), (8, 8)],
    &[(0, 4), (4, 4), (8, 8)],
    &[(0, 12), (12, 4)],
    &[(4, 4), (8, 4), (12, 4)],
    &[(0, 6), (6, 6), (12, 4)],
    &[(0, 2), (2, 2), (4, 4), (8, 8)],
    &[(2, 2), (4, 4), (8, 6), (14, 2)],
    &[(0, 3), (3, 3), (6, 4), (10, 6)],
];
const REST: [&[(u32, u32)]; 3] = [&[(0, 12)], &[(0, 16)], &[(0, 6), (6, 10)]];

/// A thought of one bar that comes back: its rhythm and where it goes.
#[derive(Clone)]
struct Thought {
    rhythm: &'static [(u32, u32)],
    steps: Vec<i32>,
}

impl Thought {
    fn new(rhythm: &'static [(u32, u32)], rises: bool, rng: &mut Rng) -> Self {
        let steps = rhythm
            .iter()
            .map(|_| {
                let step = rng.pick(&[1, 1, 1, 2, 2, -1, -1, 3]);
                if rises { step } else { -step }
            })
            .collect();
        Self { rhythm, steps }
    }
}

/// The melody of eight bars, as positions, lengths and scale degrees.
fn melody(chords: &[i32; 8], start: i32, rng: &mut Rng) -> Vec<(u32, u32, i32)> {
    let first = Thought::new(rng.pick(&TUNES), true, rng);
    let second = Thought::new(rng.pick(&TUNES), false, rng);
    let third = Thought::new(rng.pick(&TUNES), rng.below(2) == 0, rng);
    let rest = Thought::new(rng.pick(&REST), false, rng);
    let end = Thought::new(rng.pick(&REST), true, rng);
    let form = match rng.below(3) {
        0 => [
            &first, &second, &first, &rest, &first, &second, &third, &end,
        ],
        1 => [
            &first, &first, &second, &rest, &third, &first, &second, &end,
        ],
        _ => [&first, &rest, &second, &rest, &first, &third, &second, &end],
    };
    let mut notes = Vec::new();
    let mut at = start;
    for (bar, (thought, chord)) in form.iter().zip(chords).enumerate() {
        for ((position, length), step) in thought.rhythm.iter().zip(&thought.steps) {
            let mut to = at + step;
            // Far out it turns back.
            if to > start + 7 {
                to = at - step.abs();
            } else if to < start - 4 {
                to = at + step.abs();
            }
            // On the strong beats it rests on a note of the chord.
            if position % 8 == 0 || *length >= 8 {
                let sits = |d: i32| matches!((d - chord).rem_euclid(7), 0 | 2 | 4);
                to = [0, 1, -1, 2, -2]
                    .iter()
                    .map(|off| to + off)
                    .find(|d| sits(*d))
                    .unwrap_or(to);
            }
            notes.push((bar as u32 * 16 + position, *length, to));
            at = to;
        }
    }
    notes
}

/// How strong the music is in each bar: 1 is a quiet start, 4 the high point.
fn energies(bars: u32, peak: u32, course: Course) -> Vec<u8> {
    (0..bars)
        .map(|bar| {
            let left = bars - bar;
            match course {
                Course::Even if bar < 2 || left <= 2 => 2,
                Course::Even => 3,
                Course::Strong if left <= 2 => 2,
                Course::Grows if bar < peak => match bar * 10 {
                    at if at < peak * 3 => 1,
                    at if at < peak * 7 => 2,
                    _ => 3,
                },
                Course::Strong | Course::Grows => {
                    let (from, high) = if course == Course::Grows {
                        // The last quarter after the peak winds down.
                        (peak, (bars - peak) * 3 / 4)
                    } else {
                        (0, bars)
                    };
                    let into = bar - from;
                    // A long high point takes one breath in its middle.
                    let middle = high / 2 / 4 * 4;
                    if into >= high.max(1) {
                        if left * 2 > bars - from - high { 2 } else { 1 }
                    } else if high >= 24 && (middle..middle + 4).contains(&into) {
                        2
                    } else {
                        4
                    }
                }
            }
        })
        .collect()
}

pub fn compose(spec: &ComposeSpec) -> Score {
    let bpm = spec.bpm.clamp(MIN_BPM, MAX_BPM);
    let seconds = (spec.seconds + 2).min(MAX_SECONDS - 4);
    // One bar is eight eighth notes: 240 / bpm seconds.
    let bars = (seconds * bpm).div_ceil(240).max(4);
    let band = spec
        .band
        .unwrap_or_else(|| Band::pick(Some(spec.mood), Some(bpm), spec.seed));
    let mut rng = Rng(spec.seed ^ 0xA5A5_5A5A_1234_4321);
    let key = Key {
        tonic: u8::try_from(rng.below(12)).unwrap_or(0),
        scale: spec.mood.scale(),
    };
    let rows = spec.mood.rows();
    let verse = rng.below(rows.len() as u32) as usize;
    let chorus = (verse + 1 + rng.below(rows.len() as u32 - 1) as usize) % rows.len();
    // Its own numbers, so that a film without scenes keeps its music.
    let mut more = Rng(spec.seed ^ 0x5CE7_E500);
    let bridge = (verse + 1 + more.below(rows.len() as u32 - 1) as usize) % rows.len();
    // Calm bands may stay on a chord for two bars.
    let slow = match band {
        Band::Ambient => true,
        Band::Piano | Band::Orchestra | Band::Folk => rng.below(3) == 0,
        _ => false,
    };
    let colours: &[i32] = match band {
        Band::Chill => rng.pick(&[&[6][..], &[6, 8]]),
        Band::Ambient => rng.pick(&[&[8][..], &[6]]),
        Band::House | Band::Piano => rng.pick(&[&[][..], &[8], &[]]),
        _ => &[],
    };
    let swing: u8 = match band {
        Band::Chill => rng.pick(&[14, 20, 26]),
        _ => 0,
    };
    let peak = spec
        .peak_bar
        .unwrap_or((bars * 2).div_ceil(5))
        .clamp(1, bars - 1);
    let energy = energies(bars, peak, spec.course);
    let turns = turns(&spec.scenes, bars, peak);
    // Every other scene has thoughts of its own.
    let aside = |bar: u32| turns.iter().filter(|turn| **turn <= bar).count() % 2 == 1;
    // Some pieces lift everything by a whole tone at the high point.
    let lifted = spec.course == Course::Grows && bars - peak >= 8 && more.below(3) == 0;
    let high = Key {
        tonic: (key.tonic + 2) % 12,
        scale: key.scale,
    };
    let mut layers = parts(band, &mut rng);
    cast(&mut layers, &spec.instruments, spec.drums, &mut rng);

    // The rows of chords run so that the high point starts a new one.
    let from_peak = |bar: u32| (i64::from(bar) - i64::from(peak)).rem_euclid(8) as usize;
    let chord_at = |step: usize, part: usize| -> i32 {
        let row = rows[[verse, chorus, bridge][part]];
        row[if slow { step / 2 } else { step % 4 }]
    };
    // 0 is the quiet part, 1 the high point, 2 the other quiet part.
    let part_of = |bar: u32| match energy[bar as usize] {
        4 => 1,
        _ if aside(bar) => 2,
        _ => 0,
    };
    let chord_of = |bar: u32| -> i32 {
        // It starts and ends at home.
        if bar + 1 == bars || (bar == 0 && spec.course != Course::Strong) {
            0
        } else {
            chord_at(from_peak(bar), part_of(bar))
        }
    };
    let chords = |part: usize| -> [i32; 8] { std::array::from_fn(|step| chord_at(step, part)) };
    let start = i32::from(u8::try_from(rng.below(3)).unwrap_or(0)) * 2;
    let tunes = [
        melody(&chords(0), start, &mut rng),
        melody(&chords(1), start + 2, &mut rng),
        melody(&chords(2), start + 1, &mut more),
    ];

    let mut tracks: Vec<Track> = Vec::new();
    for l in &layers {
        let mut pen = Pen {
            notes: Vec::new(),
            swing,
            feel: Rng(spec.seed ^ (tracks.len() as u64 + 1).wrapping_mul(0x1234_5678_9ABC)),
        };
        let mut before: Vec<u8> = Vec::new();
        let mut sung = 0u8;
        for bar in 0..bars {
            let now = energy[bar as usize];
            if !(l.from..=l.to).contains(&now) {
                continue;
            }
            let last = bar + 1 == bars;
            // A breath before the high point: no drums and nothing low.
            let breath = bar + 1 == peak && now < 4 && energy[peak as usize] == 4 && peak >= 4;
            if breath && matches!(l.play, Play::Beat(_) | Play::Low(_) | Play::Strum(_)) {
                continue;
            }
            // Quieter when the music is, and a little push to the high point.
            let force = match now {
                1 => 50,
                2 => 58,
                3 => 66,
                _ => 96,
            };
            let at = bar * 16;
            let chord = chord_of(bar);
            let key = if lifted && bar >= peak { &high } else { &key };
            let voices = key.voiced(chord, colours, l.low, &before);
            match l.play {
                Play::Hold => {
                    for pitch in &voices {
                        pen.note(*pitch, at, 16, force, 0);
                    }
                }
                _ if last && !matches!(l.play, Play::Beat(_)) => {
                    // Everybody ends together on one long chord.
                    let pitch = match l.play {
                        Play::Low(_) => key.pitch(key.base(l.low), chord),
                        _ => voices[0],
                    };
                    pen.note(pitch, at, 16, force, 0);
                }
                Play::Stab(rhythm) => {
                    for (on, length) in rhythm {
                        for pitch in &voices {
                            pen.note(*pitch, at + on, *length, force, 0);
                        }
                    }
                }
                Play::Strum(rhythm) => {
                    // Six strings: the chord and its octave.
                    let strings: Vec<u8> = voices
                        .iter()
                        .copied()
                        .chain(voices.iter().map(|p| p + 12))
                        .collect();
                    for (i, (on, up)) in rhythm.iter().enumerate() {
                        let length = rhythm.get(i + 1).map_or(16, |next| next.0) - on;
                        for (string, _) in strings.iter().enumerate() {
                            let pitch = if *up {
                                strings[strings.len() - 1 - string]
                            } else {
                                strings[string]
                            };
                            let force = if *up { force * 7 / 10 } else { force };
                            pen.note(pitch, at + on, length, force, string as u8 * 4);
                        }
                    }
                }
                Play::Run(shape, every) => {
                    // The same place in the shape on the same place of the bar.
                    let count = voices.len() as i32;
                    for (i, on) in (0..16).step_by(every as usize).enumerate() {
                        let tone =
                            shape[(i + bar as usize % 2 * 16 / every as usize) % shape.len()];
                        let octave = 12 * (tone / count);
                        let pitch = i32::from(voices[(tone % count) as usize]) + octave;
                        let pitch = u8::try_from(pitch.min(96)).unwrap_or(60);
                        let length = if l.instrument == Instrument::Strings {
                            1
                        } else {
                            every.max(2)
                        };
                        pen.note(pitch, at + on, length, force, 0);
                    }
                }
                Play::Low(rhythm) => {
                    for (on, length, steps) in rhythm {
                        let pitch = key.pitch(key.base(l.low), chord + steps);
                        // No lower voice than this may leap above the chords.
                        let pitch = if pitch > l.low + 19 {
                            pitch - 12
                        } else {
                            pitch
                        };
                        pen.note(pitch, at + on, *length, force, 0);
                    }
                }
                Play::Tune => {
                    let place = from_peak(bar) as u32;
                    let base = key.base(l.low);
                    for (on, length, degree) in &tunes[part_of(bar)] {
                        if on / 16 == place {
                            pen.note(key.pitch(base, *degree), at + on % 16, *length, force, 0);
                        }
                    }
                }
                Play::Answer => {
                    // The note of the chord nearest to the one before.
                    let base = key.base(l.low);
                    let near = if sung == 0 { l.low + 7 } else { sung };
                    sung = [0, 2, 4, 7, 9]
                        .iter()
                        .map(|step| key.pitch(base, chord + step))
                        .min_by_key(|p| (p.abs_diff(near), *p == sung))
                        .unwrap_or(near);
                    pen.note(sung, at, 16, force, 0);
                }
                Play::Beat(groove) => {
                    if last {
                        pen.note(groove[0].0, at, 2, 70, 0);
                        continue;
                    }
                    for (drum, hits) in groove {
                        for (on, hit) in hits.bytes().enumerate() {
                            let force = match hit {
                                b'x' => force,
                                b'o' => force * 7 / 10,
                                b'-' => force * 4 / 10,
                                _ => continue,
                            };
                            pen.note(*drum, at + on as u32, 2, force, 0);
                        }
                    }
                }
            }
            before = voices;
        }
        if !pen.notes.is_empty() {
            tracks.push(Track {
                instrument: l.instrument,
                level: l.level,
                notes: pen.notes,
            });
        }
    }
    if tracks.iter().any(|t| t.instrument == Instrument::Drums) {
        let fills = lifts(&energy, &turns, band, &mut rng);
        if !fills.is_empty() {
            tracks.push(Track {
                instrument: Instrument::Drums,
                level: 58,
                notes: fills,
            });
        }
    }
    tracks.truncate(MAX_TRACKS);
    debug_assert!(tracks.iter().map(|t| t.notes.len()).sum::<usize>() <= MAX_NOTES);
    let pump = match band {
        Band::House => 60,
        Band::Synthwave => 35,
        _ => 0,
    };
    Score { bpm, pump, tracks }
}

/// The bars with which something new begins: not too close to each other or to
/// the high point, which is new enough.
fn turns(scenes: &[u32], bars: u32, peak: u32) -> Vec<u32> {
    let mut scenes = scenes.to_vec();
    scenes.sort_unstable();
    let mut turns: Vec<u32> = Vec::new();
    for bar in scenes {
        let apart = bar >= turns.last().map_or(2, |last| last + 4);
        if apart && bar.abs_diff(peak) >= 3 && bar + 2 < bars {
            turns.push(bar);
        }
    }
    turns
}

/// A roll of drums into each louder part and each new one, and a cymbal where
/// it begins.
fn lifts(energy: &[u8], turns: &[u32], band: Band, rng: &mut Rng) -> Vec<Note> {
    let big = matches!(band, Band::Orchestra | Band::Drums);
    let mut pen = Pen {
        notes: Vec::new(),
        swing: 0,
        feel: Rng(rng.next()),
    };
    for (bar, pair) in energy.windows(2).enumerate() {
        let louder = pair[1] > pair[0] && pair[1] >= 3;
        let new = pair[1] >= 2 && turns.contains(&(bar as u32 + 1));
        if !louder && !new {
            continue;
        }
        let at = bar as u32 * 16;
        let drums: &[u8] = if big {
            &[43, 45, 43, 47]
        } else {
            &[38, 38, 47, 45]
        };
        let roll = if louder && pair[1] == 4 { 8 } else { 4 };
        for i in 0..roll {
            let force = 40 + 55 * i / roll;
            let drum = drums[(i / 2 % 4) as usize];
            pen.note(drum, at + 16 - roll + i, 2, force, 0);
        }
        pen.note(
            49,
            at + 16,
            2,
            if louder && pair[1] == 4 { 90 } else { 55 },
            0,
        );
        if big && louder {
            pen.note(35, at + 16, 2, 100, 0);
        }
    }
    pen.notes
}

/// Writes notes the way a person plays them: never quite even.
struct Pen {
    notes: Vec<Note>,
    swing: u8,
    feel: Rng,
}

impl Pen {
    /// `at` and `length` are in sixteenths, `later` in percent of an eighth.
    fn note(&mut self, pitch: u8, at: u32, length: u32, force: u32, later: u8) {
        // The first beat carries the bar.
        let accent = match at % 16 {
            0 => 106,
            8 => 100,
            4 | 12 => 96,
            n if n % 2 == 0 => 90,
            _ => 82,
        };
        let force = force * accent / 100 + self.feel.below(9);
        let off = match at % 4 {
            0 => 0,
            2 => self.swing,
            _ => 50 + self.swing / 2,
        };
        let drift = u8::try_from(self.feel.below(4)).unwrap_or(0);
        self.notes.push(Note {
            pitch,
            start: at / 2,
            length: (length / 2).max(1),
            force: u8::try_from(force.clamp(12, 100)).unwrap_or(100),
            late: (off + later + drift).min(99),
        });
    }
}

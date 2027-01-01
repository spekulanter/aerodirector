//! What the person chooses for new music, and how it reads for whoever makes
//! it. Nothing has to be written: every choice has words of its own.

use aero_music::{Band, Instrument};
use aero_planner::Genre;
use serde::Deserialize;
use specta::Type;

use super::{
    ApiError,
    film::{fail, with_project},
};

/// Characters of the words for a new track, with those of its kind.
const LONGEST_BRIEF: usize = 2400;
/// The longest track the app composes itself, in seconds.
const LONGEST_OWN: u32 = 290;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MusicMood {
    Calm,
    Joyful,
    Tender,
    Grand,
    Tense,
    Mysterious,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MusicTempo {
    Slow,
    Steady,
    Lively,
}

/// How strong the music is from its start to its end.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MusicCourse {
    Grows,
    Even,
    Strong,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MusicInstrument {
    Orchestra,
    Piano,
    ElectricPiano,
    Strings,
    Violin,
    Cello,
    Guitar,
    ElectricGuitar,
    Harp,
    Flute,
    Brass,
    Choir,
    Synths,
    Bass,
    Marimba,
    Drums,
    EpicDrums,
    NoDrums,
}

/// Who plays when the app composes: each has its own way of playing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MusicBand {
    Piano,
    Orchestra,
    Guitar,
    Chill,
    House,
    Synthwave,
    Ambient,
    Drums,
    Folk,
}

#[derive(Clone, Debug, Deserialize, Type)]
pub struct MusicWish {
    /// Id of a kind of music; everything else then only adds to it.
    pub genre: Option<String>,
    /// Counts only when the app composes; the others have kinds of music.
    pub band: Option<MusicBand>,
    pub mood: Option<MusicMood>,
    pub tempo: Option<MusicTempo>,
    pub course: Option<MusicCourse>,
    pub instruments: Vec<MusicInstrument>,
    /// The music in the person's words. Only this, the choices above and the
    /// numbers leave the computer.
    pub brief: String,
    pub seconds: u32,
    /// Second of the high point.
    pub peak: Option<u32>,
    /// Where in the film the track begins, in milliseconds, when its maker
    /// should know in words what the film shows.
    pub follow_ms: Option<u32>,
    /// A track made earlier; the rest then says what should be different.
    pub like: Option<String>,
    pub name: String,
    /// Composed at once by the app itself: everything but the kind of music and
    /// the words counts.
    pub by_app: bool,
}

impl MusicMood {
    const fn words(self) -> &'static str {
        match self {
            Self::Calm => "calm and peaceful",
            Self::Joyful => "joyful, light and sunny",
            Self::Tender => "tender and emotional",
            Self::Grand => "grand, majestic and cinematic",
            Self::Tense => "tense and suspenseful",
            Self::Mysterious => "mysterious and a little dark",
        }
    }

    const fn for_composer(self) -> aero_music::Mood {
        match self {
            Self::Calm => aero_music::Mood::Calm,
            Self::Joyful => aero_music::Mood::Bright,
            Self::Tender => aero_music::Mood::Warm,
            Self::Grand => aero_music::Mood::Epic,
            Self::Tense | Self::Mysterious => aero_music::Mood::Dark,
        }
    }
}

impl MusicBand {
    const fn for_composer(self) -> Band {
        match self {
            Self::Piano => Band::Piano,
            Self::Orchestra => Band::Orchestra,
            Self::Guitar => Band::Guitar,
            Self::Chill => Band::Chill,
            Self::House => Band::House,
            Self::Synthwave => Band::Synthwave,
            Self::Ambient => Band::Ambient,
            Self::Drums => Band::Drums,
            Self::Folk => Band::Folk,
        }
    }
}

impl MusicCourse {
    const fn words(self) -> &'static str {
        match self {
            Self::Grows => {
                "It starts very quietly and grows step by step until the high point, then it rings out."
            }
            Self::Even => {
                "It keeps about the same energy all the time, without a big climax and without breaks."
            }
            Self::Strong => {
                "It is strong from the very first bar and keeps driving until a clear ending."
            }
        }
    }
}

impl MusicInstrument {
    const fn words(self) -> Option<&'static str> {
        Some(match self {
            Self::Orchestra => {
                "a full symphony orchestra (strings, woodwinds, horns, trombones, harp, timpani)"
            }
            Self::Piano => "piano",
            Self::ElectricPiano => "electric piano",
            Self::Strings => "strings",
            Self::Violin => "solo violin",
            Self::Cello => "solo cello",
            Self::Guitar => "acoustic guitar",
            Self::ElectricGuitar => "electric guitar",
            Self::Harp => "harp",
            Self::Flute => "flute",
            Self::Brass => "horns and brass",
            Self::Choir => "a wordless choir",
            Self::Synths => "synthesizers",
            Self::Bass => "a deep electronic bass",
            Self::Marimba => "marimba and bells",
            Self::Drums => "drums",
            Self::EpicDrums => "huge cinematic drums",
            Self::NoDrums => return None,
        })
    }

    /// The same for the app's own composer; drums are asked for on their own.
    const fn for_composer(self) -> &'static [Instrument] {
        match self {
            Self::Orchestra => &[
                Instrument::Strings,
                Instrument::Brass,
                Instrument::Flute,
                Instrument::Harp,
            ],
            Self::Piano => &[Instrument::Piano],
            Self::ElectricPiano => &[Instrument::Keys],
            Self::Strings | Self::Violin | Self::Cello => &[Instrument::Strings],
            Self::Guitar => &[Instrument::Guitar],
            Self::ElectricGuitar => &[Instrument::ElectricGuitar],
            Self::Harp => &[Instrument::Harp],
            Self::Flute => &[Instrument::Flute],
            Self::Brass => &[Instrument::Brass],
            Self::Choir => &[Instrument::Choir],
            Self::Synths => &[Instrument::Synth, Instrument::Pad],
            Self::Bass => &[Instrument::Bass],
            Self::Marimba => &[Instrument::Marimba, Instrument::Bell],
            Self::Drums | Self::EpicDrums | Self::NoDrums => &[],
        }
    }
}

impl MusicWish {
    fn bpm(&self, genre: Option<&Genre>) -> Option<u32> {
        let (slow, lively) = genre.map_or((70, 126), |g| g.tempo);
        Some(match self.tempo {
            None => genre.map(|_| u32::midpoint(slow, lively))?,
            Some(MusicTempo::Slow) => slow,
            Some(MusicTempo::Steady) => u32::midpoint(slow, lively),
            Some(MusicTempo::Lively) => lively,
        })
    }

    /// What was chosen and written, without the kind of music.
    fn said(&self) -> String {
        let mut said = Vec::new();
        if let Some(mood) = self.mood {
            said.push(format!("The mood is {}.", mood.words()));
        }
        let leads: Vec<&str> = self.instruments.iter().filter_map(|i| i.words()).collect();
        if !leads.is_empty() {
            said.push(format!("Instruments: {}.", leads.join(", ")));
        }
        if self.instruments.contains(&MusicInstrument::NoDrums) {
            said.push("No drums and no percussion.".into());
        }
        if let Some(course) = self.course {
            said.push(course.words().into());
        }
        let own = self.brief.trim();
        if !own.is_empty() {
            said.push(own.into());
        }
        said.join(" ")
    }

    /// The words for whoever makes the track.
    fn words(&self) -> Result<String, ApiError> {
        let genre = self
            .genre
            .as_deref()
            .map(|id| {
                Genre::find(id)
                    .ok_or_else(|| fail("invalid_music", "there is no such kind of music"))
            })
            .transpose()?;
        let said = self.said();
        let words = match (&genre, self.bpm(genre.as_ref())) {
            (Some(genre), Some(bpm)) => genre.words_at(bpm, &said),
            _ if self.like.is_some() => {
                let tempo = self
                    .tempo
                    .map(|t| match t {
                        MusicTempo::Slow => "Slower. ",
                        MusicTempo::Steady => "A medium tempo. ",
                        MusicTempo::Lively => "Faster and livelier. ",
                    })
                    .unwrap_or_default();
                if said.is_empty() && tempo.is_empty() {
                    "the same character with a different melody.".into()
                } else {
                    format!("{tempo}{said}")
                }
            }
            (None, None) if said == self.brief.trim() && !said.is_empty() => said,
            (_, bpm) => {
                let tempo = bpm.map_or(String::new(), |bpm| {
                    format!(" About {bpm} beats per minute.")
                });
                format!("Instrumental music for a film of aerial drone footage.{tempo} {said}")
                    .trim()
                    .to_owned()
            }
        };
        if words.chars().count() > LONGEST_BRIEF || self.peak.is_some_and(|p| p >= self.seconds) {
            return Err(fail("invalid_music", "fewer words, the peak inside"));
        }
        Ok(words)
    }

    /// The order for the app's own composer. What was not chosen comes from
    /// the number, so the next track is another one.
    fn composed(&self, seed: u64) -> aero_music::ComposeSpec {
        let has = |one| self.instruments.contains(&one);
        let mood = self.mood.map(MusicMood::for_composer);
        let band = match self.band {
            Some(band) => band.for_composer(),
            None if has(MusicInstrument::Orchestra) => Band::Orchestra,
            None if has(MusicInstrument::EpicDrums) => Band::Drums,
            None => Band::pick(mood, None, seed),
        };
        let other = |count: usize| usize::try_from(seed / 9).unwrap_or(0) % count.max(1);
        let mood = mood.unwrap_or_else(|| band.moods()[other(band.moods().len())]);
        let (slow, fast) = band.tempo();
        let bpm = match self.tempo {
            Some(MusicTempo::Slow) => slow,
            Some(MusicTempo::Steady) => u32::midpoint(slow, fast),
            Some(MusicTempo::Lively) => fast,
            None => slow + u32::try_from(other((fast - slow) as usize)).unwrap_or(0),
        };
        let mut instruments: Vec<Instrument> = Vec::new();
        for one in self.instruments.iter().flat_map(|i| i.for_composer()) {
            if !instruments.contains(one) {
                instruments.push(*one);
            }
        }
        let drums = if has(MusicInstrument::NoDrums) {
            Some(false)
        } else if has(MusicInstrument::Drums) || has(MusicInstrument::EpicDrums) {
            Some(true)
        } else if self.instruments.is_empty() || has(MusicInstrument::Orchestra) {
            None
        } else {
            // Nobody named drums among the instruments.
            Some(false)
        };
        aero_music::ComposeSpec {
            seed,
            bpm,
            seconds: self.seconds,
            mood,
            peak_bar: self.peak.map(|second| (second * bpm + 120) / 240),
            band: Some(band),
            course: match self.course {
                None | Some(MusicCourse::Grows) => aero_music::Course::Grows,
                Some(MusicCourse::Even) => aero_music::Course::Even,
                Some(MusicCourse::Strong) => aero_music::Course::Strong,
            },
            instruments,
            drums,
        }
    }
}

/// Have a new track made. Returns a job; its result is a file of the library.
#[tauri::command]
#[specta::specta]
pub fn crew_music(app: tauri::AppHandle, wish: MusicWish) -> Result<u32, ApiError> {
    if wish.by_app {
        return compose_here(&app, &wish);
    }
    let brief = wish.words()?;
    super::crew::start_music(
        &app,
        aero_mcp::MusicOrder {
            brief,
            seconds: wish.seconds,
            peak: wish.peak,
            sections: Vec::new(),
            follow_ms: wish.follow_ms,
            like: wish.like,
            name: wish.name,
        },
    )
}

/// The app's own composer: free, without any AI, done in seconds.
fn compose_here(app: &tauri::AppHandle, wish: &MusicWish) -> Result<u32, ApiError> {
    if !(10..=LONGEST_OWN).contains(&wish.seconds) {
        return Err(fail(
            "invalid_music",
            format!("10 to {LONGEST_OWN} seconds"),
        ));
    }
    let studio = super::mcp::studio(app)?;
    let film = film_of(app)?;
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(1, |d| u64::from(d.subsec_nanos()) ^ d.as_secs());
    let spec = wish.composed(seed);
    let name = format!(
        "{} (appka).wav",
        super::crew::plain_name(&wish.name, "Hudba")
    );
    super::jobs::start_making(app, super::jobs::JobKind::Music, move |_| {
        let failed = |why: String| fail("music_failed", why);
        let name = studio
            .store_score(&name, &aero_music::compose(&spec), spec.peak_bar)
            .map_err(|e| failed(e.to_string()))?;
        studio.music_is_for(&name, &film);
        studio.track(&name).map_err(|e| failed(e.to_string()))?;
        Ok(super::jobs::Made {
            name: Some(name),
            warning: None,
        })
    })
}

/// The open film's name for what is made for it. A film without one gets it.
pub(crate) fn film_of(app: &tauri::AppHandle) -> Result<String, ApiError> {
    use tauri::Manager;
    with_project(&app.state::<super::AppState>(), |project| {
        let (film, new) = aero_studio::own_key(&mut project.session);
        if new {
            super::autosave(project)?;
        }
        Ok(film)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wish() -> MusicWish {
        MusicWish {
            genre: None,
            band: None,
            mood: None,
            tempo: None,
            course: None,
            instruments: Vec::new(),
            brief: String::new(),
            seconds: 60,
            peak: Some(40),
            follow_ms: None,
            like: None,
            name: "Jar".into(),
            by_app: false,
        }
    }

    #[test]
    fn nothing_has_to_be_chosen_or_written() {
        assert_eq!(
            wish().words().unwrap(),
            "Instrumental music for a film of aerial drone footage."
        );
        let like = MusicWish {
            like: Some("Jar (GPT).wav".into()),
            ..wish()
        };
        assert!(like.words().unwrap().contains("different melody"));
        // Own words alone stay as they are.
        let own = MusicWish {
            brief: " pokojný klavír ".into(),
            ..wish()
        };
        assert_eq!(own.words().unwrap(), "pokojný klavír");
    }

    #[test]
    fn every_choice_is_said() {
        let all = MusicWish {
            mood: Some(MusicMood::Tender),
            tempo: Some(MusicTempo::Slow),
            course: Some(MusicCourse::Grows),
            instruments: vec![MusicInstrument::Piano, MusicInstrument::NoDrums],
            brief: "na konci ticho".into(),
            ..wish()
        };
        let words = all.words().unwrap();
        for part in [
            "tender",
            "70 beats",
            "quietly",
            "piano",
            "No drums",
            "na konci ticho",
        ] {
            assert!(words.contains(part), "{part}: {words}");
        }
        // The kind of music comes first and sets the range of the tempo.
        let genre = Genre::find("chillout").unwrap();
        let of_kind = MusicWish {
            genre: Some("chillout".into()),
            ..all
        };
        let words = of_kind.words().unwrap();
        assert!(words.starts_with(&genre.brief));
        assert!(words.contains(&format!("About {} beats", genre.tempo.0)));
        assert!(words.contains("Above all: The mood is tender"));
    }

    #[test]
    fn the_longest_wish_fits_with_every_kind() {
        for genre in Genre::all() {
            let most = MusicWish {
                genre: Some(genre.id.clone()),
                mood: Some(MusicMood::Grand),
                tempo: Some(MusicTempo::Lively),
                course: Some(MusicCourse::Grows),
                instruments: vec![
                    MusicInstrument::Orchestra,
                    MusicInstrument::Piano,
                    MusicInstrument::ElectricPiano,
                    MusicInstrument::Strings,
                    MusicInstrument::Violin,
                    MusicInstrument::Cello,
                    MusicInstrument::Guitar,
                    MusicInstrument::ElectricGuitar,
                    MusicInstrument::Harp,
                    MusicInstrument::Flute,
                    MusicInstrument::Brass,
                    MusicInstrument::Choir,
                    MusicInstrument::Synths,
                    MusicInstrument::Bass,
                    MusicInstrument::Marimba,
                    MusicInstrument::Drums,
                    MusicInstrument::EpicDrums,
                ],
                brief: "á".repeat(1200),
                ..wish()
            };
            assert!(most.words().is_ok(), "{}", genre.id);
        }
    }

    #[test]
    fn mistakes_are_refused() {
        for bad in [
            MusicWish {
                genre: Some("rock".into()),
                ..wish()
            },
            MusicWish {
                peak: Some(60),
                ..wish()
            },
            MusicWish {
                brief: "x".repeat(LONGEST_BRIEF + 1),
                ..wish()
            },
        ] {
            assert!(bad.words().is_err());
        }
    }

    #[test]
    fn the_app_composes_what_was_chosen() {
        let chosen = MusicWish {
            band: Some(MusicBand::Piano),
            mood: Some(MusicMood::Calm),
            tempo: Some(MusicTempo::Steady),
            course: Some(MusicCourse::Even),
            instruments: vec![MusicInstrument::Cello, MusicInstrument::Piano],
            ..wish()
        };
        let spec = chosen.composed(1);
        assert_eq!((spec.bpm, spec.mood), (77, aero_music::Mood::Calm));
        // Bar of the 40th second at 77 beats per minute.
        assert_eq!(spec.peak_bar, Some(13));
        assert_eq!(spec.course, aero_music::Course::Even);
        assert_eq!(spec.instruments, [Instrument::Strings, Instrument::Piano]);
        assert_eq!(spec.drums, Some(false));
        let score = aero_music::compose(&spec);
        assert_eq!(score.bpm, 77);
        assert!(aero_music::render_wav(&score).is_ok());
        let orchestra = MusicWish {
            instruments: vec![MusicInstrument::Orchestra, MusicInstrument::Choir],
            ..wish()
        };
        let spec = orchestra.composed(4);
        assert_eq!((spec.band, spec.drums), (Some(Band::Orchestra), None));
        assert!(spec.instruments.contains(&Instrument::Choir));
    }

    #[test]
    fn without_a_choice_every_track_is_another_one() {
        for mood in [None, Some(MusicMood::Calm), Some(MusicMood::Grand)] {
            let plain = MusicWish { mood, ..wish() };
            for seed in 100..120 {
                let (one, two) = (plain.composed(seed), plain.composed(seed + 1));
                assert_ne!(one.band, two.band, "{mood:?} {seed}");
            }
        }
    }
}

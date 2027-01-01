//! What the person chooses for new music, and how it reads for whoever makes
//! it. Nothing has to be written: every choice has words of its own.

use aero_music::{Band, Instrument};
use aero_planner::{Genre, Theme};
use aero_studio::{Draw, FilmView};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::Manager;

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
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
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
    /// The music in the person's words.
    pub brief: String,
    pub seconds: u32,
    /// Second of the high point.
    pub peak: Option<u32>,
    /// Where in the film the track begins, in milliseconds, when it should
    /// follow the film. The app composes by its cuts; the others get to know in
    /// words what it shows, and GPT sees one sheet of small pictures. Without
    /// it only the choices, the words and the numbers leave the computer.
    pub follow_ms: Option<u32>,
    /// A track made earlier; the rest then says what should be different.
    pub like: Option<String>,
    /// Without one it is called after the film and the kind of music.
    pub name: String,
    /// Any number, when the maker may surprise: with kinds of music nobody
    /// chose and with ideas that were not used lately.
    pub draw: Option<u32>,
    /// Which one it is of several ordered together with the same number, from
    /// 0, and how many there are.
    pub turn: u32,
    pub of: u32,
    /// Composed at once by the app itself: everything but the kind of music and
    /// the words counts.
    pub by_app: bool,
}

impl MusicMood {
    /// As the kinds of music call it.
    const fn id(self) -> &'static str {
        match self {
            Self::Calm => "calm",
            Self::Joyful => "joyful",
            Self::Tender => "tender",
            Self::Grand => "grand",
            Self::Tense => "tense",
            Self::Mysterious => "mysterious",
        }
    }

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
    const ALL: [Self; 9] = [
        Self::Piano,
        Self::Orchestra,
        Self::Guitar,
        Self::Chill,
        Self::House,
        Self::Synthwave,
        Self::Ambient,
        Self::Drums,
        Self::Folk,
    ];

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

/// The bar that begins nearest to a moment.
const fn bar_at(ms: u32, bpm: u32) -> u32 {
    let (ms, bpm) = (ms as u64, bpm as u64);
    ((ms * bpm + 120_000) / 240_000) as u32
}

impl MusicWish {
    /// The high point, exactly on the cut that was meant.
    fn peak_ms(&self, film: &FilmView) -> Option<u32> {
        let ms = self.peak?.saturating_mul(1000);
        Some(film.cut_near(ms).unwrap_or(ms))
    }

    /// What was asked for out of a range of tempos.
    fn range(&self, (slow, lively): (u32, u32)) -> (u32, u32) {
        let third = (lively - slow) / 3;
        match self.tempo {
            None => (slow, lively),
            Some(MusicTempo::Slow) => (slow, slow + third),
            Some(MusicTempo::Steady) => (slow + third, lively - third),
            Some(MusicTempo::Lively) => (lively - third, lively),
        }
    }

    /// The tempo of a range that was asked for and suits the cuts of the film.
    fn bpm(&self, range: (u32, u32), film: &FilmView, seed: u64) -> u32 {
        aero_music::tempo_for(self.range(range), &film.cuts, self.peak_ms(film), seed)
    }

    fn draw(&self) -> Option<Draw> {
        Some(Draw {
            number: self.draw?,
            turn: self.turn,
            of: self.of.max(1),
        })
    }

    fn number(&self) -> u64 {
        u64::from(self.draw.unwrap_or(0)) + u64::from(self.turn)
    }

    /// Nobody said what it should sound like.
    fn is_open(&self) -> bool {
        self.like.is_none() && self.instruments.is_empty() && self.brief.trim().is_empty()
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

    /// The words for whoever makes the track. `kinds` when it gets kinds of
    /// music to choose from, each with its tempo.
    fn words(&self, film: &FilmView, kinds: bool) -> Result<String, ApiError> {
        let genre = self
            .genre
            .as_deref()
            .map(|id| {
                Genre::find(id)
                    .ok_or_else(|| fail("invalid_music", "there is no such kind of music"))
            })
            .transpose()?;
        let said = self.said();
        let any = self.tempo.filter(|_| !kinds && genre.is_none());
        let bpm = any.map(|_| self.bpm((70, 126), film, self.number()));
        let words = match (&genre, bpm) {
            (Some(genre), _) => genre.words_at(self.bpm(genre.tempo, film, self.number()), &said),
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
    fn composed(&self, film: &FilmView, seed: u64) -> aero_music::ComposeSpec {
        let has = |one| self.instruments.contains(&one);
        let mood = self.mood.map(MusicMood::for_composer);
        let band = match self.band {
            Some(band) => band.for_composer(),
            None if has(MusicInstrument::Orchestra) => Band::Orchestra,
            None if has(MusicInstrument::EpicDrums) => Band::Drums,
            None => {
                let suits = bands_for(&film.themes());
                // The next number still gives another one.
                (0..9)
                    .map(|more| Band::pick(mood, None, seed + more))
                    .find(|band| suits.is_empty() || suits.contains(band))
                    .unwrap_or_else(|| Band::pick(mood, None, seed))
            }
        };
        let other = |count: usize| usize::try_from(seed / 9).unwrap_or(0) % count.max(1);
        let mood = mood.unwrap_or_else(|| band.moods()[other(band.moods().len())]);
        let bpm = self.bpm(band.tempo(), film, seed / 9);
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
            peak_bar: self.peak_ms(film).map(|ms| bar_at(ms, bpm)),
            band: Some(band),
            course: match self.course {
                None | Some(MusicCourse::Grows) => aero_music::Course::Grows,
                Some(MusicCourse::Even) => aero_music::Course::Even,
                Some(MusicCourse::Strong) => aero_music::Course::Strong,
            },
            instruments,
            drums,
            scenes: film
                .story
                .iter()
                .skip(1)
                .map(|(from, _, _)| bar_at(*from, bpm))
                .collect(),
        }
    }
}

/// The bands of the app's own composer for what a film is about; none when
/// nobody knows it.
fn bands_for(themes: &[Theme]) -> Vec<Band> {
    let bands = |theme: &Theme| match theme {
        Theme::Nature => &[
            Band::Orchestra,
            Band::Piano,
            Band::Folk,
            Band::Ambient,
            Band::Chill,
        ][..],
        Theme::Country => &[Band::Folk, Band::Guitar, Band::Piano, Band::Chill],
        Theme::City => &[Band::House, Band::Synthwave, Band::Chill, Band::Drums],
        Theme::Action => &[Band::Drums, Band::House, Band::Synthwave, Band::Guitar],
        Theme::Travel => &[Band::Guitar, Band::House, Band::Chill, Band::Orchestra],
        Theme::Family => &[Band::Guitar, Band::Piano, Band::Folk, Band::Chill],
    };
    // What fills most of the film decides.
    themes
        .first()
        .map_or_else(Vec::new, |theme| bands(theme).to_vec())
}

/// Who of the app's own composer suits what the film shows from `follow_ms` on.
/// Empty when its shots have no notes that say it; then everybody does.
#[tauri::command]
#[specta::specta]
pub fn music_bands(
    app: tauri::AppHandle,
    follow_ms: u32,
    seconds: u32,
) -> Result<Vec<MusicBand>, ApiError> {
    let film = with_project(&app.state::<super::AppState>(), |project| {
        Ok(aero_studio::view_for_music(
            &project.session,
            follow_ms,
            seconds,
        ))
    })?;
    let suits = bands_for(&film.themes());
    let mut all = MusicBand::ALL.to_vec();
    all.retain(|band| suits.contains(&band.for_composer()));
    Ok(all)
}

/// Have a new track made. Returns a job; its result is a file of the library.
#[tauri::command]
#[specta::specta]
pub fn crew_music(app: tauri::AppHandle, wish: MusicWish) -> Result<u32, ApiError> {
    let film = with_project(&app.state::<super::AppState>(), |project| {
        Ok(wish
            .follow_ms
            .map(|from| aero_studio::view_for_music(&project.session, from, wish.seconds)))
    })?
    .unwrap_or_default();
    if wish.by_app {
        return compose_here(&app, &wish, &film);
    }
    let studio = super::mcp::studio(&app)?;
    let draw = wish.draw().filter(|_| wish.is_open());
    let kinds: Vec<(String, String)> = match draw {
        Some(draw) if wish.genre.is_none() => studio.kinds_in_words(
            wish.mood.map(MusicMood::id),
            &film,
            wish.peak_ms(&film),
            draw,
            |range| wish.range(range),
        ),
        _ => Vec::new(),
    };
    let brief = wish.words(&film, !kinds.is_empty())?;
    super::crew::start_music(
        &app,
        aero_mcp::MusicOrder {
            brief,
            seconds: wish.seconds,
            peak_ms: wish.peak_ms(&film),
            sections: Vec::new(),
            follow_ms: wish.follow_ms,
            genre: wish.genre,
            kinds,
            ideas: draw.map_or_else(Vec::new, |draw| studio.ideas_for_music(draw)),
            like: wish.like,
            name: wish.name,
        },
    )
}

/// The app's own composer: free, without any AI, done in seconds.
fn compose_here(
    app: &tauri::AppHandle,
    wish: &MusicWish,
    view: &FilmView,
) -> Result<u32, ApiError> {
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
    let spec = wish.composed(view, seed);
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
            draw: None,
            turn: 0,
            of: 1,
            by_app: false,
        }
    }

    fn plain(wish: &MusicWish) -> Result<String, ApiError> {
        wish.words(&FilmView::default(), false)
    }

    fn composed(wish: &MusicWish, seed: u64) -> aero_music::ComposeSpec {
        wish.composed(&FilmView::default(), seed)
    }

    #[test]
    fn nothing_has_to_be_chosen_or_written() {
        assert_eq!(
            plain(&wish()).unwrap(),
            "Instrumental music for a film of aerial drone footage."
        );
        let like = MusicWish {
            like: Some("Jar (GPT).wav".into()),
            ..wish()
        };
        assert!(plain(&like).unwrap().contains("different melody"));
        // Own words alone stay as they are.
        let own = MusicWish {
            brief: " pokojný klavír ".into(),
            ..wish()
        };
        assert_eq!(plain(&own).unwrap(), "pokojný klavír");
        assert!(wish().is_open() && !own.is_open() && !like.is_open());
        // Kinds to choose from come with their own tempo.
        let slow = MusicWish {
            tempo: Some(MusicTempo::Slow),
            ..wish()
        };
        assert!(plain(&slow).unwrap().contains("beats"));
        let words = slow.words(&FilmView::default(), true).unwrap();
        assert!(!words.contains("beats"), "{words}");
    }

    #[test]
    fn the_band_of_the_app_suits_what_the_film_is_about() {
        let film = |words: &str| FilmView {
            story: vec![(0, 20_000, words.to_owned())],
            ..FilmView::default()
        };
        let bands = |words: &str| {
            let mut all: Vec<Band> = Vec::new();
            for seed in 0..18 {
                let band = wish().composed(&film(words), seed).band.unwrap();
                if !all.contains(&band) {
                    all.push(band);
                }
            }
            all
        };
        let city = bands("nočné mesto, križovatka");
        assert!(city.len() == 4 && city.contains(&Band::House), "{city:?}");
        let sport = bands("preteky na divokej vode");
        assert!(
            sport.len() == 4 && !sport.contains(&Band::Piano),
            "{sport:?}"
        );
        assert!(!bands("jazero v horách").contains(&Band::House));
        assert_eq!(bands("").len(), 9);
        // What the person asks for comes first.
        let calm = MusicWish {
            mood: Some(MusicMood::Tender),
            ..wish()
        };
        for seed in 0..9 {
            let spec = calm.composed(&film("preteky"), seed);
            assert!(
                Band::pick(Some(spec.mood), None, 0)
                    .moods()
                    .contains(&spec.mood)
            );
        }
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
        let words = plain(&all).unwrap();
        for part in [
            "tender",
            "beats per minute",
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
        let words = plain(&of_kind).unwrap();
        assert!(words.starts_with(&genre.brief));
        let (slow, lively) = genre.tempo;
        let calm = slow..=slow + (lively - slow) / 3;
        assert!(
            calm.into_iter()
                .any(|bpm| words.contains(&format!("About {bpm} beats")))
        );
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
            assert!(plain(&most).is_ok(), "{}", genre.id);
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
            assert!(plain(&bad).is_err());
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
        let spec = composed(&chosen, 1);
        let (slow, fast) = Band::Piano.tempo();
        assert!(spec.bpm > slow && spec.bpm < fast, "{}", spec.bpm);
        assert_eq!(spec.mood, aero_music::Mood::Calm);
        // The bar of the 40th second begins there, give or take a beat.
        let begins = spec.peak_bar.unwrap() * 240_000 / spec.bpm;
        assert!(begins.abs_diff(40_000) < 60_000 / spec.bpm, "{begins}");
        assert_eq!(spec.course, aero_music::Course::Even);
        assert_eq!(spec.instruments, [Instrument::Strings, Instrument::Piano]);
        assert_eq!(spec.drums, Some(false));
        let score = aero_music::compose(&spec);
        assert_eq!(score.bpm, spec.bpm);
        assert!(aero_music::render_wav(&score).is_ok());
        let orchestra = MusicWish {
            instruments: vec![MusicInstrument::Orchestra, MusicInstrument::Choir],
            ..wish()
        };
        let spec = composed(&orchestra, 4);
        assert_eq!((spec.band, spec.drums), (Some(Band::Orchestra), None));
        assert!(spec.instruments.contains(&Instrument::Choir));
    }

    #[test]
    fn music_of_the_app_changes_with_the_film() {
        // Cuts of an invented film; the best shot comes with the fifth.
        let film = FilmView {
            cuts: vec![4_100, 9_000, 15_400, 22_300, 30_260, 36_000, 41_700, 50_000],
            story: [(0, 15_400), (15_400, 30_260), (30_260, 60_000)]
                .map(|(from, to)| (from, to, "x".to_owned()))
                .to_vec(),
            ..FilmView::default()
        };
        let wish = MusicWish {
            peak: Some(30),
            ..wish()
        };
        assert_eq!(wish.peak_ms(&film), Some(30_260));
        for seed in 0..180 {
            let spec = wish.composed(&film, seed);
            let high = spec.peak_bar.unwrap() * 240_000 / spec.bpm;
            assert!(high.abs_diff(30_260) < 900, "{seed}: {high}");
            assert_eq!(spec.scenes.len(), 2);
        }
    }

    #[test]
    fn without_a_choice_every_track_is_another_one() {
        for mood in [None, Some(MusicMood::Calm), Some(MusicMood::Grand)] {
            let plain = MusicWish { mood, ..wish() };
            for seed in 100..120 {
                let (one, two) = (composed(&plain, seed), composed(&plain, seed + 1));
                assert_ne!(one.band, two.band, "{mood:?} {seed}");
            }
        }
    }
}

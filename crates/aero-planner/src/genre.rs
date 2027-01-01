//! Kinds of music that suit films from a drone, and the styles of film that
//! suit them.

use crate::{Theme, ideas::Dice};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Genre {
    pub id: String,
    pub name: String,
    /// One or two short sentences for people.
    pub about: String,
    /// From and to, in beats per minute.
    pub tempo: (u32, u32),
    /// `calm`, `joyful`, `tender`, `grand`, `tense` or `mysterious`.
    pub moods: Vec<String>,
    /// What a film it suits is about, what it is made for first.
    pub scenes: Vec<Theme>,
    /// Ids of the bundled templates that suit it, the best one first.
    pub templates: Vec<String>,
    /// The music in English words, for whoever makes it.
    pub brief: String,
}

const GENRES: &str = include_str!("../genres.json");

impl Genre {
    /// All of them, in display order.
    pub fn all() -> Vec<Self> {
        serde_json::from_str(GENRES).expect("the bundled genres are tested")
    }

    pub fn find(id: &str) -> Option<Self> {
        Self::all().into_iter().find(|g| g.id == id)
    }

    /// A few kinds of music for a film, as different as possible and none of
    /// `heard`, for somebody who sees the film and takes the one that suits it.
    /// `pace` is the usual length of its shots in milliseconds, `themes` what it
    /// is about. All but the last one suit that; the last one is the odd one
    /// that may surprise.
    pub fn for_film(
        mood: Option<&str>,
        pace: Option<u32>,
        themes: &[Theme],
        heard: &[String],
        seed: u32,
        count: usize,
    ) -> Vec<Self> {
        let mut all = Self::all();
        Dice::new(u64::from(seed)).shuffle(&mut all);
        let suits = |g: &Self| {
            let moods = mood.is_none_or(|m| g.moods.iter().any(|one| one == m));
            let tempo = match pace {
                Some(..=2_500) => g.tempo.1 >= 96,
                Some(5_000..) => g.tempo.0 <= 100,
                _ => true,
            };
            // What was made for the main theme of the film before what also goes.
            let own = g.scenes.first().is_some_and(|s| themes.first() == Some(s));
            (u32::from(moods), u32::from(tempo), u32::from(own))
        };
        // The order of the shuffle stays among equals.
        all.sort_by_key(|g| std::cmp::Reverse((!heard.contains(&g.id), suits(g))));
        let about = |g: &Self| themes.is_empty() || g.scenes.iter().any(|s| themes.contains(s));
        let mut some: Vec<Self> = Vec::new();
        // First what suits and differs in mood, then what suits, then anything.
        // A mood that was asked for is the same for all of them.
        for (strict, fitting) in [(true, true), (false, true), (true, false), (false, false)] {
            let most = match (themes.is_empty(), fitting) {
                (true, _) | (_, false) => count,
                (false, true) => count.saturating_sub(1).max(1),
            };
            for genre in &all {
                let another =
                    mood.is_some() || some.iter().all(|s| s.moods.first() != genre.moods.first());
                if some.len() < most
                    && !some.contains(genre)
                    && (!fitting || about(genre) && !heard.contains(&genre.id))
                    && (another || !strict)
                {
                    some.push(genre.clone());
                }
            }
        }
        some
    }

    /// The words for a new track, with what the person adds.
    pub fn words(&self, wish: &str) -> String {
        let (from, to) = self.tempo;
        self.words_at(u32::midpoint(from, to), wish)
    }

    /// The same with a tempo, in beats per minute.
    pub fn words_at(&self, bpm: u32, wish: &str) -> String {
        let own = match wish.trim() {
            "" => String::new(),
            wish => format!(" Above all: {wish}"),
        };
        format!("{} About {bpm} beats per minute.{own}", self.brief)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Template;

    const MOODS: [&str; 6] = ["calm", "joyful", "tender", "grand", "tense", "mysterious"];

    #[test]
    fn every_genre_has_styles_that_exist_and_words_that_fit() {
        let all = Genre::all();
        let templates = Template::bundled();
        for (i, genre) in all.iter().enumerate() {
            assert!(all[..i].iter().all(|g| g.id != genre.id), "{}", genre.id);
            assert!(!genre.templates.is_empty(), "{}", genre.id);
            for id in &genre.templates {
                assert!(templates.iter().any(|t| t.id == *id), "{id}");
            }
            let (from, to) = genre.tempo;
            assert!((50..=180).contains(&from) && from < to, "{}", genre.id);
            // There is room for a wish of the person.
            assert!(genre.words("").chars().count() < 500, "{}", genre.id);
            assert!(genre.about.chars().count() < 100, "{}", genre.id);
            assert!(!genre.moods.is_empty(), "{}", genre.id);
            assert!(!genre.scenes.is_empty(), "{}", genre.id);
            assert!(genre.moods.iter().all(|m| MOODS.contains(&m.as_str())));
        }
    }

    #[test]
    fn a_film_is_offered_different_kinds_it_did_not_have() {
        let heard = vec!["filmova".to_owned(), "ambientna".to_owned()];
        let mut seen = std::collections::BTreeSet::new();
        for seed in 0..40 {
            let some = Genre::for_film(None, None, &[], &heard, seed, 5);
            assert_eq!(some.len(), 5);
            assert!(some.iter().all(|g| !heard.contains(&g.id)));
            let first: std::collections::BTreeSet<_> = some.iter().map(|g| &g.moods[0]).collect();
            assert_eq!(first.len(), 5, "{some:?}");
            seen.extend(some.into_iter().map(|g| g.id));
        }
        assert!(seen.len() > 25, "{}", seen.len());
        let calm = Genre::for_film(Some("calm"), Some(7_000), &[], &[], 1, 5);
        assert!(calm.iter().all(|g| g.moods.contains(&"calm".to_owned())));
        // There is always something, even when everything was heard.
        let all: Vec<String> = Genre::all().into_iter().map(|g| g.id).collect();
        assert_eq!(
            Genre::for_film(None, Some(900), &[Theme::City], &all, 1, 5).len(),
            5
        );
    }

    #[test]
    fn music_suits_what_the_film_is_about() {
        for theme in [
            Theme::Nature,
            Theme::Country,
            Theme::City,
            Theme::Action,
            Theme::Travel,
            Theme::Family,
        ] {
            let mut seen = std::collections::BTreeSet::new();
            for seed in 0..30 {
                let some = Genre::for_film(None, None, &[theme], &[], seed, 5);
                let fits = some.iter().filter(|g| g.scenes.contains(&theme)).count();
                assert!(some.len() == 5 && fits >= 4, "{theme:?}: {some:?}");
                seen.extend(some.into_iter().map(|g| g.id));
            }
            assert!(seen.len() > 10, "{theme:?}: {seen:?}");
        }
        // A race sounds of today: most of what is offered was made for it.
        for seed in 0..30 {
            let some = Genre::for_film(None, Some(1_800), &[Theme::Action], &[], seed, 5);
            let own = some.iter().filter(|g| g.scenes[0] == Theme::Action).count();
            assert!(own >= 3, "{seed}: {own} of {some:?}");
        }
        // Nobody rides a bike down a mountain to a waltz.
        let fast = Genre::for_film(None, Some(1_500), &[Theme::Action], &[], 7, 5);
        assert!(
            fast.iter().filter(|g| g.tempo.1 >= 96).count() >= 4,
            "{fast:?}"
        );
    }

    #[test]
    fn no_style_is_left_without_music() {
        let all = Genre::all();
        for template in Template::bundled() {
            assert!(
                all.iter().any(|g| g.templates.contains(&template.id)),
                "{}",
                template.id
            );
        }
    }

    #[test]
    fn a_wish_comes_last() {
        let words = Genre::find("chillout").unwrap().words(" bez gitary ");
        assert!(words.ends_with("Above all: bez gitary"));
        assert!(words.contains("About 87 beats"));
    }
}

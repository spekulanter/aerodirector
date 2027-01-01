//! Kinds of music that suit films from a drone, and the styles of film that
//! suit them.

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
        }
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

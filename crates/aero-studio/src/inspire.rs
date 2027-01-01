//! What keeps new music from sounding like the last one: kinds of music and
//! surprises that were not used lately, in this film or in another one.

use crate::{FilmView, Recipe, Studio};
use aero_planner::{Genre, ideas};

/// Kinds of music a composer chooses from.
const KINDS: usize = 5;
/// Tracks made lately whose kind does not come again.
const KINDS_BACK: usize = 10;
/// Tracks made lately whose surprises do not come again.
const IDEAS_BACK: usize = 7;

/// One of several tracks ordered together: `turn` of `of`, all with the same
/// number, so that none of them knows what the others got and still differs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Draw {
    pub number: u32,
    pub turn: u32,
    pub of: u32,
}

impl Draw {
    pub const fn one(number: u32) -> Self {
        Self {
            number,
            turn: 0,
            of: 1,
        }
    }
}

impl Studio {
    /// The tracks made here with what they were made from, the newest first.
    pub fn made_music(&self) -> Vec<(String, Recipe)> {
        let mut made: Vec<_> = self
            .music_files()
            .into_iter()
            .filter_map(|name| {
                let recipe = self.recipe_of(&name)?;
                Some((self.recipe_time(&name)?, name, recipe))
            })
            .collect();
        made.sort_by_key(|one| std::cmp::Reverse(one.0));
        made.into_iter()
            .map(|(_, name, recipe)| (name, recipe))
            .collect()
    }

    /// Five surprises that were not used lately.
    pub fn ideas_for_music(&self, draw: Draw) -> Vec<String> {
        let made = self.made_music().into_iter().take(IDEAS_BACK);
        let mut used: Vec<String> = made.flat_map(|(_, recipe)| recipe.ideas).collect();
        for turn in 0..draw.turn {
            let taken = ideas(draw.number.wrapping_add(turn), &used);
            used.extend(taken);
        }
        ideas(draw.number.wrapping_add(draw.turn), &used)
    }

    /// Kinds of music that suit a film and were not made lately.
    pub fn kinds_for_film(&self, mood: Option<&str>, film: &FilmView, draw: Draw) -> Vec<Genre> {
        let made = self.made_music().into_iter().take(KINDS_BACK);
        let heard: Vec<String> = made.filter_map(|(_, recipe)| recipe.kind).collect();
        let of = draw.of.max(1) as usize;
        let mut all = Genre::for_film(
            mood,
            film.pace(),
            &film.themes(),
            &heard,
            draw.number,
            KINDS * of,
        );
        if let Some(mood) = mood {
            all.retain(|g| g.moods.iter().any(|one| one == mood));
        }
        let each = (all.len() / of).clamp(1, KINDS);
        let turn = draw.turn as usize % of;
        all.into_iter().skip(each * turn).take(each).collect()
    }

    /// The same as ids and words for whoever composes. Each has a tempo that
    /// suits the cuts of the film, out of what `range` leaves of its own.
    /// `peak` is the high point in milliseconds of the music.
    pub fn kinds_in_words(
        &self,
        mood: Option<&str>,
        film: &FilmView,
        peak: Option<u32>,
        draw: Draw,
        range: impl Fn((u32, u32)) -> (u32, u32),
    ) -> Vec<(String, String)> {
        let number = u64::from(draw.number) + u64::from(draw.turn);
        self.kinds_for_film(mood, film, draw)
            .into_iter()
            .map(|g| {
                let bpm = aero_music::tempo_for(range(g.tempo), &film.cuts, peak, number);
                let words = g.words_at(bpm, "");
                (g.id, words)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Places;
    use std::collections::BTreeSet;

    fn studio(folder: &std::path::Path) -> Studio {
        let at = |name: &str| folder.join(name);
        Studio::new(Places {
            ffmpeg: at("no-ffmpeg"),
            cache: at("cache"),
            music: at("music"),
            sounds: at("sounds"),
            templates: at("templates"),
            titles: at("titles.json"),
            taste: at("taste.json"),
            intros: at("intros"),
            ready: at("ready"),
        })
    }

    #[test]
    fn what_was_made_lately_does_not_come_again() {
        let folder = std::env::temp_dir().join(format!("aero-inspire-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        let studio = studio(&folder);
        let film = FilmView::default();
        for number in 0..6 {
            let draw = Draw::one(number * 77);
            let kinds = studio.kinds_for_film(None, &film, draw);
            let ideas = studio.ideas_for_music(draw);
            assert_eq!((kinds.len(), ideas.len()), (KINDS, 5));
            for (_, recipe) in studio.made_music() {
                assert!(kinds.iter().all(|k| Some(&k.id) != recipe.kind.as_ref()));
                assert!(ideas.iter().all(|i| !recipe.ideas.contains(i)));
            }
            let name = studio.store_music("Jar (GPT).wav", b"RIFF").unwrap();
            let recipe = Recipe {
                brief: "x".into(),
                kind: Some(kinds[0].id.clone()),
                ideas,
                ..Recipe::default()
            };
            studio.keep_recipe(&name, &recipe);
        }
        assert_eq!(studio.made_music().len(), 6);

        // Three ordered together have nothing in common.
        for mood in [None, Some("calm"), Some("tense")] {
            let (mut kinds, mut ideas) = (Vec::new(), Vec::new());
            for turn in 0..3 {
                let draw = Draw {
                    number: 9,
                    turn,
                    of: 3,
                };
                kinds.extend(
                    studio
                        .kinds_for_film(mood, &film, draw)
                        .into_iter()
                        .map(|g| g.id),
                );
                ideas.extend(studio.ideas_for_music(draw));
            }
            assert!(kinds.len() >= 6, "{mood:?} {kinds:?}");
            assert_eq!(kinds.iter().collect::<BTreeSet<_>>().len(), kinds.len());
            assert_eq!(ideas.iter().collect::<BTreeSet<_>>().len(), 15);
        }
        let _ = std::fs::remove_dir_all(&folder);
    }
}

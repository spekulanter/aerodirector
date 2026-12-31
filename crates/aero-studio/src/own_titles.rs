//! Titles the person made and wants to have for every film: text, letters,
//! decoration, place and length, in one small file.

use crate::Studio;
use aero_core::style::{TitleDesign, is_title_text};
use serde::{Deserialize, Serialize};

const MOST: usize = 60;
const LONGEST_MS: u32 = 60_000;

/// It is known by its text; saving another one with the same text replaces it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct OwnTitle {
    pub text: String,
    pub design: TitleDesign,
    pub ms: u32,
}

impl OwnTitle {
    fn is_valid(&self) -> bool {
        !self.text.trim().is_empty()
            && is_title_text(&self.text)
            && self.design.is_valid()
            && (1..=LONGEST_MS).contains(&self.ms)
    }
}

impl Studio {
    /// The last saved one comes first. What cannot be read is left out.
    pub fn own_titles(&self) -> Vec<OwnTitle> {
        std::fs::read_to_string(&self.places().titles)
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|title| serde_json::from_value(title).ok())
            .filter(OwnTitle::is_valid)
            .collect()
    }

    pub fn keep_title(&self, title: OwnTitle) -> Result<Vec<OwnTitle>, String> {
        if !title.is_valid() {
            return Err("this title cannot be saved".into());
        }
        let mut all = self.own_titles();
        all.retain(|t| t.text != title.text);
        all.insert(0, title);
        all.truncate(MOST);
        self.write_titles(all)
    }

    pub fn forget_title(&self, text: &str) -> Result<Vec<OwnTitle>, String> {
        let mut all = self.own_titles();
        all.retain(|t| t.text != text);
        self.write_titles(all)
    }

    fn write_titles(&self, all: Vec<OwnTitle>) -> Result<Vec<OwnTitle>, String> {
        let path = &self.places().titles;
        let write = || -> std::io::Result<()> {
            if let Some(folder) = path.parent() {
                std::fs::create_dir_all(folder)?;
            }
            // Never half a list.
            let fresh = path.with_extension("new");
            std::fs::write(&fresh, serde_json::to_string_pretty(&all)?)?;
            std::fs::rename(fresh, path)
        };
        write().map_err(|_| "the titles could not be saved".to_owned())?;
        Ok(all)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Places;
    use aero_core::style::TitleDecor;

    #[test]
    fn titles_are_kept_replaced_and_forgotten() {
        let folder = std::env::temp_dir().join(format!("aero-titles-{}", std::process::id()));
        let place = |name: &str| folder.join(name);
        let studio = Studio::new(Places {
            ffmpeg: "ffmpeg".into(),
            cache: place("cache"),
            music: place("music"),
            sounds: place("sounds"),
            templates: place("templates"),
            titles: place("titles.json"),
            taste: place("taste"),
            intros: place("intros"),
            ready: place("ready"),
        });
        assert!(studio.own_titles().is_empty());
        let title = |text: &str, ms| OwnTitle {
            text: text.into(),
            design: TitleDecor::Stamp.design("máj 2026"),
            ms,
        };
        studio.keep_title(title("Leto", 4000)).unwrap();
        studio.keep_title(title("Zima", 5000)).unwrap();
        studio.keep_title(title("Leto", 6000)).unwrap();
        assert_eq!(
            studio.own_titles(),
            [title("Leto", 6000), title("Zima", 5000)]
        );
        for wrong in [
            title(" ", 4000),
            title("Dva\nriadky", 4000),
            title("Leto", 0),
        ] {
            assert!(studio.keep_title(wrong).is_err());
        }
        assert_eq!(studio.forget_title("Leto").unwrap().len(), 1);
        // A damaged entry does not take the others away.
        let text = std::fs::read_to_string(place("titles.json")).unwrap();
        std::fs::write(
            place("titles.json"),
            text.replacen('[', "[{\"text\": 7},", 1),
        )
        .unwrap();
        assert_eq!(studio.own_titles(), [title("Zima", 5000)]);
        let _ = std::fs::remove_dir_all(folder);
    }
}

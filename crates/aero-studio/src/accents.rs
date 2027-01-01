//! The sounds of the edit as files, and the accents of a film as sounds on its
//! cuts.

use crate::{Origin, SoundCard, Studio, next_sound_id};
use aero_core::{
    ids::ClipId,
    sound::{Accent, Sound, SoundPlace},
};
use aero_planner::{FilmPlan, PlannedAccent, breath};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Folder beside the sounds of the library.
pub(crate) const ACCENTS: &str = "accents";
/// Changes when an accent sounds different, so that old films keep theirs.
const EDITION: u32 = 1;

/// An accent and what is known about its sound.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct AccentCard {
    pub accent: Accent,
    pub name: String,
    pub sound: SoundCard,
}

fn accent_file(accent: Accent) -> String {
    format!("accent-{}-{EDITION}.wav", accent.name())
}

/// For the person.
fn label(accent: Accent) -> &'static str {
    match accent {
        Accent::Whoosh => "Švih",
        Accent::Swish => "Rýchly švih",
        Accent::Riser => "Nábeh",
        Accent::Reverse => "Spätný činel",
        Accent::Drop => "Hlboký pád",
        Accent::Impact => "Náraz",
        Accent::Boom => "Vzdialený úder",
        Accent::Shimmer => "Trblietanie",
        Accent::Glitch => "Porucha",
    }
}

fn accent_sound(card: &AccentCard, id: u32, planned: &PlannedAccent) -> Sound {
    let whole = card.sound.length_ms;
    let cue = card.sound.cue_ms.min(whole);
    // A rise is as long as the moment it fills; its end stays on the cut.
    let start = planned
        .length_ms
        .map_or(0, |length| cue.saturating_sub(length));
    Sound {
        id,
        name: card.name.clone(),
        file_path: card.sound.path.clone(),
        file_ms: whole,
        start_ms: start,
        length_ms: whole - start,
        cue_ms: cue - start,
        place: SoundPlace::Cut {
            clip_id: planned.clip_id,
            offset_ms: planned.offset_ms,
        },
        db_tenths: planned.db_tenths,
        side: 0,
        fade_in_ms: if start > 0 { (cue - start) / 2 } else { 0 },
        fade_out_ms: 0,
        duck_tenths: 0,
        protected: false,
    }
}

impl Studio {
    /// The file of an accent, made when it is wanted for the first time. It
    /// lies beside the library, because films keep pointing at it.
    pub fn accent(&self, accent: Accent) -> Result<AccentCard, String> {
        let folder = self.places().sounds.join(ACCENTS);
        let path: PathBuf = folder.join(accent_file(accent));
        let made = aero_music::accent_times(accent);
        if !path.is_file() {
            let sound = aero_music::render_accent(accent);
            let save = || -> std::io::Result<()> {
                std::fs::create_dir_all(&folder)?;
                // Nobody may find half a file.
                let part = path.with_extension(format!("{}.part", std::process::id()));
                std::fs::write(&part, &sound.wav)?;
                std::fs::rename(&part, &path)
            };
            save().map_err(|_| "the accent could not be saved".to_owned())?;
        }
        let wave = self.wave_of(&path);
        Ok(AccentCard {
            accent,
            name: label(accent).to_owned(),
            sound: SoundCard {
                file: accent_file(accent),
                path,
                length_ms: made.length_ms,
                from_ms: 0,
                to_ms: made.length_ms,
                cue_ms: made.cue_ms,
                rise_ms: 0,
                fall_ms: 0,
                wave,
                origin: Origin::Own,
            },
        })
    }

    pub fn accents(&self) -> Result<Vec<AccentCard>, String> {
        Accent::ALL.into_iter().map(|a| self.accent(a)).collect()
    }

    /// Planned accents as sounds for the film, numbered from `first`.
    pub fn accent_sounds(
        &self,
        planned: &[PlannedAccent],
        first: u32,
    ) -> Result<Vec<Sound>, String> {
        planned
            .iter()
            .zip(first..)
            .map(|(p, id)| Ok(accent_sound(&self.accent(p.accent)?, id, p)))
            .collect()
    }

    /// Give a planned film the files of its accents.
    pub(crate) fn dress(&self, plan: &mut FilmPlan) -> Result<(), String> {
        plan.sounds = self.accent_sounds(&plan.accents, 1)?;
        Ok(())
    }

    /// `sounds` with this accent on the cut of `clip`, instead of the same one
    /// there.
    pub fn with_accent(
        &self,
        sounds: &[Sound],
        planned: &PlannedAccent,
    ) -> Result<Vec<Sound>, String> {
        let card = self.accent(planned.accent)?;
        let mut all: Vec<Sound> = sounds
            .iter()
            .filter(|s| s.cut() != Some(planned.clip_id) || s.file_path != card.sound.path)
            .cloned()
            .collect();
        all.push(accent_sound(&card, next_sound_id(sounds), planned));
        Ok(all)
    }

    /// `sounds` with a rise into the cut of `clip` and a hit on it. All accents
    /// that were there go.
    pub fn with_breath(
        &self,
        sounds: &[Sound],
        clip: ClipId,
        from_ms: u32,
        cut_ms: u32,
    ) -> Result<Vec<Sound>, String> {
        let mut all: Vec<Sound> = sounds
            .iter()
            .filter(|s| s.cut() != Some(clip))
            .cloned()
            .collect();
        let planned = breath(clip, from_ms, cut_ms);
        all.extend(self.accent_sounds(&planned, next_sound_id(sounds))?);
        Ok(all)
    }
}

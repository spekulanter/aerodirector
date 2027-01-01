//! From a wish ("a calm half minute") to an exact film plan.

use crate::{
    Studio,
    belongs::{Origin, film_key},
};
use aero_analysis::AnalysisReport;
use aero_api::{MediaDescriptor, MediaRole, ProjectSession, SessionError, ShotNote};
use aero_core::{history::Rev, ids::ClipId, ids::MediaId, style::TitleDecor, time::FrameRate};
use aero_music::{Band, Course, Mood};
use aero_planner::{
    Accents, Beats, FilmMusicChoice, FilmPlan, FilmRequest, FilmShot, Pick, Template, film_shots,
    next_clip_id, plan_film,
};
use std::sync::Arc;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum MusicChoice {
    /// The library track that suits the template best, or composed music when
    /// the library is empty.
    #[default]
    Auto,
    Silent,
    /// Music made for exactly this film by the built-in composer.
    Compose,
    /// A file of the library.
    Track(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TemplateChoice {
    Id(String),
    /// Written for this film.
    Own(Box<Template>),
}

/// What the director asks for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FilmOrder {
    pub template: TemplateChoice,
    pub seconds: Option<u32>,
    /// Shots in film order; empty lets the studio choose.
    pub picks: Vec<Pick>,
    pub title: String,
    pub subtitle: String,
    /// What is drawn around the name; `None` leaves it to the template.
    pub decor: Option<TitleDecor>,
    /// A name over the last picture; empty for none.
    pub sign_off: String,
    /// How much the edit is heard; `None` leaves it to the template.
    pub accents: Option<Accents>,
    pub music: MusicChoice,
    pub seed: u64,
}

/// The parts of a project a film is planned from.
#[derive(Clone, Debug)]
pub struct FilmBase {
    pub media: Vec<MediaDescriptor>,
    pub notes: Vec<ShotNote>,
    pub rate: FrameRate,
    pub revision: Rev,
    pub first_clip_id: ClipId,
    /// The name what is made for this film is remembered under.
    pub film: Option<String>,
}

impl FilmBase {
    pub fn of(session: &ProjectSession) -> Result<Self, SessionError> {
        Ok(Self {
            media: session
                .media_list()
                .iter()
                .filter(|m| m.role == MediaRole::Footage)
                .cloned()
                .collect(),
            notes: session.shot_notes().to_vec(),
            rate: session.sequence_settings().0,
            revision: session.revision_state().revision,
            first_clip_id: next_clip_id(session)?,
            film: film_key(session),
        })
    }

    pub fn shots(&self, reports: &[(MediaId, Arc<AnalysisReport>)]) -> Vec<FilmShot> {
        film_shots(&self.media, reports, &self.notes)
    }
}

/// Tracks listened to when choosing one automatically.
const MOST_TRACKS: usize = 24;

fn mood(name: &str) -> Mood {
    Mood::ALL
        .into_iter()
        .find(|m| m.name() == name)
        .unwrap_or(Mood::Warm)
}

/// How far a track's tempo is from the wanted range, in hundredths of a beat
/// per minute. Half and double tempo feel related, so they count as near.
fn tempo_distance(bpm_x100: u32, (from, to): (u32, u32)) -> u32 {
    let off = |bpm: u32| {
        if bpm < from * 100 {
            from * 100 - bpm
        } else {
            bpm.saturating_sub(to * 100)
        }
    };
    off(bpm_x100)
        .min(off(bpm_x100 * 2) + 1000)
        .min(off(bpm_x100 / 2) + 1000)
}

impl Studio {
    /// Bundled templates and the person's own, which win over bundled ones
    /// with the same id.
    pub fn templates(&self) -> Vec<Template> {
        let mut all = Template::bundled();
        let mut own: Vec<Template> = std::fs::read_dir(&self.places().templates)
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| std::fs::read_to_string(e.path()).ok())
            .filter_map(|text| Template::from_json(&text).ok())
            .collect();
        own.sort_by(|a, b| a.name.cmp(&b.name));
        all.retain(|t| own.iter().all(|o| o.id != t.id));
        all.extend(own);
        if let Some(style) = self.own_style() {
            all.retain(|t| t.id != style.id);
            all.insert(0, style);
        }
        all
    }

    /// Keep a template for later films. A bundled one cannot be replaced.
    pub fn save_template(&self, template: &Template) -> Result<(), String> {
        template.check().map_err(|e| e.to_string())?;
        if template.id == crate::OWN_STYLE
            || Template::bundled().iter().any(|t| t.id == template.id)
        {
            return Err(format!(
                "{:?} is a bundled template; use another id",
                template.id
            ));
        }
        let folder = &self.places().templates;
        let save = || -> std::io::Result<()> {
            std::fs::create_dir_all(folder)?;
            let text = serde_json::to_string_pretty(template)?;
            std::fs::write(folder.join(format!("{}.json", template.id)), text)
        };
        save().map_err(|_| "the template could not be saved".into())
    }

    /// Plan a film. Nothing in the project changes; composed music is saved in
    /// the library unless this is only a rehearsal.
    pub fn plan(
        &self,
        order: &FilmOrder,
        base: &FilmBase,
        shots: &[FilmShot],
        rehearsal: bool,
    ) -> Result<FilmPlan, String> {
        let template = match &order.template {
            TemplateChoice::Own(template) => {
                template.check().map_err(|e| e.to_string())?;
                (**template).clone()
            }
            TemplateChoice::Id(id) => {
                let all = self.templates();
                let ids: Vec<&str> = all.iter().map(|t| t.id.as_str()).collect();
                all.iter()
                    .find(|t| t.id == *id)
                    .map(|t| self.to_taste(t.clone()))
                    .ok_or_else(|| format!("unknown template {id:?}; use {}", ids.join(", ")))?
            }
        };
        let template = match order.accents {
            Some(accents) => template.with_accents(accents),
            None => template,
        };
        let template = match order.decor {
            Some(decor) => template.with_decor(decor),
            None => template,
        };
        let mut remarks = Vec::new();
        let music = match &order.music {
            MusicChoice::Silent | MusicChoice::Compose => None,
            MusicChoice::Track(name) => {
                let track = self.track(name).map_err(|e| e.to_string())?;
                Some((
                    track.file,
                    track.rhythm.map_or_else(no_beats, |r| Beats {
                        at_ms: r.beats_ms,
                        first_bar: r.first_bar,
                        peak_ms: r.peak_ms,
                        energy: r.energy,
                    }),
                ))
            }
            MusicChoice::Auto => self.suitable_track(&template, order, base.film.as_deref()),
        };
        let mut request = FilmRequest {
            template,
            seconds: order.seconds,
            rate: base.rate,
            seed: order.seed,
            first_clip_id: base.first_clip_id,
            picks: order.picks.clone(),
            title: order.title.clone(),
            subtitle: order.subtitle.clone(),
            sign_off: order.sign_off.clone(),
            music: None,
        };
        if let Some((name, beats)) = music {
            let path = self.music_path(&name).map_err(|e| e.to_string())?;
            request.music = Some(FilmMusicChoice {
                file: path.to_string_lossy().into_owned(),
                volume_db_tenths: 0,
                beats,
            });
        }
        let mut plan = plan_film(&request, shots).map_err(|e| e.to_string())?;
        if order.music == MusicChoice::Silent {
            plan.compose = None;
        }
        if let Some(wanted) = plan.compose.clone()
            && !rehearsal
        {
            // Another film gets other music, and so does the next try.
            let seed = base
                .film
                .iter()
                .flat_map(|film| film.bytes())
                .fold(0u64, |sum, b| (sum * 31 + u64::from(b)) % 100_000)
                + wanted.seed % 100_000;
            let mood = mood(&wanted.mood);
            let band = Band::pick(Some(mood), Some(wanted.bpm), seed);
            let name = format!(
                "aero-{}-{}bpm-{}s-{}-{seed}.wav",
                wanted.mood,
                wanted.bpm,
                wanted.seconds,
                band.name()
            );
            let name = if self.music_path(&name).is_ok() {
                name
            } else {
                let score = aero_music::compose(&aero_music::ComposeSpec {
                    seed,
                    bpm: wanted.bpm,
                    seconds: wanted.seconds,
                    mood,
                    peak_bar: wanted.peak_bar,
                    band: Some(band),
                    course: Course::Grows,
                    instruments: Vec::new(),
                    drums: None,
                    scenes: Vec::new(),
                });
                self.store_score(&name, &score, wanted.peak_bar)
                    .map_err(|e| e.to_string())?
            };
            if let Some(film) = &base.film {
                self.music_is_for(&name, film);
            }
            let path = self.music_path(&name).map_err(|e| e.to_string())?;
            plan.music = Some((path.to_string_lossy().into_owned(), 0, 0));
        }
        if !rehearsal {
            self.dress(&mut plan)?;
        }
        remarks.append(&mut plan.remarks);
        plan.remarks = remarks;
        Ok(plan)
    }

    /// The library track whose tempo suits the template best. Tracks shorter
    /// than the film are left out, and those made for other films.
    fn suitable_track(
        &self,
        template: &Template,
        order: &FilmOrder,
        film: Option<&str>,
    ) -> Option<(String, Beats)> {
        let mut names: Vec<String> = self
            .music_files()
            .into_iter()
            // Music composed for an earlier film would not fit this one.
            .filter(|n| !n.starts_with("aero-"))
            .filter(|n| self.music_origin(n, film) != Origin::OtherFilm)
            .collect();
        if names.len() > MOST_TRACKS {
            let start = usize::try_from(order.seed).unwrap_or(0) % names.len();
            names.rotate_left(start);
            names.truncate(MOST_TRACKS);
        }
        let needed = u64::from(order.seconds.unwrap_or(60)) * 1000;
        let mut fitting: Vec<(u32, String, Beats)> = self
            .tracks(&names)
            .into_iter()
            .filter_map(|track| {
                let r = track.rhythm?;
                (u64::from(r.length_ms) >= needed).then(|| {
                    (
                        tempo_distance(r.bpm_x100, template.tempo),
                        track.file,
                        Beats {
                            at_ms: r.beats_ms,
                            first_bar: r.first_bar,
                            peak_ms: r.peak_ms,
                            energy: r.energy,
                        },
                    )
                })
            })
            .collect();
        fitting.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
        let best = fitting.first()?.0;
        // Among about equally good tracks another try gives another one.
        let same = fitting.iter().filter(|t| t.0 <= best + 300).count();
        let pick = usize::try_from(order.seed).unwrap_or(0) % same;
        let (_, name, beats) = fitting.swap_remove(pick);
        Some((name, beats))
    }
}

fn no_beats() -> Beats {
    Beats {
        at_ms: Vec::new(),
        first_bar: 0,
        peak_ms: 0,
        energy: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn related_tempos_are_near() {
        assert_eq!(tempo_distance(10_000, (90, 110)), 0);
        assert_eq!(tempo_distance(12_000, (90, 110)), 1000);
        assert_eq!(tempo_distance(20_000, (90, 110)), 1000);
        assert_eq!(tempo_distance(5_000, (90, 110)), 1000);
        assert_eq!(tempo_distance(14_000, (90, 110)), 3000);
    }
}

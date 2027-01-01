//! A film template: how a kind of film is built, as plain data.
//!
//! The bundled templates are JSON files; an AI director or a person can write
//! more. A template only holds closed choices and bounded numbers, so a wrong
//! one is refused with a reason and can never do anything unexpected.

use crate::rhythm::{self, Rhythm};
use aero_analysis::shots::ShotKind;
use aero_api::ShotRole;
use aero_core::{
    model::{CreativeLook, TransitionKind},
    style::{
        Bars, ClipEffect, SpeedRamp, TitleAnimation, TitleDecor, TitlePosition, TitleStyle,
        is_default,
    },
};
use serde::{Deserialize, Serialize};

/// One part of the film.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Act {
    pub name: String,
    /// Percent of the film.
    pub share: u32,
    /// Usual shot lengths, in beats. They say how calm or fast the act is; how
    /// long and short shots follow each other is up to `rhythm`.
    pub beats: Vec<u32>,
    #[serde(default, skip_serializing_if = "is_default")]
    pub rhythm: Rhythm,
    /// Runs of shot lengths in beats, as they follow each other in films that
    /// are a model for this one. With them `rhythm` has nothing to say.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub phrases: Vec<Vec<u32>>,
    pub roles: Vec<ShotRole>,
    /// Camera moves that suit this part, best first.
    pub moves: Vec<ShotKind>,
    /// Percent of the cuts inside this part without a transition.
    pub hard_cuts: u32,
    /// The first one leads into this part. Where one is written more than once,
    /// the numbers are shares of the whole film instead.
    pub transitions: Vec<TransitionKind>,
    /// Playback speeds to try, best first, in percent.
    #[serde(default = "normal_speed")]
    pub speeds: Vec<u16>,
    /// The first cut of this part is always hard.
    #[serde(default)]
    pub enter_hard: bool,
    /// The high point of the music belongs to the start of this part.
    #[serde(default)]
    pub peak: bool,
    /// How the speed changes inside the clips that have the frames for it.
    #[serde(default, skip_serializing_if = "is_default")]
    pub ramp: SpeedRamp,
    /// What happens to the picture of every clip in this part.
    #[serde(default, skip_serializing_if = "is_default")]
    pub effect: ClipEffect,
    /// Only the first clip of this part has the effect.
    #[serde(default, skip_serializing_if = "is_default")]
    pub effect_once: bool,
    /// The bar before this part holds its breath: the music goes behind a wall,
    /// then it drops on the first cut. Needs `accents`.
    #[serde(default, skip_serializing_if = "is_default")]
    pub breath: bool,
    /// The picture is black for so long before the first cut of this part, in
    /// milliseconds: a moment of nothing, and the cut hits.
    #[serde(default, skip_serializing_if = "is_default")]
    pub black_ms: u32,
    /// This part is one flight without a cut.
    #[serde(default, skip_serializing_if = "is_default")]
    pub one_shot: bool,
    /// One longer shot of this part jumps ahead in its own footage, on beats.
    #[serde(default, skip_serializing_if = "is_default")]
    pub jump_cut: bool,
    /// The light this part starts with.
    #[serde(default, skip_serializing_if = "is_default")]
    pub light: Light,
    /// Let the horizon of some moving shots lean, as a racing drone's does.
    #[serde(default, skip_serializing_if = "is_default")]
    pub lean: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Light {
    #[default]
    Any,
    Dark,
    Bright,
}

/// How much the edit itself is heard.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Accents {
    #[default]
    None,
    /// The high point and the transitions that move, quietly.
    Soft,
    /// Also fast hard cuts.
    Full,
}

fn some_contrast() -> u8 {
    35
}

fn normal_speed() -> Vec<u16> {
    vec![100]
}

fn full() -> u8 {
    100
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TitlePlan {
    pub style: TitleStyle,
    pub position: TitlePosition,
    #[serde(default)]
    pub animation: TitleAnimation,
    /// What is drawn around it; it brings letters and a place of its own.
    #[serde(default, skip_serializing_if = "is_plain")]
    pub decor: TitleDecor,
}

fn is_plain(decor: &TitleDecor) -> bool {
    *decor == TitleDecor::None
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Template {
    /// Lower-case letters, digits and dashes.
    pub id: String,
    pub name: String,
    /// One sentence for people.
    #[serde(default)]
    pub about: String,
    /// When and how to use it, for an AI director.
    #[serde(default)]
    pub guide: String,
    /// Tempo of composed music, from and to, in beats per minute.
    pub tempo: (u32, u32),
    /// Mood of composed music: epic, calm, warm, dark or bright.
    pub mood: String,
    /// Fastest movement at the picture edge that still suits the film, in
    /// hundredths of a percent of the frame per second.
    pub max_motion: u32,
    /// Keep the shots in the order they were filmed.
    #[serde(default)]
    pub in_order: bool,
    pub acts: Vec<Act>,
    #[serde(default)]
    pub look: CreativeLook,
    #[serde(default = "full")]
    pub look_strength: u8,
    #[serde(default)]
    pub grain: u8,
    #[serde(default)]
    pub vignette: u8,
    #[serde(default)]
    pub bars: Bars,
    #[serde(default)]
    pub fade_in_ms: u32,
    #[serde(default)]
    pub fade_out_ms: u32,
    /// Give shots that stand still a slow digital move.
    #[serde(default)]
    pub still_motion: bool,
    /// Speed up through the last shot before the peak.
    #[serde(default)]
    pub ramp_into_peak: bool,
    /// Shots a minute that change their speed on the way: they race to what
    /// matters and slow down there. Only where the footage has the frames.
    #[serde(default, skip_serializing_if = "is_default")]
    pub flights: u8,
    /// Calm shots a minute, at normal speed and long enough to look around,
    /// between the fast ones. Without them a fast film only rushes.
    #[serde(default, skip_serializing_if = "is_default")]
    pub rests: u8,
    /// How much neighbours should differ in light, colour and place: 0 flows
    /// from like to like, 100 jumps from night to snow.
    #[serde(default = "some_contrast")]
    pub contrast: u8,
    /// End where the film began, so that the story closes.
    #[serde(default, skip_serializing_if = "is_default")]
    pub ring: bool,
    #[serde(default, skip_serializing_if = "is_default")]
    pub accents: Accents,
    /// How long one picture melts into the other, in milliseconds. Without it a
    /// blend lasts one beat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend_ms: Option<u32>,
    /// Films this style was learnt from last this long. The shots of a shorter
    /// film are shorter, too, or it would have only two of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_seconds: Option<u32>,
    pub title: TitlePlan,
}

/// How often the film cuts, compared with its template.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Pace {
    Calm,
    #[default]
    AsTemplate,
    Fast,
}

/// How much the film does besides cutting, compared with its template.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Effects {
    /// Hard cuts and normal speed only.
    None,
    #[default]
    AsTemplate,
    Many,
}

/// Most cuts without a transition, in percent, when many effects are wanted.
const FEW_HARD_CUTS: u32 = 35;

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum TemplateError {
    #[error("not a template: {0}")]
    Json(String),
    #[error("template {0}")]
    Bad(String),
}

const MOODS: [&str; 5] = ["epic", "calm", "warm", "dark", "bright"];

const BUNDLED: [&str; 20] = [
    include_str!("../templates/odhalenie.json"),
    include_str!("../templates/velke-vyhlady.json"),
    include_str!("../templates/zlata-hodina.json"),
    include_str!("../templates/farba-sa-vracia.json"),
    include_str!("../templates/nad-oblakmi.json"),
    include_str!("../templates/pokojna-krajina.json"),
    include_str!("../templates/cestovatelsky-dennik.json"),
    include_str!("../templates/album.json"),
    include_str!("../templates/showreel.json"),
    include_str!("../templates/fpv.json"),
    include_str!("../templates/energia.json"),
    include_str!("../templates/speed-ramp.json"),
    include_str!("../templates/do-rytmu.json"),
    include_str!("../templates/negativ.json"),
    include_str!("../templates/letny-den.json"),
    include_str!("../templates/spomienky.json"),
    include_str!("../templates/miniaturny-svet.json"),
    include_str!("../templates/filmova-drama.json"),
    include_str!("../templates/mesto-a-stavby.json"),
    include_str!("../templates/cisty-strih.json"),
];

impl Template {
    /// The templates that come with the app, in display order.
    pub fn bundled() -> Vec<Self> {
        BUNDLED
            .iter()
            .map(|text| Self::from_json(text).expect("bundled templates are tested"))
            .collect()
    }

    pub fn from_json(text: &str) -> Result<Self, TemplateError> {
        let template: Self =
            serde_json::from_str(text).map_err(|e| TemplateError::Json(e.to_string()))?;
        template.check()?;
        Ok(template)
    }

    /// How a film in this style is cut, for a small drawing: shot lengths of
    /// every act in a film of `beats` beats.
    pub fn pattern(&self, beats: u32) -> Vec<Vec<u32>> {
        let peak = self.acts.iter().position(|a| a.peak);
        let mut turn = 0;
        self.acts
            .iter()
            .enumerate()
            .map(|(i, act)| {
                let whole = ((beats * act.share + 50) / 100) as usize;
                let rhythm = act.rhythm.of(i, self.acts.len(), peak);
                // Always the same drawing for the same style.
                let mut turns = |n| {
                    turn += 1;
                    turn % n
                };
                let limits = (1, usize::MAX);
                if act.phrases.is_empty() {
                    rhythm::lengths(rhythm, &act.beats, whole, limits, &mut turns)
                } else {
                    rhythm::own_lengths(&act.phrases, whole, limits, &mut turns)
                }
                .into_iter()
                .map(|b| u32::try_from(b).unwrap_or(u32::MAX))
                .collect()
            })
            .collect()
    }

    /// The style for a film of this length. Learnt from longer ones, its shots
    /// get shorter, but not as much as the film does.
    #[must_use]
    pub fn for_seconds(mut self, seconds: u32) -> Self {
        let Some(model) = self.model_seconds.filter(|m| *m > seconds) else {
            return self;
        };
        let percent = (u64::from(seconds) * 10_000 / u64::from(model))
            .isqrt()
            .max(30);
        let percent = u32::try_from(percent).unwrap_or(100);
        for act in &mut self.acts {
            for beats in act.beats.iter_mut().chain(act.phrases.iter_mut().flatten()) {
                // Pairs of beats, so that cuts stay on the strong ones.
                *beats = ((*beats * percent + 100) / 200 * 2).max((*beats).min(2));
            }
        }
        self
    }

    /// The same kind of film, calmer or faster, plainer or richer.
    #[must_use]
    pub fn tuned(mut self, pace: Pace, effects: Effects) -> Self {
        for act in &mut self.acts {
            for beats in act.beats.iter_mut().chain(act.phrases.iter_mut().flatten()) {
                *beats = match pace {
                    Pace::Calm => (*beats * 2).min(32),
                    Pace::AsTemplate => *beats,
                    // Two beats are the shortest shot the eye can still read.
                    Pace::Fast => (*beats / 2).max((*beats).min(2)),
                };
            }
            match effects {
                Effects::None => {
                    act.hard_cuts = 100;
                    act.speeds = normal_speed();
                    act.ramp = SpeedRamp::None;
                    act.effect = ClipEffect::None;
                    act.black_ms = 0;
                    act.jump_cut = false;
                }
                Effects::AsTemplate => {}
                Effects::Many => {
                    act.hard_cuts = act.hard_cuts.min(FEW_HARD_CUTS);
                    for kind in [
                        TransitionKind::ZoomPunch,
                        TransitionKind::BeatZoom,
                        TransitionKind::Portal,
                        TransitionKind::ZoomThrough,
                        TransitionKind::WhipLeft,
                        TransitionKind::WhipRight,
                        TransitionKind::LightLeak,
                    ] {
                        if !act.transitions.contains(&kind) {
                            act.transitions.push(kind);
                        }
                    }
                }
            }
        }
        match effects {
            Effects::None => {
                self = self.with_accents(Accents::None);
                self.still_motion = false;
                self.ramp_into_peak = false;
                self.flights = 0;
                self.title.animation = TitleAnimation::Own;
                self.title.decor = TitleDecor::None;
            }
            Effects::AsTemplate => {}
            Effects::Many => {
                if self.accents == Accents::Soft {
                    self.accents = Accents::Full;
                }
                self.still_motion = true;
                self.ramp_into_peak = true;
                self.flights = (self.flights * 2).max(4);
                if self.title.animation == TitleAnimation::Own {
                    self.title.animation = match self.title.style {
                        TitleStyle::Cinematic => TitleAnimation::Focus,
                        TitleStyle::Elegant => TitleAnimation::Letters,
                        TitleStyle::Bold => TitleAnimation::Slam,
                        TitleStyle::Caption => TitleAnimation::Typing,
                    };
                }
            }
        }
        self
    }

    /// The same film with this drawn around its name.
    #[must_use]
    pub fn with_decor(mut self, decor: TitleDecor) -> Self {
        self.title.decor = decor;
        self
    }

    /// The same film with the sounds of the edit as the person wants them.
    #[must_use]
    pub fn with_accents(mut self, accents: Accents) -> Self {
        self.accents = accents;
        match accents {
            Accents::None => self.acts.iter_mut().for_each(|a| a.breath = false),
            Accents::Soft => {}
            Accents::Full => {
                if self.acts.iter().all(|a| !a.breath) {
                    for act in self.acts.iter_mut().skip(1).filter(|a| a.peak) {
                        act.breath = true;
                    }
                }
            }
        }
        self
    }

    pub fn check(&self) -> Result<(), TemplateError> {
        let bad = |why: &str| Err(TemplateError::Bad(why.to_owned()));
        if self.id.is_empty()
            || self.id.len() > 60
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return bad("id must be 1 to 60 lower-case letters, digits or dashes");
        }
        let text =
            |s: &str, limit: usize| s.chars().count() <= limit && !s.chars().any(char::is_control);
        if self.name.trim().is_empty() || !text(&self.name, 60) {
            return bad("name must have 1 to 60 characters");
        }
        if !text(&self.about, 300) || !text(&self.guide, 600) {
            return bad("about may have 300 characters and guide 600, on one line");
        }
        let (from, to) = self.tempo;
        if from < 50 || to > 180 || from > to {
            return bad("tempo must be a range between 50 and 180");
        }
        if !MOODS.contains(&self.mood.as_str()) {
            return bad("mood must be epic, calm, warm, dark or bright");
        }
        if !(100..=20_000).contains(&self.max_motion) {
            return bad("max_motion must be 100 to 20000");
        }
        if self.look_strength > 100 || self.grain > 100 || self.vignette > 100 {
            return bad("look_strength, grain and vignette go from 0 to 100");
        }
        if self.contrast > 100 {
            return bad("contrast goes from 0 to 100");
        }
        if self
            .acts
            .first()
            .is_some_and(|a| a.breath || a.black_ms > 0)
        {
            return bad("the first act has nothing before it to hold its breath");
        }
        if self.acts.iter().any(|a| a.black_ms > 1500) {
            return bad("black_ms may be up to 1500");
        }
        if self.accents == Accents::None && self.acts.iter().any(|a| a.breath) {
            return bad("a breath needs accents soft or full");
        }
        if self.flights > 20 {
            return bad("flights may be up to 20 a minute");
        }
        if self.fade_in_ms > 8000 || self.fade_out_ms > 8000 {
            return bad("fades may last up to 8000 ms");
        }
        if self.blend_ms.is_some_and(|ms| !(200..=3000).contains(&ms)) {
            return bad("blend_ms goes from 200 to 3000");
        }
        if self
            .model_seconds
            .is_some_and(|s| !(10..=3600).contains(&s))
        {
            return bad("model_seconds goes from 10 to 3600");
        }
        if !(1..=8).contains(&self.acts.len()) {
            return bad("needs 1 to 8 acts");
        }
        if self.acts.iter().map(|a| u64::from(a.share)).sum::<u64>() != 100 {
            return bad("act shares must add up to 100");
        }
        if self.acts.iter().filter(|a| a.peak).count() > 1 {
            return bad("may have one act with the peak");
        }
        for act in &self.acts {
            if act.name.trim().is_empty() || !text(&act.name, 40) || act.share == 0 {
                return bad("acts need a name and a share");
            }
            if act.beats.is_empty()
                || act.beats.len() > 12
                || act.beats.iter().any(|b| !(1..=32).contains(b))
            {
                return bad("act beats must be 1 to 12 lengths of 1 to 32 beats");
            }
            if act.phrases.len() > 16
                || act.phrases.iter().any(|p| {
                    p.is_empty() || p.len() > 12 || p.iter().any(|b| !(1..=64).contains(b))
                })
            {
                return bad("act phrases may be up to 16 runs of 1 to 12 lengths of 1 to 64 beats");
            }
            if act.speeds.is_empty()
                || act.speeds.len() > 6
                || act.speeds.iter().any(|s| {
                    !(aero_core::source::SPEED_MIN_PCT..=aero_core::source::SPEED_MAX_PCT)
                        .contains(s)
                })
            {
                return bad("act speeds must be 1 to 6 values from 25 to 800");
            }
            if act.hard_cuts > 100 {
                return bad("hard_cuts is a percentage");
            }
            if act.hard_cuts < 100 && act.transitions.is_empty() {
                return bad("acts with soft cuts need transitions");
            }
        }
        Ok(())
    }
}

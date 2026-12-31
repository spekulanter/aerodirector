//! Where the edit itself is heard: a rise into the high point, a hit on it, air
//! rushing past in a whip. Everything has a reason in the picture or in the
//! music; a calm film gets nothing.

use crate::film::{FilmClip, FilmShot};
use crate::template::{Accents, Act, Template};
use aero_core::{ids::ClipId, model::TransitionKind, sound::Accent, style::SpeedRamp};
use serde::Serialize;

/// Movement at the picture edge from which a hard cut may be heard, in
/// hundredths of a percent of the frame per second.
const RUSHES: u64 = 4000;
/// A breath shorter than this is no breath.
const SHORTEST_BREATH: u32 = 700;
const LONGEST_RISER: u32 = 4000;

/// A sound on the cut at which a clip begins.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PlannedAccent {
    pub clip_id: ClipId,
    pub accent: Accent,
    pub offset_ms: i32,
    /// Only the last part before the cut, for sounds that rise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub length_ms: Option<u32>,
    pub db_tenths: i16,
}

/// A stretch of the film, from and to in milliseconds.
pub type Stretch = (u32, u32);

/// The moment before a drop: the music goes behind a wall, a rise leads to the
/// cut and a hit opens it. `from` is where the breath begins.
pub fn breath(clip_id: ClipId, from: u32, cut: u32) -> Vec<PlannedAccent> {
    let long = cut.saturating_sub(from);
    let one = |accent, offset_ms, length_ms, db_tenths| PlannedAccent {
        clip_id,
        accent,
        offset_ms,
        length_ms,
        db_tenths,
    };
    let mut all = vec![
        one(
            Accent::Riser,
            0,
            Some(long.clamp(SHORTEST_BREATH, LONGEST_RISER)),
            0,
        ),
        one(Accent::Impact, 0, None, 0),
    ];
    if long >= 1500 {
        let back = i32::try_from(long).unwrap_or(0);
        all.push(one(Accent::Drop, -back, None, -30));
    }
    all
}

/// What a transition sounds like.
pub fn sound_of(kind: TransitionKind) -> Option<Accent> {
    use TransitionKind as T;
    match kind {
        T::WhipLeft | T::WhipRight | T::WhipUp | T::WhipDown | T::Spin | T::Slices => {
            Some(Accent::Whoosh)
        }
        T::BeatZoom | T::Portal | T::Lens | T::LensClose => Some(Accent::Whoosh),
        T::ZoomPunch
        | T::ZoomThrough
        | T::ZoomIn
        | T::SlideLeft
        | T::SlideRight
        | T::SlideUp
        | T::SlideDown
        | T::TornPaper
        | T::Snapshot => Some(Accent::Swish),
        T::Negative => Some(Accent::Reverse),
        T::LightLeak | T::FadeWhite => Some(Accent::Shimmer),
        T::Glitch | T::Pixelize => Some(Accent::Glitch),
        _ => None,
    }
}

/// How fast the picture moves in the first or last moments of a clip.
fn rush(clip: &FilmClip, shot: &FilmShot, leaving: bool) -> u64 {
    let bend = match (clip.ramp, leaving) {
        (SpeedRamp::SpeedUp | SpeedRamp::Dip, true)
        | (SpeedRamp::SlowDown | SpeedRamp::Dip, false) => 160,
        (SpeedRamp::None, _) => 100,
        (SpeedRamp::Own(_), true) => {
            let (speed, average) = clip.ramp.last();
            u64::from(speed) * 100 / u64::from(average)
        }
        _ => 50,
    };
    u64::from(shot.speed) * u64::from(clip.speed_pct) * bend / 10_000
}

pub(crate) struct Cut<'a> {
    pub clip: &'a FilmClip,
    pub shot: &'a FilmShot,
    pub act: &'a Act,
    pub at_ms: u32,
    /// How long after its start the clip has taken over the picture.
    pub late_ms: u32,
    /// The start of the bar before the cut.
    pub bar_before_ms: u32,
    pub new_act: bool,
    /// The music is strong from here.
    pub strong: bool,
}

/// The accents of a planned film and where its music is muffled.
pub(crate) fn plan(template: &Template, cuts: &[Cut<'_>]) -> (Vec<PlannedAccent>, Vec<Stretch>) {
    let (mut accents, mut muffled) = (Vec::new(), Vec::new());
    let quieter = match template.accents {
        Accents::None => return (accents, muffled),
        Accents::Soft => -50,
        Accents::Full => 0,
    };
    // A sound on every cut would be noise.
    let mut heard_before = true;
    for (i, cut) in cuts.iter().enumerate().skip(1) {
        let (clip, before) = (cut.clip, &cuts[i - 1]);
        let one = |accent, db_tenths: i16| PlannedAccent {
            clip_id: clip.clip_id,
            accent,
            offset_ms: i32::try_from(cut.late_ms).unwrap_or(0),
            length_ms: None,
            db_tenths: db_tenths + quieter,
        };
        let long = cut.at_ms.saturating_sub(cut.bar_before_ms);
        if cut.new_act && cut.act.breath && cut.strong && long >= SHORTEST_BREATH {
            accents.extend(
                breath(clip.clip_id, cut.bar_before_ms, cut.at_ms)
                    .into_iter()
                    .map(|a| PlannedAccent {
                        db_tenths: a.db_tenths + quieter,
                        ..a
                    }),
            );
            muffled.push((cut.bar_before_ms, cut.at_ms));
            heard_before = true;
        } else if cut.new_act && (cut.act.peak || cut.act.breath) {
            accents.push(one(Accent::Reverse, 0));
            accents.push(one(Accent::Boom, 0));
            heard_before = true;
        } else if let Some(sound) = (clip.transition_frames > 0)
            .then(|| sound_of(clip.transition))
            .flatten()
        {
            accents.push(one(sound, 0));
            heard_before = true;
        } else if template.accents == Accents::Full
            && !heard_before
            && clip.transition_frames == 0
            && rush(before.clip, before.shot, true) >= RUSHES
            && rush(clip, cut.shot, false) >= RUSHES / 2
        {
            accents.push(one(Accent::Swish, -40));
            heard_before = true;
        } else {
            heard_before = false;
        }
    }
    (accents, muffled)
}

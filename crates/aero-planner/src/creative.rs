//! Creative One Tap: a seeded "director" that builds a different, complete edit
//! every time. Each seed picks a recipe (pace, transition family, look, slow
//! motion, music mood), cuts the footage to a beat grid with an arc (intro,
//! build, peak, outro), varies the scenes, and returns an ordinary editable
//! plan. The same seed always gives the same plan; a new seed gives a new film.
//!
//! All time arithmetic is integer. Cuts land on beats: slot lengths are whole
//! beats rounded to whole frames from cumulative beat positions, and every
//! transition lasts one beat from its cut, so it never moves a later one.

use super::{
    ApplyError, BookendFade, Pending, PlanError, PlannedClip, build_pool, compute_bookend_fade,
};
use aero_analysis::AnalysisReport;
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, SessionError};
use aero_core::{
    history::{MAX_BATCH_COMMANDS, Rev},
    ids::{ClipId, MediaId},
    model::{CreativeLook, TransitionKind},
    time::{FrameRate, MAX_SEQUENCE_FLICKS, SeqTime},
};
use std::collections::BTreeSet;

/// Clips in one creative plan. Together with transitions, speed changes, looks,
/// fades and the soundtrack the whole plan must fit one atomic batch.
const MAX_CLIPS: usize = 40;
/// Commands kept free for the project look, the soundtrack and the two fades.
const RESERVED_COMMANDS: usize = 4;
/// Playback speeds tried for slow motion, in percent. Each is used only when
/// the source has enough frames for it.
const SLOWMO_CHOICES: [u16; 4] = [50, 60, 75, 80];

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[usize::try_from(self.below(items.len() as u64)).unwrap_or(0)]
    }

    fn chance(&mut self, percent: u64) -> bool {
        self.below(100) < percent
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Recipe {
    EpicReveal,
    MoodyFilm,
    EnergeticReel,
    CalmJourney,
    GoldenMemory,
}

struct Flavour {
    bpm: (u32, u32),
    intro: &'static [u32],
    build: &'static [u32],
    peak: &'static [u32],
    outro: &'static [u32],
    /// Percent of cuts that stay hard cuts.
    hard_cut: u64,
    kinds: &'static [TransitionKind],
    look: CreativeLook,
    accent: Option<CreativeLook>,
    /// Percent of long clips played in slow motion.
    slowmo: u64,
    mood: &'static str,
}

impl Recipe {
    pub const ALL: [Self; 5] = [
        Self::EpicReveal,
        Self::MoodyFilm,
        Self::EnergeticReel,
        Self::CalmJourney,
        Self::GoldenMemory,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Self::EpicReveal => "Epic reveal",
            Self::MoodyFilm => "Moody film",
            Self::EnergeticReel => "Energetic reel",
            Self::CalmJourney => "Calm journey",
            Self::GoldenMemory => "Golden memory",
        }
    }

    /// Mood of the music that suits this recipe.
    pub const fn music_mood(self) -> &'static str {
        self.flavour().mood
    }

    const fn flavour(self) -> Flavour {
        use TransitionKind as T;
        match self {
            Self::EpicReveal => Flavour {
                bpm: (84, 100),
                intro: &[8],
                build: &[4, 4, 8],
                peak: &[2, 4],
                outro: &[8],
                hard_cut: 25,
                kinds: &[T::Dissolve, T::ZoomIn, T::FadeWhite],
                look: CreativeLook::WarmCinematic,
                accent: Some(CreativeLook::GoldenHour),
                slowmo: 22,
                mood: "epic",
            },
            Self::MoodyFilm => Flavour {
                bpm: (72, 90),
                intro: &[8],
                build: &[4, 8],
                peak: &[4, 4, 8],
                outro: &[8],
                hard_cut: 20,
                kinds: &[T::Fade, T::FadeBlack, T::Dissolve],
                look: CreativeLook::Moody,
                accent: Some(CreativeLook::Faded),
                slowmo: 25,
                mood: "dark",
            },
            Self::EnergeticReel => Flavour {
                bpm: (118, 132),
                intro: &[4, 8],
                build: &[4, 4, 8],
                peak: &[2, 4, 4],
                outro: &[8],
                hard_cut: 55,
                kinds: &[
                    T::WipeLeft,
                    T::SlideLeft,
                    T::SmoothRight,
                    T::CircleOpen,
                    T::SlideUp,
                ],
                look: CreativeLook::Vivid,
                accent: Some(CreativeLook::CoolTeal),
                slowmo: 10,
                mood: "bright",
            },
            Self::CalmJourney => Flavour {
                bpm: (70, 86),
                intro: &[8],
                build: &[8, 4],
                peak: &[4, 8],
                outro: &[8],
                hard_cut: 15,
                kinds: &[T::Fade, T::Dissolve, T::SmoothLeft],
                look: CreativeLook::NaturalPop,
                accent: None,
                slowmo: 15,
                mood: "calm",
            },
            Self::GoldenMemory => Flavour {
                bpm: (80, 96),
                intro: &[8],
                build: &[4, 8],
                peak: &[4, 4],
                outro: &[8],
                hard_cut: 20,
                kinds: &[T::Fade, T::FadeWhite, T::SmoothRight],
                look: CreativeLook::GoldenHour,
                accent: Some(CreativeLook::WarmCinematic),
                slowmo: 20,
                mood: "warm",
            },
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CreativeRequest {
    pub seed: u64,
    pub target_seconds: u32,
    pub sequence_rate: FrameRate,
    pub first_clip_id: ClipId,
    /// Force a recipe; `None` lets the seed choose.
    pub recipe: Option<Recipe>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CreativePlan {
    pub recipe: Recipe,
    pub seed: u64,
    pub bpm: u32,
    pub look: CreativeLook,
    pub sequence_rate: FrameRate,
    pub target_frames: u64,
    pub achieved_frames: u64,
    pub clips: Vec<PlannedClip>,
    pub speeds: Vec<(ClipId, u16)>,
    pub accents: Vec<(ClipId, CreativeLook)>,
}

impl CreativePlan {
    /// Whole seconds of picture, rounded up, for choosing music.
    pub fn picture_seconds(&self) -> u32 {
        let (num, den) = self.sequence_rate.fps();
        let frames = i128::from(self.achieved_frames) * i128::from(den);
        let seconds = (frames + i128::from(num) - 1) / i128::from(num);
        u32::try_from(seconds).unwrap_or(u32::MAX)
    }

    /// The edits that build this film, in apply order. `music` is the file name
    /// of a track already in the music library and its volume in dB.
    pub fn requests(&self, music: Option<(String, f64)>) -> Option<Vec<EditRequest>> {
        let mut requests = Vec::new();
        for clip in &self.clips {
            requests.push(clip.request()?);
            if clip.transition_in_frames > 0 {
                requests.push(EditRequest::SetTransition {
                    clip_id: clip.clip_id,
                    frames: clip.transition_in_frames,
                    kind: clip.transition_kind,
                });
            }
        }
        for &(clip_id, speed_pct) in &self.speeds {
            requests.push(EditRequest::SetSpeed { clip_id, speed_pct });
        }
        if self.look != CreativeLook::None {
            requests.push(EditRequest::SetLook { look: self.look });
        }
        for &(clip_id, look) in &self.accents {
            requests.push(EditRequest::SetClipLook { clip_id, look });
        }
        if let Some(first) = self.clips.first()
            && let Some(fade) = compute_bookend_fade(first, BookendFade::Normal)
        {
            requests.push(EditRequest::SetAudioFadeIn {
                clip_id: first.clip_id,
                duration: fade,
            });
        }
        if let Some(last) = self.clips.last()
            && let Some(fade) = compute_bookend_fade(last, BookendFade::Long)
        {
            requests.push(EditRequest::SetAudioFadeOut {
                clip_id: last.clip_id,
                duration: fade,
            });
        }
        if let Some((file_path, volume_db)) = music {
            requests.push(EditRequest::SetBackgroundMusic {
                file_path: Some(file_path),
                volume_db,
                start: SeqTime::ZERO,
                shape: Default::default(),
            });
        }
        Some(requests)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Act {
    Intro,
    Build,
    Peak,
    Outro,
}

fn act_at(done: i128, total: i128) -> Act {
    match done * 100 / total.max(1) {
        0..=11 => Act::Intro,
        12..=39 => Act::Build,
        40..=79 => Act::Peak,
        _ => Act::Outro,
    }
}

struct Taken {
    media: MediaId,
    source_in: i128,
    source_out: i128,
}

fn weight(c: &Pending, wanted_units: i128, from_media: usize, previous: Option<MediaId>) -> u64 {
    let usable = ((c.source_out - c.source_in) / c.lattice).min(c.cap.max(c.lattice) / c.lattice);
    let base = (u64::from(c.score) + 10).pow(2);
    let mut w = base >> from_media.min(6);
    if previous == Some(c.media_id) {
        w /= 3;
    }
    if usable < wanted_units {
        w /= 4;
    }
    w.max(1)
}

/// Build one creative plan. Returns an empty plan only through an error.
pub fn plan_creative(
    request: &CreativeRequest,
    media: &[MediaDescriptor],
    reports: &[(MediaId, AnalysisReport)],
) -> Result<CreativePlan, PlanError> {
    let (qn, qd) = request.sequence_rate.fps();
    let (qn, qd) = (i128::from(qn), i128::from(qd));
    let target_frames = i128::from(request.target_seconds) * qn / qd;
    let frame_flicks = i128::from(request.sequence_rate.frame_flicks());
    if target_frames == 0 || target_frames * frame_flicks > i128::from(MAX_SEQUENCE_FLICKS) {
        return Err(PlanError::InvalidTarget(request.target_seconds));
    }
    let mut rng = Rng(request.seed ^ 0x51ED_270B_AA55_0F0F);
    let recipe = request.recipe.unwrap_or_else(|| *rng.pick(&Recipe::ALL));
    let flavour = recipe.flavour();
    let bpm = flavour.bpm.0
        + u32::try_from(rng.below(u64::from(flavour.bpm.1 - flavour.bpm.0 + 1))).unwrap_or(0);

    let pool = build_pool(
        super::Style::Cinematic,
        request.sequence_rate,
        media,
        reports,
    )?;

    // Frames from the start to beat `n`, rounded from the exact position.
    let beat_frame = |beats: i128| beats * qn * 60 / (qd * i128::from(bpm));
    // One beat as a transition length, within what looks natural.
    let beat_transition = u64::try_from(beat_frame(1).clamp(8, 30)).unwrap_or(12);

    let mut taken: Vec<Taken> = Vec::new();
    let mut picked: Vec<(usize, i128, i128, i128, u32)> = Vec::new(); // pool idx, in, units, frames, beats
    let mut beats_done = 0i128;
    let mut frames_done = 0i128;
    let mut previous: Option<MediaId> = None;
    while frames_done < target_frames && picked.len() < MAX_CLIPS {
        let act = act_at(frames_done, target_frames);
        let choices = match act {
            Act::Intro => flavour.intro,
            Act::Build => flavour.build,
            Act::Peak => flavour.peak,
            Act::Outro => flavour.outro,
        };
        // Near the clip limit only the longest shots are used, so the film still
        // reaches its length.
        let beats = if picked.len() * 4 >= MAX_CLIPS * 3 {
            *choices.iter().max().unwrap_or(&4)
        } else {
            *rng.pick(choices)
        };
        let boundary = beat_frame(beats_done + i128::from(beats));
        let mut slot = (boundary - frames_done)
            .max(1)
            .min(target_frames - frames_done);
        // The last slot takes whatever is left rather than leaving a stub.
        if target_frames - frames_done - slot < beat_frame(2) {
            slot = target_frames - frames_done;
        }

        let mut weights: Vec<(usize, i128, u64)> = Vec::new();
        for (i, c) in pool.iter().enumerate() {
            let wanted = (slot / c.step).max(1);
            let usable =
                ((c.source_out - c.source_in) / c.lattice).min(c.cap.max(c.lattice) / c.lattice);
            if usable == 0 {
                continue;
            }
            let units = wanted.min(usable);
            let free = (usable - units).max(0);
            let offset = if rng.chance(50) {
                0
            } else {
                i128::from(rng.below(u64::try_from(free + 1).unwrap_or(1)))
            };
            let start = c.source_in + offset * c.lattice;
            let end = start + units * c.lattice;
            if taken
                .iter()
                .any(|t| t.media == c.media_id && start < t.source_out && t.source_in < end)
            {
                continue;
            }
            let from_media = taken.iter().filter(|t| t.media == c.media_id).count();
            weights.push((i, start, weight(c, wanted, from_media, previous)));
        }
        let total: u64 = weights.iter().map(|w| w.2).sum();
        if total == 0 {
            break;
        }
        let mut roll = rng.below(total);
        let mut chosen = weights[0];
        for w in &weights {
            if roll < w.2 {
                chosen = *w;
                break;
            }
            roll -= w.2;
        }
        let (index, start, _) = chosen;
        let c = &pool[index];
        let wanted = (slot / c.step).max(1);
        let usable = ((c.source_out - start) / c.lattice).min(c.cap.max(c.lattice) / c.lattice);
        let units = wanted.min(usable).max(1);
        let frames = units * c.step;
        if frames > target_frames - frames_done {
            break;
        }
        taken.push(Taken {
            media: c.media_id,
            source_in: start,
            source_out: start + units * c.lattice,
        });
        picked.push((index, start, units, frames, beats));
        previous = Some(c.media_id);
        frames_done += frames;
        beats_done += i128::from(beats);
    }
    if picked.is_empty() {
        return Err(PlanError::Overflow);
    }

    // Clips in timeline order, with ids.
    let mut clips: Vec<PlannedClip> = Vec::with_capacity(picked.len());
    for (k, &(index, start, units, frames, _)) in picked.iter().enumerate() {
        let c = &pool[index];
        let clip_id = u64::try_from(k)
            .ok()
            .and_then(|k| request.first_clip_id.0.checked_add(k))
            .map(ClipId)
            .ok_or(PlanError::ClipIdOverflow(request.first_clip_id))?;
        clips.push(PlannedClip {
            clip_id,
            media_id: c.media_id,
            source_rate: c.rate,
            source_in_frame: u64::try_from(start).map_err(|_| PlanError::Overflow)?,
            source_out_frame: u64::try_from(start + units * c.lattice)
                .map_err(|_| PlanError::Overflow)?,
            sequence_frames: u64::try_from(frames).map_err(|_| PlanError::Overflow)?,
            score: c.score,
            reasons: vec![format!("creative: {}", recipe.name())],
            transition_in_frames: 0,
            transition_kind: TransitionKind::Fade,
        });
    }

    // Command budget: one append per clip, the reserved commands, and the rest
    // shared between transitions, slow motion and look accents.
    let budget = MAX_BATCH_COMMANDS.saturating_sub(clips.len() + RESERVED_COMMANDS);

    // Slow motion on long, high scoring clips; looks accents on a few others.
    let mut slow: Vec<(ClipId, u16, u16)> = Vec::new();
    for (k, clip) in clips.iter().enumerate() {
        if picked[k].4 >= 4 && rng.chance(flavour.slowmo) {
            // The slowed clip must still end on a whole source frame.
            let frames = i128::from(clip.sequence_frames);
            let exact: Vec<u16> = SLOWMO_CHOICES
                .iter()
                .copied()
                .filter(|&pct| {
                    // Slower than one source frame per film frame would repeat
                    // frames and judder.
                    if i128::from(pct) * i128::from(clip.source_rate.num) * qd
                        < 100 * i128::from(clip.source_rate.den) * qn
                    {
                        return false;
                    }
                    let eaten = frames * i128::from(pct) * i128::from(clip.source_rate.num) * qd;
                    let unit = 100 * i128::from(clip.source_rate.den) * qn;
                    eaten % unit == 0
                })
                .collect();
            if !exact.is_empty() {
                slow.push((clip.clip_id, *rng.pick(&exact), clip.score));
            }
        }
    }
    slow.sort_by_key(|&(_, _, score)| std::cmp::Reverse(score));
    slow.truncate(2.min(budget / 3));
    let slowed: BTreeSet<ClipId> = slow.iter().map(|s| s.0).collect();

    let mut accents: Vec<(ClipId, CreativeLook)> = Vec::new();
    if let Some(look) = flavour.accent {
        for clip in clips.iter().skip(1) {
            if !slowed.contains(&clip.clip_id) && rng.chance(18) {
                accents.push((clip.clip_id, look));
            }
        }
        accents.truncate(2.min(budget / 3));
    }

    // Transitions: hard cuts on fast passages, the family's styles elsewhere.
    let transition_budget = budget.saturating_sub(slow.len() + accents.len());
    let family: Vec<TransitionKind> = {
        let mut kinds: Vec<TransitionKind> = Vec::new();
        let first = *rng.pick(flavour.kinds);
        kinds.push(first);
        let second = *rng.pick(flavour.kinds);
        if second != first {
            kinds.push(second);
        }
        kinds
    };
    let mut candidates: Vec<(usize, u32)> = Vec::new();
    for k in 1..clips.len() {
        let slow_cut = picked[k].4 >= 3 && picked[k - 1].4 >= 3;
        if slow_cut && !rng.chance(flavour.hard_cut) {
            candidates.push((k, picked[k].4));
        }
    }
    candidates.sort_by_key(|&(k, beats)| (std::cmp::Reverse(beats), k));
    candidates.truncate(transition_budget);
    for (k, _) in candidates {
        let limit = clips[k].sequence_frames.min(clips[k - 1].sequence_frames) / 2;
        let frames = beat_transition.min(limit);
        if frames >= 6 {
            clips[k].transition_in_frames = frames;
            clips[k].transition_kind = *rng.pick(&family);
        }
    }

    let achieved = u64::try_from(frames_done).map_err(|_| PlanError::Overflow)?;
    Ok(CreativePlan {
        recipe,
        seed: request.seed,
        bpm,
        look: flavour.look,
        sequence_rate: request.sequence_rate,
        target_frames: u64::try_from(target_frames).map_err(|_| PlanError::Overflow)?,
        achieved_frames: achieved,
        clips,
        speeds: slow.iter().map(|&(id, pct, _)| (id, pct)).collect(),
        accents,
    })
}

/// Apply a creative plan to an empty timeline as one revision (one undo step).
pub fn apply_creative_plan(
    session: &mut ProjectSession,
    expected_revision: Rev,
    plan: &CreativePlan,
    music: Option<(String, f64)>,
) -> Result<Rev, ApplyError> {
    let actual = session.revision_state().revision;
    if actual != expected_revision {
        return Err(SessionError::StaleRevision {
            expected: expected_revision,
            actual,
        }
        .into());
    }
    if plan.clips.is_empty() {
        return Err(ApplyError::EmptyPlan);
    }
    let ids: BTreeSet<_> = plan.clips.iter().map(|c| c.clip_id).collect();
    let requests = plan.requests(music).ok_or(ApplyError::InvalidPlan)?;
    if requests.len() > MAX_BATCH_COMMANDS || ids.len() != plan.clips.len() {
        return Err(ApplyError::InvalidPlan);
    }
    let (rate, _) = session.sequence_settings();
    if rate != plan.sequence_rate {
        return Err(ApplyError::SequenceRateMismatch {
            planned: plan.sequence_rate,
            actual: rate,
        });
    }
    if !session.timeline_view()?.clips.is_empty() {
        return Err(ApplyError::TimelineNotEmpty);
    }
    for clip in &plan.clips {
        let unchanged = session.media_list().iter().any(|m| {
            m.id == clip.media_id
                && m.frame_rate == clip.source_rate
                && clip.source_out_frame <= m.frame_count
        });
        if !unchanged {
            return Err(ApplyError::MediaChanged(clip.media_id));
        }
    }
    Ok(session.apply_automatic_batch(expected_revision, requests)?)
}

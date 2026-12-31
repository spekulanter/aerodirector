//! The whole film in one piece: an editor shows it, changes it and hands it
//! back. What differs becomes one undo step.

use crate::{ProjectSession, SessionError};
use aero_core::{
    command::Command,
    graphic::Graphic,
    history::{BatchError, Rev},
    ids::{ClipId, DraftId, MediaId},
    model::{AUDIO_GRID, Clip, ClipContent, CreativeLook, Project, T1, TransitionKind, V1},
    sound::{MusicShape, Sound},
    source::{ExactTime, SourceMap},
    style::{ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleDesign},
    time::{Rational32, SeqRange, SeqTime, SrcTime},
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// One shot of the film. Shots follow each other without gaps.
/// A part of a clip, in frames of the film from the start of the clip.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct ArrangedPart {
    pub from: u32,
    pub frames: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct ArrangedClip {
    pub clip_id: ClipId,
    pub media_id: MediaId,
    /// First frame, counted in the video.
    pub from: u32,
    /// Length, counted in frames of the film.
    pub frames: u32,
    pub speed_pct: u16,
    pub ramp: SpeedRamp,
    pub motion: ClipMotion,
    pub effect: ClipEffect,
    /// The part of the clip with the effect, `None` for all of it.
    #[serde(default)]
    pub effect_part: Option<ArrangedPart>,
    pub look: CreativeLook,
    pub adjust: ColorAdjust,
    pub transition_frames: u32,
    pub transition_kind: TransitionKind,
    pub protected: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct ArrangedTitle {
    pub clip_id: ClipId,
    pub text: String,
    pub design: TitleDesign,
    /// Frames of the film.
    pub at: u32,
    pub frames: u32,
    pub protected: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct ArrangedMusic {
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub file_path: PathBuf,
    pub volume_db: f64,
    /// Milliseconds into the track where the film starts.
    pub start_ms: u32,
    /// Cuts, volume curve and fades.
    #[serde(default)]
    pub shape: MusicShape,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct Arrangement {
    pub clips: Vec<ArrangedClip>,
    pub titles: Vec<ArrangedTitle>,
    pub look: CreativeLook,
    pub adjust: ColorAdjust,
    pub finish: Finish,
    pub music: Option<ArrangedMusic>,
    #[serde(default)]
    pub sounds: Vec<Sound>,
    #[serde(default)]
    pub graphics: Vec<Graphic>,
}

/// Who changes the film.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Hand {
    Person,
    Program,
}

const FLICKS_PER_MS: i64 = aero_core::time::FLICKS_PER_SECOND / 1000;

/// The frame of the video that is nearest to this moment.
fn frame_at(time: ExactTime, rate: Rational32) -> Option<i128> {
    let top = time.num.checked_mul(i128::from(rate.num))?;
    let bottom = time.den.checked_mul(i128::from(rate.den))?;
    Some((top.checked_mul(2)?.checked_add(bottom)?).div_euclid(bottom.checked_mul(2)?))
}

impl ProjectSession {
    /// The film as it is now, in one piece.
    pub fn arrangement(&self) -> Result<Arrangement, SessionError> {
        let view = self.timeline_view()?;
        let project = self.branch.project();
        let frame = project.frame_rate.frame_flicks();
        let frames = |time: SeqTime| u32::try_from(time.0 / frame).unwrap_or(u32::MAX);
        let mut clips = view.clips;
        clips.sort_by_key(|c| c.sequence_start);
        let clips = clips
            .into_iter()
            .map(|c| {
                let media = self.media.iter().find(|m| m.id == c.media_id);
                let media = media.ok_or(SessionError::UnknownMedia(c.media_id))?;
                Ok(ArrangedClip {
                    clip_id: c.clip_id,
                    media_id: c.media_id,
                    from: frame_at(c.source_in, media.frame_rate)
                        .and_then(|f| u32::try_from(f).ok())
                        .ok_or(SessionError::InvalidSourceRange)?,
                    frames: frames(c.duration),
                    speed_pct: c.speed_pct,
                    ramp: c.ramp,
                    motion: c.motion,
                    effect: c.effect,
                    effect_part: c.effect_range.map(|range| ArrangedPart {
                        from: frames(range.start),
                        frames: frames(range.saturating_duration()),
                    }),
                    look: c.look,
                    adjust: c.adjust,
                    transition_frames: u32::try_from(c.transition_in_frames).unwrap_or(u32::MAX),
                    transition_kind: c.transition_kind,
                    protected: c.protected,
                })
            })
            .collect::<Result<_, SessionError>>()?;
        let titles = view.titles.into_iter().map(|t| ArrangedTitle {
            clip_id: t.clip_id,
            text: t.text,
            design: t.design,
            at: frames(t.sequence_start),
            frames: frames(t.duration),
            protected: t.protected,
        });
        Ok(Arrangement {
            clips,
            titles: titles.collect(),
            look: project.look,
            adjust: project.adjust,
            finish: project.finish,
            music: project.background_music.as_ref().map(|m| ArrangedMusic {
                file_path: m.file_path.clone(),
                volume_db: m.volume_db,
                start_ms: u32::try_from(m.start.0 / FLICKS_PER_MS).unwrap_or(0),
                shape: m.shape.clone(),
            }),
            sounds: project.sounds.clone(),
            graphics: project.graphics.clone(),
        })
    }

    /// Make the film exactly this, as one undo step by the person. A shot the
    /// person changed is theirs from then on: it becomes protected. Nothing
    /// happens when the film already is like this.
    pub fn arrange(&mut self, expected: Rev, film: &Arrangement) -> Result<Rev, SessionError> {
        self.arrange_by(Hand::Person, expected, film)
    }

    /// The same for what the program changes on its own, such as the shot next to
    /// a new opening: nothing becomes the person's own work by it.
    pub fn arrange_by_program(
        &mut self,
        expected: Rev,
        film: &Arrangement,
    ) -> Result<Rev, SessionError> {
        self.arrange_by(Hand::Program, expected, film)
    }

    fn arrange_by(
        &mut self,
        hand: Hand,
        expected: Rev,
        film: &Arrangement,
    ) -> Result<Rev, SessionError> {
        self.check_revision(expected)?;
        let now = self.branch.project();
        let mut wanted = Vec::new();
        let clips = self.arranged_clips(now, &film.clips, hand)?;
        if now.track(V1).is_some_and(|t| t.ordered() != refs(&clips)) {
            wanted.push(Command::Arrange { track: V1, clips });
        }
        let titles = arranged_titles(now, &film.titles, hand)?;
        if now
            .track(T1)
            .is_some_and(|t| sorted(t.clips.values().collect()) != sorted(refs(&titles)))
        {
            wanted.push(Command::Arrange {
                track: T1,
                clips: titles,
            });
        }
        if now.look != film.look {
            wanted.push(Command::SetLook { look: film.look });
        }
        if now.adjust != film.adjust {
            wanted.push(Command::SetAdjust {
                adjust: film.adjust,
            });
        }
        if now.finish != film.finish {
            wanted.push(Command::SetFinish {
                finish: film.finish,
            });
        }
        let music = film
            .music
            .as_ref()
            .map(|m| (&m.file_path, m.volume_db, i64::from(m.start_ms), &m.shape));
        let playing = now.background_music.as_ref();
        // A start between two milliseconds counts as the same one.
        let now_playing = playing.map(|m| {
            let start = m.start.0 / FLICKS_PER_MS;
            (&m.file_path, m.volume_db, start, &m.shape)
        });
        if music != now_playing {
            wanted.push(match music {
                Some((path, volume_db, start, shape)) => Command::SetBackgroundMusic {
                    file_path: Some(path.clone()),
                    volume_db,
                    start: SeqTime(start * FLICKS_PER_MS),
                    shape: shape.clone(),
                },
                None => Command::SetBackgroundMusic {
                    file_path: None,
                    volume_db: 0.0,
                    start: SeqTime::ZERO,
                    shape: MusicShape::default(),
                },
            });
        }
        let sounds: Vec<Sound> = film
            .sounds
            .iter()
            // An accent without its cut would be heard no more.
            .filter(|s| {
                s.cut()
                    .is_none_or(|id| film.clips.iter().any(|c| c.clip_id == id))
            })
            .map(|wanted| {
                let before = now.sounds.iter().find(|s| s.id == wanted.id);
                Sound {
                    protected: wanted.protected || before.is_some_and(|b| b != wanted),
                    ..wanted.clone()
                }
            })
            .collect();
        if now.sounds != sounds {
            wanted.push(Command::SetSounds { sounds });
        }
        let graphics: Vec<Graphic> = film
            .graphics
            .iter()
            .map(|wanted| {
                let before = now.graphics.iter().find(|g| g.id == wanted.id);
                Graphic {
                    protected: wanted.protected || before.is_some_and(|b| b != wanted),
                    ..wanted.clone()
                }
            })
            .collect();
        if now.graphics != graphics {
            wanted.push(Command::SetGraphics { graphics });
        }
        if wanted.is_empty() {
            return Ok(expected);
        }
        let mut draft = self
            .branch
            .create_draft(DraftId(self.branch.id().0 ^ expected.0.wrapping_add(1)));
        for (index, command) in wanted.into_iter().enumerate() {
            draft
                .execute(command, &self.registry)
                .map_err(|error| SessionError::Batch(BatchError::Command { index, error }))?;
        }
        self.branch
            .accept(&draft, &self.registry)
            .map_err(|e| SessionError::InvalidProject(e.to_string()))?;
        Ok(self.branch.head())
    }

    fn arranged_clips(
        &self,
        now: &Project,
        clips: &[ArrangedClip],
        hand: Hand,
    ) -> Result<Vec<Clip>, SessionError> {
        let frame = now.frame_rate.frame_flicks();
        let mut at = 0;
        let mut out = Vec::with_capacity(clips.len());
        for wanted in clips {
            let media = self
                .media
                .iter()
                .find(|m| m.id == wanted.media_id)
                .ok_or(SessionError::UnknownMedia(wanted.media_id))?;
            let before = now.find_clip(wanted.clip_id).map(|(_, c)| c);
            let end = at + i64::from(wanted.frames) * frame;
            let seq = SeqRange {
                start: SeqTime(at),
                end: SeqTime(end),
            };
            at = end;
            let content = ClipContent::Media {
                media: media.id,
                source: source_from(before, media.id, media.frame_rate, media.time_base, wanted)?,
            };
            let mut clip = before
                .cloned()
                .unwrap_or_else(|| new_clip(wanted.clip_id, seq, content.clone()));
            clip.seq = seq;
            clip.content = content;
            clip.ramp = wanted.ramp;
            clip.motion = wanted.motion;
            let part = wanted.effect_part.map(|part| {
                let from = i64::from(part.from) * frame;
                SeqRange::new(
                    SeqTime(from),
                    SeqTime(from + i64::from(part.frames) * frame),
                )
            });
            clip.set_effect(wanted.effect, part, frame);
            clip.look = wanted.look;
            clip.adjust = wanted.adjust;
            clip.transition_in_frames = u64::from(wanted.transition_frames);
            if wanted.transition_frames > 0 {
                clip.transition_kind = wanted.transition_kind;
            }
            // Sound fades never meet, however short the shot gets.
            let grid = AUDIO_GRID.sample_flicks();
            let most = SeqTime(clip.duration().0 / 2 / grid * grid);
            clip.audio_fade_in = clip.audio_fade_in.min(most);
            clip.audio_fade_out = clip.audio_fade_out.min(most);
            // Only being pushed along by others is no change of the shot.
            let changed = before.is_some_and(|old| {
                old.duration() != clip.duration()
                    || *old
                        != Clip {
                            seq: old.seq,
                            ..clip.clone()
                        }
            });
            clip.protected = wanted.protected || (hand == Hand::Person && changed);
            out.push(clip);
        }
        Ok(out)
    }
}

fn refs(clips: &[Clip]) -> Vec<&Clip> {
    clips.iter().collect()
}

fn sorted(mut clips: Vec<&Clip>) -> Vec<&Clip> {
    clips.sort_by_key(|c| c.id);
    clips
}

fn new_clip(id: ClipId, seq: SeqRange, content: ClipContent) -> Clip {
    Clip {
        id,
        seq,
        content,
        protected: true,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: TransitionKind::default(),
        look: CreativeLook::None,
        ramp: SpeedRamp::None,
        motion: ClipMotion::None,
        effect: ClipEffect::None,
        effect_range: None,
        adjust: ColorAdjust::default(),
    }
}

/// Where in the video the shot starts. A start that has not moved keeps its
/// exact place, even one between two frames.
fn source_from(
    before: Option<&Clip>,
    media: MediaId,
    rate: Rational32,
    time_base: Rational32,
    wanted: &ArrangedClip,
) -> Result<SourceMap, SessionError> {
    if let Some(ClipContent::Media { media: old, source }) = before.map(|c| &c.content)
        && *old == media
        && source
            .mapped_time(SeqTime::ZERO)
            .ok()
            .and_then(|t| frame_at(t, rate))
            == Some(i128::from(wanted.from))
    {
        return Ok(SourceMap {
            speed_pct: wanted.speed_pct,
            ..*source
        });
    }
    Ok(SourceMap {
        anchor: SrcTime::new(0, time_base),
        offset: ExactTime::new(
            i128::from(wanted.from) * i128::from(rate.den),
            i128::from(rate.num),
        )
        .map_err(|_| SessionError::InvalidSourceRange)?,
        speed_pct: wanted.speed_pct,
    })
}

fn arranged_titles(
    now: &Project,
    titles: &[ArrangedTitle],
    hand: Hand,
) -> Result<Vec<Clip>, SessionError> {
    let frame = now.frame_rate.frame_flicks();
    titles
        .iter()
        .map(|wanted| {
            let start = i64::from(wanted.at) * frame;
            let seq = SeqRange {
                start: SeqTime(start),
                end: SeqTime(start + i64::from(wanted.frames) * frame),
            };
            let content = ClipContent::Title {
                text: wanted.text.clone(),
                design: wanted.design.clone(),
            };
            match now.find_clip(wanted.clip_id) {
                None => Ok(Clip {
                    protected: wanted.protected,
                    ..new_clip(wanted.clip_id, seq, content)
                }),
                Some((_, old)) if matches!(old.content, ClipContent::Title { .. }) => {
                    // Being pushed along by the shots under it is no change.
                    let same =
                        old.duration().0 == seq.end.0 - seq.start.0 && old.content == content;
                    Ok(Clip {
                        seq,
                        content,
                        protected: wanted.protected || (hand == Hand::Person && !same),
                        ..old.clone()
                    })
                }
                Some(_) => Err(SessionError::NotATitle(wanted.clip_id)),
            }
        })
        .collect()
}

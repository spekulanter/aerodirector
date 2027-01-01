//! `edit_film`: several edits as one, all or nothing.

use crate::clock::{Seconds, frame, time};
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, TimelineClip};
use aero_core::{
    command::Edge,
    graphic::Spot,
    ids::ClipId,
    model::{CreativeLook, TransitionKind},
    sound::{Accent, MusicShape, Sound, SoundPlace, Tune},
    source::ExactTime,
    style::{
        Bars, ClipEffect, ClipMotion, Closer, CloserWay, ColorAdjust, Finish, MAX_ROW_CHARS,
        MAX_TITLE_ROWS, SpeedCurve, SpeedRamp, THEME_FONTS, TitleAnimation, TitleColor, TitleDecor,
        TitleDesign, TitlePosition, TitleRow, TitleSize, TitleStyle,
    },
    time::{FrameRate, Rational32, SeqRange, SeqTime},
};
use aero_planner::{FilmShot, PlannedAccent, eaten, next_clip_id};
use aero_render::soundtrack::{cut_ms, music_span};
use aero_studio::{Studio, Tie, film_graph, next_sound_id, place_at, sound_from};
use rmcp::schemars;
use serde::Deserialize;
use serde_json::Value;
use std::ops::Range;

/// How long a clip is black at its end when nobody says it.
const BLACK: Seconds = Seconds(640);
/// How much footage a shot jumps over when nobody says it.
const JUMP: Seconds = Seconds(1500);

/// One edit. Which fields it needs depends on `do`; see guide "editing".
#[derive(Clone, Debug, Default, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Step {
    /// add, delete, move, replace, trim, split, jump, speed, motion, effect, transition, look, adjust, match, finish, title, music, music_part, music_volume, music_muffle, music_plain, sound, accent, breath or graphic.
    #[serde(rename = "do")]
    #[schemars(required)]
    pub action: String,
    /// Clip or title, for example "c5".
    pub clip: Option<String>,
    /// Shot from look_at_footage, for example "S3-07".
    pub shot: Option<String>,
    /// Place in the film, 1 is first.
    pub position: Option<u32>,
    /// Film time in seconds.
    pub at: Option<Seconds>,
    /// Length in seconds.
    pub seconds: Option<Seconds>,
    /// Seconds into the shot where the clip starts.
    pub from: Option<Seconds>,
    /// trim: "end" (default) or "start".
    pub edge: Option<String>,
    /// Playback speed, 100 is normal.
    pub percent: Option<u16>,
    /// How the speed changes inside the clip: none, speed_up, slow_down, dip, surge or freeze.
    pub ramp: Option<String>,
    /// Instead of `ramp` a course of the speed of its own: 3 to 9 numbers from the start of the
    /// clip to its end, 100 where it is fastest, at least 5. The clip keeps its average speed.
    pub curve: Option<Vec<u8>>,
    /// Digital camera move. "to" goes to a place: `x` and `y` are its middle, `zoom` how large the
    /// picture gets there.
    pub motion: Option<String>,
    /// motion "to": 105 to 300 percent.
    pub zoom: Option<u16>,
    /// motion "to": in (default), out, return or stay.
    pub way: Option<String>,
    /// motion "to": true gets there in a blink instead of over the whole clip.
    pub quick: Option<bool>,
    /// What happens to the picture: none, color_returns, window, photo, only_warm, only_green, only_blue, miniature, dream, sunlight or blackout.
    pub effect: Option<String>,
    /// Kind of transition into the clip.
    pub transition: Option<String>,
    /// Length of the transition; 0 is a hard cut.
    pub transition_seconds: Option<Seconds>,
    pub look: Option<String>,
    pub look_strength: Option<u8>,
    /// match: the clip whose colours the others get; without it the most usual one.
    pub like: Option<String>,
    /// match: how much of the difference goes away, 0 to 100, usually 85.
    pub strength: Option<u8>,
    pub exposure: Option<i8>,
    pub contrast: Option<i8>,
    pub highlights: Option<i8>,
    pub shadows: Option<i8>,
    pub temperature: Option<i8>,
    pub tint: Option<i8>,
    pub saturation: Option<i8>,
    pub vibrance: Option<i8>,
    pub grain: Option<u8>,
    pub vignette: Option<u8>,
    /// Black bars: none, wide or cinema.
    pub bars: Option<String>,
    /// Opening fade in seconds.
    pub fade_in: Option<Seconds>,
    /// Closing fade in seconds.
    pub fade_out: Option<Seconds>,
    /// Music: false leaves its length as it is when the film changes.
    pub follow_film: Option<bool>,
    pub text: Option<String>,
    pub subtitle: Option<String>,
    /// Title style: cinematic, elegant, bold or caption.
    pub style: Option<String>,
    /// Where the title sits: center, lower_left, lower_center or upper_left.
    pub place: Option<String>,
    /// How the letters arrive: own (belongs to the style), typing, letters, words, rise, focus,
    /// slam or wipe.
    pub animation: Option<String>,
    /// Whether quiet keys are heard while `typing` writes the title. They are unless the step
    /// says false.
    pub keys: Option<bool>,
    /// Font of the title: own (belongs to the style), script, handwriting, festive, typewriter,
    /// poster, modern, heavy, light or classic.
    pub font: Option<String>,
    /// Size of the title in percent of the usual one, 50 to 250.
    pub size: Option<u16>,
    /// A title the person saved for other films, by its text (own_titles of get_project). What the
    /// step says besides changes it.
    pub saved: Option<String>,
    /// What is drawn around the title: none, lines, frame, ridge, stamp, calendar, diary, tag or
    /// credits. It brings letters, a colour and a way to arrive of its own.
    pub decor: Option<String>,
    /// Third text of a decorated title, usually the day of filming.
    pub note: Option<String>,
    /// Rows [name, value] of closing credits, such as ["Hudba", "Teplý večer"].
    pub rows: Option<Vec<Vec<String>>>,
    /// Colour of the title or graphic: white, gold, coral, sky, mint or red.
    pub color: Option<String>,
    /// Music file from list_music, or "none".
    pub file: Option<String>,
    /// Loudness change in decibels, -60 to 12.
    pub volume_db: Option<Seconds>,
    /// Seconds into the track where the film starts.
    pub start: Option<Seconds>,
    /// Number of a sound of the film, for example 2.
    pub sound: Option<u32>,
    /// What a sound belongs to: moment (default; what happens at `at`), shot (all of the shot at `at`) or film.
    /// A graphic: picture (default; stays on its place while the camera flies) or screen.
    pub tied: Option<String>,
    /// Name of a sound for the person.
    pub name: Option<String>,
    /// How far left (-100) or right (100) a sound is.
    pub side: Option<i8>,
    /// How many decibels quieter the music is under a sound, 0 to 40.
    pub duck_db: Option<Seconds>,
    /// music_part, music_volume: seconds of the change from one to the other.
    pub blend: Option<Seconds>,
    /// music_muffle: false lets the music out again.
    pub muffled: Option<bool>,
    /// Sound of the cut into the clip: whoosh, swish, riser, reverse, drop, impact, boom, shimmer, glitch, or none.
    pub accent: Option<String>,
    /// Number of a graphic of the film, to change or delete it.
    pub graphic: Option<u32>,
    /// Kind of graphic, see guide "graphics".
    pub kind: Option<String>,
    /// Where a graphic is in the picture at `at`, where a title is held or what motion "to" goes to, in percent from the left.
    pub x: Option<Seconds>,
    /// The same in percent from the top.
    pub y: Option<Seconds>,
    /// Several places [x, y] in percent, for a route, area, distance, height or box.
    pub points: Option<Vec<Vec<Seconds>>>,
    /// Size of a circle, target or spotlight in percent of the width of the picture, 1 to 60.
    pub reach: Option<Seconds>,
}

/// Whole milliseconds that are not negative.
fn millis(at: Seconds, what: &str) -> Result<u32, String> {
    u32::try_from(at.0).map_err(|_| format!("{what} cannot be negative"))
}

/// Decibels were read as thousandths; the film keeps tenths.
fn tenths(db: Seconds) -> Result<i16, String> {
    i16::try_from(db.0 / 100)
        .ok()
        .filter(|db| (-600..=200).contains(db))
        .ok_or_else(|| "decibels go from -60 to 20".into())
}

/// `c5`, or the long form the project file uses.
pub fn clip_id(text: &str) -> Result<ClipId, String> {
    let text = text.trim();
    text.strip_prefix(['c', 'C'])
        .and_then(|n| n.parse().ok().map(ClipId))
        .or_else(|| text.parse().ok())
        .ok_or_else(|| format!("{text:?} is not a clip; clips look like c5"))
}

/// One of the fixed names of `T`.
pub(crate) fn named<T: serde::de::DeserializeOwned>(text: &str, what: &str) -> Result<T, String> {
    serde_json::from_value(Value::String(text.trim().to_lowercase()))
        .map_err(|_| format!("unknown {what} {text:?}; guide \"editing\" lists the names"))
}

/// A place given in percent of the picture.
fn spot(x: Seconds, y: Seconds) -> Spot {
    let share = |v: Seconds| i32::try_from(v.0 / 10).unwrap_or(-1);
    Spot {
        x: share(x),
        y: share(y),
    }
}

fn clip_motion(step: &Step, text: &str) -> Result<ClipMotion, String> {
    if text.trim() != "to" {
        if step.zoom.is_some() || step.way.is_some() || step.quick.is_some() {
            return Err("zoom, way and quick belong to motion \"to\"".into());
        }
        return named(text, "motion");
    }
    let what = "x and y: the middle of the place in percent of the picture";
    let closer = Closer {
        spot: spot(*needed(&step.x, what)?, *needed(&step.y, what)?),
        zoom: step.zoom.unwrap_or(Closer::USUAL),
        way: step
            .way
            .as_deref()
            .map_or(Ok(CloserWay::In), |way| named(way, "way"))?,
        quick: step.quick.unwrap_or(false),
    };
    if !closer.is_valid() {
        return Err(format!(
            "x and y are 0 to 100, zoom is {} to {}",
            Closer::LEAST,
            Closer::MOST
        ));
    }
    Ok(ClipMotion::To(closer))
}

fn clip_effect(text: &str) -> Result<ClipEffect, String> {
    let effect: ClipEffect = named(text, "effect")?;
    if effect.jolts() {
        return Err(format!(
            "{text} makes the picture jump on every beat and people do not like it; use another one from guide \"editing\""
        ));
    }
    Ok(effect)
}

/// The family behind a theme. Any other font is the person's choice.
pub(crate) fn theme_font(name: &str) -> Result<String, String> {
    let name = name.trim().to_lowercase();
    THEME_FONTS
        .iter()
        .find(|f| f.name == name)
        .map(|f| f.family.to_owned())
        .ok_or_else(|| format!("unknown font {name:?}; guide \"editing\" lists the names"))
}

/// Frames of the video that `frames` of the film need at this speed, with a
/// last one that is only partly played.
fn used(frames: u64, speed: u16, source: Rational32, film: FrameRate) -> i128 {
    let (num, den) = film.fps();
    let over = i128::from(frames) * i128::from(speed) * i128::from(source.num) * i128::from(den);
    let unit = 100 * i128::from(source.den) * i128::from(num);
    (over + unit - 1) / unit
}

pub(crate) fn needed<'a, T>(value: &'a Option<T>, what: &str) -> Result<&'a T, String> {
    value.as_ref().ok_or_else(|| format!("needs {what}"))
}

/// The name of a theme font, or the font itself when the person chose another.
pub(crate) fn name_of_font(family: &str) -> &str {
    THEME_FONTS
        .iter()
        .find(|f| f.family == family)
        .map_or(family, |f| f.name)
}

/// A course of the speed with any number of points, at the nine a clip keeps.
fn curve(points: &[u8]) -> Result<SpeedRamp, String> {
    let fits = SpeedCurve::LEAST..=SpeedCurve::MOST;
    if !(3..=SpeedCurve::POINTS).contains(&points.len()) || !points.iter().all(|p| fits.contains(p))
    {
        return Err(format!(
            "curve is 3 to {} numbers from {} to {}",
            SpeedCurve::POINTS,
            SpeedCurve::LEAST,
            SpeedCurve::MOST
        ));
    }
    let parts = SpeedCurve::POINTS - 1;
    let value = |i: usize| usize::from(points[i.min(points.len() - 1)]);
    Ok(SpeedRamp::Own(SpeedCurve(std::array::from_fn(|i| {
        let at = i * (points.len() - 1);
        let (n, rest) = (at / parts, at % parts);
        let mixed = (value(n) * (parts - rest) + value(n + 1) * rest + parts / 2) / parts;
        u8::try_from(mixed).unwrap_or(SpeedCurve::MOST)
    }))))
}

fn ramp_of(step: &Step) -> Result<Option<SpeedRamp>, String> {
    match (&step.ramp, &step.curve) {
        (Some(_), Some(_)) => Err("give either ramp or curve".into()),
        (Some(name), None) => named(name, "ramp").map(Some),
        (None, Some(points)) => curve(points).map(Some),
        (None, None) => Ok(None),
    }
}

pub struct Desk<'a> {
    pub session: &'a ProjectSession,
    pub shots: &'a [FilmShot],
    pub studio: &'a Studio,
}

/// Edits for one step and the clips it creates.
pub struct Built {
    pub requests: Vec<EditRequest>,
    pub created: Vec<ClipId>,
    /// What the AI should know about the result.
    pub notes: Vec<String>,
}

impl Desk<'_> {
    pub(crate) fn rate(&self) -> FrameRate {
        self.session.sequence_settings().0
    }

    fn clips(&self) -> Result<Vec<TimelineClip>, String> {
        let mut clips = self
            .session
            .timeline_view()
            .map_err(|e| e.to_string())?
            .clips;
        clips.sort_by_key(|c| c.sequence_start);
        Ok(clips)
    }

    fn clip(&self, step: &Step) -> Result<TimelineClip, String> {
        let name = needed(&step.clip, "clip")?;
        let id = clip_id(name)?;
        self.clips()?
            .into_iter()
            .find(|c| c.clip_id == id)
            .ok_or_else(|| format!("there is no clip {name}"))
    }

    fn shot(&self, step: &Step) -> Result<(&FilmShot, &MediaDescriptor), String> {
        let name = needed(&step.shot, "shot")?;
        let shot = self
            .shots
            .iter()
            .find(|s| s.id.eq_ignore_ascii_case(name.trim()))
            .ok_or_else(|| format!("there is no shot {name}"))?;
        let media = self
            .session
            .media_list()
            .iter()
            .find(|m| m.id == shot.media_id)
            .ok_or("its video is missing")?;
        Ok((shot, media))
    }

    /// First source frame for `frames` film frames of a shot: as asked, or the
    /// best part of the shot.
    fn source_start(
        &self,
        step: &Step,
        shot: &FilmShot,
        media: &MediaDescriptor,
        source: i128,
    ) -> Result<i128, String> {
        let start = match step.from {
            Some(from) => {
                let rate = media.frame_rate;
                i128::from(shot.in_frame)
                    + i128::from(from.0) * i128::from(rate.num) / (1000 * i128::from(rate.den))
            }
            None => {
                let first = i128::from(shot.in_frame);
                shot.best_start(source, first, i128::from(shot.out_frame) - source)
            }
        };
        if start < 0 || start + source > i128::from(media.whole_frames()) {
            return Err(format!(
                "{} has not that much footage; use a shorter clip or another start",
                shot.id
            ));
        }
        Ok(start)
    }

    pub fn build(&self, step: &Step) -> Result<Built, String> {
        let mut created = Vec::new();
        let mut notes = Vec::new();
        let requests = match step.action.trim() {
            "add" => self.add(step, &mut created)?,
            "delete" if step.sound.is_some() => vec![self.delete_sound(step)?],
            "delete" if step.graphic.is_some() => vec![self.delete_graphic(step)?],
            "delete" => vec![EditRequest::Delete {
                clip_id: clip_id(needed(&step.clip, "clip")?)?,
            }],
            "move" => {
                let clip = self.clip(step)?;
                let to = *needed(&step.position, "position")?;
                let count = self.clips()?.len();
                if to == 0 || to as usize > count {
                    return Err(format!("position goes from 1 to {count}"));
                }
                vec![EditRequest::Reorder {
                    clip_id: clip.clip_id,
                    to_index: to as usize - 1,
                }]
            }
            "replace" => {
                let clip = self.clip(step)?;
                let (shot, media) = self.shot(step)?;
                let frames = self.frames_of(clip.duration)?;
                // Another shot begins at normal speed, as in the app.
                let speed = step.percent.unwrap_or(100);
                let source = used(frames, speed, media.frame_rate, self.rate());
                let start = self.source_start(step, shot, media, source)?;
                let mut out = vec![EditRequest::ReplaceSource {
                    clip_id: clip.clip_id,
                    media_id: media.id,
                    source_in: source_time(media, start)?,
                }];
                if speed != 100 {
                    out.push(EditRequest::SetSpeed {
                        clip_id: clip.clip_id,
                        speed_pct: speed,
                    });
                }
                let ramp = ramp_of(step)?.unwrap_or_default();
                if ramp != clip.ramp {
                    out.push(EditRequest::SetSpeedRamp {
                        clip_id: clip.clip_id,
                        ramp,
                    });
                }
                out
            }
            "trim" => self.trim(step)?,
            "split" => {
                let clip = self.clip(step)?;
                let right = next_clip_id(self.session).map_err(|e| e.to_string())?;
                created.push(right);
                vec![EditRequest::Split {
                    clip_id: clip.clip_id,
                    at: time(self.rate(), *needed(&step.at, "at")?)?,
                    right_clip_id: right,
                }]
            }
            "jump" => self.jump(step, &mut created)?,
            "speed" => {
                let clip = self.clip(step)?;
                let mut out = Vec::new();
                let ramp = ramp_of(step)?;
                if step.percent.is_none() && ramp.is_none() {
                    return Err("needs percent, ramp or curve".into());
                }
                if let Some(speed_pct) = step.percent.filter(|p| *p != clip.speed_pct) {
                    self.enough_video(&clip, speed_pct)?;
                    out.push(EditRequest::SetSpeed {
                        clip_id: clip.clip_id,
                        speed_pct,
                    });
                }
                if let Some(ramp) = ramp.filter(|r| *r != clip.ramp) {
                    out.push(EditRequest::SetSpeedRamp {
                        clip_id: clip.clip_id,
                        ramp,
                    });
                }
                out
            }
            "motion" => {
                let clip = self.clip(step)?;
                vec![EditRequest::SetMotion {
                    clip_id: clip.clip_id,
                    motion: clip_motion(step, needed(&step.motion, "motion")?)?,
                }]
            }
            "effect" => {
                let clip = self.clip(step)?;
                let effect = clip_effect(needed(&step.effect, "effect")?)?;
                vec![EditRequest::SetEffect {
                    clip_id: clip.clip_id,
                    effect,
                    range: self.effect_range(step, &clip)?,
                }]
            }
            "transition" => {
                let clip = self.clip(step)?;
                vec![self.transition(step, clip.clip_id)?]
            }
            "look" => self.look(step)?,
            "adjust" => self.adjust(step)?,
            "match" => self.match_colours(step, &mut notes)?,
            "finish" => self.finish(step)?,
            "title" => self.title(step, &mut created)?,
            "music" => vec![self.music(step)?],
            "music_part" => vec![self.music_part(step)?],
            "music_volume" => vec![self.music_volume(step)?],
            "music_plain" => vec![self.shaped(|tune, _| {
                tune.shape = MusicShape::default();
                Ok(())
            })?],
            "music_muffle" => vec![self.music_muffle(step)?],
            "sound" => vec![self.sound(step)?],
            "accent" => vec![self.accent(step)?],
            "breath" => self.breath(step)?,
            "graphic" => vec![self.graphic(step, &mut notes)?],
            other => {
                return Err(format!(
                    "unknown step {other:?}; use add, delete, move, replace, trim, split, jump, speed, motion, effect, transition, look, adjust, match, finish, title, music, music_part, music_volume, music_muffle, music_plain, sound, accent, breath or graphic"
                ));
            }
        };
        Ok(Built {
            requests,
            created,
            notes,
        })
    }

    /// A clip keeps its length at another speed, so a faster one needs more of
    /// its video.
    fn enough_video(&self, clip: &TimelineClip, speed: u16) -> Result<(), String> {
        let Some(media) = self
            .session
            .media_list()
            .iter()
            .find(|m| m.id == clip.media_id)
        else {
            return Ok(());
        };
        let frames = self.frames_of(clip.duration)?;
        let rate = media.frame_rate;
        let (num, den) = (i128::from(rate.num), i128::from(rate.den));
        let start = clip.source_in.num * num / (clip.source_in.den * den);
        let left = i128::from(media.whole_frames()) - start;
        let needed = used(frames, speed, rate, self.rate());
        if needed <= left {
            return Ok(());
        }
        let normal = used(frames, 100, rate, self.rate()).max(1);
        let tenths = |frames: i128| {
            let tenths = frames * den * 10 / num;
            format!("{}.{}", tenths / 10, tenths % 10)
        };
        Err(format!(
            "at {speed} percent this clip needs {} s of its video, but only {} s are left after its start. At most {} percent fit; or trim it shorter first, or replace it with an earlier from",
            tenths(needed),
            tenths(left),
            left * 100 / normal
        ))
    }

    fn frames_of(&self, length: SeqTime) -> Result<u64, String> {
        self.rate()
            .seq_to_frame_exact(length)
            .and_then(|f| u64::try_from(f).ok())
            .ok_or_else(|| "the clip is not aligned to frames".into())
    }

    fn add(&self, step: &Step, created: &mut Vec<ClipId>) -> Result<Vec<EditRequest>, String> {
        let (shot, media) = self.shot(step)?;
        let rate = self.rate();
        let speed = step.percent.unwrap_or(100);
        let source_length = i128::from(shot.out_frame) - i128::from(shot.in_frame);
        let (fn_, fd) = rate.fps();
        // Whole shot in film frames at this speed.
        let longest = source_length * 100 * i128::from(media.frame_rate.den) * i128::from(fn_)
            / (i128::from(speed.max(1)) * i128::from(media.frame_rate.num) * i128::from(fd));
        let frames = match step.seconds {
            Some(length) => frame(rate, length),
            None => frame(rate, Seconds(4000)).min(i64::try_from(longest).unwrap_or(i64::MAX)),
        };
        let frames = u64::try_from(frames)
            .ok()
            .filter(|f| *f > 0)
            .ok_or("the clip would have no length")?;
        let source = used(frames, speed, media.frame_rate, rate);
        let start = self.source_start(step, shot, media, source)?;
        // Placed at normal speed; the speed step then takes in the rest.
        let plain =
            eaten(frames, 100, media.frame_rate, rate).ok_or("the frame rates do not fit")?;
        let clip_id = next_clip_id(self.session).map_err(|e| e.to_string())?;
        created.push(clip_id);
        let (source_in, source_out) = (
            source_time(media, start)?,
            source_time(media, start + plain)?,
        );
        let clips = self.clips()?;
        let at = match step.position {
            Some(0) => return Err("position starts at 1".into()),
            Some(n) => clips.get(n as usize - 1).map(|c| c.sequence_start),
            None => None,
        };
        let mut out = vec![match at {
            Some(at) => EditRequest::Insert {
                clip_id,
                media_id: media.id,
                at,
                source_in,
                source_out,
            },
            None => EditRequest::Append {
                clip_id,
                media_id: media.id,
                source_in,
                source_out,
            },
        }];
        if speed != 100 {
            out.push(EditRequest::SetSpeed {
                clip_id,
                speed_pct: speed,
            });
        }
        if let Some(ramp) = ramp_of(step)?.filter(|r| *r != SpeedRamp::None) {
            out.push(EditRequest::SetSpeedRamp { clip_id, ramp });
        }
        if let Some(motion) = &step.motion {
            let motion = clip_motion(step, motion)?;
            if motion != ClipMotion::None {
                out.push(EditRequest::SetMotion { clip_id, motion });
            }
        }
        if let Some(effect) = &step.effect {
            let effect = clip_effect(effect)?;
            if effect != ClipEffect::None {
                out.push(EditRequest::SetEffect {
                    clip_id,
                    effect,
                    range: None,
                });
            }
        }
        if step.transition.is_some() {
            out.push(self.transition(step, clip_id)?);
        }
        Ok(out)
    }

    /// The part of a clip that `at` and `seconds` mean, `None` for all of it.
    fn effect_range(&self, step: &Step, clip: &TimelineClip) -> Result<Option<SeqRange>, String> {
        if step.at.is_none() && step.effect.as_deref().map(str::trim) == Some("blackout") {
            // The end of the clip, where the next cut hits.
            let long = time(self.rate(), step.seconds.unwrap_or(BLACK))?;
            return Ok((long.0 > 0 && long.0 < clip.duration.0)
                .then(|| SeqRange::new(SeqTime(clip.duration.0 - long.0), clip.duration)));
        }
        if step.at.is_none() && step.seconds.is_none() {
            return Ok(None);
        }
        let rate = self.rate();
        let start = match step.at {
            Some(at) => SeqTime(time(rate, at)?.0 - clip.sequence_start.0),
            None => SeqTime::ZERO,
        };
        let end = match step.seconds {
            Some(length) => SeqTime((start.0 + time(rate, length)?.0).min(clip.duration.0)),
            None => clip.duration,
        };
        if start.0 < 0 || start.0 >= clip.duration.0 {
            return Err("at is film time and has to fall into the clip".into());
        }
        Ok(Some(SeqRange::new(start, end)))
    }

    /// The shot that is seen at `at` leaves out some of its footage there and
    /// goes on. The film keeps its length.
    fn jump(&self, step: &Step, created: &mut Vec<ClipId>) -> Result<Vec<EditRequest>, String> {
        let at = time(self.rate(), *needed(&step.at, "at")?)?;
        let clip = self
            .clips()?
            .into_iter()
            .find(|c| c.sequence_start.0 < at.0 && at.0 < c.sequence_start.0 + c.duration.0)
            .ok_or("at is film time and has to fall into a clip, not on a cut")?;
        if clip.ramp != SpeedRamp::None {
            return Err("a shot with a ramp cannot jump; set its ramp to none first".into());
        }
        let media = self
            .session
            .media_list()
            .iter()
            .find(|m| m.id == clip.media_id)
            .ok_or("its video is missing")?;
        let rate = media.frame_rate;
        let (num, den) = (i128::from(rate.num), i128::from(rate.den));
        let seen = self.frames_of(SeqTime(at.0 - clip.sequence_start.0))?;
        let rest = self.frames_of(clip.duration)? - seen;
        let before = used(seen, clip.speed_pct, rate, self.rate());
        let after = used(rest, clip.speed_pct, rate, self.rate());
        let first = clip.source_in.num * num / (clip.source_in.den * den) + before;
        let skip = i128::from(step.seconds.unwrap_or(JUMP).0) * num / (1000 * den);
        let most = i128::from(media.whole_frames()) - first - after;
        if skip < 1 || skip > most {
            return Err(format!(
                "this shot has {} s of footage left to jump over; give fewer seconds or jump later",
                crate::clock::decimal(i64::try_from(most.max(0) * 10 * den / num).unwrap_or(0), 10)
            ));
        }
        let right = next_clip_id(self.session).map_err(|e| e.to_string())?;
        created.push(right);
        Ok(vec![
            EditRequest::Split {
                clip_id: clip.clip_id,
                at,
                right_clip_id: right,
            },
            EditRequest::ReplaceSource {
                clip_id: right,
                media_id: media.id,
                source_in: source_time(media, first + skip)?,
            },
        ])
    }

    fn trim(&self, step: &Step) -> Result<Vec<EditRequest>, String> {
        let clip = self.clip(step)?;
        let length = time(self.rate(), *needed(&step.seconds, "seconds")?)?;
        if length.0 <= 0 {
            return Err("the clip would have no length; use delete".into());
        }
        let (edge, delta) = match step.edge.as_deref().unwrap_or("end") {
            "end" => (Edge::Out, length.0 - clip.duration.0),
            "start" => (Edge::In, clip.duration.0 - length.0),
            other => return Err(format!("edge is start or end, not {other:?}")),
        };
        if delta == 0 {
            return Ok(Vec::new());
        }
        Ok(vec![EditRequest::Trim {
            clip_id: clip.clip_id,
            edge,
            delta: SeqTime(delta),
        }])
    }

    fn transition(&self, step: &Step, clip_id: ClipId) -> Result<EditRequest, String> {
        let kind = match &step.transition {
            Some(name) if name == "none" => {
                return Ok(EditRequest::SetTransition {
                    clip_id,
                    frames: 0,
                    kind: TransitionKind::Fade,
                });
            }
            Some(name) => named(name, "transition")?,
            None if step.transition_seconds.is_some() => TransitionKind::Fade,
            None => return Err("needs transition".into()),
        };
        let length = step.transition_seconds.unwrap_or(Seconds(700));
        Ok(EditRequest::SetTransition {
            clip_id,
            frames: u64::try_from(frame(self.rate(), length))
                .map_err(|_| "a transition cannot have a negative length")?,
            kind,
        })
    }

    fn look(&self, step: &Step) -> Result<Vec<EditRequest>, String> {
        let look: CreativeLook = named(needed(&step.look, "look")?, "look")?;
        if step.clip.is_some() {
            return Ok(vec![EditRequest::SetClipLook {
                clip_id: self.clip(step)?.clip_id,
                look,
            }]);
        }
        let style = self.session.style();
        let mut out = Vec::new();
        if look != style.look {
            out.push(EditRequest::SetLook { look });
        }
        if let Some(look_strength) = step
            .look_strength
            .filter(|s| *s != style.finish.look_strength)
        {
            out.push(EditRequest::SetFinish {
                finish: Finish {
                    look_strength,
                    ..style.finish
                },
            });
        }
        Ok(out)
    }

    fn adjust(&self, step: &Step) -> Result<Vec<EditRequest>, String> {
        let clip = match step.clip {
            Some(_) => Some(self.clip(step)?),
            None => None,
        };
        let now = clip
            .as_ref()
            .map_or_else(|| self.session.style().adjust, |c| c.adjust);
        let adjust = ColorAdjust {
            exposure: step.exposure.unwrap_or(now.exposure),
            contrast: step.contrast.unwrap_or(now.contrast),
            highlights: step.highlights.unwrap_or(now.highlights),
            shadows: step.shadows.unwrap_or(now.shadows),
            temperature: step.temperature.unwrap_or(now.temperature),
            tint: step.tint.unwrap_or(now.tint),
            saturation: step.saturation.unwrap_or(now.saturation),
            vibrance: step.vibrance.unwrap_or(now.vibrance),
        };
        if adjust == now {
            return Ok(Vec::new());
        }
        Ok(vec![match clip {
            Some(clip) => EditRequest::SetClipAdjust {
                clip_id: clip.clip_id,
                adjust,
            },
            None => EditRequest::SetAdjust { adjust },
        }])
    }

    /// Clips the person protected keep their colours, but they may be the ones
    /// the others are brought to.
    fn match_colours(
        &self,
        step: &Step,
        notes: &mut Vec<String>,
    ) -> Result<Vec<EditRequest>, String> {
        let clips = self.clips()?;
        let named = |name: &Option<String>| name.as_deref().map(clip_id).transpose();
        let only = named(&step.clip)?;
        let may: Vec<ClipId> = clips
            .iter()
            .filter(|c| only.map_or(!c.protected, |id| c.clip_id == id))
            .map(|c| c.clip_id)
            .collect();
        let found = self.studio.match_colours(
            self.session,
            Some(&may),
            named(&step.like)?,
            step.strength.unwrap_or(85),
        )?;
        notes.push(match found.changes.len() {
            0 => "the colours of the clips fit together already".into(),
            n => format!("{n} clips now have the colours of c{}", found.like.0),
        });
        Ok(found
            .changes
            .into_iter()
            .map(|(clip_id, adjust)| EditRequest::SetClipAdjust { clip_id, adjust })
            .collect())
    }

    fn finish(&self, step: &Step) -> Result<Vec<EditRequest>, String> {
        let now = self.session.style().finish;
        let fade = |wanted: Option<Seconds>, now: u16| -> Result<u16, String> {
            match wanted {
                None => Ok(now),
                Some(s) => u16::try_from(frame(self.rate(), s))
                    .map_err(|_| "a fade lasts 0 to 10 seconds".into()),
            }
        };
        let finish = Finish {
            look_strength: step.look_strength.unwrap_or(now.look_strength),
            grain: step.grain.unwrap_or(now.grain),
            vignette: step.vignette.unwrap_or(now.vignette),
            bars: match &step.bars {
                Some(name) => named::<Bars>(name, "bars")?,
                None => now.bars,
            },
            fade_in_frames: fade(step.fade_in, now.fade_in_frames)?,
            fade_out_frames: fade(step.fade_out, now.fade_out_frames)?,
        };
        Ok(if finish == now {
            Vec::new()
        } else {
            vec![EditRequest::SetFinish { finish }]
        })
    }

    fn title(&self, step: &Step, created: &mut Vec<ClipId>) -> Result<Vec<EditRequest>, String> {
        let rate = self.rate();
        let old = match &step.clip {
            None => None,
            Some(name) => {
                let id = clip_id(name)?;
                Some(
                    self.session
                        .timeline_view()
                        .map_err(|e| e.to_string())?
                        .titles
                        .into_iter()
                        .find(|t| t.clip_id == id)
                        .ok_or_else(|| format!("{name} is not a title"))?,
                )
            }
        };
        let own = match &step.saved {
            None => None,
            Some(name) => Some(
                self.studio
                    .own_titles()
                    .into_iter()
                    .find(|t| t.text.eq_ignore_ascii_case(name.trim()))
                    .ok_or_else(|| {
                        format!("the person has no saved title {name:?}; see own_titles")
                    })?,
            ),
        };
        let mut before = own
            .as_ref()
            .map(|t| t.design.clone())
            .or_else(|| old.as_ref().map(|t| t.design.clone()))
            .unwrap_or_default();
        if let Some(name) = &step.decor {
            let decor = named::<TitleDecor>(name, "decor")?;
            if decor != before.decor {
                // Letters and colours that suit it, unless the step says others.
                before = TitleDesign {
                    subtitle: before.subtitle,
                    note: before.note,
                    rows: before.rows,
                    size: before.size,
                    ..decor.design("")
                };
            }
        }
        let rows = match &step.rows {
            None => before.rows,
            Some(rows) => rows
                .iter()
                .map(|r| match r.as_slice() {
                    [name, value] => Ok(TitleRow {
                        name: name.trim().to_owned(),
                        value: value.trim().to_owned(),
                    }),
                    _ => Err("each of rows is [name, value]".to_owned()),
                })
                .collect::<Result<_, _>>()?,
        };
        // Told where it sits again, it goes back there.
        let held = before.spot.filter(|_| step.place.is_none());
        let spot = match (step.x, step.y) {
            (None, None) => held,
            (Some(x), Some(y)) => Some(spot(x, y)),
            _ => return Err("a title needs both x and y".into()),
        };
        let animation = match &step.animation {
            Some(name) => named::<TitleAnimation>(name, "animation")?,
            None => before.animation,
        };
        let typed = animation == TitleAnimation::Typing;
        let design = TitleDesign {
            subtitle: step.subtitle.clone().unwrap_or(before.subtitle),
            style: match &step.style {
                Some(name) => named::<TitleStyle>(name, "style")?,
                None => before.style,
            },
            position: match &step.place {
                Some(name) => named::<TitlePosition>(name, "place")?,
                None => before.position,
            },
            animation,
            keys: typed
                && step
                    .keys
                    .unwrap_or(before.keys || before.animation != TitleAnimation::Typing),
            font: match step.font.as_deref() {
                Some("own") => String::new(),
                Some(name) => theme_font(name)?,
                None => before.font,
            },
            size: step.size.map_or(before.size, TitleSize),
            color: match &step.color {
                Some(name) => named::<TitleColor>(name, "color")?,
                None => before.color,
            },
            decor: before.decor,
            note: step.note.clone().unwrap_or(before.note),
            rows,
            spot,
        };
        if !design.is_valid() {
            return Err(format!(
                "size is {} to {} percent, x and y are 0 to 100, subtitle and note are one short line each, and rows are at most {MAX_TITLE_ROWS} of two texts up to {MAX_ROW_CHARS} letters",
                TitleSize::LEAST,
                TitleSize::MOST
            ));
        }
        let text = match (&step.text, &old) {
            (Some(text), _) => text.trim().to_owned(),
            (None, Some(old)) => old.text.clone(),
            (None, None) => match &own {
                Some(own) => own.text.clone(),
                None => return Err("needs text".into()),
            },
        };
        if let Some(old) = &old
            && step.at.is_none()
            && step.seconds.is_none()
        {
            return Ok(vec![EditRequest::SetTitle {
                clip_id: old.clip_id,
                text,
                design,
            }]);
        }
        let at = match (step.at, &old) {
            (Some(at), _) => time(rate, at)?,
            (None, Some(old)) => old.sequence_start,
            (None, None) => time(rate, Seconds(700))?,
        };
        let duration = match (step.seconds, &old) {
            (Some(length), _) => time(rate, length)?,
            (None, Some(old)) => old.duration,
            (None, None) => time(rate, Seconds(own.map_or(4000, |t| i64::from(t.ms))))?,
        };
        let clip_id = next_clip_id(self.session).map_err(|e| e.to_string())?;
        created.push(clip_id);
        let mut out = Vec::new();
        if let Some(old) = old {
            out.push(EditRequest::Delete {
                clip_id: old.clip_id,
            });
        }
        out.push(EditRequest::AddTitle {
            clip_id,
            text,
            design,
            at,
            duration,
        });
        Ok(out)
    }

    fn music(&self, step: &Step) -> Result<EditRequest, String> {
        let now = self.session.background_music().cloned();
        let volume_db = match (step.volume_db, &now) {
            // Text to number: decibels are not time.
            (Some(db), _) => crate::clock::decimal(db.0, 1000).as_f64().unwrap_or(0.0),
            (None, Some(now)) => now.volume_db,
            (None, None) => 0.0,
        };
        if step.file.as_deref() == Some("none") {
            return Ok(EditRequest::SetBackgroundMusic {
                file_path: None,
                volume_db: 0.0,
                start: SeqTime::ZERO,
                shape: MusicShape::default(),
            });
        }
        let start = |now: SeqTime| step.start.map_or(now, |s| SeqTime(s.0 * 705_600));
        if start(SeqTime::ZERO) < SeqTime::ZERO {
            return Err("the track cannot start before its beginning".into());
        }
        let fades = |shape: MusicShape| -> Result<MusicShape, String> {
            let fade = |wanted: Option<Seconds>, now| match wanted {
                Some(s) => millis(s, "a fade").map(Some),
                None => Ok(now),
            };
            Ok(MusicShape {
                fade_in_ms: fade(step.fade_in, shape.fade_in_ms)?,
                fade_out_ms: fade(step.fade_out, shape.fade_out_ms)?,
                fixed: step.follow_film.map_or(shape.fixed, |follows| !follows),
                ..shape
            })
        };
        Ok(match (&step.file, now) {
            (Some(name), _) => EditRequest::SetBackgroundMusic {
                file_path: Some(
                    self.studio
                        .music_path(name)
                        .map_err(|e| e.to_string())?
                        .to_string_lossy()
                        .into_owned(),
                ),
                volume_db,
                start: start(SeqTime::ZERO),
                shape: fades(MusicShape::default())?,
            },
            (None, Some(now)) => EditRequest::SetBackgroundMusic {
                file_path: Some(now.file_path.to_string_lossy().into_owned()),
                volume_db,
                start: start(now.start),
                shape: fades(now.shape)?,
            },
            (None, None) => return Err("needs file".into()),
        })
    }

    /// Change the music in the course of the film. Times are counted from
    /// where the music begins.
    fn shaped(
        &self,
        change: impl FnOnce(&mut Tune, &Range<u32>) -> Result<(), String>,
    ) -> Result<EditRequest, String> {
        let now = self
            .session
            .background_music()
            .ok_or("the film has no music")?;
        let graph = film_graph(self.session)?;
        let under = music_span(&graph, self.session.media_list());
        let mut tune = Tune {
            file_path: now.file_path.clone(),
            start_ms: u32::try_from(now.start.0 / 705_600).unwrap_or(0),
            shape: now.shape.clone(),
        };
        change(&mut tune, &under)?;
        Ok(EditRequest::SetBackgroundMusic {
            file_path: Some(tune.file_path.to_string_lossy().into_owned()),
            volume_db: now.volume_db,
            start: SeqTime(i64::from(tune.start_ms) * 705_600),
            shape: tune.shape,
        })
    }

    /// `at` and `seconds` of a step as a part of the music.
    fn stretch(step: &Step, under: &Range<u32>) -> Result<(u32, Option<u32>), String> {
        let at = millis(*needed(&step.at, "at")?, "at")?;
        if at >= under.end {
            return Err("the music is over by then".into());
        }
        let from = at.saturating_sub(under.start);
        let long = under.end - under.start;
        let to = match step.seconds {
            None => None,
            Some(length) => {
                let end = from.saturating_add(millis(length, "seconds")?);
                if end <= from + 100 {
                    return Err("that is too short to hear".into());
                }
                Some(end).filter(|end| *end < long)
            }
        };
        Ok((from, to))
    }

    fn music_part(&self, step: &Step) -> Result<EditRequest, String> {
        let file = match needed(&step.file, "file, or \"none\" for silence")?.trim() {
            "none" => None,
            name => Some(self.studio.music_path(name).map_err(|e| e.to_string())?),
        };
        let start = step.start.map_or(Ok(0), |s| millis(s, "start"))?;
        let blend = step.blend.map_or(Ok(300), |s| millis(s, "blend"))?;
        self.shaped(|tune, under| {
            let (from, to) = Self::stretch(step, under)?;
            tune.set_part(from, to, (file, start), blend);
            Ok(())
        })
    }

    fn music_volume(&self, step: &Step) -> Result<EditRequest, String> {
        let level = tenths(*needed(&step.volume_db, "volume_db")?)?;
        let blend = step.blend.map_or(Ok(500), |s| millis(s, "blend"))?;
        self.shaped(|tune, under| {
            let (from, to) = Self::stretch(step, under)?;
            tune.shape.set_level(from, to, level, blend);
            Ok(())
        })
    }

    fn music_muffle(&self, step: &Step) -> Result<EditRequest, String> {
        self.shaped(|tune, under| {
            let (from, to) = Self::stretch(step, under)?;
            let to = to.unwrap_or(under.end - under.start);
            tune.shape
                .set_muffled(from, to, step.muffled.unwrap_or(true));
            Ok(())
        })
    }

    /// Put a sound of the edit on the cut into a clip, or take all away.
    fn accent(&self, step: &Step) -> Result<EditRequest, String> {
        let clip_id = self.clip(step)?.clip_id;
        let kind = needed(&step.accent, "accent")?.trim().to_lowercase();
        if kind == "none" {
            let mut sounds = self.session.sounds().to_vec();
            sounds.retain(|s| s.cut() != Some(clip_id));
            return Ok(EditRequest::SetSounds { sounds });
        }
        let planned = PlannedAccent {
            clip_id,
            accent: Accent::from_name(&kind)
                .ok_or("unknown accent; guide \"editing\" lists them")?,
            offset_ms: 0,
            length_ms: step.seconds.map(|s| millis(s, "seconds")).transpose()?,
            db_tenths: step.volume_db.map_or(Ok(0), tenths)?,
        };
        let sounds = self.studio.with_accent(self.session.sounds(), &planned)?;
        Ok(EditRequest::SetSounds { sounds })
    }

    /// The moment before a drop: muffled music, a rise into the cut and a hit.
    fn breath(&self, step: &Step) -> Result<Vec<EditRequest>, String> {
        let clip_id = self.clip(step)?.clip_id;
        let graph = film_graph(self.session)?;
        let cut = cut_ms(&graph, clip_id).ok_or("the film does not show this clip")?;
        let under = music_span(&graph, self.session.media_list());
        let from = match step.seconds {
            Some(length) => cut.saturating_sub(millis(length, "seconds")?),
            // One bar of the music.
            None => self
                .studio
                .bar_before(self.session, cut.saturating_sub(under.start))
                .map_or_else(|| cut.saturating_sub(2000), |ms| ms + under.start),
        }
        .max(under.start);
        if cut < from + 500 {
            return Err("there is no room for a breath before this cut".into());
        }
        if !self
            .studio
            .is_strong_after(self.session, cut.saturating_sub(under.start))
        {
            return Err("the music is quiet after this cut, so the drop would hit nothing; take a cut where the music opens up (list_music tells the high point), or use the accents reverse and boom here".into());
        }
        let sounds = self
            .studio
            .with_breath(self.session.sounds(), clip_id, from, cut)?;
        let mut requests = vec![EditRequest::SetSounds { sounds }];
        if self.session.background_music().is_some() {
            requests.push(self.shaped(|tune, under| {
                tune.shape
                    .set_muffled(from - under.start, cut - under.start, true);
                Ok(())
            })?);
        }
        Ok(requests)
    }

    /// Music that was muffled up to an accent on a cut goes with that cut when
    /// the film `after` this edit has it somewhere else, and is clear again when
    /// the clip or its accents are gone.
    pub fn follow(&self, after: &ProjectSession) -> Result<Option<EditRequest>, String> {
        let muffled = |s: &ProjectSession| s.background_music().map(|m| m.shape.muffled.clone());
        let Some(old) = muffled(self.session).filter(|m| !m.is_empty()) else {
            return Ok(None);
        };
        if muffled(after).as_ref() != Some(&old) {
            return Ok(None);
        }
        let (before, now) = (film_graph(self.session)?, film_graph(after)?);
        let begins =
            |graph, session: &ProjectSession| music_span(graph, session.media_list()).start;
        let (began, begin) = (begins(&before, self.session), begins(&now, after));
        let mut moved = MusicShape::default();
        for m in &old {
            let held = self
                .session
                .sounds()
                .iter()
                .filter_map(Sound::cut)
                .find(|c| cut_ms(&before, *c).is_some_and(|ms| ms.abs_diff(m.to_ms + began) <= 50));
            let (from, to) = match held {
                None => (m.from_ms, m.to_ms),
                Some(clip) => match cut_ms(&now, clip).filter(|_| {
                    let mut left = after.sounds().iter().filter_map(Sound::cut);
                    left.any(|c| c == clip)
                }) {
                    None => continue,
                    Some(ms) => {
                        let to = ms.saturating_sub(begin);
                        (to.saturating_sub(m.to_ms - m.from_ms), to)
                    }
                },
            };
            moved.set_muffled(from, to, true);
        }
        if moved.muffled == old {
            return Ok(None);
        }
        let desk = Desk {
            session: after,
            ..*self
        };
        let set = desk.shaped(|tune, _| {
            tune.shape.muffled = moved.muffled;
            Ok(())
        });
        set.map(Some)
    }

    fn delete_sound(&self, step: &Step) -> Result<EditRequest, String> {
        let id = *needed(&step.sound, "sound")?;
        let mut sounds = self.session.sounds().to_vec();
        let before = sounds.len();
        sounds.retain(|s| s.id != id);
        if sounds.len() == before {
            return Err(format!("there is no sound {id}"));
        }
        Ok(EditRequest::SetSounds { sounds })
    }

    /// Add a sound of the library, or change one the film has.
    fn sound(&self, step: &Step) -> Result<EditRequest, String> {
        let mut sounds = self.session.sounds().to_vec();
        let old = match step.sound {
            None => None,
            Some(id) => Some(
                sounds
                    .iter()
                    .position(|s| s.id == id)
                    .ok_or_else(|| format!("there is no sound {id}"))?,
            ),
        };
        let tie = match (&step.tied, old.map(|i| sounds[i].place)) {
            (Some(name), _) => named::<Tie>(name, "tied")?,
            (None, None | Some(SoundPlace::Moment { .. })) => Tie::Moment,
            (None, Some(SoundPlace::Shot { .. })) => Tie::Shot,
            (None, Some(SoundPlace::Film { .. } | SoundPlace::Cut { .. })) => Tie::Film,
        };
        let length = step.seconds.map(|s| millis(s, "seconds")).transpose()?;
        let place = match (step.at, old) {
            (Some(at), _) => {
                let graph = film_graph(self.session)?;
                let at = millis(at, "at")?;
                place_at(&graph, self.session.media_list(), tie, at, length)
                    .ok_or("the film shows nothing at that time")?
            }
            (None, Some(i)) => sounds[i].place,
            (None, None) => return Err("needs at, in seconds of the film".into()),
        };
        let mut sound = match (&step.file, old) {
            (Some(file), _) => {
                let card = self.studio.sound(file).map_err(|e| e.to_string())?;
                let (id, name) = match old {
                    Some(i) => (sounds[i].id, sounds[i].name.clone()),
                    None => (next_sound_id(&sounds), String::new()),
                };
                sound_from(&card, id, &name, place, 0)
            }
            (None, Some(i)) => sounds[i].clone(),
            (None, None) => return Err("needs file, from list_sounds".into()),
        };
        sound.place = place;
        if let Some(name) = &step.name {
            name.trim().clone_into(&mut sound.name);
        }
        if let Some(db) = step.volume_db {
            sound.db_tenths = tenths(db)?;
        }
        if let Some(db) = step.duck_db {
            sound.duck_tenths = u16::try_from(db.0 / 100).map_err(|_| "duck_db is 0 to 40")?;
        }
        if let Some(side) = step.side {
            sound.side = side;
        }
        if let Some(fade) = step.fade_in {
            sound.fade_in_ms = millis(fade, "fade_in")?;
        }
        if let Some(fade) = step.fade_out {
            sound.fade_out_ms = millis(fade, "fade_out")?;
        }
        if let (Some(length), SoundPlace::Moment { .. }) = (length, place) {
            sound.length_ms = length.clamp(20, sound.file_ms - sound.start_ms);
            sound.cue_ms = sound.cue_ms.min(sound.length_ms);
        }
        match old {
            Some(i) => sounds[i] = sound,
            None => sounds.push(sound),
        }
        Ok(EditRequest::SetSounds { sounds })
    }
}

fn source_time(media: &MediaDescriptor, frame: i128) -> Result<ExactTime, String> {
    ExactTime::new(
        frame * i128::from(media.frame_rate.den),
        i128::from(media.frame_rate.num),
    )
    .map_err(|e| e.to_string())
}

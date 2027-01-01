//! Is the film good? Each check says what was expected and what was measured,
//! so a director can fix exactly what is wrong.

use crate::Studio;
use aero_analysis::shots::ShotKind;
use aero_api::{ProjectSession, ShotRole};
use aero_core::{
    model::TransitionKind,
    style::ClipEffect,
    time::{FrameRate, SeqTime},
};
use aero_media::runner::quiet_command;
use aero_planner::{FilmShot, is_smooth};
use aero_render::{OutputResolution, RenderGraph, RenderSegment};
use serde::Serialize;
use std::{collections::BTreeMap, path::Path};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Check {
    pub check: &'static str,
    pub ok: bool,
    pub expected: String,
    pub measured: String,
    /// What to do about it.
    #[serde(skip_serializing_if = "str::is_empty")]
    pub fix: &'static str,
}

impl Check {
    fn new(
        check: &'static str,
        ok: bool,
        expected: impl Into<String>,
        measured: impl Into<String>,
        fix: &'static str,
    ) -> Self {
        Self {
            check,
            ok,
            expected: expected.into(),
            measured: measured.into(),
            fix: if ok { "" } else { fix },
        }
    }
}

/// Short names of the clips, `c5, c7`.
fn list(clips: &[String]) -> String {
    if clips.is_empty() {
        "none".into()
    } else {
        clips.join(", ")
    }
}

/// Shots whose lengths differ less than this look like a slide show, in percent.
const VARIED: u64 = 28;
/// The same for films of a few long views, 6 seconds each or more.
const VARIED_VIEWS: u64 = 15;

/// How much shot lengths differ from their average, in percent of it. Films of
/// a few shots have no rhythm to speak of.
fn variety(lengths: &[u64]) -> Option<u64> {
    let count = u64::try_from(lengths.len()).ok().filter(|n| *n >= 6)?;
    let whole: u64 = lengths.iter().sum();
    let off: u64 = lengths.iter().map(|n| (n * count).abs_diff(whole)).sum();
    (whole > 0).then(|| off * 100 / (whole * count))
}

/// Longest part of a lively film without a calm shot, in seconds.
const BREATHLESS: i64 = 18;

/// The longest run of frames in which no shot is calm: long enough to look
/// around, not sped up. `None` for films too short to need a rest.
fn breathless(shots: &[(u64, bool)], rate: FrameRate) -> Option<u64> {
    let (num, den) = rate.fps();
    let second = |tenths: i64| u64::try_from(num * tenths / (den * 10).max(1)).unwrap_or(0);
    let whole: u64 = shots.iter().map(|s| s.0).sum();
    if whole < second(200) {
        return None;
    }
    let (mut now, mut longest) = (0, 0);
    for (frames, hurried) in shots {
        if *frames >= second(25) && !hurried {
            now = 0;
        } else {
            now += frames;
            longest = longest.max(now);
        }
    }
    Some(longest)
}

/// Tenths of a second as text.
fn seconds(rate: FrameRate, frames: u64) -> String {
    let (num, den) = rate.fps();
    let tenths = i128::from(frames) * i128::from(den) * 10 / i128::from(num).max(1);
    format!("{}.{} s", tenths / 10, tenths % 10)
}

/// The shot a clip shows most of.
pub fn shot_of<'a>(shots: &'a [FilmShot], s: &RenderSegment) -> Option<&'a FilmShot> {
    let (from, to) = (
        u64::try_from(s.source_first_frame).ok()?,
        u64::try_from(s.source_end_frame).ok()?,
    );
    shots
        .iter()
        .filter(|shot| shot.media_id == s.media_id)
        .map(|shot| {
            (
                shot.out_frame
                    .min(to)
                    .saturating_sub(shot.in_frame.max(from)),
                shot,
            )
        })
        .filter(|(shared, _)| *shared > 0)
        .max_by_key(|(shared, _)| *shared)
        .map(|(_, shot)| shot)
}

/// Check the film of `session`. `wanted_seconds` is the length the person
/// asked for; `video` is the rendered film, for what only the result can tell.
pub fn check_film(
    studio: &Studio,
    session: &ProjectSession,
    shots: &[FilmShot],
    wanted_seconds: Option<u32>,
    video: Option<&Path>,
) -> Result<Vec<Check>, String> {
    let view = session.timeline_view().map_err(|e| e.to_string())?;
    if view.clips.is_empty() {
        return Err("the film is empty".into());
    }
    let (rate, size) = session.sequence_settings();
    let graph = RenderGraph::from_session(
        session,
        rate,
        OutputResolution {
            width: size.width,
            height: size.height,
        },
    )
    .map_err(|e| e.to_string())?;
    let mut clips = view.clips.clone();
    clips.sort_by_key(|c| c.sequence_start);
    let names: Vec<String> = clips.iter().map(|c| format!("c{}", c.clip_id.0)).collect();
    let media = session.media_list();
    let segments = &graph.segments;
    let which = |bad: &dyn Fn(usize, &RenderSegment) -> bool| -> Vec<String> {
        segments
            .iter()
            .enumerate()
            .filter(|(i, s)| bad(*i, s))
            .map(|(i, _)| names[i].clone())
            .collect()
    };
    let mut checks = Vec::new();

    let gone: Vec<String> = which(&|_, s| {
        media
            .iter()
            .find(|m| m.id == s.media_id)
            .is_none_or(|m| !m.original_path.is_file())
    });
    checks.push(Check::new(
        "source videos are there",
        gone.is_empty(),
        "none missing",
        list(&gone),
        "ask the person to connect the drive with the footage, or replace these clips",
    ));

    if let Some(wanted) = wanted_seconds {
        let (num, den) = rate.fps();
        let target = u64::from(wanted) * u64::try_from(num / den.max(1) + 1).unwrap_or(30);
        // A ready-made opening and closing come on top.
        let body = aero_render::music_frames(&graph, media);
        let off = (body.end - body.start).abs_diff(target);
        checks.push(Check::new(
            "length",
            off * 10 <= target.max(20 * 30),
            format!("about {wanted} s"),
            seconds(rate, body.end - body.start),
            "change clip lengths with edit_film, or call make_film with other seconds",
        ));
    }

    // Footage seen twice, or two views that look the same.
    let mut repeated = Vec::new();
    let mut alike = Vec::new();
    for (i, a) in segments.iter().enumerate() {
        for (j, b) in segments.iter().enumerate().skip(i + 1) {
            let shared = a.source_end_frame.min(b.source_end_frame)
                - a.source_first_frame.max(b.source_first_frame);
            if a.media_id == b.media_id && shared > 0 {
                repeated.push(format!("{} and {}", names[i], names[j]));
            } else if let (Some(x), Some(y)) = (shot_of(shots, a), shot_of(shots, b))
                && x.looks_like(y)
                && x.id != y.id
            {
                alike.push(format!("{} and {}", names[i], names[j]));
            }
        }
    }
    let bounces: Vec<String> = segments
        .windows(2)
        .enumerate()
        .filter(|(_, pair)| {
            let kinds = (shot_of(shots, &pair[0]), shot_of(shots, &pair[1]));
            pair[1].transition_in_frames == 0
                && matches!(
                    (kinds.0.map(|s| s.kind), kinds.1.map(|s| s.kind)),
                    (Some(ShotKind::PanLeft), Some(ShotKind::PanRight))
                        | (Some(ShotKind::PanRight), Some(ShotKind::PanLeft))
                )
        })
        .map(|(i, _)| format!("{} into {}", names[i], names[i + 1]))
        .collect();
    checks.push(Check::new(
        "no footage twice",
        repeated.is_empty(),
        "none",
        list(&repeated),
        "replace or trim one of the two clips",
    ));
    checks.push(Check::new(
        "movement goes on across hard cuts",
        bounces.is_empty(),
        "no jump from one direction straight to the opposite",
        list(&bounces),
        "put another shot between them, or give the cut a transition",
    ));
    checks.push(Check::new(
        "views differ",
        alike.is_empty(),
        "none alike",
        list(&alike),
        "replace one of the two clips with another view; when the footage has no other, make the film shorter",
    ));

    let jerky = which(&|_, s| {
        media.iter().find(|m| m.id == s.media_id).is_some_and(|m| {
            u16::try_from(s.speed_pct)
                .is_ok_and(|speed| !is_smooth(s.ramp.slowest_pct(speed), m.frame_rate, rate))
        })
    });
    checks.push(Check::new(
        "slow motion is smooth",
        jerky.is_empty(),
        "none slower than its frames allow",
        list(&jerky),
        "set the speed of these clips to 100 or more and remove the ramp",
    ));

    let (num, den) = rate.fps();
    // A run of details may have half a second each, the eye catches that.
    let shortest = u64::try_from(num * 4 / (den * 10).max(1)).unwrap_or(12);
    let blinks = which(&|_, s| s.frame_count < shortest);
    checks.push(Check::new(
        "clips are long enough to see",
        blinks.is_empty(),
        "0.4 s or more",
        list(&blinks),
        "make these clips longer or delete them",
    ));

    let lengths: Vec<u64> = segments.iter().map(|s| s.frame_count).collect();
    if let Some(variety) = variety(&lengths) {
        let (short, long) = (
            lengths.iter().copied().min().unwrap_or(0),
            lengths.iter().copied().max().unwrap_or(0),
        );
        let whole: u64 = lengths.iter().sum();
        let views =
            i128::from(whole) * i128::from(den) >= i128::from(num) * 6 * lengths.len() as i128;
        let least = if views { VARIED_VIEWS } else { VARIED };
        checks.push(Check::new(
            "rhythm changes",
            variety >= least,
            format!("shot lengths differ from their average by {least}% or more"),
            format!(
                "{variety}%, shots from {} to {}",
                seconds(rate, short),
                seconds(rate, long)
            ),
            "nearly equal shots are boring: hold the best pictures 6 s or longer and cut runs of 1 to 2 s between them; make_film without `seconds` for the shots does this by itself",
        ));
    }

    let pace: Vec<(u64, bool)> = segments
        .iter()
        .map(|s| {
            // A town as a model has to be fast.
            let hurried = s.speed_pct > 100 && s.effect != ClipEffect::Miniature;
            (s.frame_count, hurried)
        })
        .collect();
    if let Some(run) = breathless(&pace, rate) {
        checks.push(Check::new(
            "calm shots between the fast ones",
            i128::from(run) * i128::from(den) <= i128::from(num * BREATHLESS),
            format!("no more than {BREATHLESS} s without one"),
            seconds(rate, run),
            "a film that only rushes tires: put a shot with a quiet camera at normal speed there, 3 to 5 s long",
        ));
    }

    let rejected: Vec<String> = which(&|_, s| {
        shot_of(shots, s)
            .and_then(|shot| shot.note.as_ref())
            .is_some_and(|n| n.rating <= 1 || n.role == ShotRole::Skip)
    });
    checks.push(Check::new(
        "no rejected shots",
        rejected.is_empty(),
        "none rated 1 or marked skip",
        list(&rejected),
        "replace these clips",
    ));

    // Only the part that is shown counts, not the whole shot.
    let unsteady: Vec<String> = segments
        .iter()
        .zip(&names)
        .filter_map(|(s, name)| {
            let from = u64::try_from(s.source_first_frame).ok()?;
            let to = u64::try_from(s.source_end_frame).ok()?;
            let shot = shot_of(shots, s)?;
            let (start, end) = shot.rough_part(from, to)?;
            // From source frames to the time inside the clip.
            let long = (to - from).max(1);
            let inside = |frame: u64| seconds(rate, s.frame_count * (frame - from) / long);
            Some(format!("{name} ({} to {})", inside(start), inside(end)))
        })
        .collect();
    checks.push(Check::new(
        "camera is steady",
        unsteady.is_empty(),
        "no part where the camera shakes, jerks or races",
        list(&unsteady),
        "replace these clips with the same shot and another `from`, or with another shot",
    ));

    let hidden: Vec<String> = view
        .titles
        .iter()
        .filter(|t| {
            let end = t.sequence_start.checked_add(t.duration);
            let film = graph
                .total_frames
                .cast_signed()
                .checked_mul(rate.frame_flicks());
            t.duration < SeqTime(2 * aero_core::time::FLICKS_PER_SECOND)
                || end.zip(film).is_none_or(|(end, film)| end.0 > film)
        })
        .map(|t| format!("c{}", t.clip_id.0))
        .collect();
    checks.push(Check::new(
        "titles can be read",
        hidden.is_empty(),
        "2 s or longer and inside the film",
        list(&hidden),
        "make the title longer or start it earlier",
    ));

    if let Some(music) = session.background_music() {
        let file = music
            .file_path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        match studio.track(&file).ok().and_then(|t| t.rhythm) {
            None => checks.push(Check::new(
                "music can be played",
                music.file_path.is_file(),
                "a readable track",
                if music.file_path.is_file() {
                    "readable, without a clear beat"
                } else {
                    "missing"
                },
                "choose another track from list_music",
            )),
            Some(rhythm) => {
                let start = u64::try_from(music.start.0 / 705_600).unwrap_or(0);
                let under = aero_render::music_frames(&graph, media);
                let ms = |frame: u64| {
                    let (num, den) = rate.fps();
                    start
                        + frame * 1000 * u64::try_from(den).unwrap_or(1)
                            / u64::try_from(num).unwrap_or(1).max(1)
                };
                let end = ms(under.end - under.start);
                checks.push(Check::new(
                    "music lasts to the end",
                    u64::from(rhythm.length_ms) + 250 >= end,
                    format!("{} s", end / 1000),
                    format!("{} s", rhythm.length_ms / 1000),
                    "start the track earlier or choose a longer one",
                ));
                let cuts: Vec<u64> = segments
                    .iter()
                    .skip(1)
                    // A transition is seen when the new picture takes over.
                    .filter_map(|s| {
                        let late = s.transition_in_frames * s.transition_kind.change_pct() / 100;
                        Some(u64::try_from(s.sequence_first_frame).ok()? + late)
                    })
                    .filter(|at| *at > under.start && *at < under.end)
                    .map(|at| ms(at - under.start))
                    .collect();
                let hit = cuts
                    .iter()
                    .filter(|cut| {
                        rhythm
                            .beats_ms
                            .iter()
                            .any(|beat| u64::from(*beat).abs_diff(**cut) <= 70)
                    })
                    .count();
                if !cuts.is_empty() {
                    checks.push(Check::new(
                        "cuts follow the music",
                        hit * 100 >= cuts.len() * 70,
                        "70% of cuts on a beat",
                        format!("{}%", hit * 100 / cuts.len()),
                        "call make_film again; it places every cut on a beat",
                    ));
                }
            }
        }
    }

    if let Some(video) = video {
        let seen = watch(studio, video);
        let fades = u64::from(graph.finish.fade_in_frames);
        let tail = u64::from(graph.finish.fade_out_frames);
        let ms = |frame: u64| {
            frame * 1000 * u64::try_from(den).unwrap_or(1) / u64::try_from(num).unwrap_or(1).max(1)
        };
        // A ready-made opening ends in black and a closing begins there.
        let under = aero_render::music_frames(&graph, media);
        let first = ms(under.start.max(fades));
        let last = ms(under.end.min(graph.total_frames.saturating_sub(tail)));
        // A blend through black is meant to be black in the middle, and so is
        // the moment before a drop.
        let start = |s: &RenderSegment| u64::try_from(s.sequence_first_frame).unwrap_or(0);
        let blends: Vec<(u64, u64)> = segments
            .iter()
            .filter(|s| s.transition_kind == TransitionKind::FadeBlack)
            .map(|s| (ms(start(s)), ms(start(s) + s.transition_in_frames)))
            .chain(
                segments
                    .iter()
                    .filter(|s| s.effect == ClipEffect::Blackout)
                    .map(|s| {
                        let (from, to) = s.effect_range.unwrap_or((0, s.frame_count));
                        (ms(start(s) + from), ms(start(s) + to))
                    }),
            )
            .collect();
        let meant = |from: u64, to: u64| blends.iter().any(|b| from + 50 >= b.0 && to <= b.1 + 50);
        let black: Vec<String> = seen
            .black
            .iter()
            .filter(|(from, to)| *to > first + 100 && *from + 100 < last)
            .filter(|(from, to)| !meant(*from, *to))
            .map(|(from, to)| {
                format!(
                    "{}.{}-{}.{} s",
                    from / 1000,
                    from % 1000 / 100,
                    to / 1000,
                    to % 1000 / 100
                )
            })
            .collect();
        checks.push(Check::new(
            "no black picture",
            black.is_empty(),
            "none outside the opening and closing fade",
            list(&black),
            "look at the film there with look_at_film and replace the clip",
        ));
        if let Some(peak) = seen.loudest_db_tenths {
            checks.push(Check::new(
                "sound level",
                (-300..=0).contains(&peak),
                "loudest moment between -30 and 0 dB",
                format!(
                    "{}{}.{} dB",
                    if peak < 0 { "-" } else { "" },
                    peak.abs() / 10,
                    peak.abs() % 10
                ),
                "change volume_db of the music",
            ));
        }
    }
    Ok(checks)
}

#[derive(Default)]
struct Seen {
    /// Black stretches in milliseconds.
    black: Vec<(u64, u64)>,
    loudest_db_tenths: Option<i32>,
}

/// Milliseconds of `12.345`.
fn milliseconds(text: &str) -> Option<u64> {
    let (whole, part) = text.trim().split_once('.').unwrap_or((text.trim(), "0"));
    let part: String = part.chars().chain("000".chars()).take(3).collect();
    Some(whole.parse::<u64>().ok()? * 1000 + part.parse::<u64>().ok()?)
}

/// Tenths of a decibel of `-3.4 dB`.
fn decibels(text: &str) -> Option<i32> {
    let text = text.trim().trim_end_matches("dB").trim();
    let negative = text.starts_with('-');
    let (whole, part) = text
        .trim_start_matches('-')
        .split_once('.')
        .unwrap_or((text.trim_start_matches('-'), "0"));
    let value = whole.parse::<i32>().ok()? * 10
        + part
            .chars()
            .next()
            .and_then(|c| c.to_digit(10))?
            .cast_signed();
    Some(if negative { -value } else { value })
}

/// Let FFmpeg watch the finished film once.
fn watch(studio: &Studio, video: &Path) -> Seen {
    let mut seen = Seen::default();
    let Ok(output) = quiet_command(&studio.places().ffmpeg)
        .args([
            "-hide_banner",
            "-nostats",
            "-nostdin",
            "-protocol_whitelist",
            "file",
            "-i",
        ])
        .arg(video)
        .args(["-vf", "scale=320:-2,blackdetect=d=0.2:pix_th=0.06"])
        .args(["-af", "volumedetect", "-f", "null", "-"])
        .output()
    else {
        return seen;
    };
    let mut values: BTreeMap<&str, u64> = BTreeMap::new();
    let text = String::from_utf8_lossy(&output.stderr);
    for line in text.lines() {
        if line.contains("black_start:") {
            for word in line.split_whitespace() {
                if let Some((name, value)) = word.split_once(':')
                    && let Some(value) = milliseconds(value)
                {
                    values.insert(name, value);
                }
            }
            if let (Some(from), Some(to)) = (values.get("black_start"), values.get("black_end")) {
                seen.black.push((*from, *to));
            }
            values.clear();
        } else if let Some((_, value)) = line.split_once("max_volume:") {
            seen.loudest_db_tenths = decibels(value);
        }
    }
    seen
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_film_that_only_rushes_is_found() {
        let rate = FrameRate::Fps30;
        let run = |n: usize| vec![(30, true); n];
        // Half a minute of short and sped-up shots.
        assert_eq!(breathless(&run(30), rate), Some(900));
        // The same with a calm shot in the middle.
        let film = [run(13), vec![(120, false)], run(13)].concat();
        assert_eq!(breathless(&film, rate), Some(390));
        // A long shot that races is no rest, a short calm one neither.
        assert_eq!(breathless(&[(600, true), (60, false)], rate), Some(660));
        assert_eq!(breathless(&run(10), rate), None);
    }

    #[test]
    fn nearly_equal_shots_are_found() {
        // Tenths of a second. The first film was called boring by its owner.
        let boring = [
            31, 77, 46, 61, 62, 54, 62, 54, 23, 39, 69, 54, 69, 61, 95, 38,
        ];
        let lively = [40, 5, 5, 8, 46, 38, 32, 18, 10, 10, 10, 20, 47, 41, 10, 65];
        assert!(variety(&boring).unwrap() < VARIED);
        assert!(variety(&lively).unwrap() > VARIED);
        assert_eq!(variety(&[50; 12]), Some(0));
        // Too few shots to have a rhythm.
        assert_eq!(variety(&[50; 5]), None);
    }

    #[test]
    fn ffmpeg_numbers_are_read_exactly() {
        assert_eq!(milliseconds("12.3456"), Some(12_345));
        assert_eq!(milliseconds("7"), Some(7_000));
        assert_eq!(milliseconds("x"), None);
        assert_eq!(decibels(" -3.4 dB"), Some(-34));
        assert_eq!(decibels("0.0 dB"), Some(0));
        assert_eq!(decibels("-0.5 dB"), Some(-5));
    }
}

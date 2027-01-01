//! The music stays as long as the film. After every change of the film, by a
//! person or by an AI, whole bars of the track are played again or left out, so
//! that the track ends with the film and every shot keeps what was heard under
//! it. See `aero_music::refit` for how the places are chosen.

use crate::Studio;
use aero_api::{ArrangedMusic, Arrangement, MediaDescriptor, MediaRole, ProjectSession};
use aero_core::ids::ClipId;
use aero_core::sound::{Muffled, MusicFollow, MusicHome, MusicPart, MusicShape, Tune};
use aero_music::refit::{Home, Want};
use std::path::PathBuf;

/// A clip under the music, in milliseconds from where the music begins.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Laid {
    clip: ClipId,
    at: u32,
    long: u32,
}

/// The clips under the music of a film: the opening and the closing have their
/// own sound.
fn laid(film: &Arrangement, videos: &[MediaDescriptor], (num, den): (i64, i64)) -> Vec<Laid> {
    let role = |i: usize| {
        let id = film.clips[i].media_id;
        videos.iter().find(|m| m.id == id).map(|m| m.role)
    };
    let count = film.clips.len();
    let from = (0..count)
        .take_while(|i| role(*i) == Some(MediaRole::Intro))
        .count();
    let to = count
        - (from..count)
            .rev()
            .take_while(|i| role(*i) == Some(MediaRole::Outro))
            .count();
    let ms = |frames: u64| {
        let whole = i64::try_from(frames).unwrap_or(i64::MAX / 2_000);
        u32::try_from(whole.saturating_mul(1000 * den.max(1)) / num.max(1)).unwrap_or(u32::MAX)
    };
    let mut frames = 0u64;
    film.clips[from..to]
        .iter()
        .map(|c| {
            let at = ms(frames);
            frames += u64::from(c.frames);
            Laid {
                clip: c.clip_id,
                at,
                long: ms(frames) - at,
            }
        })
        .collect()
}

fn long(clips: &[Laid]) -> u32 {
    clips.last().map_or(0, |c| c.at + c.long)
}

/// Whether clips that are in both films follow each other differently.
fn is_reordered(was: &[Laid], now: &[Laid]) -> bool {
    let place = |id: ClipId| was.iter().position(|c| c.clip == id);
    let places: Vec<usize> = now.iter().filter_map(|c| place(c.clip)).collect();
    places.windows(2).any(|w| w[0] > w[1])
}

/// Where a moment of the old film is now.
fn moved(was: &[Laid], now: &[Laid], ms: u32) -> u32 {
    let i = was.partition_point(|c| c.at <= ms).saturating_sub(1);
    let stays = |c: &Laid| now.iter().find(|n| n.clip == c.clip);
    let Some(clip) = was.get(i) else { return ms };
    if let Some(n) = stays(clip) {
        return n.at + (ms - clip.at).min(n.long);
    }
    // Its clip is gone: the next one that is left begins there.
    was[i..].iter().find_map(stays).map_or(long(now), |n| n.at)
}

/// What the person wants to hear from one cut of theirs to the next.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Stretch {
    /// What begins it. The first one is the music of the film itself.
    part: Option<MusicPart>,
    at: u32,
    /// `None` for silence.
    file: Option<PathBuf>,
    start: u32,
    joins: Vec<MusicPart>,
}

fn stretches(tune: &Tune) -> Vec<Stretch> {
    let mut all = vec![Stretch {
        part: None,
        at: 0,
        file: Some(tune.file_path.clone()),
        start: tune.start_ms,
        joins: Vec::new(),
    }];
    for part in &tune.shape.parts {
        match all.last_mut() {
            Some(last) if part.joined => last.joins.push(part.clone()),
            _ => all.push(Stretch {
                part: Some(part.clone()),
                at: part.at_ms,
                file: part.file_path.clone(),
                start: part.start_ms,
                joins: Vec::new(),
            }),
        }
    }
    all
}

fn tune_of(music: &ArrangedMusic) -> Tune {
    Tune {
        file_path: music.file_path.clone(),
        start_ms: music.start_ms,
        shape: music.shape.clone(),
    }
}

/// What happens at moments of the film goes with its clips, unless the change
/// itself moved it.
fn retime(shape: &mut MusicShape, old: &MusicShape, was: &[Laid], now: &[Laid]) {
    if shape.parts == old.parts {
        for part in &mut shape.parts {
            part.at_ms = moved(was, now, part.at_ms).max(1);
        }
        shape.parts.dedup_by_key(|p| p.at_ms);
    }
    if shape.volume == old.volume {
        for point in &mut shape.volume {
            point.at_ms = moved(was, now, point.at_ms);
        }
        shape.volume.dedup_by_key(|p| p.at_ms);
    }
    if shape.muffled == old.muffled {
        for Muffled { from_ms, to_ms } in std::mem::take(&mut shape.muffled) {
            // Up to a cut: it ends with the clip that is before it.
            let to = moved(was, now, to_ms);
            shape.set_muffled(to.saturating_sub(to_ms - from_ms), to, true);
        }
    }
}

/// What is heard under every clip, as long as it is this track. `end` is where
/// the track is over.
fn homes(clips: &[Laid], tune: &Tune, from: &Stretch, end: u32) -> Vec<MusicHome> {
    clips
        .iter()
        .filter(|c| c.at >= from.at)
        .filter_map(|c| {
            let (file, track_ms) = tune.playing_at(c.at);
            let next = tune
                .shape
                .parts
                .iter()
                .map(|p| p.at_ms)
                .find(|at| *at > c.at);
            let long_ms = next
                .map_or(c.long, |at| c.long.min(at - c.at))
                .min(end.saturating_sub(track_ms));
            (file == from.file && long_ms > 0).then_some(MusicHome {
                clip_id: c.clip,
                track_ms,
                long_ms,
            })
        })
        .collect()
}

impl Studio {
    /// Make the music of `after` as long as the film again. `before` is the
    /// film before the change, `None` for a new one; `session` knows the videos
    /// of both. Says whether `after` was changed.
    pub fn fit_music(
        &self,
        session: &ProjectSession,
        before: Option<&Arrangement>,
        after: &mut Arrangement,
    ) -> bool {
        let videos = session.media_list();
        let rate = session.sequence_settings().0.fps();
        let now = laid(after, videos, rate);
        let was = before
            .map(|film| laid(film, videos, rate))
            .unwrap_or_default();
        let Some(music) = &mut after.music else {
            return false;
        };
        if music.shape.fixed || now.is_empty() {
            return false;
        }
        let old = before
            .and_then(|film| film.music.as_ref())
            .filter(|old| !old.shape.fixed);
        let reordered = is_reordered(&was, &now);
        let same_length = long(&was) == long(&now);
        if old == Some(&*music) && same_length && !(reordered && music.shape.follow.is_some()) {
            return false;
        }
        let mut tune = tune_of(music);
        if let Some(old) = old
            && !reordered
        {
            retime(&mut tune.shape, &old.shape, &was, &now);
        }
        let meant = stretches(&tune);
        // The same stretches before the change, as long as there are as many.
        let mut earlier = old.map(|old| stretches(&tune_of(old))).unwrap_or_default();
        // Nobody touched the music, whatever became of its moments.
        let alone = old.is_some_and(|old| {
            (&old.file_path, old.start_ms, &old.shape.parts)
                == (&music.file_path, music.start_ms, &music.shape.parts)
        });
        if alone && earlier.len() > meant.len() {
            earlier.drain(..earlier.len() - meant.len());
        } else if earlier.len() != meant.len() {
            earlier.clear();
        }
        let mut known = tune.shape.follow.take();
        let mut fitted = Vec::with_capacity(meant.len());
        for (i, one) in meant.iter().enumerate() {
            let next = meant.get(i + 1).map(|s| s.at);
            let end = next.unwrap_or(long(&now));
            let needed = end.saturating_sub(one.at);
            let source = earlier.get(i);
            // Whether nobody wanted something else here.
            let untouched = source.is_some_and(|old| {
                if alone {
                    return true;
                }
                (&old.file, old.start, old.joins.len()) == (&one.file, one.start, one.joins.len())
                    && old
                        .joins
                        .iter()
                        .zip(&one.joins)
                        .all(|(a, b)| a.start_ms == b.start_ms)
            });
            let old_end = earlier.get(i + 1).map(|s| s.at);
            let as_long = source
                .is_some_and(|old| old_end.unwrap_or(long(&was)).saturating_sub(old.at) == needed);
            let last = next.is_none();
            if untouched && as_long && !(last && reordered) {
                fitted.push(one.clone());
                continue;
            }
            let follow = known.take_if(|_| last).filter(|_| untouched);
            let heard = old.zip(source).filter(|_| untouched && last);
            let way = Way {
                now: &now,
                was: heard.map(|(old, source)| (&was[..], tune_of(old), source)),
                reordered,
                needed,
            };
            let (new, follow) = self.fitted(one, &tune, follow, &way);
            fitted.push(new);
            if last {
                known = follow;
            }
        }
        tune.shape.follow = known;
        tune.start_ms = fitted[0].start;
        tune.shape.parts = fitted
            .into_iter()
            .flat_map(|s| {
                let begins = s.part.map(|part| MusicPart {
                    start_ms: s.start,
                    ..part
                });
                begins.into_iter().chain(s.joins)
            })
            .collect();
        if !tune.shape.is_valid() {
            return false;
        }
        let changed = tune.start_ms != music.start_ms || tune.shape != music.shape;
        (music.start_ms, music.shape) = (tune.start_ms, tune.shape);
        changed
    }

    /// One stretch as long as it has to be, and for the last one what it goes
    /// by. A stretch that still fits is only freed of old joins.
    fn fitted(
        &self,
        one: &Stretch,
        tune: &Tune,
        known: Option<MusicFollow>,
        way: &Way,
    ) -> (Stretch, Option<MusicFollow>) {
        let plain = Stretch {
            joins: Vec::new(),
            ..one.clone()
        };
        let Some(file) = one.file.as_ref().filter(|_| way.needed > 1000) else {
            return (plain, None);
        };
        let Some(bars) = self.bars_of(file) else {
            return (one.clone(), known);
        };
        let runs_out = one.start + way.needed > bars.end_ms + 300;
        if way.was.is_none() && !runs_out {
            return (plain, None);
        }
        let follow = way.was.as_ref().map(|(was, before, source)| {
            match known {
                Some(known) if !way.reordered => MusicFollow {
                    ends: known.ends || runs_out,
                    ..known
                },
                known => {
                    // As it was before this change; a new order has nothing to
                    // go by but what plays now.
                    let (clips, heard, from) = if way.reordered {
                        (way.now, tune, one)
                    } else {
                        (*was, before, *source)
                    };
                    let (_, last) = heard.playing_at(long(clips));
                    MusicFollow {
                        ends: runs_out
                            || known.is_some_and(|k| k.ends)
                            || last + 2_500 >= bars.end_ms,
                        homes: homes(clips, heard, from, bars.end_ms),
                    }
                }
            }
        });
        let heard: Vec<Home> = way
            .now
            .iter()
            .filter_map(|c| {
                let all = &follow.as_ref()?.homes;
                let home = all.iter().find(|h| h.clip_id == c.clip)?;
                Some(Home {
                    at_ms: c.at.checked_sub(one.at)?,
                    long_ms: home.long_ms.min(c.long),
                    track_ms: home.track_ms,
                })
            })
            .collect();
        let pieces = bars.refit(&Want {
            start_ms: one.start,
            long_ms: way.needed,
            ends: follow.as_ref().is_none_or(|f| f.ends),
            homes: &heard,
        });
        let Some((first, joins)) = pieces.as_ref().and_then(|p| p.split_first()) else {
            return (plain, None);
        };
        let new = Stretch {
            start: first.start_ms,
            joins: joins
                .iter()
                .map(|p| MusicPart {
                    at_ms: one.at + p.at_ms,
                    file_path: Some(file.clone()),
                    start_ms: p.start_ms,
                    blend_ms: p.blend_ms,
                    joined: true,
                })
                .collect(),
            ..plain
        };
        (new, follow)
    }
}

/// What a stretch goes by when it gets another length.
struct Way<'a> {
    now: &'a [Laid],
    /// The film before the change, its music and this stretch in it; only when
    /// nobody changed the music here.
    was: Option<(&'a [Laid], Tune, &'a Stretch)>,
    reordered: bool,
    needed: u32,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Places;
    use aero_api::{ArrangedClip, Resolution};
    use aero_core::{
        ids::{MediaId, ProjectId},
        sound::VolumePoint,
        time::{FrameRate, Rational32, SrcTime},
    };
    use aero_music::{
        beats::{BEAT_SAMPLE_RATE, Rhythm},
        refit::Bars,
    };

    const BAR: u32 = 2_000;
    const CHORDS: [f32; 4] = [220.0, 293.7, 349.2, 293.7];

    /// 24 bars of two seconds and a second in which the sound dies away.
    #[allow(clippy::float_arithmetic, reason = "samples of sound")]
    fn bars() -> Bars {
        let rate = BEAT_SAMPLE_RATE as f32;
        let samples: Vec<f32> = (0..49 * BEAT_SAMPLE_RATE)
            .map(|i| {
                let t = i as f32 / rate;
                let hz = CHORDS[(t / 2.0) as usize % 4];
                let loud = if t < 48.0 { 1.0 } else { 49.0 - t };
                let hit = (-(t * 2.0).fract() * 30.0).exp() * (t * 377.0).sin();
                (0.3 * hit + 0.2 * (t * hz * std::f32::consts::TAU).sin()) * loud
            })
            .collect();
        let beats_ms: Vec<u32> = (0..96).map(|i| i * 500).collect();
        let rhythm = Rhythm {
            bpm_x100: 12_000,
            first_bar: 0,
            energy: vec![1000; beats_ms.len()],
            beats_ms,
            peak_ms: 30_000,
            length_ms: 49_000,
        };
        Bars::listen(&samples, Some(&rhythm)).expect("music")
    }

    struct Desk {
        studio: Studio,
        session: ProjectSession,
        track: PathBuf,
        folder: PathBuf,
    }

    impl Drop for Desk {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.folder);
        }
    }

    fn desk(name: &str) -> Desk {
        let folder =
            std::env::temp_dir().join(format!("aero-follow-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(folder.join("cache/rhythm")).expect("folder");
        let at = |name: &str| folder.join(name);
        let studio = Studio::new(Places {
            ffmpeg: at("no-ffmpeg"),
            cache: at("cache"),
            music: at("music"),
            sounds: at("sounds"),
            templates: at("templates"),
            titles: at("titles.json"),
            taste: at("taste.json"),
            intros: at("intros"),
            ready: at("ready"),
        });
        let track = at("song.wav");
        std::fs::write(&track, b"song").expect("track");
        let heard = serde_json::to_vec(&bars()).expect("json");
        std::fs::write(studio.cached_about(&track, "bars-1"), heard).expect("cache");
        let size = Resolution {
            width: 1920,
            height: 1080,
        };
        let mut session = ProjectSession::new(ProjectId(1), FrameRate::Fps25, size);
        for (id, role) in [(1, MediaRole::Footage), (2, MediaRole::Intro)] {
            let base = Rational32::new(1, 25);
            session
                .register_media(MediaDescriptor {
                    id: MediaId(id),
                    original_path: format!("{id}.mp4").into(),
                    proxy_path: None,
                    frame_rate: Rational32::new(25, 1),
                    time_base: base,
                    frame_count: 9_000,
                    duration: SrcTime::new(9_000, base),
                    resolution: size,
                    has_audio: true,
                    dji_summary: None,
                    filmed_on: None,
                    srt_path: None,
                    role,
                })
                .expect("video");
        }
        Desk {
            studio,
            session,
            track,
            folder,
        }
    }

    impl Desk {
        /// Clips of whole seconds: number and length.
        fn film(&self, clips: &[(u64, u32)]) -> Arrangement {
            let mut film = self.session.arrangement().expect("film");
            film.clips = clips
                .iter()
                .map(|(id, seconds)| ArrangedClip {
                    clip_id: ClipId(*id),
                    media_id: MediaId(if *id == 99 { 2 } else { 1 }),
                    from: 0,
                    frames: seconds * 25,
                    speed_pct: 100,
                    ramp: Default::default(),
                    motion: Default::default(),
                    effect: Default::default(),
                    effect_part: None,
                    look: Default::default(),
                    adjust: Default::default(),
                    transition_frames: 0,
                    transition_kind: Default::default(),
                    protected: false,
                })
                .collect();
            film.music = Some(ArrangedMusic {
                file_path: self.track.clone(),
                volume_db: 0.0,
                start_ms: 0,
                shape: MusicShape::default(),
            });
            film
        }

        /// The film after its clips were changed to these.
        fn change(&self, before: &Arrangement, clips: &[(u64, u32)]) -> Arrangement {
            let mut after = Arrangement {
                music: before.music.clone(),
                ..self.film(clips)
            };
            self.studio
                .fit_music(&self.session, Some(before), &mut after);
            after
        }
    }

    fn heard(film: &Arrangement, second: u32) -> u32 {
        let music = film.music.as_ref().expect("music");
        let tune = Tune {
            file_path: music.file_path.clone(),
            start_ms: music.start_ms,
            shape: music.shape.clone(),
        };
        let (file, ms) = tune.playing_at(second * 1000);
        assert_eq!(file.as_ref(), Some(&music.file_path));
        ms
    }

    fn joins(film: &Arrangement) -> usize {
        film.music.as_ref().map_or(0, |m| m.shape.parts.len())
    }

    /// The track ends with the film.
    fn ends_well(film: &Arrangement, seconds: u32) {
        let at = heard(film, seconds - 1);
        assert!((46_500..=49_000).contains(&at), "{at} {:?}", film.music);
    }

    const FILM: [(u64, u32); 5] = [(1, 8), (2, 10), (3, 12), (4, 8), (5, 11)];

    #[test]
    fn another_shot_makes_the_music_longer_and_shots_keep_theirs() {
        let desk = desk("longer");
        let film = desk.film(&FILM);
        let longer = desk.change(&film, &[(1, 8), (2, 10), (7, 8), (3, 12), (4, 8), (5, 11)]);
        assert!(joins(&longer) > 0);
        ends_well(&longer, 57);
        // Shots before the new one and after it hear what they heard.
        assert_eq!(heard(&longer, 4), 4_000);
        assert!(heard(&longer, 32).abs_diff(24_000) <= BAR, "{longer:?}");
        assert!(heard(&longer, 50).abs_diff(42_000) <= BAR);

        // Taking it out gives exactly the film as it was heard before.
        let back = desk.change(&longer, &FILM);
        assert_eq!(joins(&back), 0, "{:?}", back.music);
        assert_eq!(heard(&back, 30), 30_000);
    }

    #[test]
    fn a_shorter_film_still_ends_with_the_track() {
        let desk = desk("shorter");
        let film = desk.film(&FILM);
        let shorter = desk.change(&film, &[(1, 8), (2, 10), (4, 8), (5, 11)]);
        assert!(joins(&shorter) > 0);
        ends_well(&shorter, 37);
        assert!(heard(&shorter, 20).abs_diff(32_000) <= BAR, "{shorter:?}");
        // Without the first shot the music begins where the second did.
        let without = desk.change(&film, &[(2, 10), (3, 12), (4, 8), (5, 11)]);
        ends_well(&without, 41);
        assert!(heard(&without, 5).abs_diff(13_000) <= BAR, "{without:?}");
    }

    #[test]
    fn many_changes_one_after_another_do_not_pile_up() {
        let desk = desk("many");
        let film = desk.film(&FILM);
        let mut now = film.clone();
        for round in 0..12 {
            now = desk.change(
                &now,
                &[(1, 8), (2, 10), (3, 12), (7 + round, 9), (4, 8), (5, 11)],
            );
            ends_well(&now, 58);
            assert!(joins(&now) <= 3, "{:?}", now.music);
        }
        assert_eq!(joins(&desk.change(&now, &FILM)), 0);
    }

    #[test]
    fn taking_out_shots_with_joins_under_them_keeps_the_ending() {
        let desk = desk("taken");
        let film = desk.film(&FILM);
        let new: Vec<(u64, u32)> = (10..16).map(|id| (id, 7)).collect();
        let long = desk.change(&film, &[&FILM[..2], &new, &FILM[2..]].concat());
        ends_well(&long, 91);
        assert!(joins(&long) > 1, "{long:?}");
        let less = desk.change(&long, &[FILM[0], FILM[2], FILM[4]]);
        ends_well(&less, 31);
        assert_eq!(joins(&desk.change(&less, &FILM)), 0);
    }

    #[test]
    fn what_a_person_wants_of_the_music_stays() {
        let desk = desk("person");
        let mut film = desk.film(&FILM);
        let longer = [(1, 8), (2, 10), (7, 8), (3, 12), (4, 8), (5, 11)];
        // Quieter under the third shot, silence before the fourth.
        let shape = &mut film.music.as_mut().expect("music").shape;
        shape.volume = vec![VolumePoint {
            at_ms: 20_000,
            db_tenths: -80,
        }];
        shape.set_muffled(28_000, 30_000, true);
        let after = desk.change(&film, &longer);
        let shape = &after.music.as_ref().expect("music").shape;
        assert_eq!(shape.volume[0].at_ms, 28_000);
        assert_eq!(
            (shape.muffled[0].from_ms, shape.muffled[0].to_ms),
            (36_000, 38_000)
        );

        // Their own cut to another place stays, with the shot it was on.
        let shape = &mut film.music.as_mut().expect("music").shape;
        shape.parts = vec![MusicPart {
            at_ms: 18_000,
            file_path: Some(desk.track.clone()),
            start_ms: 8_000,
            blend_ms: 100,
            joined: false,
        }];
        let after = desk.change(&film, &longer);
        let music = after.music.as_ref().expect("music");
        assert_eq!(
            (music.shape.parts[0].at_ms, music.shape.parts[0].start_ms),
            (26_000, 8_000)
        );

        // Nothing happens when they want the music left alone.
        film.music.as_mut().expect("music").shape.fixed = true;
        assert_eq!(desk.change(&film, &longer).music, film.music);
    }

    #[test]
    fn another_track_is_fitted_from_the_beginning_and_openings_do_not_count() {
        let desk = desk("another");
        let longer = [(1, 8), (2, 10), (7, 8), (3, 12), (4, 8), (5, 11)];
        let film = desk.film(&longer);
        // Just put there, too short for the film.
        let mut with = film.clone();
        let mut silent = film.clone();
        silent.music = None;
        assert!(
            desk.studio
                .fit_music(&desk.session, Some(&silent), &mut with)
        );
        ends_well(&with, 57);
        let mut new = film.clone();
        assert!(desk.studio.fit_music(&desk.session, None, &mut new));
        assert_eq!(new.music, with.music);
        // An opening in front of it changes nothing.
        let opened = desk.change(&with, &[[(99, 12)].as_slice(), &longer].concat());
        assert_eq!(opened.music, with.music);
        // A track that is long enough is not touched.
        let mut short = desk.film(&[(1, 20)]);
        assert!(!desk.studio.fit_music(&desk.session, None, &mut short));
    }
}

//! The music with its cuts, volume curve and fades, and the sounds of what
//! happens in the picture, mixed into one file as long as the film.
//!
//! The interface plays this file and the export mixes the same one under the
//! shots, so both sound alike. The interface draws the same places on the
//! timeline (`film/sounds.ts`).
#![allow(
    clippy::float_arithmetic,
    reason = "places in sound files are milliseconds, not film time"
)]

use crate::{
    BackgroundMusicSpec, CancellationToken, RenderError, RenderGraph, RenderSegment, WorkFolder,
    absolute, script::closing_fade, script::music_frames, soundtrack_has_audio, titles::strokes,
};
use aero_api::MediaDescriptor;
use aero_core::{
    ids::{ClipId, MediaId},
    sound::{MusicShape, Sound, SoundPlace},
    style::SpeedRamp,
};
use aero_media::runner::{ProcessRunner, ProcessSpec};
use aero_music::{Stroke, keys_ms, render_keys};
use std::{
    ffi::OsString,
    fmt::Write as _,
    ops::Range,
    path::{Path, PathBuf},
    time::Duration,
};

/// A sound is heard this long before and after its shot is seen.
const BEFORE: u32 = 250;
const AFTER: u32 = 400;
/// Fade of a sound that its shot cuts off.
const EDGE: u32 = 350;
/// Overlap of a sound that is repeated.
const SEAM: u32 = 1000;
/// Shorter pieces are left out.
const SHORTEST: u32 = 60;
/// The music gives way to a sound and comes back in this time.
const GIVE_WAY: u32 = 300;
const COME_BACK: u32 = 500;
/// How finely the level of the music follows its curve.
const STEP: u32 = 50;
/// Where a muffled stretch of the music begins, it goes behind the wall in this
/// time. Its end is as sudden as a cut.
const MUFFLE: u32 = 180;
/// Hertz. Two filters after each other leave the bass and little else.
const WALL: u32 = 380;
/// Short enough not to be heard, long enough not to click.
const CLICK: u32 = 15;

/// A part of one file at one place of the film, in milliseconds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Piece {
    pub file: PathBuf,
    pub start: u32,
    pub at: u32,
    pub length: u32,
    pub fade_in: u32,
    pub fade_out: u32,
    pub db_tenths: i32,
    pub side: i8,
}

/// One time a sound is heard.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Heard {
    pub sound: u32,
    pub at: u32,
    pub length: u32,
    pub duck_tenths: u16,
    pub pieces: Vec<Piece>,
}

fn ms(frames: u64, graph: &RenderGraph) -> u32 {
    let (num, den) = (
        u128::from(graph.frame_rate.num.unsigned_abs().max(1)),
        u128::from(graph.frame_rate.den.unsigned_abs()),
    );
    u32::try_from((u128::from(frames) * den * 2000 + num) / (2 * num)).unwrap_or(u32::MAX)
}

/// Which part of its length a clip has played when it shows the part `v` of
/// its video. The opposite of what the ramp does.
pub(crate) fn played(ramp: SpeedRamp, v: f64) -> f64 {
    if ramp == SpeedRamp::Freeze {
        return v * f64::from(SpeedRamp::FREEZE_MOVES_PCT) / 100.0;
    }
    let speeds = ramp.speeds();
    if speeds.len() < 2 {
        return v;
    }
    let sum: f64 = speeds
        .windows(2)
        .map(|w| f64::from(w[0]) + f64::from(w[1]))
        .sum();
    let (mut left, mut done) = (v.clamp(0.0, 1.0) * sum, 0.0);
    for pair in speeds.windows(2) {
        let (a, b) = (f64::from(pair[0]), f64::from(pair[1]));
        if left < a + b {
            done += left / (a + (a * a + (b - a) * left).max(0.0).sqrt());
            break;
        }
        left -= a + b;
        done += 1.0;
    }
    done / (speeds.len() - 1) as f64
}

/// Which part of its video a clip shows after the part `u` of its length.
pub(crate) fn shown_part(ramp: SpeedRamp, u: f64) -> f64 {
    if ramp == SpeedRamp::Freeze {
        return (u * 100.0 / f64::from(SpeedRamp::FREEZE_MOVES_PCT)).min(1.0);
    }
    let speeds = ramp.speeds();
    if speeds.len() < 2 {
        return u;
    }
    let parts = speeds.len() - 1;
    let at = u.clamp(0.0, 1.0) * parts as f64;
    let (mut seen, mut sum) = (0.0, 0.0);
    for (i, pair) in speeds.windows(2).enumerate() {
        let (a, b) = (f64::from(pair[0]), f64::from(pair[1]));
        let x = (at - i as f64).clamp(0.0, 1.0);
        seen += 2.0 * a * x + (b - a) * x * x;
        sum += a + b;
    }
    seen / sum
}

/// The video and its frame the film shows at `at`. Where two clips overlap it
/// is the later one.
pub fn shown(graph: &RenderGraph, at: u32) -> Option<(MediaId, u32)> {
    let segment = graph
        .segments
        .iter()
        .rev()
        .find(|s| span(graph, s).contains(&at))?;
    let here = span(graph, segment);
    let u = f64::from(at - here.start) / f64::from(here.end - here.start);
    let long = segment.source_length();
    let frame = segment.source_first_frame + (shown_part(segment.ramp, u) * long) as i64;
    let last = segment.source_end_frame - 1;
    Some((segment.media_id, u32::try_from(frame.min(last)).ok()?))
}

/// The part of its video that the clip at `at` shows.
pub fn shot_shown(graph: &RenderGraph, at: u32) -> Option<(MediaId, u32, u32)> {
    let segment = graph
        .segments
        .iter()
        .rev()
        .find(|s| span(graph, s).contains(&at))?;
    Some((
        segment.media_id,
        u32::try_from(segment.source_first_frame).ok()?,
        u32::try_from(segment.source_end_frame).ok()?,
    ))
}

/// The cut into this clip, or the middle of its transition, in milliseconds.
pub fn cut_ms(graph: &RenderGraph, clip_id: ClipId) -> Option<u32> {
    let segment = graph.segments.iter().find(|s| s.clip_id == clip_id)?;
    let first = u64::try_from(segment.sequence_first_frame).ok()?;
    Some(ms(first + segment.transition_in_frames / 2, graph))
}

/// Where the music of the film begins and ends, without a ready-made opening
/// and closing.
pub fn music_span(graph: &RenderGraph, media: &[MediaDescriptor]) -> Range<u32> {
    let frames = music_frames(graph, media);
    ms(frames.start, graph)..ms(frames.end, graph)
}

fn span(graph: &RenderGraph, segment: &RenderSegment) -> Range<u32> {
    let first = u64::try_from(segment.sequence_first_frame).unwrap_or(0);
    ms(first, graph)..ms(first + segment.frame_count, graph)
}

/// The millisecond of the film at which `segment` shows this frame of its video.
fn shown_at(graph: &RenderGraph, segment: &RenderSegment, frame: u32) -> Option<u32> {
    let frame = i64::from(frame);
    if !(segment.source_first_frame..segment.source_end_frame).contains(&frame) {
        return None;
    }
    let long = segment.source_length();
    let v = (frame - segment.source_first_frame) as f64 / long;
    let here = span(graph, segment);
    let length = f64::from(here.end - here.start);
    Some(here.start + (played(segment.ramp, v) * length).round() as u32)
}

fn piece(sound: &Sound, start: u32, at: u32, length: u32, fades: (u32, u32)) -> Piece {
    let most = length / 2;
    Piece {
        file: sound.file_path.clone(),
        start: sound.start_ms + start,
        at,
        length,
        fade_in: fades.0.max(CLICK).min(most),
        fade_out: fades.1.max(CLICK).min(most),
        db_tenths: i32::from(sound.db_tenths),
        side: sound.side,
    }
}

/// `sound` for all of `block`, again and again when it is shorter.
fn fill(sound: &Sound, block: &Range<u32>, fades: (u32, u32), used: &mut u32) -> Vec<Piece> {
    let wanted = block.end - block.start;
    if sound.length_ms >= wanted {
        // Another shot hears another part of a long recording.
        let spare = sound.length_ms - wanted;
        let start = if spare == 0 { 0 } else { *used % (spare + 1) };
        *used = used.saturating_add(wanted);
        return vec![piece(sound, start, block.start, wanted, fades)];
    }
    let seam = SEAM.min(sound.length_ms / 4);
    let step = (sound.length_ms - seam).max(1);
    let mut pieces = Vec::new();
    let mut from = 0;
    while from < wanted {
        let last = from + sound.length_ms >= wanted;
        let length = sound.length_ms.min(wanted - from);
        let fades = (
            if from == 0 { fades.0 } else { seam },
            if last { fades.1 } else { seam },
        );
        if length >= SHORTEST {
            pieces.push(piece(sound, 0, block.start + from, length, fades));
        }
        if last {
            break;
        }
        from += step;
    }
    pieces
}

/// Where in the film each sound is heard. A sound whose moment the film does
/// not show is not heard; one it shows twice is heard twice.
pub fn heard(graph: &RenderGraph, media: &[MediaDescriptor]) -> Vec<Heard> {
    let total = ms(graph.total_frames, graph);
    let begins = music_span(graph, media).start;
    let mut all = Vec::new();
    for sound in &graph.sounds {
        let own = (sound.fade_in_ms, sound.fade_out_ms);
        let mut add = |block: Range<u32>, pieces: Vec<Piece>| {
            if !pieces.is_empty() {
                all.push(Heard {
                    sound: sound.id,
                    at: block.start,
                    length: block.end - block.start,
                    duck_tenths: sound.duck_tenths,
                    pieces,
                });
            }
        };
        match sound.place {
            SoundPlace::Film { at_ms, length_ms } => {
                let start = begins.saturating_add(at_ms).min(total);
                let block = start..start.saturating_add(length_ms).min(total);
                if block.end - block.start >= SHORTEST {
                    let pieces = fill(sound, &block, own, &mut 0);
                    add(block, pieces);
                }
            }
            SoundPlace::Moment { media_id, frame } => {
                for segment in graph.segments.iter().filter(|s| s.media_id == media_id) {
                    let Some(moment) = shown_at(graph, segment, frame) else {
                        continue;
                    };
                    let shot = span(graph, segment);
                    let (first, last) = (shot.start == 0, shot.end >= total);
                    let low = shot.start.saturating_sub(if first { 0 } else { BEFORE });
                    let high = (shot.end + if last { 0 } else { AFTER }).min(total);
                    // Before the film begins there is nothing to hear.
                    let skipped = (low + sound.cue_ms).saturating_sub(moment);
                    let start = (moment + skipped).saturating_sub(sound.cue_ms);
                    let end = (start + sound.length_ms.saturating_sub(skipped)).min(high);
                    if skipped >= sound.length_ms || end < start + SHORTEST {
                        continue;
                    }
                    let cut_off = start + sound.length_ms - skipped > high;
                    let fades = (
                        if skipped > 0 { own.0.max(EDGE) } else { own.0 },
                        if cut_off { own.1.max(EDGE) } else { own.1 },
                    );
                    let one = piece(sound, skipped, start, end - start, fades);
                    add(start..end, vec![one]);
                }
            }
            SoundPlace::Cut { clip_id, offset_ms } => {
                let Some(cut) = cut_ms(graph, clip_id) else {
                    continue;
                };
                let wanted = i64::from(cut) + i64::from(offset_ms) - i64::from(sound.cue_ms);
                let start = u32::try_from(wanted.max(0)).unwrap_or(0);
                let skipped = u32::try_from((-wanted).max(0)).unwrap_or(0);
                let end = (start + sound.length_ms.saturating_sub(skipped)).min(total);
                if skipped >= sound.length_ms || end < start + SHORTEST {
                    continue;
                }
                let fades = (
                    if skipped > 0 { own.0.max(EDGE) } else { own.0 },
                    if start + sound.length_ms - skipped > total {
                        own.1.max(EDGE)
                    } else {
                        own.1
                    },
                );
                let one = piece(sound, skipped, start, end - start, fades);
                add(start..end, vec![one]);
            }
            SoundPlace::Shot { media_id, from, to } => {
                let shows = |s: &RenderSegment| {
                    s.media_id == media_id
                        && s.source_first_frame < i64::from(to)
                        && s.source_end_frame > i64::from(from)
                };
                let mut used = 0;
                for run in graph
                    .segments
                    .chunk_by(|a, b| shows(a) == shows(b))
                    .filter(|run| shows(&run[0]))
                {
                    let (start, end) = (
                        span(graph, &run[0]).start,
                        span(graph, &run[run.len() - 1]).end,
                    );
                    let block = start.saturating_sub(BEFORE)..(end + BEFORE).min(total);
                    let edge = |own: u32, free: bool| if free { own } else { own.max(2 * BEFORE) };
                    let fades = (edge(own.0, start == 0), edge(own.1, end >= total));
                    let pieces = fill(sound, &block, fades, &mut used);
                    add(block, pieces);
                }
            }
        }
    }
    all
}

/// The parts of the music under `under` of the film, without its fades at the
/// start and at the end.
fn music_pieces(music: &BackgroundMusicSpec, under: &Range<u32>) -> Vec<Piece> {
    let long = under.end - under.start;
    let start = u32::try_from(music.start.0 / 705_600).unwrap_or(0);
    let cuts: Vec<(u32, Option<&PathBuf>, u32, u32)> =
        std::iter::once((0, Some(&music.file_path), start, 0))
            .chain(
                music
                    .shape
                    .parts
                    .iter()
                    .filter(|p| p.at_ms < long)
                    .map(|p| (p.at_ms, p.file_path.as_ref(), p.start_ms, p.blend_ms)),
            )
            .collect();
    let mut pieces = Vec::new();
    for (i, (at, file, start, blend)) in cuts.iter().enumerate() {
        let next = cuts.get(i + 1);
        let end = next.map_or(long, |(at, _, _, blend)| {
            at.saturating_add(*blend).min(long)
        });
        let Some(file) = file else { continue };
        let length = end - at;
        if length < SHORTEST {
            continue;
        }
        let click = if i == 0 && *start == 0 { 0 } else { CLICK };
        pieces.push(Piece {
            file: (*file).clone(),
            start: *start,
            at: under.start + at,
            length,
            fade_in: (*blend).max(click).min(length / 2),
            fade_out: next
                .map_or(0, |(_, _, _, blend)| (*blend).max(CLICK))
                .min(length / 2),
            db_tenths: 0,
            side: 0,
        });
    }
    pieces
}

/// The level of the music over the film: its curve, quieter under the sounds
/// that ask for it. Points in milliseconds of the film, straight between them.
fn levels(shape: &MusicShape, heard: &[Heard], under: &Range<u32>) -> Vec<(u32, i32)> {
    let quieter = |t: u32| {
        heard
            .iter()
            .filter(|h| h.duck_tenths > 0 && t + GIVE_WAY >= h.at && t <= h.at + h.length)
            .map(|h| {
                let (duck, end) = (u32::from(h.duck_tenths), h.at + h.length);
                let coming = duck * (t + GIVE_WAY - h.at).min(GIVE_WAY) / GIVE_WAY;
                let leaving = duck * (end - t).min(COME_BACK) / COME_BACK;
                coming.min(leaving)
            })
            .max()
            .unwrap_or(0)
    };
    let mut points: Vec<(u32, i32)> = Vec::new();
    let mut t = under.start;
    loop {
        let level =
            i32::from(shape.level_at(t - under.start)) - i32::try_from(quieter(t)).unwrap_or(0);
        // A point on the line between its neighbours says nothing new.
        if let [.., (a, from), (b, middle)] = points[..] {
            let on_line = i64::from(from)
                + i64::from(level - from) * i64::from(b - a) / i64::from((t - a).max(1));
            if (on_line - i64::from(middle)).abs() <= 1 {
                points.pop();
            }
        }
        points.push((t, level));
        if t >= under.end {
            return points;
        }
        t = (t + STEP).min(under.end);
    }
}

fn seconds(ms: u32) -> String {
    format!("{}.{:03}", ms / 1000, ms % 1000)
}

fn decibels(tenths: i32) -> String {
    let sign = if tenths < 0 { "-" } else { "" };
    format!("{sign}{}.{}", tenths.abs() / 10, tenths.abs() % 10)
}

/// `volume` following the points, or nothing when they are all at zero.
fn volume(points: &[(u32, i32)]) -> Option<String> {
    let (first, last) = (points.first()?, points.last()?);
    if points.iter().all(|p| p.1 == 0) {
        return None;
    }
    let mut db = format!("lt(t,{})*{}", seconds(first.0), decibels(first.1));
    for pair in points.windows(2) {
        let ((a, from), (b, to)) = (pair[0], pair[1]);
        if from == 0 && to == 0 {
            continue;
        }
        let (start, end) = (seconds(a), seconds(b));
        let _ = write!(
            db,
            "+gte(t,{start})*lt(t,{end})*({}+({})*(t-{start})/{})",
            decibels(from),
            decibels(to - from),
            seconds(b - a)
        );
    }
    let _ = write!(db, "+gte(t,{})*{}", seconds(last.0), decibels(last.1));
    Some(format!(
        "asetnsamples=n=256:p=0,volume='pow(10,({db})/20)':eval=frame"
    ))
}

/// The music with its muffled stretches: the plain one and one from behind a
/// wall, of which one is heard at a time. Reads `[from]`, ends with `out`.
fn muffle(shape: &MusicShape, under: &Range<u32>, from: &str, out: &str) -> Option<String> {
    let mut behind = String::new();
    for m in &shape.muffled {
        let start = (under.start + m.from_ms).min(under.end);
        let end = (under.start + m.to_ms).min(under.end);
        if end < start + SHORTEST {
            continue;
        }
        let going = MUFFLE.min((end - start) / 3).max(1);
        let _ = write!(
            behind,
            "+gte(t,{})*lt(t,{})*min(1,(t-{})/{})",
            seconds(start),
            seconds(end),
            seconds(start),
            seconds(going)
        );
    }
    let behind = behind.strip_prefix('+')?;
    Some(format!(
        "[{from}]asetnsamples=n=256:p=0,asplit=2[open][wall];\n\
         [open]volume='1-({behind})':eval=frame[front];\n\
         [wall]lowpass=f={WALL},lowpass=f={WALL},volume='{behind}':eval=frame[behind];\n\
         [front][behind]amix=inputs=2:duration=longest:normalize=0[{out}]"
    ))
}

fn chain(piece: &Piece) -> String {
    let mut text = format!(
        "aformat=sample_rates=48000:channel_layouts=stereo,atrim={}:{},asetpts=PTS-STARTPTS",
        seconds(piece.start),
        seconds(piece.start + piece.length)
    );
    if piece.fade_in > 0 {
        let _ = write!(text, ",afade=t=in:d={}:curve=qsin", seconds(piece.fade_in));
    }
    if piece.fade_out > 0 {
        let _ = write!(
            text,
            ",afade=t=out:st={}:d={}:curve=qsin",
            seconds(piece.length - piece.fade_out),
            seconds(piece.fade_out)
        );
    }
    if piece.db_tenths != 0 {
        let _ = write!(text, ",volume={}dB", decibels(piece.db_tenths));
    }
    if piece.side != 0 {
        let away = 100 - i32::from(piece.side).abs();
        let (left, right) = if piece.side < 0 {
            (100, away)
        } else {
            (away, 100)
        };
        let _ = write!(
            text,
            ",pan=stereo|c0={}.{:02}*c0|c1={}.{:02}*c1",
            left / 100,
            left % 100,
            right / 100,
            right % 100
        );
    }
    // What `adelay` hands on has no usable times for `atrim` and `amix`.
    let _ = write!(text, ",adelay={}:all=1,asetpts=N/SR/TB", piece.at);
    text
}

/// Whether one plain track under the film is not all there is to hear.
pub fn is_needed(graph: &RenderGraph, music: Option<&BackgroundMusicSpec>) -> bool {
    !graph.sounds.is_empty()
        || graph.titles.iter().any(|t| t.design.is_heard())
        || music.is_some_and(|m| !m.mixed && !m.shape.is_plain())
}

/// The keys of the typed titles, each title a sound of its own. The files are
/// made when the film is mixed; until then they are only names.
fn typed(graph: &RenderGraph, total: u32) -> Vec<(Piece, Vec<Stroke>)> {
    let mut all = Vec::new();
    for title in &graph.titles {
        let keys = strokes(title);
        let at = u32::try_from(title.sequence_start.0.max(0) / 705_600).unwrap_or(u32::MAX);
        let length = keys_ms(&keys).min(total.saturating_sub(at));
        if length < SHORTEST {
            continue;
        }
        let piece = Piece {
            file: format!("keys-{}.wav", all.len()).into(),
            start: 0,
            at,
            length,
            fade_in: 0,
            fade_out: CLICK,
            db_tenths: 0,
            side: 0,
        };
        all.push((piece, keys));
    }
    all
}

struct Mix {
    files: Vec<PathBuf>,
    /// Those of the files that have to be made.
    keys: Vec<(PathBuf, Vec<Stroke>)>,
    graph: String,
}

fn build(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    music: Option<&BackgroundMusicSpec>,
    usable: &dyn Fn(&Path) -> bool,
) -> Mix {
    let total = ms(graph.total_frames, graph);
    let frames = music_frames(graph, media);
    let under = ms(frames.start, graph)..ms(frames.end, graph);
    let heard = heard(graph, media);
    let mut tunes = music.map_or_else(Vec::new, |m| music_pieces(m, &under));
    tunes.retain(|p| usable(&p.file));
    let mut effects: Vec<&Piece> = heard.iter().flat_map(|h| &h.pieces).collect();
    effects.retain(|p| usable(&p.file));
    let typed = typed(graph, total);
    effects.extend(typed.iter().map(|(piece, _)| piece));

    let mut files: Vec<PathBuf> = Vec::new();
    let mut uses: Vec<Vec<String>> = Vec::new();
    let mut steps = Vec::new();
    for (name, piece) in tunes
        .iter()
        .enumerate()
        .map(|(i, p)| (format!("m{i}"), p))
        .chain(
            effects
                .iter()
                .enumerate()
                .map(|(i, p)| (format!("s{i}"), *p)),
        )
    {
        let input = files
            .iter()
            .position(|f| *f == piece.file)
            .unwrap_or_else(|| {
                files.push(piece.file.clone());
                uses.push(Vec::new());
                files.len() - 1
            });
        let label = format!("{name}in");
        steps.push(format!("[{label}]{}[{name}]", chain(piece)));
        uses[input].push(label);
    }
    let splits: Vec<String> = uses
        .iter()
        .enumerate()
        .map(|(i, labels)| {
            let out: String = labels.iter().map(|l| format!("[{l}]")).collect();
            format!("[{i}:a:0]asplit={}{out}", labels.len())
        })
        .collect();
    // Padding without an end keeps FFmpeg running for ever now and then.
    let whole = format!(
        "apad=whole_dur={0},atrim=0:{0},asetpts=PTS-STARTPTS",
        seconds(total)
    );
    let mix = |kind: char, count: usize| {
        let labels: String = (0..count).map(|i| format!("[{kind}{i}]")).collect();
        format!("{labels}amix=inputs={count}:duration=longest:normalize=0,{whole}")
    };
    let mut buses = Vec::new();
    if let Some(music) = music.filter(|_| !tunes.is_empty()) {
        let mut bus = mix('m', tunes.len());
        if music.volume_db.abs() > f64::EPSILON {
            let _ = write!(bus, ",volume={:.1}dB", music.volume_db);
        }
        if let Some(curve) = volume(&levels(&music.shape, &heard, &under)) {
            bus.push(',');
            bus.push_str(&curve);
        }
        let long = under.end - under.start;
        let fade_in = music.shape.fade_in_ms.unwrap_or(0).min(long / 2);
        if fade_in > 0 {
            let _ = write!(
                bus,
                ",afade=t=in:st={}:d={}",
                seconds(under.start),
                seconds(fade_in)
            );
        }
        let usual = (closing_fade(graph, &frames) * 1000.0).round() as u32;
        let fade_out = music
            .shape
            .fade_out_ms
            .unwrap_or(usual)
            .min(long / 2)
            .max(CLICK);
        let _ = write!(
            bus,
            ",afade=t=out:st={}:d={}",
            seconds(under.end - fade_out),
            seconds(fade_out)
        );
        match muffle(&music.shape, &under, "tune", "music") {
            Some(wall) => {
                steps.push(format!("{bus}[tune]"));
                steps.push(wall);
            }
            None => steps.push(format!("{bus}[music]")),
        }
        buses.push("[music]");
    }
    if !effects.is_empty() {
        steps.push(format!("{}[sounds]", mix('s', effects.len())));
        buses.push("[sounds]");
    }
    let last = if buses.is_empty() {
        format!("anullsrc=r=48000:cl=stereo,atrim=0:{}[out]", seconds(total))
    } else {
        format!(
            "{}amix=inputs={}:duration=longest:normalize=0,alimiter=limit=0.84:level=0:latency=1[out]",
            buses.concat(),
            buses.len()
        )
    };
    let mut graph: Vec<String> = splits;
    graph.extend(steps);
    graph.push(last);
    Mix {
        files,
        graph: graph.join(";\n") + "\n",
        keys: typed.into_iter().map(|(p, keys)| (p.file, keys)).collect(),
    }
}

/// What the mix is made of: the same words and files make the same mix.
pub fn recipe(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    music: Option<&BackgroundMusicSpec>,
) -> (String, Vec<PathBuf>) {
    let mut mix = build(graph, media, music, &|_| true);
    for (name, keys) in &mix.keys {
        let _ = writeln!(mix.graph, "{} {keys:?}", name.display());
        mix.files.retain(|file| file != name);
    }
    (mix.graph, mix.files)
}

/// Mix everything under the film into the WAV file `path`. Answers how many
/// files could not be used; the rest is heard without them.
pub fn render_soundtrack<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    music: Option<&BackgroundMusicSpec>,
    ffmpeg: &Path,
    path: &Path,
    cancel: &CancellationToken,
) -> Result<usize, RenderError> {
    let (_, all) = recipe(graph, media, music);
    let good: Vec<bool> = std::thread::scope(|scope| {
        let looks: Vec<_> = all
            .iter()
            .map(|file| scope.spawn(|| soundtrack_has_audio(ffmpeg, file)))
            .collect();
        looks
            .into_iter()
            .map(|l| l.join().is_ok_and(|r| r.unwrap_or(false)))
            .collect()
    });
    let missing = good.iter().filter(|g| !**g).count();
    let usable = |file: &Path| all.iter().zip(&good).any(|(f, ok)| *ok && f == file);
    let mix = build(graph, media, music, &usable);

    let folder = path.parent().ok_or(RenderError::MissingPath)?;
    std::fs::create_dir_all(folder)?;
    // The same mix may be wanted twice at the same time.
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let turn = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let suffix = format!("{}-{turn}", std::process::id());
    let work = WorkFolder::new(path.with_extension(format!("{suffix}.work")))?;
    let script = absolute(&work.script());
    std::fs::write(&script, &mix.graph)?;
    let done = absolute(&work.0.join("mix.wav"));
    let mut args: Vec<OsString> = ["-hide_banner", "-y", "-v", "error"].map(Into::into).into();
    for file in &mix.files {
        args.extend(["-protocol_whitelist", "file", "-i"].map(OsString::from));
        let made = mix.keys.iter().find(|(name, _)| name == file);
        let file = match made {
            Some((name, keys)) => {
                let path = absolute(&work.0.join(name));
                std::fs::write(&path, render_keys(keys))?;
                path
            }
            None => absolute(file),
        };
        args.push(file.into_os_string());
    }
    args.extend(["-/filter_complex".into(), script.into_os_string()]);
    args.extend(["-map", "[out]", "-c:a", "pcm_s16le", "-f", "wav"].map(OsString::from));
    args.push(done.clone().into_os_string());
    let spec = ProcessSpec {
        program: if ffmpeg.components().count() > 1 {
            absolute(ffmpeg)
        } else {
            ffmpeg.to_path_buf()
        },
        cwd: Some(absolute(&work.0)),
        args,
        env: vec![],
        timeout: Duration::from_secs(600),
        capture_limit: 64 * 1024,
    };
    match runner.run_controlled(&spec, &|| cancel.is_cancelled(), &mut |_| {}) {
        Ok(out) if out.success() && done.exists() => {
            if path.exists() {
                std::fs::remove_file(path)?;
            }
            std::fs::rename(&done, path)?;
            Ok(missing)
        }
        _ if cancel.is_cancelled() => Err(RenderError::Cancelled),
        Ok(out) => Err(RenderError::Process(out.stderr.text())),
        Err(e) => Err(RenderError::Process(e.to_string())),
    }
}

/// Media whose moments the sounds of the film refer to.
pub fn media_with_sounds(sounds: &[Sound]) -> Vec<MediaId> {
    let mut ids: Vec<MediaId> = sounds.iter().filter_map(Sound::media).collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

#[cfg(test)]
#[path = "soundtrack_tests.rs"]
mod tests;

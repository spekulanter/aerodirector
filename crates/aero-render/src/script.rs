//! The FFmpeg filter graph of a film.
//!
//! Every number and name here comes from the typed render graph. Text written
//! by a person or an AI never enters the graph: titles go to a subtitle file
//! and colours to `.cube` files, both under fixed names beside the script, and
//! FFmpeg runs in that folder.

use crate::{
    AudioMode, BackgroundMusicSpec, DecodeMode, Fit, MediaQuality, MediaResolver, RenderError,
    RenderGraph, RenderSegment, RenderSettings,
    color::Grade,
    effects::{self, Shown},
    graphics::Layout,
    joins::{Join, LEAST_FRAMES},
    titles,
};
use aero_api::{MediaDescriptor, MediaRole, edge_counts};
use aero_core::{
    ids::MediaId,
    model::CreativeLook,
    source::ExactTime,
    style::{Bars, ClipEffect, ClipMotion, ColorAdjust, SpeedRamp},
    time::Rational32,
};
use std::collections::BTreeMap;

/// Length of the background music fade-out at the end of an export, capped at
/// half the programme duration.
const BGM_FADE_OUT_SECS: f64 = 2.0;
/// Folder with the title fonts, beside the script.
pub(crate) const FONTS: &str = "fonts";

/// A filter graph and the small files it reads.
pub(crate) struct Script {
    pub graph: String,
    /// File name beside the script and its content.
    pub files: Vec<(String, Vec<u8>)>,
    pub needs_fonts: bool,
}

/// Programs that show pictures expect the older colour numbers in full range.
const FOR_JPEG: &str = "scale=in_color_matrix=bt709:in_range=limited:out_color_matrix=bt601:out_range=full:flags=lanczos+accurate_rnd+full_chroma_int,format=yuvj444p";

/// Widest copy the import makes of a video.
const PROXY_WIDTH: u32 = 1280;

/// What every picture of the film has in common.
struct Style {
    size: (u32, u32),
    rate: Rational32,
    /// The small copies of the videos are used.
    proxy: bool,
    /// Cut off what does not fit instead of adding bars.
    fill: bool,
    pixels: &'static str,
}

/// Size of the picture being made.
pub(crate) fn output_size(graph: &RenderGraph, settings: RenderSettings) -> (u32, u32) {
    if settings == RenderSettings::Preview {
        (1280, 720)
    } else {
        (graph.resolution.width, graph.resolution.height)
    }
}

/// Whether the output has a sound track. Previews carry only the music.
pub(crate) fn has_sound(
    settings: RenderSettings,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
) -> bool {
    audio == AudioMode::SourceAudio && (settings != RenderSettings::Preview || bgm.is_some())
}

/// Frames the clip at `index` plays past its own end, under the transition
/// into the next clip.
pub(crate) fn tail_frames(segments: &[RenderSegment], index: usize) -> u64 {
    segments
        .get(index + 1)
        .map_or(0, |next| next.transition_in_frames.min(next.frame_count))
}

/// Frames of the film with music under them: a ready-made opening and closing
/// bring their own sound.
pub fn music_frames(graph: &RenderGraph, media: &[MediaDescriptor]) -> std::ops::Range<u64> {
    let roles: Vec<MediaRole> = graph
        .segments
        .iter()
        .map(|s| media.iter().find(|m| m.id == s.media_id))
        .map(|m| m.map_or_else(Default::default, |m| m.role))
        .collect();
    let (intro, outro) = edge_counts(&roles);
    let long = |part: &[RenderSegment]| part.iter().map(|s| s.frame_count).sum::<u64>();
    let end = graph.segments.len() - outro;
    long(&graph.segments[..intro])..graph.total_frames - long(&graph.segments[end..])
}

/// Colours of one clip together with the film's. Ready-made parts are graded
/// already.
fn grade(graph: &RenderGraph, segment: &RenderSegment, role: MediaRole) -> Grade {
    if role != MediaRole::Footage {
        return Grade::new(
            segment.adjust,
            segment.look,
            ColorAdjust::default(),
            CreativeLook::None,
            100,
        );
    }
    Grade::new(
        segment.adjust,
        segment.look,
        graph.adjust,
        graph.look,
        graph.finish.look_strength,
    )
}

/// Whether the graph needs filters that work on frames in main memory.
fn needs_software_frames(graph: &RenderGraph, videos: &[&MediaDescriptor]) -> bool {
    !graph.titles.is_empty()
        || !graph.graphics.is_empty()
        || graph.finish != aero_core::style::Finish::default()
        || graph
            .segments
            .iter()
            .zip(videos)
            .enumerate()
            .any(|(index, (s, video))| {
                (index > 0 && s.transition_in_frames > 0)
                    || s.motion != ClipMotion::None
                    || s.effect != ClipEffect::None
                    || !grade(graph, s, video.role).is_neutral()
            })
}

/// The clips that make one frame of the film: the one it lies in, the one that
/// still plays under its transition, and the next one, which says how long this
/// one plays on.
pub(crate) struct Window {
    pub graph: RenderGraph,
    /// Where the frame is in these clips.
    inside: u64,
    /// Where it is in the film.
    frame: u64,
}

impl Window {
    pub fn around(film: &RenderGraph, frame: u64) -> Self {
        let frame = frame.min(film.total_frames.saturating_sub(1));
        let start = |s: &RenderSegment| u64::try_from(s.sequence_first_frame).unwrap_or(0);
        let segments = &film.segments;
        let at = segments
            .iter()
            .rposition(|s| start(s) <= frame)
            .unwrap_or(0);
        let blending = frame - start(&segments[at]) < segments[at].transition_in_frames;
        let from = if blending { at.saturating_sub(1) } else { at };
        let shown = segments[from..segments.len().min(at + 2)].to_vec();
        Self {
            inside: frame - start(&shown[0]),
            frame,
            graph: RenderGraph {
                total_frames: shown.iter().map(|s| s.frame_count).sum(),
                segments: shown,
                ..film.clone()
            },
        }
    }
}

pub(crate) fn build(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    decode_mode: DecodeMode,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
) -> Result<Script, RenderError> {
    build_part(
        graph,
        None,
        media,
        resolver,
        settings,
        decode_mode,
        audio,
        bgm,
    )
}

/// The whole film, or only the frame of a window. Music and the finishing pass
/// always follow the whole film.
#[allow(
    clippy::float_arithmetic,
    clippy::too_many_arguments,
    reason = "FFmpeg takes these times in seconds; frame counts stay exact"
)]
pub(crate) fn build_part(
    film: &RenderGraph,
    window: Option<&Window>,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    decode_mode: DecodeMode,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
) -> Result<Script, RenderError> {
    let graph = window.map_or(film, |w| &w.graph);
    let quality = if settings == RenderSettings::Preview {
        MediaQuality::Proxy
    } else {
        MediaQuality::Original
    };
    let by_id: BTreeMap<MediaId, &MediaDescriptor> = media.iter().map(|m| (m.id, m)).collect();
    let mut videos = Vec::with_capacity(graph.segments.len());
    for segment in &graph.segments {
        let video = *by_id
            .get(&segment.media_id)
            .ok_or(RenderError::MissingMedia(segment.media_id))?;
        resolver
            .resolve(video, quality)
            .ok_or(RenderError::MissingPath)?;
        videos.push(video);
    }
    // The card's own filters only shrink and pad 8-bit pictures.
    if decode_mode == DecodeMode::Cuda
        && (needs_software_frames(graph, &videos)
            || settings.output().is_some()
            || videos.iter().any(|m| m.frame_rate != graph.frame_rate)
            || graph.segments.iter().any(RenderSegment::is_uneven)
            || graph
                .segments
                .iter()
                .zip(&videos)
                .any(|(s, m)| falls_between(s, m, graph.frame_rate)))
    {
        return Err(RenderError::IncompatibleDecodeMode(decode_mode));
    }

    let size = output_size(graph, settings);
    let output = settings.output();
    let style = Style {
        size,
        proxy: quality == MediaQuality::Proxy,
        rate: graph.frame_rate,
        fill: output.is_some_and(|o| o.fit == Fit::Fill),
        pixels: if output.is_some_and(|o| o.codec.ten_bits()) {
            "yuv420p10le"
        } else {
            "yuv420p"
        },
    };
    let sound = has_sound(settings, audio, bgm);
    let seconds = |frames: u64| {
        frames as f64 * f64::from(graph.frame_rate.den) / f64::from(graph.frame_rate.num)
    };
    let mut steps: Vec<String> = Vec::new();
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut tables: BTreeMap<Grade, String> = BTreeMap::new();
    let beats = beat_frames(film, media, bgm);

    for (i, (segment, video)) in graph.segments.iter().zip(&videos).enumerate() {
        let grade = grade(graph, segment, video.role);
        let table = if grade.is_neutral() {
            None
        } else {
            let next = format!("look{}.cube", tables.len());
            let name = tables.entry(grade).or_insert_with(|| {
                files.push((next.clone(), grade.cube().into_bytes()));
                next
            });
            Some(name.clone())
        };
        let chain = if decode_mode == DecodeMode::Cuda {
            cuda_chain(segment, video, size)
        } else {
            let tail = tail_frames(&graph.segments, i);
            let first = u64::try_from(segment.sequence_first_frame).unwrap_or(0);
            let shown = Shown {
                size,
                rate: graph.frame_rate,
                pixels: style.pixels,
                frames: segment.frame_count + tail,
                hits: &effects::hits(&beats, first, segment.frame_count + tail, graph.frame_rate),
            };
            let mut chain = picture_chain(segment, video, &style, tail, table.as_deref(), &shown);
            let part = effects::Part::of(segment, tail, graph.frame_rate);
            let seen = Shown {
                frames: part.frames(),
                ..shown
            };
            if let Some(more) = effects::finish(segment.effect, i, &seen, &mut files) {
                // A second picture inside an effect leaves another time base, and a
                // blend refuses clips that count time in different ways.
                let base = format!("settb={}/{}", graph.frame_rate.den, graph.frame_rate.num);
                chain.push_str(&format!(
                    ",{}",
                    part.apply(i, &format!("{more},{base}"), &shown)
                ));
                chain.push_str(&format!(",{base}"));
            }
            chain
        };
        steps.push(format!("[{i}:v:0]{chain}[v{i}]"));
        if sound {
            steps.push(sound_chain(
                i,
                segment,
                video,
                settings != RenderSettings::Preview || video.role != MediaRole::Footage,
            ));
        }
    }

    let graphics = Layout {
        graph: film,
        media,
        size,
        fill: style.fill,
        beats: &beats,
    }
    .subtitles();
    let mut finishing = finishing(film, &style, graphics, window.is_some(), &mut files);
    if let Some(w) = window {
        // Everything after this sees the one picture at its time in the film.
        let rate = graph.frame_rate;
        finishing.insert(
            0,
            format!(
                "trim=start_frame={}:end_frame={},setpts={}/({}*TB)",
                w.inside,
                w.inside + 1,
                i128::from(w.frame) * i128::from(rate.den),
                rate.num
            ),
        );
        finishing.push(FOR_JPEG.into());
    }
    if let Some(rate) = output
        .and_then(|o| o.frame_rate)
        .filter(|r| *r != graph.frame_rate)
    {
        finishing.push(format!("fps={}/{}", rate.num, rate.den));
    }
    let joined = if finishing.is_empty() {
        "[outv]"
    } else {
        "[film]"
    };
    let count = graph.segments.len();
    let labels = |kind: char| -> String { (0..count).map(|i| format!("[{kind}{i}]")).collect() };
    let blended = graph
        .segments
        .iter()
        .skip(1)
        .any(|s| s.transition_in_frames > 0);
    if blended {
        join_with_transitions(graph, &style, joined, &seconds, &mut steps, &mut files);
        if sound {
            steps.push(format!("{}concat=n={count}:v=0:a=1[outa]", labels('a')));
            steps.extend(ringing_on(graph, &videos, &seconds));
        }
    } else if sound {
        let pairs: String = (0..count).map(|i| format!("[v{i}][a{i}]")).collect();
        steps.push(format!("{pairs}concat=n={count}:v=1:a=1{joined}[outa]"));
    } else {
        steps.push(format!("{}concat=n={count}:v=1:a=0{joined}", labels('v')));
    }

    if let Some(music) = bgm.filter(|_| sound) {
        let under = music_frames(graph, media);
        let place = (seconds(under.start), seconds(under.end - under.start));
        let total = seconds(graph.total_frames);
        let chain = if music.mixed {
            format!("asetpts=PTS-STARTPTS,apad=whole_dur={total:.6},atrim=0:{total:.6}")
        } else {
            music_chain(music, place, total, closing_fade(graph, &under))
        };
        steps.push(format!("[{count}:a:0]{chain}[bgm]"));
        // Mix music with clip audio: duration=first uses clip audio length,
        // normalize=0 preserves original levels without renormalization.
        // The limiter keeps loud tracks from distorting; the last bit of room is
        // for what AAC adds.
        steps.push(
            "[outa][bgm]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.84:level=0:latency=1[outa]"
                .into(),
        );
    }
    if !finishing.is_empty() {
        steps.push(format!("[film]{}[outv]", finishing.join(",")));
    }
    let mut text = steps.join(";\n");
    text.push('\n');
    Ok(Script {
        graph: text,
        files,
        needs_fonts: !graph.titles.is_empty() || !graph.graphics.is_empty(),
    })
}

/// The sound of a ready-made opening goes on under the transition into the film,
/// as its picture does. Footage ends at its cut.
#[allow(
    clippy::float_arithmetic,
    clippy::cast_precision_loss,
    reason = "FFmpeg takes these times in seconds"
)]
fn ringing_on(
    graph: &RenderGraph,
    videos: &[&MediaDescriptor],
    seconds: &dyn Fn(u64) -> f64,
) -> Vec<String> {
    let mut steps = Vec::new();
    let mut end = 0;
    for (i, (s, video)) in graph.segments.iter().zip(videos).enumerate() {
        end += s.frame_count;
        let tail = tail_frames(&graph.segments, i);
        if tail == 0
            || video.role == MediaRole::Footage
            || !video.has_audio
            || s.muted
            || s.speed_pct != 100
            || s.audio_fade_out > aero_core::time::SeqTime::ZERO
        {
            continue;
        }
        let rate = video.frame_rate;
        let from = s.source_end_frame as f64 * f64::from(rate.den) / f64::from(rate.num);
        steps.push(format!(
            "[{i}:a:0]atrim=start={from:.4}:duration={:.4},asetpts=PTS-STARTPTS,volume={:.1}dB,adelay={:.0}:all=1[at{i}]",
            seconds(tail),
            s.audio_gain_db,
            seconds(end) * 1000.0
        ));
        steps.push(format!(
            "[outa][at{i}]amix=inputs=2:duration=first:normalize=0[outa]"
        ));
    }
    steps
}

/// How many seconds the music needs to end, when nobody said otherwise. The
/// film goes dark at its very end, which a ready-made closing may be.
#[allow(
    clippy::float_arithmetic,
    reason = "FFmpeg takes fade times in seconds"
)]
pub(crate) fn closing_fade(graph: &RenderGraph, under: &std::ops::Range<u64>) -> f64 {
    let dark = if under.end == graph.total_frames {
        graph.finish.fade_out_frames
    } else {
        0
    };
    let rate = graph.frame_rate;
    BGM_FADE_OUT_SECS.max(f64::from(dark) * f64::from(rate.den) / f64::from(rate.num))
}

/// Frames of the film on which a beat of the music falls.
fn beat_frames(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    bgm: Option<&BackgroundMusicSpec>,
) -> Vec<u64> {
    let Some(music) = bgm else { return Vec::new() };
    let under = music_frames(graph, media);
    let (num, den) = (
        i128::from(graph.frame_rate.num),
        i128::from(graph.frame_rate.den),
    );
    music
        .beats_ms
        .iter()
        .filter_map(|ms| {
            let frame = (i128::from(*ms) * num * 2 + 1000 * den).div_euclid(2000 * den);
            let at = u64::try_from(frame).ok()? + under.start;
            (at < under.end).then_some(at)
        })
        .collect()
}

/// One clip decoded on the graphics card and kept there.
fn cuda_chain(s: &RenderSegment, m: &MediaDescriptor, (width, height): (u32, u32)) -> String {
    let resize = if m.resolution.width == width && m.resolution.height == height {
        String::new()
    } else {
        format!(
            ",scale_cuda={width}:{height}:force_original_aspect_ratio=decrease,pad_cuda={width}:{height}:(ow-iw)/2:(oh-ih)/2"
        )
    };
    format!(
        "trim=end_frame={},setpts={}{resize}",
        s.source_end_frame - s.source_first_frame,
        video_setpts(s, m.frame_rate)
    )
}

/// One clip: its frames retimed, fitted, moved and coloured. The result is
/// `frame_count + tail` frames long.
fn picture_chain(
    s: &RenderSegment,
    m: &MediaDescriptor,
    style: &Style,
    tail: u64,
    table: Option<&str>,
    shown: &Shown<'_>,
) -> String {
    let ((width, height), rate, pixels) = (style.size, style.rate, style.pixels);
    let span = s.source_end_frame - s.source_first_frame;
    let flows = falls_between(s, m, rate);
    // The last picture of a clip that flows leans on the frame after it.
    let extra = extra_source_frames(s, m, rate, tail + if flows { 2 } else { 0 });
    // A digital move enlarges the picture, so it starts from more pixels when
    // the source has them.
    let camera = effects::camera(s.motion, s.effect, shown);
    let moving = camera.is_some();
    let has = if style.proxy {
        m.resolution.width.min(PROXY_WIDTH)
    } else {
        m.resolution.width
    };
    let (w, h) = if moving && has * 5 >= width * 6 {
        // As many as the place needs that the camera goes to, in eighths.
        let needs = match s.motion {
            ClipMotion::To(to) => u32::from(to.zoom) * 8 / 100,
            _ => 10,
        };
        let parts = needs.min(has * 8 / width).max(10) / 2 * 2;
        (width * parts / 16 * 2, height * parts / 16 * 2)
    } else {
        (width, height)
    };
    let fitted = if style.fill {
        let focus = format!("{}/1000", s.focus.min(1000));
        // The subject comes to the middle as far as the picture reaches.
        let around = |inside: &str, outside: &str| {
            format!("max(0\\,min({inside}-{outside}\\,{inside}*{focus}-{outside}/2))")
        };
        format!(
            "scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}:{}:{},setsar=1",
            around("iw", "ow"),
            around("ih", "oh")
        )
    } else {
        format!(
            "scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2"
        )
    };
    let (num, den) = (rate.num, rate.den);
    let timed = if flows {
        format!(
            "format={pixels},framerate=fps={}/{den}:interp_start=0:interp_end=255:flags=0,tmix=frames=2,select='mod(n,2)',setpts=N*{den}/({num}*TB),fps={num}/{den}",
            i64::from(num) * 2
        )
    } else {
        format!("fps={num}/{den},format={pixels}")
    };
    let mut chain = format!(
        "trim=end_frame={},setpts={},{fitted},{timed}",
        span + extra,
        video_setpts(s, m.frame_rate),
    );
    let frames = s.frame_count + tail;
    let held = if s.ramp == SpeedRamp::Freeze {
        frames
    } else {
        tail
    };
    // A clip that ends inside a frame of its video would play all of that
    // frame, at quarter speed four frames of the film.
    let held = held + if s.is_uneven() || flows { 4 } else { 0 };
    if held > 0 {
        // The last frame is held when the source ends before the transition.
        chain.push_str(&format!(
            ",tpad=stop_mode=clone:stop={held},trim=end_frame={frames}"
        ));
    }
    if let Some(camera) = camera {
        chain.push_str(&format!(",{camera}"));
        if (w, h) != (width, height) {
            chain.push_str(&format!(",scale={width}:{height}"));
        }
    }
    if let Some(name) = table {
        chain.push_str(&format!(
            ",setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709,format=gbrp16le,lut3d=file={name}:interp=tetrahedral,scale=out_color_matrix=bt709:out_range=tv,format={pixels}"
        ));
    }
    chain
}

/// Whether pictures of the film fall between frames of the video. Taking the
/// nearest frame then skips now one and now two of them, and a steady flight
/// trembles. Such clips are shown as a camera would film them at that speed:
/// every picture is the mean of two moments, each mixed from its neighbours.
fn falls_between(s: &RenderSegment, m: &MediaDescriptor, rate: Rational32) -> bool {
    if s.ramp == SpeedRamp::Freeze || s.ramp.speeds().len() > 1 {
        return true;
    }
    if s.speed_pct == 100 {
        return false;
    }
    let step = i128::from(s.speed_pct) * i128::from(m.frame_rate.num) * i128::from(rate.den);
    let whole = 100 * i128::from(m.frame_rate.den) * i128::from(rate.num);
    // 30 pictures a second in a film of 29.97 are close enough.
    let off = (step % whole).min(whole - step % whole);
    off * 50 > whole
}

/// Source frames after the clip's out point that the transition can use.
fn extra_source_frames(s: &RenderSegment, m: &MediaDescriptor, rate: Rational32, tail: u64) -> i64 {
    if tail == 0 || s.ramp == SpeedRamp::Freeze {
        return 0;
    }
    let (last, average) = s.ramp.last();
    let end_speed = i128::from(s.speed_pct) * i128::from(last);
    let wanted = i128::from(tail) * end_speed * i128::from(m.frame_rate.num) * i128::from(rate.den)
        / (100 * i128::from(average) * i128::from(m.frame_rate.den) * i128::from(rate.num))
        + 1;
    let left = i128::from(m.frame_count) - i128::from(s.source_end_frame);
    i64::try_from(wanted.min(left).max(0)).unwrap_or(0)
}

/// `setpts` expression that retimes a trimmed clip to its programme speed.
/// Off normal speed the timestamps are rebuilt from the frame counter and the
/// source rate, so container timestamp rounding cannot make `fps` pick frames
/// unevenly.
fn video_setpts(s: &RenderSegment, source: Rational32) -> String {
    let (num, den, speed) = (source.num, source.den, s.speed_pct);
    let span = match s.source_span() {
        ExactTime { num, den: 1 } => num.to_string(),
        ExactTime { num, den } => format!("({num}/{den})"),
    };
    let length = format!("({span}*{den}*100/({num}*{speed}))");
    if s.ramp == SpeedRamp::Freeze {
        // Faster than the average, so that there is time to stand still.
        return format!("N*{}*{length}/(100*{span}*TB)", SpeedRamp::FREEZE_MOVES_PCT);
    }
    let speeds = s.ramp.speeds();
    if speeds.len() > 1 {
        // The speed runs in a straight line from one moment to the next, so
        // the part of the source seen after the part x of such a stretch is
        // ax + (b-a)x²/2. This is that solved for x: in units where the whole
        // source is `sum`, N frames are N*sum/span of it. After the out point
        // the clip keeps its final speed.
        let parts = speeds.len() - 1;
        let sum: u32 = speeds
            .windows(2)
            .map(|w| u32::from(w[0]) + u32::from(w[1]))
            .sum();
        let (last, average) = s.ramp.last();
        let mut curve = format!("1+(N-{span})*{average}/({span}*{last})");
        let mut before = sum;
        for (i, pair) in speeds.windows(2).enumerate().rev() {
            let (a, b) = (i64::from(pair[0]), i64::from(pair[1]));
            let end = before;
            before -= u32::from(pair[0]) + u32::from(pair[1]);
            let inside = format!("(N*{sum}/{span}-{before})");
            curve = format!(
                "if(lt(N*{sum},{span}*{end}),({i}+{inside}/({a}+sqrt({}+({})*{inside})))/{parts},{curve})",
                a * a,
                b - a
            );
        }
        return format!("'({curve})*{length}/TB'");
    }
    if speed == 100 {
        "PTS-STARTPTS".to_string()
    } else {
        format!("N*{den}*100/({num}*{speed}*TB)")
    }
}

/// Blend or cut the clips together. A transition runs over the first frames of
/// its clip while the clip before plays on, so every cut stays on its frame.
fn join_with_transitions(
    graph: &RenderGraph,
    style: &Style,
    film: &str,
    seconds: &dyn Fn(u64) -> f64,
    steps: &mut Vec<String>,
    files: &mut Vec<(String, Vec<u8>)>,
) {
    let last = graph.segments.len() - 1;
    // concat outputs a 1/1000000 timebase, but a later blend needs both inputs
    // on the frame timebase, so conform the result with fps.
    let fps = format!("fps={}/{}", graph.frame_rate.num, graph.frame_rate.den);
    let mut before = "[v0]".to_string();
    let mut frames = graph.segments[0].frame_count;
    for (i, s) in graph.segments.iter().enumerate().skip(1) {
        let out = if i == last {
            film.to_string()
        } else {
            format!("[j{i}]")
        };
        let blend = s.transition_in_frames.min(s.frame_count);
        // The closed enum maps to a fixed filter name; no free-form text
        // reaches FFmpeg.
        let name = s.transition_kind.xfade_name();
        if blend > 0 && (name.is_some() || blend < LEAST_FRAMES) {
            steps.push(format!(
                "{before}[v{i}]xfade=transition={}:duration={}:offset={}{out}",
                name.unwrap_or("fade"),
                seconds(blend),
                seconds(frames),
            ));
        } else if blend > 0 {
            // Only the frames of the transition take the slow way.
            let rest = s.frame_count + tail_frames(&graph.segments, i) - blend;
            let (parts, after) = if rest > 0 {
                (3, format!("[jr{i}]"))
            } else {
                (2, String::new())
            };
            steps.push(format!("{before}split[jp{i}][jq{i}]"));
            steps.push(format!("[jp{i}]trim=end_frame={frames}[jh{i}]"));
            steps.push(format!(
                "[jq{i}]trim=start_frame={frames}:end_frame={},setpts=PTS-STARTPTS,{fps}[ja{i}]",
                frames + blend
            ));
            if rest > 0 {
                steps.push(format!("[v{i}]split[js{i}][jt{i}]"));
                steps.push(format!("[js{i}]trim=end_frame={blend}[jb{i}]"));
                steps.push(format!(
                    "[jt{i}]trim=start_frame={blend},setpts=PTS-STARTPTS[jr{i}]"
                ));
            } else {
                steps.push(format!("[v{i}]null[jb{i}]"));
            }
            steps.extend(
                Join {
                    kind: s.transition_kind,
                    frames: blend,
                    size: style.size,
                    rate: style.rate,
                    pixels: style.pixels,
                    index: i,
                    files,
                }
                .steps(),
            );
            steps.push(format!(
                "[jh{i}][jo{i}]{after}concat=n={parts}:v=1:a=0,{fps}{out}"
            ));
        } else {
            steps.push(format!("{before}[v{i}]concat=n=2:v=1:a=0,{fps}{out}"));
        }
        frames += s.frame_count;
        before = out;
    }
}

/// The last pass over the whole film: corners, grain, fades, bars and titles.
#[allow(
    clippy::float_arithmetic,
    reason = "filter strengths, no time or frame arithmetic"
)]
fn finishing(
    graph: &RenderGraph,
    style: &Style,
    graphics: Option<String>,
    one_picture: bool,
    files: &mut Vec<(String, Vec<u8>)>,
) -> Vec<String> {
    let (width, height) = style.size;
    let finish = graph.finish;
    let mut filters = Vec::new();
    if finish.vignette > 0 {
        // FFmpeg's own vignette works on one core only. Laying one dark
        // picture over the film looks the same and costs almost nothing.
        files.push((
            "corners.pam".into(),
            dark_corners(finish.vignette, width / 4, height / 4),
        ));
        filters.push(format!(
            "null[bright];movie=filename=corners.pam,scale={width}:{height}:flags=bicubic,format=yuva420p[corners];[bright][corners]overlay=format={}",
            if style.pixels == "yuv420p" {
                "yuv420"
            } else {
                "yuv420p10"
            }
        ));
    }
    if finish.grain > 0 {
        filters.push(format!(
            "noise=c0s={}:c0f=t+u",
            (u32::from(finish.grain) * 24).div_ceil(100)
        ));
    }
    // They belong to the picture: they go dark with it and end at the bars.
    if let Some(graphics) = graphics {
        files.push(("graphics.ass".into(), graphics.into_bytes()));
        filters.push(format!("ass=filename=graphics.ass:fontsdir={FONTS}"));
    }
    // A film is faded by its frames, a single picture by its time.
    let fade = |way: &str, first: u64, frames: u64| {
        if one_picture {
            let time = |n: u64| {
                let ticks = i128::from(n) * i128::from(graph.frame_rate.den) * 1_000_000;
                ticks / i128::from(graph.frame_rate.num.max(1))
            };
            format!("fade=t={way}:st={}us:d={}us", time(first), time(frames))
        } else {
            format!("fade=t={way}:s={first}:n={frames}")
        }
    };
    let (rise, fall) = (
        u64::from(finish.fade_in_frames),
        u64::from(finish.fade_out_frames),
    );
    if rise > 0 {
        filters.push(fade("in", 0, rise));
    }
    if fall > 0 {
        filters.push(fade("out", graph.total_frames.saturating_sub(fall), fall));
    }
    let bar = bar_height(finish.bars, width, height);
    if bar > 0 {
        filters.push(format!("drawbox=x=0:y=0:w=iw:h={bar}:c=black:t=fill"));
        filters.push(format!(
            "drawbox=x=0:y=ih-{bar}:w=iw:h={bar}:c=black:t=fill"
        ));
    }
    if !graph.titles.is_empty() {
        files.push((
            "titles.ass".into(),
            titles::subtitles(&graph.titles, style.size, bar, graph.frame_rate).into_bytes(),
        ));
        filters.push(format!("ass=filename=titles.ass:fontsdir={FONTS}"));
    }
    filters
}

/// A black picture that is clear in the middle and covers the corners the way
/// a lens darkens them: light falls with the fourth power of the cosine.
#[allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a picture, no time or frame arithmetic"
)]
fn dark_corners(strength: u8, width: u32, height: u32) -> Vec<u8> {
    let mut file = format!(
        "P7\nWIDTH {width}\nHEIGHT {height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n"
    )
    .into_bytes();
    let angle = 0.75 * f64::from(strength) / 100.0;
    let (cx, cy) = (f64::from(width) / 2.0, f64::from(height) / 2.0);
    for y in 0..height {
        for x in 0..width {
            let far = (f64::from(x) + 0.5 - cx).hypot(f64::from(y) + 0.5 - cy) / cx.hypot(cy);
            let dark = 1.0 - (angle * far).cos().powi(4);
            file.extend([0, 0, 0, (dark * 255.0).round() as u8]);
        }
    }
    file
}

/// Height of one black bar in pixels, always even.
fn bar_height(bars: Bars, width: u32, height: u32) -> u32 {
    // Bars make a wide picture wider; an upright one would only lose its height.
    if width * 9 < height * 16 {
        return 0;
    }
    let visible = match bars {
        Bars::None => return 0,
        Bars::Wide => width / 2,
        Bars::Cinema => width * 100 / 239,
    };
    height.saturating_sub(visible) / 4 * 2
}

fn sound_chain(i: usize, s: &RenderSegment, m: &MediaDescriptor, own_sound: bool) -> String {
    if !m.has_audio || !own_sound {
        // No audio in source: synthesize silence of matching duration.
        let span = s.source_span();
        let duration_us = (span.num * i128::from(m.frame_rate.den) * 1_000_000 * 100
            / (span.den * i128::from(m.frame_rate.num) * i128::from(s.speed_pct)))
        .max(1);
        return format!(
            "anullsrc=r=48000:cl=stereo,atrim=0:{}.{:04}[a{i}]",
            duration_us / 1_000_000,
            duration_us % 1_000_000 / 100
        );
    }
    // Trim audio to match the video trim using time-based atrim. Compute in
    // integer microseconds, preserving 100 µs precision (4 decimal places).
    let at = |frame: i64| {
        i128::from(frame) * i128::from(m.frame_rate.den) * 1_000_000 / i128::from(m.frame_rate.num)
    };
    let start = at(s.source_first_frame).max(0);
    let spare = s.source_spare.num * i128::from(m.frame_rate.den) * 1_000_000
        / (s.source_spare.den * i128::from(m.frame_rate.num));
    let end = (at(s.source_end_frame) - spare).max(1);
    let mut filters = format!(
        "atrim=start={}.{:04}:end={}.{:04},asetpts=PTS-STARTPTS",
        start / 1_000_000,
        start % 1_000_000 / 100,
        end / 1_000_000,
        end % 1_000_000 / 100
    );
    if s.speed_pct != 100 {
        // atempo keeps pitch but cannot go below half speed in one step.
        let mut speed = s.speed_pct;
        if speed < 50 {
            filters.push_str(",atempo=0.50");
            speed *= 2;
        }
        filters.push_str(&format!(
            ",atempo={}.{:02},asetpts=PTS-STARTPTS",
            speed / 100,
            speed % 100
        ));
    }
    if s.muted {
        filters.push_str(",volume=0");
    } else {
        filters.push_str(&gain_and_fades(s));
    }
    format!("[{i}:a:0]{filters}[a{i}]")
}

#[allow(
    clippy::float_arithmetic,
    reason = "FFmpeg takes fade times in seconds"
)]
fn gain_and_fades(s: &RenderSegment) -> String {
    let seconds = |t: aero_core::time::SeqTime| t.0 as f64 / 705_600_000.0;
    let mut filters = String::new();
    if s.audio_gain_db.abs() > f64::EPSILON {
        filters.push_str(&format!(",volume={:.1}dB", s.audio_gain_db));
    }
    // 6 decimal places preserve sub-millisecond grid-aligned fades (1 sample at
    // 48 kHz ≈ 0.000021 s). With 3 decimals, fades under 0.5 ms become d=0.000
    // and are silently dropped.
    if s.audio_fade_in.0 > 0 {
        filters.push_str(&format!(
            ",afade=t=in:st=0:d={:.6}",
            seconds(s.audio_fade_in)
        ));
    }
    if s.audio_fade_out.0 > 0 {
        let length = seconds(s.audio_fade_out);
        filters.push_str(&format!(
            ",afade=t=out:st={:.6}:d={length:.6}",
            seconds(s.duration) - length
        ));
    }
    filters
}

/// The music from its start point, under the part of the film that has it and
/// faded out with it. `place` is where that part begins and how long it is.
#[allow(
    clippy::float_arithmetic,
    reason = "FFmpeg takes these times in seconds"
)]
fn music_chain(
    music: &BackgroundMusicSpec,
    (after, long): (f64, f64),
    total: f64,
    closing_fade: f64,
) -> String {
    let start = music.start.0 as f64 / 705_600_000.0;
    let mut filters = if start > 0.0 {
        format!("atrim={start:.6}:{:.6},asetpts=PTS-STARTPTS", start + long)
    } else {
        format!("atrim=0:{long:.6},asetpts=PTS-STARTPTS")
    };
    if music.volume_db.abs() > f64::EPSILON {
        filters.push_str(&format!(",volume={:.1}dB", music.volume_db));
    }
    // Pad with silence if the music is shorter than its part, then trim to the
    // exact length because apad may extend beyond it.
    filters.push_str(&format!(
        ",apad=whole_dur={long:.6},atrim=0:{long:.6},asetpts=PTS-STARTPTS"
    ));
    if start > 0.0 {
        // Starting inside a track would click.
        filters.push_str(",afade=t=in:st=0:d=0.05");
    }
    let fade = closing_fade.min(long / 2.0);
    if fade > 0.0 {
        filters.push_str(&format!(",afade=t=out:st={:.6}:d={fade:.6}", long - fade));
    }
    if after > 0.0 {
        filters.push_str(&format!(
            ",adelay={:.0}:all=1,apad=whole_dur={total:.6},atrim=0:{total:.6}",
            after * 1000.0
        ));
    } else if long < total {
        filters.push_str(&format!(",apad=whole_dur={total:.6},atrim=0:{total:.6}"));
    }
    filters
}

#[cfg(test)]
#[path = "script_tests.rs"]
pub(crate) mod tests;

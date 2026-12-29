//! Developer tool: makes a film from footage without the app.
//!
//! film <out.mp4> <template> <seconds> <seed> <title> <music or -> <video> <report.json> ...
//!
//! Reports come from `aero-analyze`. Prints the cut list and exports 1080p;
//! with `-` instead of a file it only prints.
use aero_analysis::AnalysisReport;
use aero_api::{MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    ids::{ClipId, MediaId, ProjectId},
    time::{FrameRate, Rational32, SrcTime},
};
use aero_media::runner::SystemRunner;
use aero_planner::{
    Beats, FilmMusicChoice, FilmRequest, Template, apply_film, film_shots, plan_film,
};
use aero_render::{
    AudioMode, CancellationToken, DescriptorResolver, OutputResolution, RenderGraph,
    RenderSettings, export_with_bgm,
};
use std::{path::Path, process::Command, time::Instant};

fn rhythm(file: &str) -> Option<Beats> {
    let output = Command::new("ffmpeg")
        .args([
            "-v", "error", "-i", file, "-ac", "1", "-ar", "22050", "-f", "f32le", "-",
        ])
        .output()
        .ok()?;
    let samples: Vec<f32> = output
        .stdout
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    let found = aero_music::beats::find_rhythm(&samples)?;
    Some(Beats {
        at_ms: found.beats_ms,
        first_bar: found.first_bar,
        peak_ms: found.peak_ms,
        energy: found.energy,
    })
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [out, template, seconds, seed, title, music, footage @ ..] = args.as_slice() else {
        panic!(
            "film <out.mp4> <template> <seconds> <seed> <title> <music or -> <video> <report>..."
        );
    };
    let hd = Resolution {
        width: 1920,
        height: 1080,
    };
    let rate = FrameRate::Fps29_97;
    let mut session = ProjectSession::new(ProjectId(1), rate, hd);
    let mut reports = Vec::new();
    for (index, pair) in footage.chunks(2).enumerate() {
        let report: AnalysisReport =
            serde_json::from_str(&std::fs::read_to_string(&pair[1]).expect("report"))
                .expect("a report from aero-analyze");
        let id = MediaId(index as u64 + 1);
        let (num, den) = (report.frame_rate.num as i32, report.frame_rate.den as i32);
        session
            .register_media(MediaDescriptor {
                id,
                original_path: std::path::absolute(&pair[0]).expect("path"),
                proxy_path: None,
                frame_rate: Rational32::new(num, den),
                time_base: Rational32::new(den, num),
                frame_count: report.frame_count,
                duration: SrcTime::new(report.frame_count as i64, Rational32::new(den, num)),
                resolution: hd,
                has_audio: false,
                dji_summary: None,
                filmed_on: None,
                srt_path: None,
                role: Default::default(),
            })
            .expect("media");
        reports.push((id, report));
    }
    let shots = film_shots(session.media_list(), &reports, &[]);
    let template = Template::bundled()
        .into_iter()
        .find(|t| t.id == *template)
        .expect("template");
    let request = FilmRequest {
        template,
        seconds: Some(seconds.parse().expect("seconds")),
        rate,
        seed: seed.parse().expect("seed"),
        first_clip_id: ClipId(1),
        picks: vec![],
        title: title.clone(),
        subtitle: String::new(),
        sign_off: String::new(),
        music: (music != "-").then(|| FilmMusicChoice {
            file: music.clone(),
            volume_db_tenths: 0,
            beats: rhythm(music).expect("rhythm"),
        }),
    };
    let plan = plan_film(&request, &shots).expect("plan");
    for clip in &plan.clips {
        let shot = shots.iter().find(|s| s.id == clip.shot).expect("shot");
        let end = clip.in_frame + (clip.frames * u64::from(clip.speed_pct)).div_ceil(100);
        if end > shot.media_frames {
            println!(
                "OUTSIDE {} {}..{end} of {}..{} in {}",
                clip.shot, clip.in_frame, shot.in_frame, shot.out_frame, shot.media_frames
            );
        }
        println!(
            "{:<10}{:<8}{:>5} frames {:>4}% {:<10} score {:<4} {:?} {:?} {} {:?} {:?}",
            clip.act,
            clip.shot,
            clip.frames,
            clip.speed_pct,
            shot.kind.name(),
            shot.score,
            clip.ramp,
            clip.motion,
            clip.transition_frames,
            clip.transition,
            clip.effect
        );
    }
    println!(
        "{} frames, music {:?}, {:?}",
        plan.frames, plan.music, plan.remarks
    );
    if out == "-" {
        return;
    }
    let revision = session.revision_state().revision;
    apply_film(&mut session, revision, &plan).expect("apply");
    let graph = RenderGraph::from_session(
        &session,
        rate,
        OutputResolution {
            width: 1920,
            height: 1080,
        },
    )
    .expect("graph");
    let bgm = session
        .background_music()
        .map(aero_render::BackgroundMusicSpec::from);
    let start = Instant::now();
    let result = export_with_bgm(
        &SystemRunner,
        &graph,
        session.media_list(),
        &DescriptorResolver,
        RenderSettings::Export1080p,
        "ffmpeg",
        Path::new(out),
        true,
        &CancellationToken::default(),
        AudioMode::SourceAudio,
        bgm.as_ref(),
        |_| {},
    );
    match result {
        Ok((encoder, decode, _, warning)) => println!(
            "{encoder:?} {decode:?} in {} ms {warning:?}",
            start.elapsed().as_millis()
        ),
        Err(error) => println!("{error}"),
    }
}

use aero_analysis::{AnalysisReport, FrameRate, cached_report};
use serde_json::Value;
use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
};

fn main() {
    if let Err(error) = run() {
        eprintln!("aero-analyze: {error}");
        std::process::exit(2);
    }
}
fn run() -> Result<(), String> {
    let mut args = env::args().skip(1);
    let proxy=PathBuf::from(args.next().ok_or("usage: aero-analyze <proxy.mp4> [--srt file.srt] [--fps-num N --fps-den D] --out report.json")?);
    let mut srt = None;
    let mut out = None;
    let mut num = None;
    let mut den = None;
    while let Some(arg) = args.next() {
        let value = args
            .next()
            .ok_or_else(|| format!("missing value for {arg}"))?;
        match arg.as_str() {
            "--srt" => srt = Some(PathBuf::from(value)),
            "--out" => out = Some(PathBuf::from(value)),
            "--fps-num" => num = Some(value.parse::<u32>().map_err(|_| "invalid fps numerator")?),
            "--fps-den" => {
                den = Some(
                    value
                        .parse::<u32>()
                        .map_err(|_| "invalid fps denominator")?,
                )
            }
            _ => return Err(format!("unknown option {arg}")),
        }
    }
    let out = out.ok_or("--out is required")?;
    let probe = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-count_packets",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=nb_read_packets,r_frame_rate",
            "-of",
            "json",
        ])
        .arg(&proxy)
        .output()
        .map_err(|e| format!("launch ffprobe: {e}"))?;
    if !probe.status.success() {
        return Err(String::from_utf8_lossy(&probe.stderr).into_owned());
    }
    let json: Value = serde_json::from_slice(&probe.stdout).map_err(|e| e.to_string())?;
    let stream = &json["streams"][0];
    let frame_count = stream["nb_read_packets"]
        .as_str()
        .and_then(|s| s.parse().ok())
        .or_else(|| stream["nb_read_packets"].as_u64())
        .ok_or("ffprobe did not return frame count")?;
    let rate_str = stream["r_frame_rate"]
        .as_str()
        .ok_or("ffprobe did not return frame rate")?;
    let (probe_num, probe_den) = rate_str.split_once('/').ok_or("invalid ffprobe rate")?;
    let rate = FrameRate::new(
        num.unwrap_or(probe_num.parse().map_err(|_| "invalid probe rate")?),
        den.unwrap_or(probe_den.parse().map_err(|_| "invalid probe rate")?),
    )
    .ok_or("frame rate must be positive")?;
    let report: AnalysisReport = cached_report(&out, &proxy, srt.as_deref(), rate, frame_count)?;
    for shot in &report.shots {
        let issues: Vec<&str> = shot.issues.iter().map(|i| i.name()).collect();
        println!(
            "{:>6}..{:<6} {:<9} speed {:>4} score {:>4} {}",
            shot.source_in_frame,
            shot.source_out_frame,
            shot.kind.name(),
            shot.speed,
            shot.score,
            issues.join(",")
        );
    }
    for (i, c) in report.candidates.iter().take(10).enumerate() {
        println!(
            "{}. frames {}..{} score {} — {}",
            i + 1,
            c.source_in_frame,
            c.source_out_frame,
            c.score,
            c.reasons.join("; ")
        );
    }
    println!(
        "{} samples; {} candidates; {}",
        report.samples.len(),
        report.candidates.len(),
        Path::new(&out).display()
    );
    Ok(())
}

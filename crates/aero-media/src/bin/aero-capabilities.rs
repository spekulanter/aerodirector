//! `aero-capabilities`: validate FFmpeg codec routes on this machine and
//! print the JSON capability report.
//!
//! Every output goes into a fresh temporary directory created for this run
//! and removed afterwards. `--out`/`--log` files are created new and never
//! overwrite an existing file.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aero_media::fixtures::{DEFAULT_FIXTURE_TIMEOUT, FixtureConfig, verify_fixtures};
use aero_media::probe::{CapabilityProbe, DEFAULT_PROBE_TIMEOUT, ProbeConfig};
use aero_media::runner::SystemRunner;
use aero_media::sanitize::Sanitizer;
use aero_media::session::{Session, render_log};

const USAGE: &str = "\
usage: aero-capabilities [options]

  --ffmpeg <path>                 FFmpeg executable (default: ffmpeg on PATH)
  --ffprobe <path>                ffprobe executable (default: ffprobe on PATH)
  --timeout-secs <n>              per-probe timeout (default 10)
  --verify-fixtures <dir>         barcode fixture directory with manifest.json
  --verifier <path>               fixture oracle (required with --verify-fixtures)
  --verifier-interpreter <path>   interpreter for the oracle, e.g. python.exe
  --out <file>                    also write the JSON report here (new file)
  --log <file>                    write the sanitized process log here (new file)
";

#[derive(Debug, Default)]
struct Args {
    ffmpeg: Option<PathBuf>,
    ffprobe: Option<PathBuf>,
    timeout: Option<Duration>,
    fixtures: Option<PathBuf>,
    verifier: Option<PathBuf>,
    interpreter: Option<PathBuf>,
    out: Option<PathBuf>,
    log: Option<PathBuf>,
}

fn parse_args(mut it: impl Iterator<Item = std::ffi::OsString>) -> Result<Args, String> {
    let mut a = Args::default();
    while let Some(flag) = it.next() {
        let flag = flag
            .into_string()
            .map_err(|f| format!("unrecognized argument {f:?}"))?;
        if flag == "-h" || flag == "--help" {
            return Err(String::new());
        }
        let value = it.next().ok_or_else(|| format!("{flag} needs a value"))?;
        let path = PathBuf::from(&value);
        let slot = match flag.as_str() {
            "--ffmpeg" => &mut a.ffmpeg,
            "--ffprobe" => &mut a.ffprobe,
            "--verify-fixtures" => &mut a.fixtures,
            "--verifier" => &mut a.verifier,
            "--verifier-interpreter" => &mut a.interpreter,
            "--out" => &mut a.out,
            "--log" => &mut a.log,
            "--timeout-secs" => {
                let secs: u64 = value
                    .to_str()
                    .and_then(|s| s.parse().ok())
                    .filter(|s| (1..=600).contains(s))
                    .ok_or("--timeout-secs must be 1..=600")?;
                a.timeout = Some(Duration::from_secs(secs));
                continue;
            }
            _ => return Err(format!("unrecognized argument {flag}")),
        };
        if slot.replace(path).is_some() {
            return Err(format!("{flag} given twice"));
        }
    }
    if a.fixtures.is_some() != a.verifier.is_some() {
        return Err("--verify-fixtures and --verifier must be given together".into());
    }
    if a.interpreter.is_some() && a.verifier.is_none() {
        return Err("--verifier-interpreter needs --verifier".into());
    }
    Ok(a)
}

/// Creates a new directory that did not exist before this run.
fn create_work_dir() -> std::io::Result<PathBuf> {
    let base = std::env::temp_dir();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = base.join(format!("aero-capabilities-{}-{nanos}", std::process::id()));
    std::fs::create_dir(&dir)?;
    Ok(dir)
}

fn write_new(path: &Path, contents: &str) -> std::io::Result<()> {
    let mut f = OpenOptions::new().write(true).create_new(true).open(path)?;
    f.write_all(contents.as_bytes())
}

fn redact_dir(s: &mut Sanitizer, path: Option<&Path>, placeholder: &str) {
    if let Some(p) = path {
        let p = std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf());
        s.redact(p.to_string_lossy(), placeholder);
    }
}

fn main() -> ExitCode {
    let args = match parse_args(std::env::args_os().skip(1)) {
        Ok(a) => a,
        Err(e) => {
            if !e.is_empty() {
                eprintln!("error: {e}");
            }
            eprint!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    let work_dir = match create_work_dir() {
        Ok(d) => d,
        Err(e) => {
            eprintln!("error: cannot create a fresh work directory: {e}");
            return ExitCode::from(1);
        }
    };

    let mut sanitizer = Sanitizer::new();
    redact_dir(&mut sanitizer, Some(&work_dir), "<work>");
    redact_dir(&mut sanitizer, args.fixtures.as_deref(), "<fixtures>");
    redact_dir(
        &mut sanitizer,
        args.verifier.as_deref().and_then(Path::parent),
        "<verifier-dir>",
    );
    redact_dir(
        &mut sanitizer,
        args.interpreter.as_deref().and_then(Path::parent),
        "<interpreter-dir>",
    );
    for tool in [&args.ffmpeg, &args.ffprobe] {
        redact_dir(
            &mut sanitizer,
            tool.as_deref().and_then(Path::parent),
            "<ffmpeg-dir>",
        );
    }
    let sanitizer = sanitizer.with_environment();

    let ffmpeg = args.ffmpeg.clone().unwrap_or_else(|| "ffmpeg".into());
    let ffprobe = args.ffprobe.clone().unwrap_or_else(|| "ffprobe".into());
    let runner = SystemRunner;
    let mut session = Session::new(&runner, sanitizer);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());

    let probe_cfg = ProbeConfig {
        ffmpeg: ffmpeg.clone(),
        ffprobe: ffprobe.clone(),
        work_dir: work_dir.clone(),
        timeout: args.timeout.unwrap_or(DEFAULT_PROBE_TIMEOUT),
    };
    let mut report = CapabilityProbe::new(&mut session, probe_cfg).run(now);

    if let (Some(fixtures_dir), Some(verifier)) = (&args.fixtures, &args.verifier) {
        let cfg = FixtureConfig {
            ffmpeg,
            ffprobe,
            fixtures_dir: fixtures_dir.clone(),
            work_dir: work_dir.clone(),
            verifier: verifier.clone(),
            interpreter: args.interpreter.clone(),
            timeout: DEFAULT_FIXTURE_TIMEOUT,
        };
        report.fixtures = Some(verify_fixtures(&mut session, &cfg, &report.encode));
    }

    if let Some(b) = report.ffmpeg.as_ref() {
        let flags: Vec<&str> = [
            (b.enable_gpl, "--enable-gpl"),
            (b.enable_nonfree, "--enable-nonfree"),
        ]
        .iter()
        .filter_map(|(on, f)| on.then_some(*f))
        .collect();
        if !flags.is_empty() {
            report.notes.push(format!(
                "The FFmpeg build under test was configured with {}: it is a measurement tool only, not the shipping LGPL artifact. Results are evidence for this machine and build only.",
                flags.join(" ")
            ));
        }
    }
    report.notes.push(format!(
        "Route validation encodes {}x{} for {} frames; it does not certify other sizes (fixture runs cover 1080p only).",
        report.probe.width, report.probe.height, report.probe.frames
    ));

    let mut status = ExitCode::SUCCESS;
    if let Err(e) = std::fs::remove_dir_all(&work_dir) {
        let msg = session.sanitize(&format!("could not remove the work directory: {e}"));
        eprintln!("warning: {msg}");
        report.notes.push(msg);
    }

    let json = match serde_json::to_string_pretty(&report) {
        Ok(j) => j,
        Err(e) => {
            eprintln!("error: cannot serialize the report: {e}");
            return ExitCode::from(1);
        }
    };
    for (path, contents) in [
        (args.out.as_deref(), format!("{json}\n")),
        (args.log.as_deref(), render_log(session.log())),
    ] {
        if let Some(path) = path
            && let Err(e) = write_new(path, &contents)
        {
            eprintln!("error: cannot write {}: {e}", path.display());
            status = ExitCode::from(1);
        }
    }
    println!("{json}");
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(v: &[&str]) -> Result<Args, String> {
        parse_args(v.iter().map(Into::into))
    }

    #[test]
    fn args_parse_and_validate() {
        let a = parse(&["--ffmpeg", "C:\\ff\\ffmpeg.exe", "--timeout-secs", "15"]).expect("ok");
        assert_eq!(a.ffmpeg, Some(PathBuf::from("C:\\ff\\ffmpeg.exe")));
        assert_eq!(a.timeout, Some(Duration::from_secs(15)));
        assert!(parse(&["--verify-fixtures", "x"]).is_err());
        assert!(parse(&["--verifier", "v.py"]).is_err());
        assert!(parse(&["--verify-fixtures", "x", "--verifier", "v.py"]).is_ok());
        assert!(parse(&["--verifier-interpreter", "py"]).is_err());
        assert!(parse(&["--timeout-secs", "0"]).is_err());
        assert!(parse(&["--timeout-secs", "abc"]).is_err());
        assert!(parse(&["--ffmpeg"]).is_err());
        assert!(parse(&["--ffmpeg", "a", "--ffmpeg", "b"]).is_err());
        assert!(parse(&["-y"]).is_err());
        assert_eq!(parse(&["--help"]).err().as_deref(), Some(""));
    }

    #[test]
    fn work_dir_is_fresh_and_write_new_refuses_overwrite() {
        let a = create_work_dir().expect("dir");
        let b = create_work_dir().expect("dir");
        assert_ne!(a, b);
        let f = a.join("report.json");
        write_new(&f, "1").expect("first write");
        assert!(write_new(&f, "2").is_err());
        assert_eq!(std::fs::read_to_string(&f).expect("read"), "1");
        std::fs::remove_dir_all(&a).expect("cleanup");
        std::fs::remove_dir_all(&b).expect("cleanup");
    }
}

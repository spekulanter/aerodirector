//! Process launching for media tools.
//!
//! Every launch is an explicit program plus an argument array; nothing goes
//! through a shell. Each run has a timeout after which the child is killed,
//! and stdout/stderr capture is bounded so a chatty or hostile tool cannot
//! exhaust memory. Job Objects / process-tree containment belong to
//! `aero-platform` (not yet in the workspace); this runner kills the direct
//! child only.

use std::ffi::OsString;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Default per-stream capture limit (256 KiB).
pub const DEFAULT_CAPTURE_LIMIT: usize = 256 * 1024;

/// One process launch: program, argv, timeout and capture limit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProcessSpec {
    pub program: PathBuf,
    pub args: Vec<OsString>,
    /// Explicit environment overrides added to the inherited environment.
    pub env: Vec<(OsString, OsString)>,
    /// Folder to run in; `None` keeps this process's own.
    pub cwd: Option<PathBuf>,
    pub timeout: Duration,
    pub capture_limit: usize,
}

impl ProcessSpec {
    pub fn new(program: impl Into<PathBuf>, timeout: Duration) -> Self {
        Self {
            program: program.into(),
            args: Vec::new(),
            env: Vec::new(),
            cwd: None,
            timeout,
            capture_limit: DEFAULT_CAPTURE_LIMIT,
        }
    }

    pub fn arg(mut self, arg: impl Into<OsString>) -> Self {
        self.args.push(arg.into());
        self
    }

    pub fn args<I, S>(mut self, args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<OsString>,
    {
        self.args.extend(args.into_iter().map(Into::into));
        self
    }

    pub fn env(mut self, key: impl Into<OsString>, value: impl Into<OsString>) -> Self {
        self.env.push((key.into(), value.into()));
        self
    }

    pub fn capture_limit(mut self, limit: usize) -> Self {
        self.capture_limit = limit;
        self
    }
}

/// How the process ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Termination {
    /// Exited on its own with this code.
    Exited(i32),
    /// Ended without an exit code (Unix signal).
    Signaled,
    /// Exceeded the timeout and was killed by the runner.
    TimedOut,
}

/// Captured bytes of one stream, at most `capture_limit` long.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Captured {
    pub bytes: Vec<u8>,
    /// True when the stream produced more bytes than were kept.
    pub truncated: bool,
}

impl Captured {
    /// UTF-8 text. Windows tools often print in the ANSI code page instead
    /// (for example `®` as byte 0xAE); invalid UTF-8 is read as Latin-1,
    /// which matches Windows-1252 for those characters.
    pub fn text(&self) -> String {
        match std::str::from_utf8(&self.bytes) {
            Ok(s) => s.to_owned(),
            Err(_) => self.bytes.iter().map(|&b| char::from(b)).collect(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProcessOutput {
    pub termination: Termination,
    pub stdout: Captured,
    pub stderr: Captured,
    pub elapsed: Duration,
}

impl ProcessOutput {
    pub fn success(&self) -> bool {
        self.termination == Termination::Exited(0)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum RunError {
    #[error("could not launch {program}: {source}")]
    Spawn {
        program: String,
        #[source]
        source: std::io::Error,
    },
    #[error("waiting for {program} failed: {source}")]
    Wait {
        program: String,
        #[source]
        source: std::io::Error,
    },
    #[error("process cancelled")]
    Cancelled,
}

/// A command that opens no console window of its own. The app has no console,
/// so without this Windows would flash one for every FFmpeg call.
pub fn quiet_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    windowless(program, 0)
}

/// Like [`quiet_command`], for work nobody waits for: the window and the
/// playing film come first when the processor has too much to do.
pub fn background_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
    windowless(program, BELOW_NORMAL_PRIORITY_CLASS)
}

fn windowless(program: impl AsRef<std::ffi::OsStr>, priority: u32) -> Command {
    #[allow(unused_mut, reason = "changed on Windows only")]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW | priority);
    }
    #[cfg(not(windows))]
    let _ = priority;
    command
}

/// The program in its folder; arguments and streams are up to the caller.
fn command(spec: &ProcessSpec) -> Command {
    let mut command = quiet_command(&spec.program);
    if let Some(folder) = &spec.cwd {
        command.current_dir(folder);
    }
    command
}

/// Launches processes. Implemented by [`SystemRunner`] and by fakes in tests.
pub trait ProcessRunner {
    fn run(&self, spec: &ProcessSpec) -> Result<ProcessOutput, RunError>;

    fn run_controlled(
        &self,
        spec: &ProcessSpec,
        cancelled: &dyn Fn() -> bool,
        on_stdout_line: &mut dyn FnMut(&str),
    ) -> Result<ProcessOutput, RunError> {
        if cancelled() {
            return Err(RunError::Cancelled);
        }
        let output = self.run(spec)?;
        for line in output.stdout.text().lines() {
            on_stdout_line(line);
        }
        Ok(output)
    }
}

/// Runs real processes with `std::process::Command` (no shell).
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemRunner;

const POLL_INTERVAL: Duration = Duration::from_millis(5);

impl ProcessRunner for SystemRunner {
    fn run(&self, spec: &ProcessSpec) -> Result<ProcessOutput, RunError> {
        let program = spec.program.display().to_string();
        let start = Instant::now();
        let mut child = command(spec)
            .args(&spec.args)
            .envs(spec.env.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|source| RunError::Spawn {
                program: program.clone(),
                source,
            })?;
        let stdout = spawn_reader(child.stdout.take(), spec.capture_limit);
        let stderr = spawn_reader(child.stderr.take(), spec.capture_limit);
        let termination =
            wait_with_timeout(&mut child, spec.timeout).map_err(|source| RunError::Wait {
                program: program.clone(),
                source,
            })?;
        let elapsed = start.elapsed();
        Ok(ProcessOutput {
            termination,
            stdout: join_reader(stdout),
            stderr: join_reader(stderr),
            elapsed,
        })
    }

    fn run_controlled(
        &self,
        spec: &ProcessSpec,
        cancelled: &dyn Fn() -> bool,
        on_stdout_line: &mut dyn FnMut(&str),
    ) -> Result<ProcessOutput, RunError> {
        use std::io::{BufRead, BufReader};
        use std::sync::mpsc;
        let program = spec.program.display().to_string();
        let start = Instant::now();
        let mut child = command(spec)
            .args(&spec.args)
            .envs(spec.env.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|source| RunError::Spawn {
                program: program.clone(),
                source,
            })?;
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = spawn_reader(child.stderr.take(), spec.capture_limit);
        let (tx, rx) = mpsc::channel();
        let limit = spec.capture_limit;
        let reader = thread::spawn(move || {
            let mut capture = Captured::default();
            let mut r = BufReader::new(stdout);
            let mut line = Vec::new();
            loop {
                line.clear();
                match r.read_until(b'\n', &mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let room = limit.saturating_sub(capture.bytes.len());
                        let keep = line.len().min(room);
                        capture.bytes.extend_from_slice(&line[..keep]);
                        if keep < line.len() {
                            capture.truncated = true;
                        }
                        if tx.send(line.clone()).is_err() {
                            break;
                        }
                    }
                }
            }
            capture
        });
        let deadline = Instant::now() + spec.timeout;
        let termination = loop {
            while let Ok(bytes) = rx.try_recv() {
                on_stdout_line(String::from_utf8_lossy(&bytes).trim_end());
            }
            if cancelled() {
                let _ = child.kill();
                child.wait().map_err(|source| RunError::Wait {
                    program: program.clone(),
                    source,
                })?;
                break Termination::Signaled;
            }
            if let Some(s) = child.try_wait().map_err(|source| RunError::Wait {
                program: program.clone(),
                source,
            })? {
                break s.code().map_or(Termination::Signaled, Termination::Exited);
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                child.wait().map_err(|source| RunError::Wait {
                    program: program.clone(),
                    source,
                })?;
                break Termination::TimedOut;
            }
            thread::sleep(POLL_INTERVAL);
        };
        while let Ok(bytes) = rx.try_recv() {
            on_stdout_line(String::from_utf8_lossy(&bytes).trim_end());
        }
        Ok(ProcessOutput {
            termination,
            stdout: reader.join().unwrap_or_default(),
            stderr: join_reader(stderr),
            elapsed: start.elapsed(),
        })
    }
}

fn wait_with_timeout(child: &mut Child, timeout: Duration) -> std::io::Result<Termination> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status
                .code()
                .map_or(Termination::Signaled, Termination::Exited));
        }
        if Instant::now() >= deadline {
            // The child may exit between try_wait and kill; that is fine.
            let _ = child.kill();
            child.wait()?;
            return Ok(Termination::TimedOut);
        }
        thread::sleep(POLL_INTERVAL);
    }
}

enum Pipe {
    Out(ChildStdout),
    Err(ChildStderr),
}

impl Read for Pipe {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Pipe::Out(p) => p.read(buf),
            Pipe::Err(p) => p.read(buf),
        }
    }
}

impl From<ChildStdout> for Pipe {
    fn from(p: ChildStdout) -> Self {
        Pipe::Out(p)
    }
}

impl From<ChildStderr> for Pipe {
    fn from(p: ChildStderr) -> Self {
        Pipe::Err(p)
    }
}

fn spawn_reader<P: Into<Pipe>>(pipe: Option<P>, limit: usize) -> Option<JoinHandle<Captured>> {
    let mut pipe: Pipe = pipe?.into();
    Some(thread::spawn(move || {
        let mut captured = Captured::default();
        let mut buf = [0_u8; 8192];
        // Keep draining past the limit so the child never blocks on a full pipe.
        loop {
            match pipe.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let room = limit.saturating_sub(captured.bytes.len());
                    let keep = n.min(room);
                    captured.bytes.extend_from_slice(&buf[..keep]);
                    if keep < n {
                        captured.truncated = true;
                    }
                }
            }
        }
        captured
    }))
}

fn join_reader(handle: Option<JoinHandle<Captured>>) -> Captured {
    handle.and_then(|h| h.join().ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    //! Real-process tests re-launch this test binary as the child, so they run
    //! unchanged on Windows and Linux without assuming any system tool.
    use super::*;

    const MODE_ENV: &str = "AERO_MEDIA_RUNNER_CHILD";

    /// Child-side helper. Without the environment variable it does nothing;
    /// the real-process tests below launch it in a specific mode.
    #[test]
    fn runner_child_helper() {
        match std::env::var(MODE_ENV).as_deref() {
            Ok("echo-args") => {
                let args: Vec<String> = std::env::args().collect();
                // libtest may print "test name ... " on the same line.
                println!("\nARGV:{}", serde_json::to_string(&args).expect("json"));
            }
            Ok("sleep") => thread::sleep(Duration::from_secs(60)),
            Ok("spew") => {
                let line = "x".repeat(1023);
                for _ in 0..1024 {
                    println!("{line}");
                }
            }
            Ok("exit-3") => std::process::exit(3),
            _ => {}
        }
    }

    fn child(mode: &str, timeout: Duration) -> ProcessSpec {
        let exe = std::env::current_exe().expect("current exe");
        ProcessSpec::new(exe, timeout)
            .args([
                "runner::tests::runner_child_helper",
                "--exact",
                "--nocapture",
                "--test-threads=1",
            ])
            .env(MODE_ENV, mode)
    }

    #[test]
    fn argv_reaches_child_verbatim_without_shell() {
        let payload = r#"a b;&|<>^%PATH% $(echo) "quoted" back\slash\ 'single'"#;
        let spec = child("echo-args", Duration::from_secs(30)).args(["--skip", payload]);
        let out = SystemRunner.run(&spec).expect("run");
        assert!(out.success(), "{out:?}");
        let text = out.stdout.text();
        let line = text
            .lines()
            .find_map(|l| l.strip_prefix("ARGV:"))
            .expect("child printed its argv");
        let argv: Vec<String> = serde_json::from_str(line).expect("argv json");
        let i = argv.iter().position(|a| a == "--skip").expect("--skip");
        assert_eq!(argv[i + 1], payload);
    }

    #[test]
    fn timeout_kills_child() {
        let spec = child("sleep", Duration::from_millis(300));
        let out = SystemRunner.run(&spec).expect("run");
        assert_eq!(out.termination, Termination::TimedOut);
        assert!(out.elapsed < Duration::from_secs(20), "{:?}", out.elapsed);
    }

    #[test]
    fn capture_is_bounded_and_child_is_drained() {
        let spec = child("spew", Duration::from_secs(60)).capture_limit(4096);
        let out = SystemRunner.run(&spec).expect("run");
        assert!(out.success(), "{:?}", out.termination);
        assert_eq!(out.stdout.bytes.len(), 4096);
        assert!(out.stdout.truncated);
    }

    #[test]
    fn exit_code_is_reported() {
        let spec = child("exit-3", Duration::from_secs(30));
        let out = SystemRunner.run(&spec).expect("run");
        assert_eq!(out.termination, Termination::Exited(3));
        assert!(!out.success());
    }

    #[test]
    fn captured_text_falls_back_to_latin1() {
        let c = Captured {
            bytes: b"Intel\xae Quick Sync".to_vec(),
            truncated: false,
        };
        assert_eq!(c.text(), "Intel\u{ae} Quick Sync");
        let u = Captured {
            bytes: "Intel® UHD".as_bytes().to_vec(),
            truncated: false,
        };
        assert_eq!(u.text(), "Intel® UHD");
    }

    #[test]
    fn system_runner_reports_spawn_failure() {
        let spec = ProcessSpec::new("aero-media-no-such-program-7f3a", Duration::from_secs(1));
        let err = SystemRunner.run(&spec).expect_err("must fail");
        assert!(matches!(err, RunError::Spawn { .. }), "{err}");
    }

    #[test]
    fn system_runner_runs_child_and_collects_output() {
        // In "none" mode the helper is a no-op and libtest prints its summary.
        let spec = child("none", Duration::from_secs(30));
        let out = SystemRunner.run(&spec).expect("run");
        assert!(out.success(), "{out:?}");
        assert!(
            out.stdout.text().contains("1 passed"),
            "{}",
            out.stdout.text()
        );
    }
}

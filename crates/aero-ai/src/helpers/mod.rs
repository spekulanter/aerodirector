//! The person's own AI programs as helpers: Codex (GPT) and Claude Code.
//!
//! The program is the person's own installed copy with the person's own
//! sign-in. It is started for one request, gets the tools of this app and
//! nothing else, and ends with the request. Its sign-in is never read here.

pub mod claude;
pub mod codex;

use std::{
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, RecvTimeoutError, channel},
    },
    time::{Duration, Instant},
};

use serde_json::Value;

/// Where the program finds the tools of this app.
#[derive(Clone)]
pub struct Access {
    pub url: String,
    pub token: String,
}

/// One request to a helper.
pub struct Request<'a> {
    /// `None` leaves the choice to the program.
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
    /// What the helper is here for.
    pub role: &'a str,
    pub text: &'a str,
    /// Conversation to go on with.
    pub thread: Option<&'a str>,
    pub access: &'a Access,
    /// An empty folder to run in.
    pub folder: &'a Path,
}

/// Whether this can be the id of a conversation. Films carry it, also those
/// that somebody else made, and a program would read a text that begins with a
/// dash as one of its options.
pub fn is_thread(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && !id.starts_with('-')
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Answer {
    pub text: String,
    pub thread: Option<String>,
}

/// Why there is no answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Trouble {
    Missing,
    SignedOut,
    /// The allowance of the plan is used up.
    Limit(String),
    Stopped,
    Failed(String),
}

impl std::fmt::Display for Trouble {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Missing => write!(f, "the program is not installed"),
            Self::SignedOut => write!(f, "the program is not signed in"),
            Self::Limit(why) => write!(f, "the allowance is used up: {why}"),
            Self::Stopped => write!(f, "stopped"),
            Self::Failed(why) => write!(f, "{why}"),
        }
    }
}
impl std::error::Error for Trouble {}

/// A model the person can choose.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Model {
    pub id: String,
    pub name: String,
    /// How hard it can think, from least to most.
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
    pub is_default: bool,
}

/// What is known about a program without asking a model anything.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct About {
    pub installed: bool,
    pub signed_in: bool,
    pub models: Vec<Model>,
    /// The fuller of the plan's limits, in percent.
    pub used_percent: Option<u8>,
}

/// How long a program may be silent before it counts as stuck. Tools of this
/// app may take minutes while footage is looked at for the first time.
const SILENCE: Duration = Duration::from_secs(600);

/// A program found on this computer: `file` in one of the folders of PATH or
/// one of `more`.
fn find(names: &[&str], more: &[PathBuf]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .chain(more.iter().cloned())
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|file| file.is_file())
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Start a program without a window, with all its pipes held.
fn start(mut command: Command) -> Result<Child, Trouble> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| Trouble::Missing)
}

/// Every line of JSON the program writes, read aside.
fn lines(from: impl Read + Send + 'static) -> Receiver<Value> {
    let (to, lines) = channel();
    std::thread::spawn(move || {
        for line in BufReader::new(from).lines() {
            let Ok(line) = line else { break };
            if let Ok(value) = serde_json::from_str(&line)
                && to.send(value).is_err()
            {
                break;
            }
        }
    });
    lines
}

/// The next line, or why there is none.
fn next(lines: &Receiver<Value>, stop: &AtomicBool) -> Result<Value, Trouble> {
    let since = Instant::now();
    loop {
        if stop.load(Ordering::Acquire) {
            return Err(Trouble::Stopped);
        }
        match lines.recv_timeout(Duration::from_millis(100)) {
            Ok(value) => return Ok(value),
            Err(RecvTimeoutError::Timeout) if since.elapsed() < SILENCE => {}
            Err(RecvTimeoutError::Timeout) => {
                return Err(Trouble::Failed("the program does not answer".into()));
            }
            Err(RecvTimeoutError::Disconnected) => {
                return Err(Trouble::Failed(
                    "the program ended without an answer".into(),
                ));
            }
        }
    }
}

/// Ends the program however the request ends.
struct Ending(Child);
impl Ending {
    /// Give it a moment to end by itself after its input was closed.
    fn wait(&mut self, patience: Duration) {
        let until = Instant::now() + patience;
        while Instant::now() < until {
            if matches!(self.0.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}
impl Drop for Ending {
    fn drop(&mut self) {
        if !matches!(self.0.try_wait(), Ok(Some(_))) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

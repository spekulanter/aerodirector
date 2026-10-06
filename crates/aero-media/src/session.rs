//! A probe session: one runner, one sanitizer and a sanitized log of every
//! process launch (the "raw log" kept as spike evidence).

use std::time::Duration;

use crate::runner::{Captured, ProcessOutput, ProcessRunner, ProcessSpec, RunError, Termination};
use crate::sanitize::Sanitizer;

/// Maximum captured bytes per stream copied into the log.
const LOG_STREAM_LIMIT: usize = 16 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LogEntry {
    pub label: String,
    /// Program file name followed by sanitized arguments.
    pub argv: Vec<String>,
    pub outcome: String,
    pub elapsed_ms: Option<u64>,
    pub stdout: String,
    pub stderr: String,
}

pub struct Session<'r> {
    runner: &'r dyn ProcessRunner,
    sanitizer: Sanitizer,
    log: Vec<LogEntry>,
}

pub fn millis(d: Duration) -> u64 {
    u64::try_from(d.as_millis()).unwrap_or(u64::MAX)
}

impl<'r> Session<'r> {
    pub fn new(runner: &'r dyn ProcessRunner, sanitizer: Sanitizer) -> Self {
        Self {
            runner,
            sanitizer,
            log: Vec::new(),
        }
    }

    pub fn sanitize(&self, text: &str) -> String {
        self.sanitizer.apply(text)
    }

    pub fn log(&self) -> &[LogEntry] {
        &self.log
    }

    pub fn into_log(self) -> Vec<LogEntry> {
        self.log
    }

    /// Runs `spec` and appends a sanitized log entry.
    pub fn run(&mut self, label: &str, spec: &ProcessSpec) -> Result<ProcessOutput, RunError> {
        let program = spec
            .program
            .file_name()
            .map_or_else(|| spec.program.to_string_lossy(), |n| n.to_string_lossy())
            .into_owned();
        let mut argv = vec![self.sanitize(&program)];
        argv.extend(
            spec.args
                .iter()
                .map(|a| self.sanitize(&a.to_string_lossy())),
        );
        let result = self.runner.run(spec);
        let entry = match &result {
            Ok(out) => LogEntry {
                label: label.to_owned(),
                argv,
                outcome: match out.termination {
                    Termination::Exited(c) => format!("exit {c}"),
                    Termination::Signaled => "terminated by signal".to_owned(),
                    Termination::TimedOut => {
                        format!("timed out after {} ms, killed", millis(spec.timeout))
                    }
                },
                elapsed_ms: Some(millis(out.elapsed)),
                stdout: self.log_text(&out.stdout.bytes, out.stdout.truncated),
                stderr: self.log_text(&out.stderr.bytes, out.stderr.truncated),
            },
            Err(e) => LogEntry {
                label: label.to_owned(),
                argv,
                outcome: format!("launch error: {}", self.sanitize(&e.to_string())),
                elapsed_ms: None,
                stdout: String::new(),
                stderr: String::new(),
            },
        };
        self.log.push(entry);
        result
    }

    fn log_text(&self, bytes: &[u8], truncated: bool) -> String {
        let keep = Captured {
            bytes: bytes[..bytes.len().min(LOG_STREAM_LIMIT)].to_vec(),
            truncated,
        };
        let mut text = self.sanitize(&keep.text());
        if truncated || bytes.len() > LOG_STREAM_LIMIT {
            text.push_str("\n[... output truncated ...]");
        }
        text
    }
}

/// Renders the log as plain text.
pub fn render_log(entries: &[LogEntry]) -> String {
    let mut out = String::new();
    for (i, e) in entries.iter().enumerate() {
        out.push_str(&format!("=== [{}] {}\n", i + 1, e.label));
        out.push_str(&format!("argv: {}\n", serde_json_array(&e.argv)));
        match e.elapsed_ms {
            Some(ms) => out.push_str(&format!("outcome: {} ({ms} ms)\n", e.outcome)),
            None => out.push_str(&format!("outcome: {}\n", e.outcome)),
        }
        for (name, body) in [("stdout", &e.stdout), ("stderr", &e.stderr)] {
            if !body.trim().is_empty() {
                out.push_str(&format!("--- {name}\n{}\n", body.trim_end()));
            }
        }
    }
    out
}

fn serde_json_array(items: &[String]) -> String {
    serde_json::to_string(items).unwrap_or_else(|_| format!("{items:?}"))
}

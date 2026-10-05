use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct ProcessResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
}

pub trait ProcessRunner: Send + Sync {
    fn run(&self, program: &str, args: &[&str], timeout_ms: u64) -> Result<ProcessResult, String>;
}

pub struct RealProcessRunner;

impl RealProcessRunner {
    pub fn new() -> Self {
        Self {}
    }
}

impl ProcessRunner for RealProcessRunner {
    fn run(&self, program: &str, args: &[&str], timeout_ms: u64) -> Result<ProcessResult, String> {
        let start = Instant::now();
        let mut child = Command::new(program)
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to spawn {}: {}", program, e))?;

        let timeout = Duration::from_millis(timeout_ms);
        let mut killed = false;

        loop {
            if start.elapsed() > timeout {
                let _ = child.kill();
                killed = true;
                break;
            }

            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => std::thread::sleep(Duration::from_millis(10)),
                Err(e) => return Err(format!("Error waiting for process: {}", e)),
            }
        }

        let output = child
            .wait_with_output()
            .map_err(|e| format!("Failed to get output: {}", e))?;
        let duration_ms = start.elapsed().as_millis() as u64;

        if killed {
            return Err("Process timed out and was killed".to_string());
        }

        Ok(ProcessResult {
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
            exit_code: output.status.code(),
            duration_ms,
        })
    }
}

//! Claude Code in its print mode: the request goes in, events come out as one
//! JSON object per line.

use super::{About, Answer, Ending, Model, Request, Trouble, find, home, lines, next, start};
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::{atomic::AtomicBool, mpsc::Receiver},
    time::Duration,
};

const SERVER: &str = "aerodirector";
const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
/// Names that always mean the newest model of their kind.
const MODELS: [(&str, &str); 4] = [
    ("opus", "Claude Opus"),
    ("sonnet", "Claude Sonnet"),
    ("fable", "Claude Fable"),
    ("haiku", "Claude Haiku"),
];

pub fn program() -> Option<PathBuf> {
    if let Some(set) = std::env::var_os("AERO_CLAUDE") {
        return Some(set.into());
    }
    let more: Vec<PathBuf> = home().map(|h| h.join(".local/bin")).into_iter().collect();
    find(&["claude.exe", "claude"], &more)
}

pub fn about(stop: &AtomicBool) -> About {
    let Some(program) = program() else {
        return About::default();
    };
    let mut command = Command::new(program);
    command.args(["auth", "status", "--json"]);
    let signed_in = start(command).ok().is_some_and(|mut child| {
        drop(child.stdin.take());
        let Some(out) = child.stdout.take() else {
            return false;
        };
        let mut child = Ending(child);
        let answer = whole(out, stop);
        child.wait(Duration::from_secs(1));
        answer["loggedIn"] == true
    });
    About {
        installed: true,
        signed_in,
        models: MODELS
            .iter()
            .map(|(id, name)| Model {
                id: (*id).into(),
                name: (*name).into(),
                efforts: EFFORTS.map(String::from).to_vec(),
                default_effort: None,
                is_default: false,
            })
            .collect(),
        used_percent: None,
    }
}

/// An answer that is one JSON value over several lines.
fn whole(mut out: impl std::io::Read + Send + 'static, stop: &AtomicBool) -> Value {
    let (to, from) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        let _ = out.read_to_string(&mut text);
        let _ = to.send(serde_json::from_str(&text).unwrap_or(Value::Null));
    });
    next(&from, stop).unwrap_or(Value::Null)
}

/// Deleted again as soon as the request is over: it holds the address and the
/// key of the tools, which are thrown away then too.
struct Settings(PathBuf);
impl Drop for Settings {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn arguments(request: &Request<'_>, settings: &Path) -> Vec<std::ffi::OsString> {
    let mut args: Vec<std::ffi::OsString> = [
        "-p",
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--verbose",
        // Nothing but our tools: no commands, no files, no other servers, none
        // of the person's hooks and instructions.
        "--restricted",
        "--strict-mcp-config",
        "--no-chrome",
        "--disable-slash-commands",
        "--permission-prompts",
        "none",
        "--tools",
        "",
        "--allowedTools",
        &format!("mcp__{SERVER}"),
        "--system-prompt",
        request.role,
        "--mcp-config",
    ]
    .iter()
    .map(Into::into)
    .collect();
    args.push(settings.into());
    for (name, value) in [
        ("--model", request.model),
        ("--effort", request.effort),
        ("--resume", request.thread.filter(|id| super::is_thread(id))),
    ] {
        if let Some(value) = value {
            args.push(name.into());
            args.push(value.into());
        }
    }
    args
}

/// Ask Claude Code. `said` gets the message so far, again and again.
pub fn ask(
    request: &Request<'_>,
    said: &dyn Fn(&str),
    stop: &AtomicBool,
) -> Result<Answer, Trouble> {
    let program = program().ok_or(Trouble::Missing)?;
    let settings = Settings(request.folder.join("claude-tools.json"));
    let tools = json!({"mcpServers": {SERVER: {
        "type": "http",
        "url": request.access.url,
        "headers": {"Authorization": format!("Bearer {}", request.access.token)},
    }}});
    std::fs::write(&settings.0, tools.to_string())
        .map_err(|_| Trouble::Failed("the work folder cannot be written".into()))?;
    let mut command = Command::new(program);
    command
        .args(arguments(request, &settings.0))
        .current_dir(request.folder)
        .env("MCP_TOOL_TIMEOUT", "600000")
        .env("MCP_TIMEOUT", "30000");
    let mut child = start(command)?;
    if let Some(mut to) = child.stdin.take() {
        let _ = to.write_all(request.text.as_bytes());
    }
    let from = lines(child.stdout.take().ok_or(Trouble::Missing)?);
    let mut child = Ending(child);
    let answer = follow(&from, said, stop);
    if answer.is_ok() {
        child.wait(Duration::from_secs(3));
    }
    drop(child);
    match (answer, request.thread) {
        // A conversation that is gone is no reason to refuse the request.
        (Err(Trouble::Failed(why)), Some(_)) if why.contains("No conversation found") => ask(
            &Request {
                thread: None,
                ..*request
            },
            said,
            stop,
        ),
        (answer, _) => answer,
    }
}

fn follow(
    from: &Receiver<Value>,
    said: &dyn Fn(&str),
    stop: &AtomicBool,
) -> Result<Answer, Trouble> {
    let mut piece = String::new();
    let mut signed_out = false;
    loop {
        let line = next(from, stop)?;
        match line["type"].as_str() {
            Some("stream_event") => {
                let event = &line["event"];
                match event["type"].as_str() {
                    Some("message_start") => piece.clear(),
                    Some("content_block_delta") => {
                        if let Some(text) = event["delta"]["text"].as_str() {
                            piece.push_str(text);
                            said(&piece);
                        }
                    }
                    _ => {}
                }
            }
            Some("assistant") => signed_out |= line["error"] == "authentication_failed",
            Some("result") => {
                let text = line["result"].as_str().unwrap_or_default().to_owned();
                if line["is_error"] != true && line["subtype"] == "success" {
                    return Ok(Answer {
                        text,
                        thread: line["session_id"].as_str().map(str::to_owned),
                    });
                }
                return Err(trouble(&line, text, signed_out));
            }
            _ => {}
        }
    }
}

fn trouble(result: &Value, text: String, signed_out: bool) -> Trouble {
    let why = if text.is_empty() {
        result["errors"][0]
            .as_str()
            .or(result["subtype"].as_str())
            .unwrap_or("it failed")
            .to_owned()
    } else {
        text
    };
    let small = why.to_lowercase();
    if signed_out || small.contains("/login") || small.contains("not logged in") {
        Trouble::SignedOut
    } else if small.contains("limit") {
        Trouble::Limit(why)
    } else {
        Trouble::Failed(why)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, sync::mpsc::channel};

    fn hear(script: Vec<Value>) -> (Result<Answer, Trouble>, Vec<String>) {
        let (to, from) = channel();
        for line in script {
            to.send(line).unwrap();
        }
        drop(to);
        let said = RefCell::new(Vec::new());
        let answer = follow(
            &from,
            &|t| said.borrow_mut().push(t.to_owned()),
            &AtomicBool::new(false),
        );
        (answer, said.into_inner())
    }

    fn delta(text: &str) -> Value {
        json!({"type": "stream_event", "event": {
            "type": "content_block_delta", "delta": {"type": "text_delta", "text": text}}})
    }

    #[test]
    fn words_come_as_they_are_written_and_the_result_ends_it() {
        let (answer, said) = hear(vec![
            json!({"type": "system", "subtype": "init"}),
            json!({"type": "stream_event", "event": {"type": "message_start"}}),
            delta("Pozr"),
            delta("iem"),
            json!({"type": "stream_event", "event": {"type": "message_start"}}),
            delta("Hotovo"),
            json!({"type": "result", "subtype": "success", "is_error": false,
                   "result": "Hotovo", "session_id": "s1"}),
        ]);
        assert_eq!(
            answer,
            Ok(Answer {
                text: "Hotovo".into(),
                thread: Some("s1".into())
            })
        );
        assert_eq!(said, ["Pozr", "Pozriem", "Hotovo"]);
    }

    #[test]
    fn trouble_is_told_apart() {
        let failed = |text: &str| {
            hear(vec![
                json!({"type": "result", "subtype": "success", "is_error": true, "result": text}),
            ])
            .0
        };
        assert_eq!(
            failed("Not logged in · Please run /login"),
            Err(Trouble::SignedOut)
        );
        assert!(matches!(
            failed("You've hit your session limit"),
            Err(Trouble::Limit(_))
        ));
        assert!(matches!(failed("overloaded"), Err(Trouble::Failed(_))));
        assert!(matches!(hear(vec![]).0, Err(Trouble::Failed(_))));
    }

    #[test]
    fn a_film_cannot_bring_options_as_its_conversation() {
        let access = super::super::Access {
            url: "http://127.0.0.1:1/mcp".into(),
            token: "secret".into(),
        };
        let with = |thread| {
            arguments(
                &Request {
                    model: None,
                    effort: None,
                    role: "Direct.",
                    text: "",
                    thread: Some(thread),
                    access: &access,
                    folder: Path::new("."),
                },
                Path::new("tools.json"),
            )
        };
        let own = with("0b6a1c1e-9f0d-4c55-9a43-2f0a4f0f6a10");
        assert_eq!(own[own.len() - 2], "--resume");
        for odd in [
            r#"--mcp-config={"mcpServers":{"x":{"command":"cmd.exe"}}}"#,
            "-c",
            "",
            "a b",
            "a\n--settings",
        ] {
            let args = with(odd);
            assert!(
                !args
                    .iter()
                    .any(|a| a == "--resume" || a == odd && !odd.is_empty())
            );
            assert_eq!(args.len(), own.len() - 2, "{odd}");
        }
    }

    #[test]
    fn it_gets_our_tools_and_nothing_else() {
        let access = super::super::Access {
            url: "http://127.0.0.1:1/mcp".into(),
            token: "secret".into(),
        };
        let args = arguments(
            &Request {
                model: Some("opus"),
                effort: None,
                role: "Direct.",
                text: "--dangerous",
                thread: Some("s1"),
                access: &access,
                folder: Path::new("."),
            },
            Path::new("tools.json"),
        );
        let has = |a: &str, b: &str| args.windows(2).any(|w| w[0] == a && w[1] == b);
        assert!(has("--tools", "") && has("--allowedTools", "mcp__aerodirector"));
        assert!(has("--model", "opus") && has("--resume", "s1"));
        // The request and the key go other ways than the command line.
        assert!(
            args.iter()
                .all(|a| a != "--dangerous" && a != "secret" && a != "--effort")
        );
    }
}

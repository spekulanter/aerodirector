//! Claude Code in its print mode: the request goes in, events come out as one
//! JSON object per line.

use super::{
    About, Answer, Ending, Limit, Model, Request, Trouble, find, home, lines, next, percent,
    seconds, start,
};
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, RecvTimeoutError},
    },
    time::{Duration, Instant},
};

const SERVER: &str = "aerodirector";
const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
/// Names that always mean the newest model of their kind, for a Claude Code that
/// is too old to say which models it has.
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
    let (signed_in, models) = std::thread::scope(|scope| {
        let models = scope.spawn(|| {
            let [list, settings] = answers(&program, ["initialize", "get_settings"], stop);
            models_of(&list["models"], &settings["applied"])
        });
        (is_signed_in(&program, stop), models.join())
    });
    let models = models.ok().filter(|m| !m.is_empty());
    About {
        installed: true,
        signed_in,
        models: models.unwrap_or_else(newest),
    }
}

fn is_signed_in(program: &Path, stop: &AtomicBool) -> bool {
    let mut command = Command::new(program);
    command.args(["auth", "status", "--json"]);
    start(command).ok().is_some_and(|mut child| {
        drop(child.stdin.take());
        let Some(out) = child.stdout.take() else {
            return false;
        };
        let mut child = Ending(child);
        let answer = whole(out, stop);
        child.wait(Duration::from_secs(1));
        answer["loggedIn"] == true
    })
}

fn newest() -> Vec<Model> {
    MODELS
        .iter()
        .map(|(id, name)| Model {
            id: (*id).into(),
            name: (*name).into(),
            efforts: EFFORTS.map(String::from).to_vec(),
            default_effort: None,
            is_default: false,
            older: false,
            hears: false,
        })
        .collect()
}

/// How long the program may take to tell about itself.
const PATIENCE: Duration = Duration::from_secs(20);

/// Ask the program about itself. No model is asked, so it costs nothing and
/// leaves no conversation behind. What it does not answer is null.
fn answers<const N: usize>(program: &Path, asked: [&str; N], stop: &AtomicBool) -> [Value; N] {
    let mut told = asked.map(|_| Value::Null);
    let mut command = Command::new(program);
    command
        .args([
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--no-session-persistence",
            "--restricted",
            "--strict-mcp-config",
            "--no-chrome",
            "--tools",
            "",
        ])
        // Not a folder with settings of its own.
        .current_dir(std::env::temp_dir());
    let Ok(mut child) = start(command) else {
        return told;
    };
    let (to, out) = (child.stdin.take(), child.stdout.take());
    let mut child = Ending(child);
    let (Some(mut to), Some(out)) = (to, out) else {
        return told;
    };
    for (n, subtype) in asked.iter().enumerate() {
        let question = json!({
            "type": "control_request",
            "request_id": n.to_string(),
            "request": {"subtype": subtype},
        });
        if writeln!(to, "{question}").is_err() {
            return told;
        }
    }
    let from = lines(out);
    let until = Instant::now() + PATIENCE;
    let mut open = N;
    while open > 0 && !stop.load(Ordering::Acquire) {
        let wait = until.saturating_duration_since(Instant::now());
        match from.recv_timeout(wait.min(Duration::from_millis(100))) {
            Ok(line) if line["type"] == "control_response" => {
                let answer = &line["response"];
                let number = answer["request_id"].as_str().and_then(|n| n.parse().ok());
                if let Some(place) = number.and_then(|n: usize| told.get_mut(n)) {
                    *place = answer["response"].clone();
                    open -= 1;
                }
            }
            Ok(_) => {}
            Err(RecvTimeoutError::Timeout) if !wait.is_zero() => {}
            Err(_) => break,
        }
    }
    drop(to);
    child.wait(Duration::from_secs(1));
    told
}

/// The models with their versions. `applied` is what the program takes when it
/// is not told which one, by its own settings.
fn models_of(list: &Value, applied: &Value) -> Vec<Model> {
    let text = |value: &Value| value.as_str().filter(|t| !t.is_empty()).map(str::to_owned);
    let mut usual = applied["model"].as_str();
    list.as_array()
        .into_iter()
        .flatten()
        // It is one of the others, by another name.
        .filter(|m| m["value"] != "default")
        .filter_map(|m| {
            let (id, name) = (text(&m["value"])?, text(&m["displayName"])?);
            let is_default = usual.is_some() && m["resolvedModel"].as_str() == usual;
            if is_default {
                usual = None;
            }
            let efforts: Vec<String> = m["supportedEffortLevels"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(text)
                .collect();
            Some(Model {
                name: if name.starts_with("Claude") {
                    name
                } else {
                    format!("Claude {name}")
                },
                default_effort: text(&applied["effort"])
                    .filter(|e| is_default && efforts.contains(e)),
                id,
                efforts,
                is_default,
                older: m["overflow"] == true,
                // Claude reads pictures and text.
                hears: false,
            })
        })
        .collect()
}

/// What is left of the plan. Asks the account, not a model.
pub fn limits(stop: &AtomicBool) -> Vec<Limit> {
    let Some(program) = program() else {
        return Vec::new();
    };
    let [_, usage] = answers(&program, ["initialize", "get_usage"], stop);
    limits_of(&usage["rate_limits"])
}

fn limits_of(limits: &Value) -> Vec<Limit> {
    [("five_hour", 300), ("seven_day", 10_080)]
        .into_iter()
        .filter_map(|(name, minutes)| {
            let limit = &limits[name];
            Some(Limit {
                minutes,
                used_percent: percent(&limit["utilization"])?,
                again_at: limit["resets_at"].as_str().and_then(seconds),
            })
        })
        .collect()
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
    fn models_have_their_versions_and_the_usual_one_is_known() {
        let model = |value: &str, resolved: &str, name: &str, older: bool| {
            json!({"value": value, "resolvedModel": resolved, "displayName": name,
                   "overflow": older, "supportedEffortLevels": ["low", "medium", "high"]})
        };
        let list = json!([
            model("default", "claude-opus-5-6", "Default (recommended)", false),
            model("opus", "claude-opus-5-6", "Opus 5.6", false),
            model("sonnet", "claude-sonnet-5-6", "Sonnet 5.6", false),
            model("claude-opus-5-6", "claude-opus-5-6", "Opus 5.6", true),
            model("claude-opus-5-5", "claude-opus-5-5", "Opus 5.5", true),
            {"value": "odd"},
        ]);
        let models = models_of(
            &list,
            &json!({"model": "claude-opus-5-6", "effort": "medium"}),
        );
        let short: Vec<_> = models
            .iter()
            .map(|m| (m.id.as_str(), m.name.as_str(), m.is_default, m.older))
            .collect();
        assert_eq!(
            short,
            [
                ("opus", "Claude Opus 5.6", true, false),
                ("sonnet", "Claude Sonnet 5.6", false, false),
                ("claude-opus-5-6", "Claude Opus 5.6", false, true),
                ("claude-opus-5-5", "Claude Opus 5.5", false, true),
            ]
        );
        assert_eq!(models[0].default_effort.as_deref(), Some("medium"));
        assert_eq!(models[1].default_effort, None);
        assert_eq!(models[1].efforts, ["low", "medium", "high"]);
        // An older program says nothing of this.
        assert!(models_of(&Value::Null, &Value::Null).is_empty());
        assert!(models_of(&list, &Value::Null).iter().all(|m| !m.is_default));
    }

    #[test]
    fn the_rest_of_the_plan_is_read() {
        let limits = limits_of(&json!({
            "five_hour": {"utilization": 86, "resets_at": "2026-12-28T23:20:00+00:00"},
            "seven_day": {"utilization": 69.5, "resets_at": null},
            "seven_day_opus": null,
        }));
        let limit = |minutes, used_percent, again_at| Limit {
            minutes,
            used_percent,
            again_at,
        };
        assert_eq!(
            limits,
            [limit(300, 86, Some(1_798_500_000)), limit(10_080, 70, None)]
        );
        // Paid by use, there is no allowance.
        assert!(limits_of(&Value::Null).is_empty());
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
                    sound: None,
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
                sound: None,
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

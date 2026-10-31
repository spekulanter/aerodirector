//! Music generation through the ElevenLabs Music API (`POST /v1/music`).
//!
//! Only a short text description and a length leave the computer; no video, no
//! file names and no paths. The result is raw MP3 audio the caller stores in
//! the music library.

use std::time::Duration;

use serde_json::json;

/// ElevenLabs accepts 3 s to 10 min.
pub const MIN_LENGTH_MS: u64 = 3_000;
pub const MAX_LENGTH_MS: u64 = 600_000;
/// Longest prompt the API takes.
pub const MAX_PROMPT_CHARS: usize = 4_100;

pub const DEFAULT_BASE_URL: &str = "https://api.elevenlabs.io";

/// Generate an instrumental track. `base_url` is the API origin without a path.
pub fn generate_music(
    base_url: &str,
    api_key: &str,
    prompt: &str,
    length_ms: u64,
) -> Result<Vec<u8>, String> {
    let prompt = prompt.trim();
    if api_key.trim().is_empty() {
        return Err("add your ElevenLabs API key in Settings first".into());
    }
    if prompt.is_empty() {
        return Err("the music description is empty".into());
    }
    if prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err(format!(
            "the music description is longer than {MAX_PROMPT_CHARS} characters"
        ));
    }
    let length_ms = length_ms.clamp(MIN_LENGTH_MS, MAX_LENGTH_MS);
    let http = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?;
    let response = http
        .post(format!("{}/v1/music", base_url.trim_end_matches('/')))
        .header("xi-api-key", api_key.trim())
        .json(&json!({
            "prompt": prompt,
            "music_length_ms": length_ms,
            "force_instrumental": true,
        }))
        .send()
        .map_err(|e| format!("could not reach the music service: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        let detail = response
            .text()
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
            .and_then(|v| {
                v["detail"][0]["msg"]
                    .as_str()
                    .or_else(|| v["detail"]["message"].as_str())
                    .map(str::to_owned)
            })
            .unwrap_or_else(|| "no details".into());
        return Err(match status.as_u16() {
            401 | 403 => "the music service refused the API key".into(),
            402 | 429 => format!("the music service has no credits or is rate limited ({status})"),
            _ => format!("the music service refused the request ({status}): {detail}"),
        });
    }
    let bytes = response
        .bytes()
        .map_err(|e| format!("the music download failed: {e}"))?;
    if bytes.len() < 1_000 {
        return Err("the music service returned no audio".into());
    }
    Ok(bytes.to_vec())
}

/// Local ACE-Step 1.5 REST server (`uv run acestep-api`, default port 8001):
/// submit with `POST /release_task`, poll `POST /query_result`, download the
/// file from `GET /v1/audio?path=...`. Returns MP3 bytes.
pub fn generate_music_local(
    base_url: &str,
    prompt: &str,
    length_seconds: u64,
    cancel: &std::sync::atomic::AtomicBool,
) -> Result<Vec<u8>, String> {
    generate_music_local_within(
        base_url,
        prompt,
        length_seconds,
        cancel,
        Duration::from_secs(900),
    )
}

/// Like [`generate_music_local`], giving up after `max_wait`.
pub fn generate_music_local_within(
    base_url: &str,
    prompt: &str,
    length_seconds: u64,
    cancel: &std::sync::atomic::AtomicBool,
    max_wait: Duration,
) -> Result<Vec<u8>, String> {
    use std::sync::atomic::Ordering;

    let prompt = prompt.trim();
    if prompt.is_empty() {
        return Err("the music description is empty".into());
    }
    let base = base_url.trim_end_matches('/');
    if !(base.starts_with("http://127.0.0.1") || base.starts_with("http://localhost")) {
        return Err("the local music server must run on this computer (http://127.0.0.1)".into());
    }
    let http = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let unreachable = |e: reqwest::Error| {
        format!(
            "could not reach the local music server at {base}: {e}. Is it running (uv run acestep-api)?"
        )
    };
    let submitted: serde_json::Value = http
        .post(format!("{base}/release_task"))
        .json(&json!({
            "prompt": prompt,
            "lyrics": "[Instrumental]",
            "audio_duration": length_seconds.clamp(10, 600),
            "batch_size": 1,
            "audio_format": "mp3",
            "thinking": false,
            "inference_steps": 8,
        }))
        .send()
        .map_err(unreachable)?
        .json()
        .map_err(|e| format!("the music server sent something unreadable: {e}"))?;
    let task = submitted["data"]["task_id"]
        .as_str()
        .ok_or("the music server did not accept the request")?
        .to_owned();

    let deadline = std::time::Instant::now() + max_wait;
    loop {
        if cancel.load(Ordering::Acquire) {
            return Err("cancelled".into());
        }
        if std::time::Instant::now() > deadline {
            return Err("the music server took too long".into());
        }
        let polled: serde_json::Value = http
            .post(format!("{base}/query_result"))
            .json(&json!({ "task_id_list": [task] }))
            .send()
            .map_err(unreachable)?
            .json()
            .map_err(|e| format!("the music server sent something unreadable: {e}"))?;
        let entry = &polled["data"][0];
        match entry["status"].as_i64() {
            Some(1) => {
                let result: serde_json::Value = entry["result"]
                    .as_str()
                    .and_then(|t| serde_json::from_str(t).ok())
                    .unwrap_or(serde_json::Value::Null);
                let file = result[0]["file"]
                    .as_str()
                    .ok_or("the music server returned no file")?;
                let url = if file.starts_with('/') {
                    format!("{base}{file}")
                } else {
                    format!("{base}/{file}")
                };
                let bytes = http
                    .get(url)
                    .send()
                    .and_then(reqwest::blocking::Response::bytes)
                    .map_err(unreachable)?;
                if bytes.len() < 1_000 {
                    return Err("the music server returned no audio".into());
                }
                return Ok(bytes.to_vec());
            }
            Some(2) => return Err("the local music model failed to generate the track".into()),
            _ => std::thread::sleep(Duration::from_secs(2)),
        }
    }
}

/// True when a local music server answers `GET /health` within two seconds.
pub fn local_server_online(base_url: &str) -> bool {
    let base = base_url.trim_end_matches('/');
    if !(base.starts_with("http://127.0.0.1") || base.starts_with("http://localhost")) {
        return false;
    }
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .ok()
        .and_then(|c| c.get(format!("{base}/health")).send().ok())
        .is_some_and(|r| r.status().is_success())
}

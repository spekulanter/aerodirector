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

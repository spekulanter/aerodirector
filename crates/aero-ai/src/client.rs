//! Blocking client for the `/chat/completions` endpoint.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::Llm;

/// Where to send requests. The key is optional so local servers work.
#[derive(Clone, Serialize, Deserialize)]
pub struct AiConfig {
    /// Base URL ending before `/chat/completions`, e.g. `https://api.openai.com/v1`.
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub api_key: String,
}

pub struct OpenAiCompatible {
    config: AiConfig,
    http: reqwest::blocking::Client,
}

impl OpenAiCompatible {
    pub fn new(config: AiConfig) -> Result<Self, String> {
        if !(config.base_url.starts_with("https://") || config.base_url.starts_with("http://")) {
            return Err("the endpoint must start with http:// or https://".into());
        }
        if config.model.trim().is_empty() {
            return Err("choose a model name".into());
        }
        let http = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self { config, http })
    }
}

impl Llm for OpenAiCompatible {
    fn chat(&self, messages: &[Value], tools: &[Value]) -> Result<Value, String> {
        let url = format!(
            "{}/chat/completions",
            self.config.base_url.trim_end_matches('/')
        );
        let mut request = self.http.post(url).json(&json!({
            "model": self.config.model,
            "messages": messages,
            "tools": tools,
            "tool_choice": "auto",
        }));
        if !self.config.api_key.is_empty() {
            request = request.bearer_auth(&self.config.api_key);
        }
        let response = request
            .send()
            .map_err(|e| format!("could not reach the AI endpoint: {e}"))?;
        let status = response.status();
        let body: Value = response
            .json()
            .map_err(|e| format!("the AI endpoint sent something unreadable: {e}"))?;
        if !status.is_success() {
            let detail = body["error"]["message"].as_str().unwrap_or("no details");
            return Err(format!(
                "the AI endpoint refused the request ({status}): {detail}"
            ));
        }
        body["choices"][0]["message"]
            .as_object()
            .map(|m| Value::Object(m.clone()))
            .ok_or_else(|| "the AI endpoint returned no message".into())
    }
}

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CapabilityState {
    Validated,
    ListedButFailed { reason: String },
    NotListed,
    Unverified,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncodeRoute {
    pub name: String,
    pub is_10bit: bool,
    pub state: CapabilityState,
    pub validation_time_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub barcode_exact: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DecodeRoute {
    pub name: String,
    pub state: CapabilityState,
    pub validation_time_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityReport {
    pub schema_version: u32,
    pub ffmpeg_version: String,
    pub encoders: Vec<EncodeRoute>,
    pub decoders: Vec<DecodeRoute>,
}

impl CapabilityReport {
    pub fn new(ffmpeg_version: String) -> Self {
        Self {
            schema_version: 1,
            ffmpeg_version,
            encoders: Vec::new(),
            decoders: Vec::new(),
        }
    }
}

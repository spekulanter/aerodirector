//! Seconds for people and AI, frames for the film. Everything is integer: a
//! JSON number is read from its decimal text, never through floating point.

use aero_core::time::{FrameRate, SeqTime};
use rmcp::schemars;
use serde::{Deserialize, Deserializer, de::Error};
use serde_json::{Number, Value};

/// Decimal seconds, kept as whole milliseconds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Seconds(pub i64);

impl Seconds {
    fn parse(text: &str) -> Option<Self> {
        let (sign, text) = match text.strip_prefix('-') {
            Some(rest) => (-1, rest),
            None => (1, text),
        };
        let (whole, part) = text.split_once('.').unwrap_or((text, ""));
        if whole.is_empty() || whole.len() > 7 || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let part: String = part.chars().chain("000".chars()).take(3).collect();
        Some(Self(
            sign * (whole.parse::<i64>().ok()? * 1000 + part.parse::<i64>().ok()?),
        ))
    }
}

impl<'de> Deserialize<'de> for Seconds {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let number = Number::deserialize(d)?;
        Self::parse(&number.to_string())
            .ok_or_else(|| D::Error::custom(format!("{number} is not a usable number of seconds")))
    }
}

impl schemars::JsonSchema for Seconds {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "Seconds".into()
    }
    fn inline_schema() -> bool {
        true
    }
    fn json_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
        schemars::json_schema!({ "type": "number" })
    }
}

/// The film frame nearest to `at`.
pub fn frame(rate: FrameRate, at: Seconds) -> i64 {
    let (num, den) = rate.fps();
    (at.0 * num * 2 + 1000 * den).div_euclid(2000 * den)
}

/// Film time of the frame nearest to `at`.
pub fn time(rate: FrameRate, at: Seconds) -> Result<SeqTime, String> {
    rate.frame_to_seq(frame(rate, at))
        .ok_or_else(|| "that time is out of range".to_string())
}

/// `frames` frames at `num`/`den` frames per second as a JSON number of
/// seconds with two decimals.
pub fn seconds_of(frames: i64, (num, den): (i64, i64)) -> Value {
    let hundredths = (frames * den * 200 + num).div_euclid(2 * num.max(1));
    decimal(hundredths, 100)
}

pub fn seconds(rate: FrameRate, frames: i64) -> Value {
    seconds_of(frames, rate.fps())
}

/// `value / unit` as a JSON number, for units of 10, 100 or 1000.
pub fn decimal(value: i64, unit: i64) -> Value {
    let digits = unit.ilog10() as usize;
    let sign = if value < 0 { "-" } else { "" };
    let (whole, part) = (value.abs() / unit, value.abs() % unit);
    let text = format!("{sign}{whole}.{part:0digits$}");
    let text = text.trim_end_matches('0').trim_end_matches('.');
    serde_json::from_str(text).unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_keep_their_decimals() {
        let read = |v: Value| serde_json::from_value::<Seconds>(v);
        assert_eq!(read(json!(3)).unwrap(), Seconds(3000));
        assert_eq!(read(json!(3.25)).unwrap(), Seconds(3250));
        assert_eq!(read(json!(-0.5)).unwrap(), Seconds(-500));
        assert!(read(json!(1e30)).is_err());
        assert!(read(json!("3")).is_err());
        assert_eq!(decimal(1230, 100), json!(12.3));
        assert_eq!(decimal(-50, 100), json!(-0.5));
        assert_eq!(decimal(1200, 100), json!(12));
    }

    #[test]
    fn seconds_and_frames_agree() {
        let rate = FrameRate::Fps29_97;
        assert_eq!(frame(rate, Seconds(10_000)), 300);
        assert_eq!(seconds(rate, 300), json!(10.01));
        assert_eq!(frame(FrameRate::Fps25, Seconds(1_020)), 26);
        assert_eq!(frame(FrameRate::Fps25, Seconds(-1_000)), -25);
    }
}

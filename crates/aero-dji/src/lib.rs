//! Pure parsers: callers supply bounded bytes, file offsets and native PTS.
//! No source text, serial numbers or unknown atom payloads become claims.
mod capabilities;
mod ffprobe;
mod mp4;
mod resolver;
mod srt;
mod telemetry;

pub use capabilities::capability_claims;
pub use ffprobe::{FfprobeError, FfprobeFacts, parse_ffprobe_json};
pub use mp4::{Atom, BoxError, Movie, Sample, Track, boxes, parse_moov, parse_udta};
pub use resolver::{
    Codec, Conflict, MediaSummary, Origin, Resolution, ResolveInput, Resolved,
    TelemetryAvailability, UserOverrides, resolve_summary,
};
use serde::Serialize;
pub use srt::{SrtCue, parse_srt, parse_telemetry_text, parse_text_sample};
pub use telemetry::{
    Derivation, DerivedMotion, GpsFix, TelemetrySample, TelemetrySeries, build_telemetry_series,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct ReadBudget {
    pub max_bytes: usize,
    pub max_samples: usize,
    pub max_claims: usize,
    pub max_boxes: usize,
}
impl Default for ReadBudget {
    fn default() -> Self {
        Self {
            max_bytes: 16 * 1024 * 1024,
            max_samples: 100_000,
            max_claims: 100_000,
            max_boxes: 4096,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Confidence {
    Certain,
    High,
    Guess,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Field {
    ModelCode,
    DroneModel,
    ColorProfile,
    Latitude,
    Longitude,
    GpsAltitude,
    /// Unlabelled legacy GPS third component: never assert altitude/satellites.
    GpsThird,
    RelativeAltitude,
    AbsoluteAltitude,
    Height,
    DistanceHome,
    HomeLatitude,
    HomeLongitude,
    HomeAltitude,
    HorizontalSpeed,
    VerticalSpeed,
    GimbalPitch,
    GimbalYaw,
    GimbalRoll,
    DronePitch,
    DroneYaw,
    DroneRoll,
    Iso,
    Shutter,
    FNumber,
    Ev,
    ColorTemperature,
    Tint,
    FocalLength,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Unit {
    Degrees,
    Meters,
    MetersPerSecond,
    Seconds,
    Millimeters,
    Kelvin,
    Scalar,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum ColorProfile {
    Normal,
    Hlg,
    DLogM,
    DLog,
    DCinelike,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub enum Value {
    Text(String),
    Color(ColorProfile),
    Number { value: Rational, unit: Unit },
}
/// Exact decimal/rational values, including shutter seconds. Never float time.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Rational {
    pub numerator: i64,
    pub denominator: u64,
}
impl Rational {
    pub fn new(numerator: i64, denominator: u64) -> Option<Self> {
        if denominator == 0 {
            return None;
        }
        let (mut a, mut b) = (numerator.unsigned_abs(), denominator);
        while b != 0 {
            (a, b) = (b, a % b);
        }
        let n = i128::from(numerator) / i128::from(a);
        Some(Self {
            numerator: i64::try_from(n).ok()?,
            denominator: denominator / a,
        })
    }
    pub(crate) fn divided_by(self, divisor: u64) -> Option<Self> {
        Self::new(self.numerator, self.denominator.checked_mul(divisor)?)
    }
    pub(crate) fn decimal(text: &str) -> Option<Self> {
        let text = text.trim();
        let text = text
            .strip_suffix("m/s")
            .or_else(|| text.strip_suffix(['m', 'M']))
            .unwrap_or(text);
        if let Some((n, d)) = text.split_once('/') {
            // Each side is a plain decimal; an additional slash is invalid.
            let n = Self::plain_decimal(n)?;
            let d = Self::plain_decimal(d)?;
            if d.numerator <= 0 {
                return None;
            }
            return Self::new(
                n.numerator
                    .checked_mul(i64::try_from(d.denominator).ok()?)?,
                n.denominator.checked_mul(d.numerator as u64)?,
            );
        }
        Self::plain_decimal(text)
    }
    fn plain_decimal(text: &str) -> Option<Self> {
        let text = text.trim();
        let negative = text.starts_with('-');
        let text = text.strip_prefix(['-', '+']).unwrap_or(text);
        let (whole, fractional) = text.split_once('.').unwrap_or((text, ""));
        if whole.is_empty() && fractional.is_empty() {
            return None;
        }
        if !whole
            .bytes()
            .chain(fractional.bytes())
            .all(|b| b.is_ascii_digit())
        {
            return None;
        }
        let denominator = 10u64.checked_pow(u32::try_from(fractional.len()).ok()?)?;
        let whole = if whole.is_empty() {
            0
        } else {
            whole.parse::<u64>().ok()?
        };
        let frac = if fractional.is_empty() {
            0
        } else {
            fractional.parse::<u64>().ok()?
        };
        let n = i128::from(whole.checked_mul(denominator)?.checked_add(frac)?);
        Self::new(
            i64::try_from(if negative { -n } else { n }).ok()?,
            denominator,
        )
    }
    pub(crate) fn within(self, low: i64, high: i64) -> bool {
        let n = i128::from(self.numerator);
        let d = i128::from(self.denominator);
        n >= i128::from(low) * d && n <= i128::from(high) * d
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct SourceTime {
    pub ticks: i64,
    pub timescale: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Provenance {
    pub extractor: &'static str,
    pub version: u32,
    pub location: String,
    /// None means a file-level value; never imply a snapshot is per-frame.
    pub time: Option<SourceTime>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Claim {
    pub field: Field,
    pub value: Value,
    pub confidence: Confidence,
    pub provenance: Provenance,
}
pub(crate) fn claim(
    field: Field,
    value: Value,
    confidence: Confidence,
    extractor: &'static str,
    location: String,
    time: Option<SourceTime>,
) -> Claim {
    Claim {
        field,
        value,
        confidence,
        provenance: Provenance {
            extractor,
            version: 1,
            location,
            time,
        },
    }
}
pub(crate) fn number(
    field: Field,
    value: Rational,
    unit: Unit,
    extractor: &'static str,
    location: String,
    time: Option<SourceTime>,
) -> Claim {
    claim(
        field,
        Value::Number { value, unit },
        Confidence::Certain,
        extractor,
        location,
        time,
    )
}

#[cfg(test)]
mod tests {
    use super::Rational;
    #[test]
    fn rational_decimal_rejects_one_hundred_thousand_slashes_without_recursion() {
        let text = format!("1{}1", "/".repeat(100_000));
        assert_eq!(Rational::decimal(&text), None);
        assert_eq!(Rational::decimal("1/2/3"), None);
        assert_eq!(Rational::decimal("1.5/30.0"), Rational::new(1, 20));
    }
}

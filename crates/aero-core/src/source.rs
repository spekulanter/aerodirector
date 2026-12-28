//! Exact source mapping with a constant speed; no frame store or cadence inference.

use crate::time::{FLICKS_PER_SECOND, SeqTime, SrcTime, cmp_fractions};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum SourceMapError {
    #[error("source time base must be positive")]
    InvalidTimeBase,
    #[error("rational must have a positive denominator and be reduced")]
    InvalidOffset,
    #[error("source arithmetic overflow")]
    Overflow,
    #[error("source endpoints must have the anchor's native time base")]
    TimeBaseMismatch,
    #[error("source range or presentation intervals are malformed")]
    InvalidRange,
    #[error("clip speed must be between 25% and 800%")]
    InvalidSpeed,
}

/// Exact seconds, used for offsets and mapped instants. Public fields permit
/// typed validation of untrusted input. Canonical form is reduced, den > 0;
/// zero is 0/1. Both components serialize as canonical decimal strings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ExactTime {
    #[serde(with = "i128_as_string")]
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub num: i128,
    #[serde(with = "i128_as_string")]
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub den: i128,
}

fn gcd(mut a: u128, mut b: u128) -> u128 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

impl ExactTime {
    pub const ZERO: Self = Self { num: 0, den: 1 };

    /// Construct and reduce an exact rational number of seconds.
    pub fn new(num: i128, den: i128) -> Result<Self, SourceMapError> {
        if den <= 0 {
            return Err(SourceMapError::InvalidOffset);
        }
        let g = gcd(num.unsigned_abs(), den as u128) as i128;
        Ok(Self {
            num: num / g,
            den: den / g,
        })
    }

    pub fn validate(self) -> Result<(), SourceMapError> {
        if self.den <= 0 || gcd(self.num.unsigned_abs(), self.den as u128) != 1 {
            return Err(SourceMapError::InvalidOffset);
        }
        Ok(())
    }

    /// Multiply by `num/den`, e.g. a speed percentage over 100.
    pub fn scaled(self, num: i128, den: i128) -> Result<Self, SourceMapError> {
        self.validate()?;
        let n = self.num.checked_mul(num).ok_or(SourceMapError::Overflow)?;
        let d = self.den.checked_mul(den).ok_or(SourceMapError::Overflow)?;
        Self::new(n, d)
    }

    pub fn from_seq(t: SeqTime) -> Self {
        Self::new(i128::from(t.flicks()), i128::from(FLICKS_PER_SECOND))
            .expect("flick denominator is positive")
    }

    fn from_native(t: SrcTime) -> Result<Self, SourceMapError> {
        if !t.time_base.is_valid_time_base() {
            return Err(SourceMapError::InvalidTimeBase);
        }
        Self::new(
            i128::from(t.ticks) * i128::from(t.time_base.num),
            i128::from(t.time_base.den),
        )
    }

    /// Denominator factors are cancelled before checked arithmetic. If an
    /// intermediate or reduced result cannot fit i128, return Overflow.
    pub fn checked_add(self, other: Self) -> Result<Self, SourceMapError> {
        self.validate()?;
        other.validate()?;
        let g = gcd(self.den as u128, other.den as u128) as i128;
        let a = other.den / g;
        let b = self.den / g;
        let num = self
            .num
            .checked_mul(a)
            .and_then(|n| other.num.checked_mul(b).and_then(|m| n.checked_add(m)))
            .ok_or(SourceMapError::Overflow)?;
        // Cancel the remaining shared factor before forming the denominator.
        let h = gcd(num.unsigned_abs(), g as u128) as i128;
        let den = b
            .checked_mul(other.den / h)
            .ok_or(SourceMapError::Overflow)?;
        Self::new(num / h, den)
    }

    /// Continued-fraction comparison never forms cross-products.
    pub fn cmp_exact(self, other: Self) -> Result<Ordering, SourceMapError> {
        self.validate()?;
        other.validate()?;
        Ok(cmp_fractions(self.num, self.den, other.num, other.den))
    }
}

pub const SPEED_NORMAL_PCT: u16 = 100;
pub const SPEED_MIN_PCT: u16 = 25;
pub const SPEED_MAX_PCT: u16 = 800;

fn normal_speed() -> u16 {
    SPEED_NORMAL_PCT
}

fn is_normal_speed(v: &u16) -> bool {
    *v == SPEED_NORMAL_PCT
}

/// Native PTS anchor plus an exact offset at the clip's local sequence zero.
/// source(local) = anchor + offset + local * speed_pct/100. Sequence placement
/// does not occur in this map: moving/rippling a clip preserves its content.
/// Speed is a constant whole percentage (absent in files means 100).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceMap {
    pub anchor: SrcTime,
    pub offset: ExactTime,
    #[serde(default = "normal_speed")]
    #[serde(skip_serializing_if = "is_normal_speed")]
    pub speed_pct: u16,
}

impl SourceMap {
    pub const fn new(anchor: SrcTime) -> Self {
        Self {
            anchor,
            offset: ExactTime::ZERO,
            speed_pct: SPEED_NORMAL_PCT,
        }
    }

    /// Local sequence time scaled to source time by the clip speed.
    fn scale_local(self, local: ExactTime) -> Result<ExactTime, SourceMapError> {
        local.scaled(i128::from(self.speed_pct), i128::from(SPEED_NORMAL_PCT))
    }

    pub fn validate(self) -> Result<(), SourceMapError> {
        if !self.anchor.time_base.is_valid_time_base() {
            return Err(SourceMapError::InvalidTimeBase);
        }
        if !(SPEED_MIN_PCT..=SPEED_MAX_PCT).contains(&self.speed_pct) {
            return Err(SourceMapError::InvalidSpeed);
        }
        self.offset.validate()
    }

    /// Advance local zero without changing or snapping the native anchor.
    pub fn shifted(self, delta: SeqTime) -> Result<Self, SourceMapError> {
        self.validate()?;
        Ok(Self {
            offset: self
                .offset
                .checked_add(self.scale_local(ExactTime::from_seq(delta))?)?,
            ..self
        })
    }

    pub fn mapped_time(self, local: SeqTime) -> Result<ExactTime, SourceMapError> {
        self.validate()?;
        ExactTime::from_native(self.anchor)?.checked_add(
            self.offset
                .checked_add(self.scale_local(ExactTime::from_seq(local))?)?,
        )
    }
}

/// Available half-open source interval with explicit native endpoints.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SrcRange {
    pub start: SrcTime,
    pub end: SrcTime,
}

impl SrcRange {
    fn validate_for(self, map: SourceMap) -> Result<(), SourceMapError> {
        map.validate()?;
        if !self.start.time_base.is_valid_time_base() || !self.end.time_base.is_valid_time_base() {
            return Err(SourceMapError::InvalidTimeBase);
        }
        if self.start.time_base != map.anchor.time_base
            || self.end.time_base != map.anchor.time_base
        {
            return Err(SourceMapError::TimeBaseMismatch);
        }
        if self.start.ticks > self.end.ticks {
            return Err(SourceMapError::InvalidRange);
        }
        Ok(())
    }

    /// Instant containment: start <= mapped(local) < end.
    pub fn contains(self, map: SourceMap, local: SeqTime) -> Result<bool, SourceMapError> {
        self.validate_for(map)?;
        let t = map.mapped_time(local)?;
        Ok(
            t.cmp_exact(ExactTime::from_native(self.start)?)? != Ordering::Less
                && t.cmp_exact(ExactTime::from_native(self.end)?)? == Ordering::Less,
        )
    }

    /// Range containment allows its exclusive end to equal the available end.
    pub fn contains_mapped_range(
        self,
        map: SourceMap,
        duration: SeqTime,
    ) -> Result<bool, SourceMapError> {
        self.validate_for(map)?;
        if duration < SeqTime::ZERO {
            return Err(SourceMapError::InvalidRange);
        }
        Ok(map
            .mapped_time(SeqTime::ZERO)?
            .cmp_exact(ExactTime::from_native(self.start)?)?
            != Ordering::Less
            && map
                .mapped_time(duration)?
                .cmp_exact(ExactTime::from_native(self.end)?)?
                != Ordering::Greater)
    }
}

/// Select pts_i <= mapped(local) < pts_(i+1). Callers supply ordered native
/// presentation timestamps and an explicit end for the last packet interval.
/// Empty input returns None; duplicates, mixed bases and non-increasing ends
/// are errors. No VFR cadence is inferred. The list is validated in full.
pub fn select_source_frame(
    pts: &[SrcTime],
    packet_end: SrcTime,
    map: SourceMap,
    local: SeqTime,
) -> Result<Option<usize>, SourceMapError> {
    map.validate()?;
    if !packet_end.time_base.is_valid_time_base() {
        return Err(SourceMapError::InvalidTimeBase);
    }
    if packet_end.time_base != map.anchor.time_base {
        return Err(SourceMapError::TimeBaseMismatch);
    }
    let mut selected = None;
    for (i, &start) in pts.iter().enumerate() {
        let end = pts.get(i + 1).copied().unwrap_or(packet_end);
        let range = SrcRange { start, end };
        range.validate_for(map)?;
        if start.ticks >= end.ticks {
            return Err(SourceMapError::InvalidRange);
        }
        if range.contains(map, local)? {
            selected = Some(i);
        }
    }
    Ok(selected)
}

mod i128_as_string {
    use serde::{Deserialize, Deserializer, Serializer, de::Error};
    pub fn serialize<S: Serializer>(v: &i128, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(v)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<i128, D::Error> {
        let s = String::deserialize(d)?;
        let v = s.parse::<i128>().map_err(D::Error::custom)?;
        if v.to_string() != s {
            return Err(D::Error::custom("non-canonical integer string"));
        }
        Ok(v)
    }
}
